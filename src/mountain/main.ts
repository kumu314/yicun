// 山地模式入口：输入、固定步循环、HUD。
//
// 这一页与驿站模式完全隔离：只 import mountain/* 与共用的美术资产，
// 不碰 contracts/v2、engine/sim、fixtures 与任何回放基线。

import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { createMapAtlas, drawFullMap, drawMinimap } from "./map.ts";
import { createRenderer } from "./render.ts";
import { LAKE, START, heightAt, pathSamples } from "./terrain.ts";
import { createWorld, loadSave, type Camp, type World, type WorldEvent } from "./world.ts";

const STEP = 1 / 60;
const WEAPONS: readonly WeaponId[] = ["sword", "spear", "whip", "bow"];

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

const canvas = el<HTMLCanvasElement>("stage");
const tagLayer = el("tags");
const startScreen = el("start");
const startButton = el<HTMLButtonElement>("start-go");
const continueButton = el<HTMLButtonElement>("start-continue");
const loading = el("loading");
const deathScreen = el("death");
const toastEl = el("toast");
const banner = el("banner");
const bannerTitle = el("banner-title");
const bannerCopy = el("banner-copy");
const hpBar = el<HTMLMeterElement>("hp-bar");
const hpText = el("hp-text");
const staminaBar = el<HTMLMeterElement>("stamina-bar");
const weaponRow = el("weapons");
const altitudeEl = el("altitude");
const regionEl = el("region");
const clearedEl = el("cleared");
const saveDot = el("save-dot");
const touch = el("touch");
const minimapWrap = el<HTMLButtonElement>("minimap-wrap");
const minimapCanvas = el<HTMLCanvasElement>("minimap");
const mapOverlay = el("map-overlay");
const mapCanvas = el<HTMLCanvasElement>("map-canvas");
const mapClose = el<HTMLButtonElement>("map-close");

const isTouch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;

const saved = loadSave();
continueButton.hidden = !saved;

let world: World;
let renderer: Awaited<ReturnType<typeof createRenderer>> | null = null;
let running = false;
let last = 0;
let acc = 0;

let yaw = 0;
// 开放世界要看得见山：俯角 0.31 会把地平线顶出画面，只剩一片树冠。
let pitch = 0.12;
let distance = 7.2;

const keys = new Set<string>();
let attackHeld = false;
let guardHeld = false;
let climbHeld = false;
let sprintHeld = false;
let jumpQueued = false;
let pendingWeapon: WeaponId | null = null;
let toastTimer = 0;
let bannerTimer = 0;
let saveFlash = 0;
let mapAtlas: HTMLCanvasElement | null = null;
let mapOpen = false;
let miniClock = 0;

function toggleMap(open = !mapOpen) {
  if (!running || open === mapOpen) return;
  mapOpen = open;
  mapOverlay.classList.toggle("show", mapOpen);
  mapOverlay.setAttribute("aria-hidden", String(!mapOpen));
  if (mapOpen) {
    // 看地图时别让角色继续走：清掉按住的方向和出手状态，并放开指针锁。
    keys.clear();
    attackHeld = false;
    guardHeld = false;
    climbHeld = false;
    sprintHeld = false;
    dragging = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    if (mapAtlas) drawFullMap(mapCanvas, mapAtlas, world);
  } else if (mapAtlas) {
    drawMinimap(minimapCanvas, mapAtlas, world);
  }
}

minimapWrap.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleMap(true);
});
mapClose.addEventListener("click", () => toggleMap(false));
mapOverlay.addEventListener("click", (event) => {
  if (event.target === mapOverlay) toggleMap(false);
});

// —— 键盘 ——
addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (["w", "a", "s", "d", " ", "shift", "c", "1", "2", "3", "4", "f", "r", "m"].includes(key)) {
    event.preventDefault();
  }
  if (mapOpen) {
    if ((key === "m" || key === "escape") && !event.repeat) toggleMap(false);
    return;
  }
  if (key === "m") {
    if (!event.repeat) toggleMap(true);
    return;
  }
  keys.add(key);
  if (key === " ") jumpQueued = true;
  if (key === "shift") sprintHeld = true;
  if (key === "c") climbHeld = true;
  if (key === "1") pendingWeapon = "sword";
  if (key === "2") pendingWeapon = "spear";
  if (key === "3") pendingWeapon = "whip";
  if (key === "4") pendingWeapon = "bow";
  if (key === "f") manualSave();
});

addEventListener("keyup", (event) => {
  const key = event.key.toLowerCase();
  keys.delete(key);
  if (key === "shift") sprintHeld = false;
  if (key === "c") climbHeld = false;
});

addEventListener("blur", () => {
  keys.clear();
  attackHeld = false;
  guardHeld = false;
  climbHeld = false;
  sprintHeld = false;
});

// —— 鼠标：指针锁定后转镜头，左键攻击、右键格挡 ——
let dragging = false;
let dragX = 0;
let dragY = 0;

// 指针锁可能被浏览器拒绝（无手势、文档未激活、刚按过 Esc），拒了也不要冒成页面报错。
function lockPointer() {
  if (isTouch || document.pointerLockElement === canvas) return;
  try {
    const pending = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    /* 老浏览器同步抛错，忽略 */
  }
}

canvas.addEventListener("click", lockPointer);

canvas.addEventListener("contextmenu", (event) => event.preventDefault());

canvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "touch") return;
  if (event.button === 0) attackHeld = true;
  if (event.button === 2) {
    guardHeld = true;
    if (document.pointerLockElement !== canvas) {
      dragging = true;
      dragX = event.clientX;
      dragY = event.clientY;
    }
  }
});

addEventListener("pointerup", (event) => {
  if (event.button === 0) attackHeld = false;
  if (event.button === 2) {
    guardHeld = false;
    dragging = false;
  }
});

addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch") return;
  const locked = document.pointerLockElement === canvas;
  if (locked) {
    yaw -= event.movementX * 0.0024;
    pitch = clamp(pitch + event.movementY * 0.0022, 0.05, 1.12);
  } else if (dragging) {
    yaw -= (event.clientX - dragX) * 0.005;
    pitch = clamp(pitch + (event.clientY - dragY) * 0.004, 0.05, 1.12);
    dragX = event.clientX;
    dragY = event.clientY;
  }
});

canvas.addEventListener("wheel", (event) => {
  distance = clamp(distance + event.deltaY * 0.01, 3.2, 12);
  event.preventDefault();
}, { passive: false });

// —— 触屏：左摇杆走，右侧拖动看，右下按钮打/跳/守/攀 ——
const stick = el("stick");
const knob = el("knob");
let stickPointer: number | null = null;
let stickX = 0;
let stickY = 0;

stick.addEventListener("pointerdown", (event) => {
  stickPointer = event.pointerId;
  stick.setPointerCapture(event.pointerId);
  const rect = stick.getBoundingClientRect();
  stickX = event.clientX - (rect.left + rect.width / 2);
  stickY = event.clientY - (rect.top + rect.height / 2);
  event.stopPropagation();
  event.preventDefault();
});
stick.addEventListener("pointermove", (event) => {
  if (stickPointer !== event.pointerId) return;
  const rect = stick.getBoundingClientRect();
  let dx = event.clientX - (rect.left + rect.width / 2);
  let dy = event.clientY - (rect.top + rect.height / 2);
  const len = Math.hypot(dx, dy);
  const max = rect.width * 0.42;
  if (len > max) {
    dx = (dx / len) * max;
    dy = (dy / len) * max;
  }
  stickX = dx / max;
  stickY = dy / max;
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  event.stopPropagation();
  event.preventDefault();
});
const endStick = (event: PointerEvent) => {
  if (stickPointer !== event.pointerId) return;
  stickPointer = null;
  stickX = 0;
  stickY = 0;
  knob.style.transform = "translate(0, 0)";
};
stick.addEventListener("pointerup", endStick);
stick.addEventListener("pointercancel", endStick);

let lookPointer: number | null = null;
let lookX = 0;
let lookY = 0;
canvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch") return;
  lookPointer = event.pointerId;
  lookX = event.clientX;
  lookY = event.clientY;
});
canvas.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "touch" || lookPointer !== event.pointerId) return;
  yaw -= (event.clientX - lookX) * 0.006;
  pitch = clamp(pitch + (event.clientY - lookY) * 0.004, 0.05, 1.12);
  lookX = event.clientX;
  lookY = event.clientY;
});
canvas.addEventListener("pointerup", (event) => {
  if (lookPointer === event.pointerId) lookPointer = null;
});
canvas.addEventListener("pointercancel", () => { lookPointer = null; });

function bindHold(id: string, down: () => void, up: () => void) {
  const button = el(id);
  button.addEventListener("pointerdown", (event) => {
    button.setPointerCapture(event.pointerId);
    down();
    event.stopPropagation();
    event.preventDefault();
  });
  const release = () => up();
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("pointerleave", release);
}

bindHold("touch-attack", () => { attackHeld = true; }, () => { attackHeld = false; });
bindHold("touch-guard", () => { guardHeld = true; }, () => { guardHeld = false; });
bindHold("touch-climb", () => { climbHeld = true; }, () => { climbHeld = false; });
el("touch-jump").addEventListener("pointerdown", (event) => {
  jumpQueued = true;
  event.stopPropagation();
  event.preventDefault();
});
el("touch-weapon").addEventListener("pointerdown", (event) => {
  const index = WEAPONS.indexOf(world.weapon);
  pendingWeapon = WEAPONS[(index + 1) % WEAPONS.length];
  event.stopPropagation();
  event.preventDefault();
});

// —— 镜头手柄 ——
const pad = new AbortController();
if (navigator.getGamepads) {
  const poll = () => {
    const gamepad = navigator.getGamepads?.()[0];
    if (gamepad) {
      const lx = gamepad.axes[0] ?? 0;
      const ly = gamepad.axes[1] ?? 0;
      if (Math.hypot(lx, ly) > 0.15) {
        yaw -= lx * 0.045;
        pitch = clamp(pitch + ly * 0.03, 0.05, 1.12);
      }
    }
    requestAnimationFrame(poll);
  };
  void pad;
  requestAnimationFrame(poll);
}

// —— HUD ——
function weaponSlots() {
  weaponRow.innerHTML = WEAPONS.map((weapon, index) => {
    const names = { sword: "剑", spear: "枪", whip: "鞭", bow: "弓" };
    return `<button class="slot" data-weapon="${weapon}" aria-pressed="false"><kbd>${index + 1}</kbd>${names[weapon]}</button>`;
  }).join("");
  for (const button of Array.from(weaponRow.querySelectorAll<HTMLButtonElement>(".slot"))) {
    button.addEventListener("click", () => {
      pendingWeapon = button.dataset.weapon as WeaponId;
    });
  }
}

function syncWeaponSlots() {
  for (const button of Array.from(weaponRow.querySelectorAll<HTMLButtonElement>(".slot"))) {
    button.setAttribute("aria-pressed", String(button.dataset.weapon === world.weapon));
  }
}

function showToast(text: string, seconds = 3) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  toastTimer = seconds;
}

function showBanner(camp: Camp, kind: "engaged" | "cleared") {
  bannerTitle.textContent = kind === "engaged" ? camp.name : `${camp.name} · 已清剿`;
  bannerCopy.textContent = kind === "engaged" ? camp.story : "就地存档，回身可继续上山。";
  banner.classList.add("show");
  banner.classList.remove("cleared");
  if (kind === "cleared") banner.classList.add("cleared");
  bannerTimer = kind === "engaged" ? 3.6 : 2.8;
}

function regionName(x: number, z: number) {
  if (z > 130) return "山脚";
  if (z > 60) return "松林";
  if (z > 0) return "溪谷";
  if (z > -60) return "断崖";
  if (z > -120) return "寨门";
  return "山顶";
}

function manualSave() {
  if (!world) return;
  if (world.save()) {
    saveFlash = 1.2;
    showToast("已存档", 1.6);
  } else {
    showToast("现在无法存档（倒下或浏览器禁用存储）", 2.4);
  }
}

function handle(events: readonly WorldEvent[]) {
  for (const event of events) {
    if (event.kind === "camp") showBanner(event.camp, event.state);
    if (event.kind === "message") showToast(event.text);
    if (event.kind === "saved") saveFlash = 1.2;
    if (event.kind === "weapon") syncWeaponSlots();
    if (event.kind === "died") deathScreen.classList.add("show");
    if (event.kind === "respawn") {
      deathScreen.classList.remove("show");
      showToast("回到最近的检查点", 2.4);
    }
  }
}

let hudClock = 0;
function updateHud(dt: number) {
  hudClock += dt;
  const player = world.player;
  hpBar.value = Math.max(0, player.hp);
  hpText.textContent = `${Math.max(0, Math.round(player.hp))}`;
  staminaBar.value = player.body.stamina;
  altitudeEl.textContent = `${Math.round(player.body.y)} m`;
  regionEl.textContent = regionName(player.body.x, player.body.z);
  clearedEl.textContent = `${world.camps.filter((c) => c.cleared).length} / ${world.camps.length}`;
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toastEl.classList.remove("show");
  }
  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0) banner.classList.remove("show");
  }
  if (saveFlash > 0) {
    saveFlash -= dt;
    saveDot.classList.toggle("on", saveFlash > 0);
  }
  if (world.player.body.swimming) regionEl.textContent = "湖中";
  miniClock += dt;
  if (miniClock >= 0.05 && mapAtlas) {
    miniClock = 0;
    drawMinimap(minimapCanvas, mapAtlas, world);
  }
}

// —— 主循环 ——
let hudCached = 0;
function frame(now: number) {
  if (!running || !renderer) return;
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (mapOpen) {
    // 地图打开时整座山暂停：不推进世界步，镜头与画面原地定住。
    acc = 0;
    renderer.render(world, { yaw, pitch, distance, moving: false }, 0);
    requestAnimationFrame(frame);
    return;
  }
  acc += dt;
  let steps = 0;
  while (acc >= STEP && steps < 5) {
    const forward = (keys.has("w") ? 1 : 0) - (keys.has("s") ? 1 : 0) - stickY;
    const right = (keys.has("d") ? 1 : 0) - (keys.has("a") ? 1 : 0) + stickX;
    const control = {
      forward: clamp(forward, -1, 1),
      right: clamp(right, -1, 1),
      sprint: sprintHeld || Math.hypot(stickX, stickY) > 0.86,
      jump: jumpQueued,
      climb: climbHeld,
      attack: attackHeld,
      guard: guardHeld,
      aimYaw: yaw,
      weapon: pendingWeapon,
    };
    const events = world.update(STEP, control);
    handle(events);
    jumpQueued = false;
    pendingWeapon = null;
    acc -= STEP;
    steps++;
  }
  if (acc > STEP * 5) acc = 0;

  renderer.render(world, { yaw, pitch, distance, moving: true }, dt);
  updateHud(dt);
  requestAnimationFrame(frame);
}

async function boot() {
  world = createWorld(saved);
  weaponSlots();
  syncWeaponSlots();
  loading.textContent = "正在生成山体…";

  try {
    renderer = await createRenderer(canvas, tagLayer);
  } catch (error) {
    loading.textContent = "渲染器启动失败：" + (error as Error).message;
    throw error;
  }
  loading.hidden = true;
  mapAtlas = createMapAtlas();
  drawMinimap(minimapCanvas, mapAtlas, world);
  startButton.disabled = false;
  startButton.textContent = saved ? "继续上山" : "上山";
  if (saved) continueButton.textContent = "继续上次";
  continueButton.hidden = !saved;
  startScreen.classList.add("ready");
  addEventListener("resize", () => renderer?.resize());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && running) world.save();
  });
  addEventListener("beforeunload", () => {
    if (running) world.save();
  });
}

function begin(fresh: boolean) {
  if (fresh) {
    world.reset();
    syncWeaponSlots();
  }
  startScreen.classList.add("hidden");
  if (isTouch) touch.classList.add("show");
  running = true;
  last = performance.now();
  requestAnimationFrame(frame);
  yaw = world.player.yaw;
  showToast(isTouch ? "左摇杆行走 · 右下出手 · 守字挡" : "WASD 行走 · 空格跳 · 左键攻击 · 右键格挡", 4.5);
  lockPointer();
}

startButton.addEventListener("click", () => begin(false));
continueButton.addEventListener("click", () => begin(false));

// 自动化验收钩子：只读暴露世界与渲染器，页面本身不依赖它。
Object.assign(window, {
  __mountain: {
    get world() { return world; },
    get renderer() { return renderer; },
    get running() { return running; },
    /** 只读镜头朝向：验收脚本据此把镜头对准目标（真人用鼠标转）。 */
    get view() { return { yaw, pitch, distance }; },
    /** 验收脚本用：把镜头朝向某个世界坐标；真人用鼠标，等价于转动视角。 */
    aimAt(x: number, z: number) {
      const b = world.player.body;
      yaw = Math.atan2(x - b.x, z - b.z);
    },
    /** 验收脚本用：上山路采样点。卡在崖下时按它绕回能走的地方，和真人找路一致。 */
    get path() { return pathSamples; },
    /** 验收脚本用：全图开关与当前是否打开。 */
    get mapOpen() { return mapOpen; },
    toggleMap(open?: boolean) { toggleMap(open); },
  },
});

document.addEventListener("keydown", (event) => {
  if (!running && event.key === "Enter") begin(false);
});

void boot();
