// 山地模式的角色物理。
//
// 目标是「最大程度符合物理现实」，所以这里不用游戏里常见的「贴地滑板」：
//   - 重力 9.81 m/s²，跳起 1.15 m（初速 4.75 m/s），落体按真实抛物线；
//   - 坡度 > 46° 走不上去，46°–78° 只能按住攀爬键慢慢上，且消耗体力；
//   - 陡坡下行会加速、浅水涉水减速、深水改为游泳（浮力把人托到胸口）；
//   - 离地 5 m 以上落地会受伤，超过 12 m 基本致命。
//
// 这一层只依赖 TerrainWorld 接口，不引 Babylon、不读 DOM，因此可以在 Node 里
// 直接跑确定性测试；渲染层拿到的位置永远是脚底坐标（y = 地面或水面高度）。

export const GRAVITY = 9.81;
export const EYE_HEIGHT = 1.62;
export const BODY_RADIUS = 0.3;
export const WALK_SPEED = 4.2;
export const SPRINT_SPEED = 6.8;
export const SWIM_SPEED = 2.1;
export const CLIMB_SPEED = 1.35;
export const JUMP_SPEED = 4.75;
export const STEP_UP = 0.5;
// 坡度阈值是地形的一部分，从 terrain 引，避免两处各写一份慢慢漂移。
import { MAX_WALK_SLOPE, MAX_CLIMB_SLOPE } from "./terrain.ts";
export { MAX_WALK_SLOPE, MAX_CLIMB_SLOPE };
/** 落体超过这个高度才开始结算摔伤（米）。 */
export const SAFE_FALL = 5;
export const FALL_DAMAGE_PER_M = 7.5;
export const MAX_STAMINA = 100;
const CLIMB_DRAIN = 16; // 每秒
const STAMINA_REGEN = 11;

export interface TerrainWorld {
  heightAt(x: number, z: number): number;
  slopeAt(x: number, z: number): number;
  walkableAt(x: number, z: number): boolean;
  waterDepthAt(x: number, z: number): number;
  /** 水面高度（米）。没有水就返回一个很低的值。 */
  waterLevel: number;
  /** 静态障碍（树干、岩石）的圆形阻挡；没有就返回 false。 */
  blockedAt?(x: number, z: number, radius: number): boolean;
  /** 世界边界矩形，默认 ±(WORLD_HALF-6)。 */
  bounds?: Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
}

export type Body = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  swimming: boolean;
  climbing: boolean;
  stamina: number;
  /** 体力上限：默认 MAX_STAMINA；神龛「体力」升级会把它抬高（只抬上限，不改消耗/回复速率）。 */
  maxStamina?: number;
  hp: number;
  maxHp: number;
  radius: number;
  /** 每次离地时记录的起跳/坠落高度，用于结算摔伤。 */
  fallFrom?: number;
};

export type Input = {
  /** 前后：+1 朝镜头前方，-1 后退。 */
  forward: number;
  /** 左右：+1 向右，-1 向左。 */
  right: number;
  yaw: number;
  jump: boolean;
  climb: boolean;
  sprint: boolean;
};

export type StepEvent =
  | Readonly<{ kind: "landed"; drop: number; damage: number }>
  | Readonly<{ kind: "jumped" }>
  | Readonly<{ kind: "entered-water" }>
  | Readonly<{ kind: "left-water" }>
  | Readonly<{ kind: "blocked" }>
  | Readonly<{ kind: "exhausted" }>;

export function makeBody(x: number, y: number, z: number, hp = 100): Body {
  return {
    x, y, z,
    vx: 0, vy: 0, vz: 0,
    grounded: false,
    swimming: false,
    climbing: false,
    stamina: MAX_STAMINA,
    maxStamina: MAX_STAMINA,
    hp,
    maxHp: hp,
    radius: BODY_RADIUS,
    fallFrom: y,
  };
}

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

function approach(current: number, target: number, maxDelta: number) {
  const d = target - current;
  return Math.abs(d) <= maxDelta ? target : current + Math.sign(d) * maxDelta;
}

function isSwimming(body: Body, world: TerrainWorld) {
  const depth = world.waterDepthAt(body.x, body.z);
  return depth > 1.15 && body.y < world.waterLevel - 0.55;
}

/** 用当前的 yaw 把输入方向转成世界 XZ。yaw=0 朝 +Z。 */
export function wishDirection(input: Input) {
  const f = Math.sin(input.yaw);
  const fz = Math.cos(input.yaw);
  const r = Math.cos(input.yaw);
  const rz = -Math.sin(input.yaw);
  let x = f * input.forward + r * input.right;
  let z = fz * input.forward + rz * input.right;
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  return { x, z, length: Math.min(len, 1) };
}

function boundsOf(world: TerrainWorld) {
  return world.bounds ?? { minX: -250, maxX: 250, minZ: -250, maxZ: 250 };
}

function blocked(world: TerrainWorld, x: number, z: number, radius: number) {
  const b = boundsOf(world);
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return true;
  return world.blockedAt ? world.blockedAt(x, z, radius) : false;
}

/**
 * 单步物理。dt 由调用方给（固定 1/120 s），内部不再切分。
 * 返回本步发生的事件；位置直接写回 body。
 */
export function stepBody(body: Body, input: Input, world: TerrainWorld, dt: number): StepEvent[] {
  const events: StepEvent[] = [];
  const wasSwimming = body.swimming;
  const swim = isSwimming(body, world);

  if (swim) {
    body.swimming = true;
    body.grounded = false;
    body.climbing = false;
    const targetY = world.waterLevel - 1.18;
    // 浮力：把人往水面托，阻尼防止上下振荡。
    body.vy += (targetY - body.y) * 7 * dt - body.vy * 2.4 * dt;
    body.vy = clamp(body.vy, -2.2, 2.6);
    // 出水：靠近岸边按跳可以扒上去。
    if (input.jump) {
      body.vy = 3.2;
      body.swimming = false;
    }
  } else {
    body.swimming = false;
    if (wasSwimming) events.push({ kind: "left-water" });
    body.vy -= GRAVITY * dt;
  }

  // —— 水平速度 ——
  const wish = wishDirection(input);
  const slope = world.slopeAt(body.x, body.z);
  const steep = slope > MAX_WALK_SLOPE;
  // 「按着攀爬键」和「此刻正在爬」要分开：站在坡脚平地按住攀爬键，
  // 也得能迈出第一步，否则第一格陡坡永远踩不上去。
  const climbHeld = input.climb && body.stamina > 0 && !body.swimming;
  const canClimb = climbHeld && slope > MAX_WALK_SLOPE && slope < MAX_CLIMB_SLOPE;
  body.climbing = canClimb;

  let speed: number;
  if (body.swimming) speed = SWIM_SPEED;
  else if (body.climbing) speed = CLIMB_SPEED * 0.55;
  // 站在陡坡上不把人钉死：允许贴地横切与下坡，只是速度砍半。
  // 能不能往上迈由下面 tryMove 按落点坡度决定。
  else if (steep) speed = WALK_SPEED * 0.45;
  else if (input.sprint && input.forward > 0) speed = SPRINT_SPEED;
  else speed = WALK_SPEED;

  // 上坡减速、下坡略加速：按当前坡度的纵向分量给系数，而不是拍一个固定值。
  if (!body.swimming && !body.climbing && !steep) {
    const grade = Math.tan(slope);
    speed *= clamp(1 - 0.32 * grade, 0.55, 1.12);
  }

  const targetVx = wish.x * speed;
  const targetVz = wish.z * speed;
  const accel = body.swimming ? 7 : body.grounded ? 34 : 8;
  body.vx = approach(body.vx, targetVx, accel * dt);
  body.vz = approach(body.vz, targetVz, accel * dt);
  if (wish.length < 0.01 && (body.grounded || body.swimming)) {
    body.vx = approach(body.vx, 0, (body.swimming ? 6 : 26) * dt);
    body.vz = approach(body.vz, 0, (body.swimming ? 6 : 26) * dt);
  }

  // —— 分轴推进：贴坡时保留切向位移，而不是整个人钉住 ——
  const dx = body.vx * dt;
  const dz = body.vz * dt;
  const tryMove = (nx: number, nz: number) => {
    if (blocked(world, nx, nz, body.radius)) return false;
    const ground = world.heightAt(nx, nz);
    const rise = ground - body.y;
    const run = Math.hypot(nx - body.x, nz - body.z);
    if (run < 1e-9) return false;
    if (body.grounded && !body.swimming) {
      const destSlope = world.slopeAt(nx, nz);
      // 逐步的真实纵坡（tan）。不能用「每帧抬升多少米」判，否则帧率越小越能偷爬。
      const grade = rise / run;
      const mantle = rise > 0 && rise <= STEP_UP && destSlope <= MAX_WALK_SLOPE;
      if (!climbHeld) {
        // 落点本身是陡坡：只准横切或下坡，往上迈要按攀爬键。
        // 老规则是「当前所在格陡 -> speed = 0」，一旦被撞上陡坡就整个人钉死。
        if (destSlope > MAX_WALK_SLOPE && grade > 0.12) return false;
        // 缓坡上的高坎（> 0.5 m）要攀爬，矮台阶可以直接迈。
        if (rise > STEP_UP) return false;
      } else if (grade > Math.tan(MAX_CLIMB_SLOPE) && !mantle) {
        // 攀爬：78° 以内能上，再陡就只能靠台阶边缘翻上去。
        return false;
      }
    } else if (body.swimming) {
      // 水里只有岸壁高于水面 +1 m 才挡人。
      if (ground > world.waterLevel + 1.0) return false;
    } else if (ground > body.y + 0.12) {
      // 空中不允许横穿山体：脚底以上 12 cm 就是岩壁。
      return false;
    }
    body.x = nx;
    body.z = nz;
    return true;
  };

  if (dx !== 0 || dz !== 0) {
    const moved = tryMove(body.x + dx, body.z + dz);
    if (!moved) {
      const mx = tryMove(body.x + dx, body.z);
      const mz = tryMove(body.x, body.z + dz);
      if (!mx && !mz) {
        events.push({ kind: "blocked" });
        body.vx = 0;
        body.vz = 0;
      }
    }
  }

  // —— 垂直结算 ——
  if (body.swimming) {
    body.y += body.vy * dt;
    body.y = Math.min(body.y, world.waterLevel - 0.6);
    body.grounded = false;
    body.stamina = Math.min(body.maxStamina ?? MAX_STAMINA, body.stamina + STAMINA_REGEN * dt);
    if (!wasSwimming) events.push({ kind: "entered-water" });
    return events;
  }

  body.y += body.vy * dt;
  const ground = world.heightAt(body.x, body.z);
  if (!body.grounded && body.fallFrom === undefined) body.fallFrom = body.y;

  if (body.climbing) {
    body.stamina = Math.max(0, body.stamina - CLIMB_DRAIN * dt);
    if (body.stamina <= 0) events.push({ kind: "exhausted" });
  } else {
    body.stamina = Math.min(body.maxStamina ?? MAX_STAMINA, body.stamina + STAMINA_REGEN * dt);
  }

  if (body.y <= ground) {
    const drop = body.grounded ? 0 : Math.max(0, body.fallFrom! - ground);
    const damage = drop > SAFE_FALL ? (drop - SAFE_FALL) * FALL_DAMAGE_PER_M : 0;
    if (drop > SAFE_FALL) {
      body.hp = Math.max(0, body.hp - damage);
      events.push({ kind: "landed", drop, damage });
    }
    body.y = ground;
    body.vy = 0;
    body.grounded = true;
    body.fallFrom = undefined;
  } else if (body.grounded) {
    // 走出崖沿：地面一下掉超过 0.4 m 就转为下落，而不是贴着空气走。
    if (body.y - ground > 0.4) {
      body.grounded = false;
      body.fallFrom = body.y;
    } else {
      body.y = ground;
    }
  }

  if (input.jump && body.grounded) {
    body.vy = JUMP_SPEED;
    body.grounded = false;
    body.fallFrom = body.y;
    events.push({ kind: "jumped" });
  }

  return events;
}

/** 给 AI 用的简化移动：沿 XZ 走向目标，遇到陡坡就绕行，返回是否靠近。 */
export function walkToward(
  body: Body,
  target: Readonly<{ x: number; z: number }>,
  world: TerrainWorld,
  dt: number,
  speedScale = 1,
): number {
  const dx = target.x - body.x;
  const dz = target.z - body.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.05) return 0;
  const yaw = Math.atan2(dx, dz);
  const input: Input = {
    forward: Math.min(1, speedScale),
    right: 0,
    yaw,
    jump: false,
    climb: false,
    sprint: speedScale > 1,
  };
  const before = { x: body.x, z: body.z };
  stepBody(body, input, world, dt);
  if (body.grounded) {
    // 有明确位移才继续；否则视为被挡（由调用方决定绕行/放弃）。
    if (Math.hypot(body.x - before.x, body.z - before.z) < 0.001) return -1;
  }
  return distance;
}
