import "./style.css";
import {
  TICKS_PER_SECOND,
  type ActorId,
  type BattleView,
  type VecXZ,
  type WeaponId,
} from "../../contracts/v2/realtime.ts";
import { bindControls } from "../ui/controls";
import type { CameraMode } from "../ui/camera";
import { makeStage } from "./scene";
import { bladeShape } from "../engine/weapons.ts";
import {
  createTrainingOpponent,
  guardedDamage,
  trainingEngine as engine,
  trainingRecovery,
  trainingSetup as setup,
} from "./training.ts";

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>("stage");
const phaseNames = {
  idle: "准备",
  windup: "起手",
  active: "出招",
  recovery: "收招",
};
const names = { sword: "剑", spear: "枪", whip: "鞭", bow: "弓" };
const enemyNames = {
  "spear-guard": "枪手",
  "saber-bandit": "刀兵",
  archer: "弓手",
};
const cameraNames = {
  fixed: "固定全景",
  rear: "第三人称跟随",
  first: "第一人称",
};
const cameraModes: readonly CameraMode[] = ["fixed", "rear", "first"];
function setText(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value;
}
function boot() {
  const stage = makeStage(canvas);
  let state = engine.start(setup);
  let decide = createTrainingOpponent();
  let mode: "ready" | "play" | "paused" | "ended" = "ready";
  let strikeYaw = 0;
  let strikeWeapon: WeaponId = "sword";
  let lockId: ActorId | null = null;
  let cameraMode: CameraMode = "fixed";
  let aimPoint: VecXZ | null = null;
  let bank = 0,
    previousTime = 0,
    until = 0;
  let recoveryUntil = -1;
  let lastMove = { x: 0, z: 0 };
  let lastEvent = "—",
    message = "";
  function clear() {
    input.clear();
    aimPoint = null;
    bank = 0;
    previousTime = 0;
    lastMove = { x: 0, z: 0 };
  }
  function panel(title: string, copy: string, action: string) {
    el("panel").hidden = false;
    el("headline").textContent = title;
    el("copy").textContent = copy;
    el("enter").textContent = action;
  }
  function reset() {
    clear();
    state = engine.start(setup);
    decide = createTrainingOpponent();
    mode = "ready";
    lockId = null;
    input.aimAt(engine.view(state).player.yaw);
    lastEvent = "—";
    message = "";
    until = 0;
    recoveryUntil = -1;
    panel(
      "试兵",
      "先横移离开锁定的枪路。看见「收枪空档」就贴近出剑，或在中距右键换枪回刺。",
      "入场试兵 →",
    );
  }
  function pause() {
    if (mode !== "play") return;
    clear();
    mode = "paused";
    panel("歇手", "双方都已停步。继续后从同一刻交手。", "继续对练 →");
  }
  function begin() {
    if (mode === "ended") reset();
    mode = "play";
    clear();
    el("panel").hidden = true;
    canvas.focus();
  }
  el("enter").onclick = begin;
  el("restart").onclick = reset;
  el("camera").onclick = () => {
    switchCamera();
    if (mode === "play") canvas.focus();
  };
  el("debug").onclick = () => {
    const trace = el("trace");
    trace.hidden = !trace.hidden;
    el("debug").setAttribute("aria-pressed", String(!trace.hidden));
  };
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  const input = bindControls(canvas, setup.weapons, {
    playing: () => mode === "play",
    restart: reset,
    pause,
    togglePause() {
      if (mode === "paused") begin();
      else pause();
    },
    selectedWeapon: () => engine.view(state).selectedWeapon,
    switchCamera,
    pointAt(x, y) {
      if (cameraMode !== "fixed") return false;
      aimPoint = stage.groundPoint(x, y);
      return true;
    },
    toggleLock() {
      const v = engine.view(state);
      const target = lockedTarget(v);
      if (target) {
        lockId = null;
        return;
      }
      const position = v.player.position;
      const nearest = v.enemies
        .filter((enemy) => enemy.hp > 0)
        .sort(
          (a, b) =>
            Math.hypot(a.position.x - position.x, a.position.z - position.z) -
            Math.hypot(b.position.x - position.x, b.position.z - position.z),
        )[0];
      lockId = nearest?.id ?? null;
    },
  });
  function switchCamera() {
    const index = cameraModes.indexOf(cameraMode);
    cameraMode = cameraModes[(index + 1) % cameraModes.length];
    aimPoint = null;
    input.resetPointerMotion();
  }
  function lockedTarget(v: BattleView) {
    return v.enemies.find((enemy) => enemy.id === lockId && enemy.hp > 0);
  }
  function viewYaw(v: BattleView) {
    const target = lockedTarget(v);
    return target ? yawTo(v.player.position, target.position) : input.aimYaw;
  }
  function step() {
    const v = engine.view(state);
    if (input.advanceAim()) aimPoint = null;
    if (
      aimPoint &&
      Math.hypot(
        aimPoint.x - v.player.position.x,
        aimPoint.z - v.player.position.z,
      ) > 0.12
    )
      input.aimAt(yawTo(v.player.position, aimPoint));
    const frame = input.consume(
      v.tick,
      cameraMode === "fixed" ? 0 : input.aimYaw,
      viewYaw(v),
    );
    lastMove = frame.move;
    const result = engine.step(state, frame, decide(engine.enemyView(state)));
    state = result.state;
    for (const e of result.events) {
      if (e.kind === "attackStart" && e.actorId === "player") {
        strikeYaw = frame.aimYaw;
        strikeWeapon = e.weapon;
      }
      lastEvent = e.tick + " " + e.actorId + " " + e.kind;
      if (
        (e.kind === "miss" && e.actorId === "guard") ||
        ((e.kind === "parry" || e.kind === "dodge") && e.targetId === "guard")
      )
        recoveryUntil = e.tick + trainingRecovery;
      if (e.kind === "hit")
        message =
          e.targetId === "player"
            ? "中招 · " + e.damage
            : e.damage === guardedDamage && v.enemies[0].hp > guardedDamage
              ? "对方护住正面 · " + e.damage
              : "命中 · " + e.damage;
      else if (e.kind === "parry") message = "拨开枪尖";
      else if (e.kind === "miss")
        message = e.actorId === "player" ? "未命中" : "避开了";
      else continue;
      until = v.tick + 35;
    }
    const view = engine.view(state);
    if (lockId && !lockedTarget(view)) {
      lockId = null;
    }
    if (view.outcome !== "running") {
      mode = "ended";
      clear();
      panel(
        view.outcome === "win" ? "过关" : "再会一招",
        "用时 " + (view.tick / 60).toFixed(1) + " 秒。重试会回到同一开场。",
        "再试一次 →",
      );
    }
  }
  const hpbar = el<HTMLMeterElement>("hpbar"),
    enemybar = el<HTMLMeterElement>("enemybar");
  const danger = el("danger"),
    feedback = el("feedback"),
    action = el("action"),
    dodge = el("dodge"),
    lock = el("lock-state"),
    reticle = el("reticle");
  function render() {
    const v = engine.view(state),
      i = v.intents[0];
    const yaw = viewYaw(v);
    const distance = stage.render(
      v,
      mode === "play" && !!(lastMove.x || lastMove.z),
      strikeYaw,
      input.aimYaw,
      cameraMode,
    );
    reticle.hidden = cameraMode !== "first" || mode !== "play";
    setText(el("camera"), cameraNames[cameraMode] + " · V");
    el("hp").textContent = String((hpbar.value = v.player.hp));
    el("enemyHp").textContent = String((enemybar.value = v.enemies[0].hp));
    el("sword").classList.toggle("selected", v.selectedWeapon === "sword");
    el("spear").classList.toggle("selected", v.selectedWeapon === "spear");
    const target = lockedTarget(v);
    const source = i && v.enemies.find((enemy) => enemy.id === i.actorId);
    const direction =
      source &&
      facing(
        yawTo(v.player.position, source.position) -
          (cameraMode === "fixed" ? 0 : input.aimYaw),
      );
    setText(
      danger,
      mode === "play" && i && direction
        ? direction +
            " · " +
            (i.kind === "thrust"
              ? v.tick <= i.aimLocksAt
                ? "枪手蓄势"
                : "枪路已锁 · 横移或侧闪"
              : "横扫 · 后撤或闪步")
        : mode === "play" && v.tick <= recoveryUntil
          ? "收枪空档 · 回击"
          : "",
    );
    setText(feedback, mode === "play" && v.tick < until ? message : "");
    setText(
      action,
      v.attackPhase === "idle"
        ? "候招"
        : names[strikeWeapon] + " · " + phaseNames[v.attackPhase],
    );
    setText(dodge, v.dodgeReady ? "闪步可用" : "闪步恢复中");
    setText(
      lock,
      target ? "Q · 瞄准" + enemyNames[target.archetype] : "Q · 辅助瞄准",
    );
    const enemy = v.enemies[0];
    const gap = Math.hypot(
      v.player.position.x - enemy.position.x,
      v.player.position.z - enemy.position.z,
    );
    const range = bladeShape(v.selectedWeapon);
    const rangeHint =
      gap > range.far ? "太远" : gap < range.near ? "太近" : "距离合适";
    setText(
      el("range"),
      gap.toFixed(1) + " 米 · " + names[v.selectedWeapon] + rangeHint,
    );
    lock.dataset.locked = String(!!target);
    if (!el("trace").hidden)
      el("trace").textContent = [
        "固定步 " + v.tick,
        "位置 " +
          v.player.position.x.toFixed(3) +
          " / " +
          v.player.position.z.toFixed(3),
        "移动 " + lastMove.x.toFixed(2) + " / " + lastMove.z.toFixed(2),
        "已选 " +
          names[v.selectedWeapon] +
          "　动作 " +
          names[v.shownWeapon] +
          " · " +
          phaseNames[v.attackPhase],
        "瞄向 " + yaw.toFixed(3),
        "相机朝向 " + (cameraMode === "fixed" ? 0 : input.aimYaw).toFixed(3),
        "镜头位置 " +
          stage
            .cameraPosition()
            .map((n) => n.toFixed(3))
            .join(" / "),
        "镜头 " + cameraNames[cameraMode],
        "镜头距 " + distance.toFixed(2),
        "锁定 " + (target?.id ?? "—"),
        "最近事件 " + lastEvent,
      ].join("\n");
  }
  reset();
  window.addEventListener("resize", stage.resize);
  stage.loop(() => {
    const now = performance.now();
    if (mode === "play") {
      if (previousTime) bank += Math.min(0.2, (now - previousTime) / 1000);
      previousTime = now;
      while (mode === "play" && bank >= 1 / TICKS_PER_SECOND) {
        bank -= 1 / TICKS_PER_SECOND;
        step();
      }
    }
    render();
  });
}

function yawTo(from: VecXZ, to: VecXZ) {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

function facing(angle: number) {
  const relative = Math.atan2(Math.sin(angle), Math.cos(angle));
  const quadrant = Math.round(relative / (Math.PI / 2));
  if (quadrant === 0) return "前方";
  if (Math.abs(quadrant) === 2) return "后方";
  return quadrant > 0 ? "右侧" : "左侧";
}
try {
  boot();
} catch (error) {
  el("headline").textContent = "场景未启动";
  el("copy").textContent = "请在支持 WebGL 的桌面浏览器打开，并启用图形加速。";
  el("enter").hidden = true;
  console.error(error);
}
