// 山地模式入口：输入、固定步循环、HUD。
//
// 这一页与驿站模式完全隔离：只 import mountain/* 与共用的美术资产，
// 不碰 contracts/v2、engine/sim、fixtures 与任何回放基线。

import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { createMapAtlas, drawFullMap, drawMinimap } from "./map.ts";
import { createAudio } from "./audio.ts";
import { createRenderer } from "./render.ts";
import { LAKE, START, heightAt, pathSamples, slopeAt } from "./terrain.ts";
import { createWorld, loadSave, type Camp, type World, type WorldEvent } from "./world.ts";
import { ENDINGS, OPENING } from "./story.ts";
import { HEAVY_HOLD, PARRY_WINDOW_DESKTOP, PARRY_WINDOW_TOUCH, SLOPE_START } from "./combat.ts";
import { mark } from "./perf.ts";
import { CHOICE_LABEL, TIER_LABEL, readQualityChoice, writeQualityChoice, type QualityChoice } from "./quality.ts";
import { flags, setFlag, type FeatureName } from "./features.ts";
import { DEATH_LESSONS, type DeathLessonId } from "./lessons.ts";
import { musicStateFor } from "./music.ts";
import { RELIC_KIND_LABEL, SECRETS, SHRINE_STAT_LABEL, SHRINE_UPGRADE, secretY, type RelicKind, type ShrineStat } from "./secrets.ts";
import { battleHudSummary, battleSnapshot, createBattle, stepBattle, type BattleState } from "./battlefield.ts";

const STEP = 1 / 60;
const WEAPONS: readonly WeaponId[] = ["sword", "spear", "whip", "bow"];

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

const canvas = el<HTMLCanvasElement>("stage");
const tagLayer = el("tags");
const inkLayer = el<HTMLDivElement>("ink");
const startScreen = el("start");
const startButton = el<HTMLButtonElement>("start-go");
const continueButton = el<HTMLButtonElement>("start-continue");
const loading = el("loading");
const deathScreen = el("death");
const endingScreen = el("ending");
const endingTitle = el("ending-title");
const endingCopy = el("ending-copy");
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
const qualityOpts = el("quality-opts");
const qualityNote = el("quality-note");
const soundToggle = el<HTMLButtonElement>("sound-toggle");
const shakeToggle = el<HTMLButtonElement>("shake-toggle");
const easyToggle = el<HTMLButtonElement>("easy-toggle");
const lessonsToggle = el<HTMLButtonElement>("lessons-toggle");
const deathLessonEl = el("death-lesson");
const afterthoughtEl = el("afterthought");
const quiverRow = el("quiver-row");
const quiverBar = el<HTMLMeterElement>("quiver-bar");
const quiverText = el("quiver-text");
const lockHint = el("lock-hint");
const warHud = el<HTMLDivElement>("war-hud");
function syncLockHint() {
  if (!lockHint) return;
  const locked = document.pointerLockElement === canvas;
  const show = !!world && running && !isTouch && !mapOpen && !endingOpen && !locked;
  if (show === !lockHint.hidden) return;
  lockHint.hidden = !show;
}
const relicCard = el("relic-card");
const relicOverline = el("relic-overline");
const relicTitle = el("relic-title");
const relicLines = el("relic-lines");
const shrinePanel = el("shrine-panel");
const shrineName = el("shrine-name");
const shrineButtons = Array.from(shrinePanel.querySelectorAll<HTMLButtonElement>("button[data-stat]"));
const audio = createAudio();
const SHAKE_KEY = "yicun.mountain.shake";
const EASY_KEY = "yicun.mountain.easy";
const LESSONS_KEY = "yicun.mountain.lessons";
let shakeEnabled = (() => { try { return localStorage.getItem(SHAKE_KEY) !== "0"; } catch { return true; } })();
let easyEnabled = (() => { try { return localStorage.getItem(EASY_KEY) === "1"; } catch { return false; } })();
// learning：死亡余韵复盘偏好（默认开；只影响显示，不写存档）。记忆内重复计数，不记死亡次数。
let lessonsEnabled = (() => { try { return localStorage.getItem(LESSONS_KEY) !== "0"; } catch { return true; } })();
let currentDeathLesson: DeathLessonId | null = null;
let lastAfterthoughtId: DeathLessonId | null = null;
let afterthoughtRepeat = 0;
let afterthoughtShowTimer: number | null = null;
let afterthoughtHideTimer: number | null = null;
let pendingAfterthought: string | null = null;
const AFTERTHOUGHT_DELAY_MS = 2600;
const AFTERTHOUGHT_SHOW_MS = 5500;

function syncSoundUi() {
  soundToggle.textContent = audio.muted ? "声音：关" : "声音：开";
  soundToggle.setAttribute("aria-pressed", String(!audio.muted));
}
syncSoundUi();
soundToggle.addEventListener("click", () => {
  audio.setMuted(!audio.muted);
  syncSoundUi();
  audio.resume();
});
// 浏览器要求用户手势后才能出声：第一次点击/按键时恢复 AudioContext。
addEventListener("pointerdown", () => audio.resume(), { once: true });
addEventListener("keydown", () => audio.resume(), { once: true });
function syncShakeUi() {
  shakeToggle.textContent = shakeEnabled ? "镜头震动：开" : "镜头震动：关";
  shakeToggle.setAttribute("aria-pressed", String(shakeEnabled));
  renderer?.setShakeEnabled(shakeEnabled);
}
shakeToggle.addEventListener("click", () => {
  shakeEnabled = !shakeEnabled;
  try { localStorage.setItem(SHAKE_KEY, shakeEnabled ? "1" : "0"); } catch {}
  syncShakeUi();
});

const isTouch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;

const saved = loadSave();
continueButton.hidden = !saved;

let world: World;
let renderer: Awaited<ReturnType<typeof createRenderer>> | null = null;
syncShakeUi();
function applyEasy() {
  easyToggle.textContent = easyEnabled ? "轻松模式：开" : "轻松模式：关";
  easyToggle.setAttribute("aria-pressed", String(easyEnabled));
  if (!world) return;
  world.setEasy(easyEnabled);
  world.player.parryWindow = isTouch
    ? (easyEnabled ? 0.28 : PARRY_WINDOW_TOUCH)
    : (easyEnabled ? 0.22 : PARRY_WINDOW_DESKTOP);
}
easyToggle.addEventListener("click", () => {
  easyEnabled = !easyEnabled;
  try { localStorage.setItem(EASY_KEY, easyEnabled ? "1" : "0"); } catch {}
  applyEasy();
});

const warToggle = el<HTMLButtonElement>("war-toggle");
function syncWarUi() {
  warToggle.textContent = flags.war ? "战争模式：开" : "战争模式：关";
  warToggle.setAttribute("aria-pressed", String(flags.war));
}
warToggle.addEventListener("click", () => {
  const next = !flags.war;
  flags.war = next;
  if (world) world.setWarEnabled(next);
  syncWarUi();
});
syncWarUi();

const assaultToggle = el<HTMLButtonElement>("assault-toggle");
function syncAssaultUi() {
  assaultToggle.textContent = flags.assault ? "攻坚模式：开" : "攻坚模式：关";
  assaultToggle.setAttribute("aria-pressed", String(flags.assault));
}
assaultToggle.addEventListener("click", () => {
  const next = !flags.assault;
  flags.assault = next;
  if (world) world.setAssaultEnabled(next);
  syncAssaultUi();
});
syncAssaultUi();

// 会战沙盘（独立模式）：数据层在 battlefield.ts，渲染层由 renderer.syncBattle 按需建/拆。
const battleToggle = el<HTMLButtonElement>("battle-toggle");
function syncBattleUi() {
  battleToggle.textContent = flags.battle ? "会战模式：开" : "会战模式：关";
  battleToggle.setAttribute("aria-pressed", String(flags.battle));
}
let battleState: BattleState = createBattle();
// 地图叠加层用：会战开启时把战场单位/队伍状态交给小地图与全图绘制。
const battleMap = () => (flags.battle ? battleState : undefined);
let battleActive = false;
battleToggle.addEventListener("click", () => {
  flags.battle = !flags.battle;
  syncBattleUi();
});
syncBattleUi();

function syncLessonsUi() {
  lessonsToggle.hidden = !flags.learning;
  lessonsToggle.textContent = lessonsEnabled ? "复盘提示：开" : "复盘提示：关";
  lessonsToggle.setAttribute("aria-pressed", String(lessonsEnabled));
}
function clearAfterthought(clearPending = true) {
  if (afterthoughtShowTimer !== null) { clearTimeout(afterthoughtShowTimer); afterthoughtShowTimer = null; }
  if (afterthoughtHideTimer !== null) { clearTimeout(afterthoughtHideTimer); afterthoughtHideTimer = null; }
  afterthoughtEl.classList.remove("show");
  afterthoughtEl.textContent = "";
  if (clearPending) pendingAfterthought = null;
}
function clearDeathLessonText() {
  deathLessonEl.textContent = "";
}
function scheduleAfterthought(id: DeathLessonId) {
  const copy = DEATH_LESSONS[id];
  if (!copy || !lessonsEnabled || !flags.learning) return;
  if (id === lastAfterthoughtId) afterthoughtRepeat++;
  else { lastAfterthoughtId = id; afterthoughtRepeat = 1; }
  // 同句连续第 1、2 次显示完整余韵；第 3 次起只在死亡页留短句，不唠叨。
  if (afterthoughtRepeat > 2) return;
  pendingAfterthought = copy.text;
  clearAfterthought(false);
  pendingAfterthought = copy.text;
  afterthoughtShowTimer = window.setTimeout(() => {
    afterthoughtShowTimer = null;
    if (!lessonsEnabled || !flags.learning || !pendingAfterthought) return;
    afterthoughtEl.textContent = pendingAfterthought;
    afterthoughtEl.classList.add("show");
    afterthoughtHideTimer = window.setTimeout(() => {
      afterthoughtHideTimer = null;
      afterthoughtEl.classList.remove("show");
      afterthoughtEl.textContent = "";
    }, AFTERTHOUGHT_SHOW_MS);
  }, AFTERTHOUGHT_DELAY_MS);
}
lessonsToggle.addEventListener("click", () => {
  lessonsEnabled = !lessonsEnabled;
  try { localStorage.setItem(LESSONS_KEY, lessonsEnabled ? "1" : "0"); } catch {}
  syncLessonsUi();
  if (!lessonsEnabled) {
    clearAfterthought(true);
    clearDeathLessonText();
  }
});
let running = false;
let last = 0;
let acc = 0;

// —— 画质：选择在启动时生效，开始页手动换档就地重建渲染器 ——
let choice: QualityChoice = readQualityChoice();
let bootDone = false;
let building = false;
let buildSeq = 0;

function updateQualityNote() {
  if (!renderer) {
    qualityNote.textContent = "正在识别显卡…";
    return;
  }
  const q = renderer.quality;
  const tail = `显卡：${q.rendererName}`;
  if (choice !== "auto") qualityNote.textContent = `已锁定「${TIER_LABEL[q.tier]}」 · ${tail}`;
  else if (q.tier === q.deviceTier) qualityNote.textContent = `按设备选「${TIER_LABEL[q.tier]}」 · ${tail}`;
  else qualityNote.textContent = `帧率偏低，已降到「${TIER_LABEL[q.tier]}」 · ${tail}`;
}

function syncQualityUi() {
  for (const btn of Array.from(qualityOpts.querySelectorAll<HTMLButtonElement>("button[data-quality]"))) {
    btn.setAttribute("aria-pressed", String(btn.dataset.quality === choice));
    btn.disabled = building;
  }
  startButton.disabled = building || !bootDone;
  continueButton.disabled = building || !bootDone;
  updateQualityNote();
}

async function mountRenderer(loadingText: string): Promise<void> {
  // 释放旧场景/引擎后按当前 choice 新建；重建只发生在开始页（尚未进入世界循环）。
  building = true;
  syncQualityUi();
  if (loading.hidden) {
    loading.hidden = false;
    loading.textContent = loadingText;
  }
  const seq = ++buildSeq;
  const old = renderer;
  renderer = null;
  if (old) {
    try {
      old.scene.dispose();
      old.engine.dispose();
    } catch {
      /* 旧引擎释放异常不阻断重建 */
    }
  }
  try {
    mark("renderer-start");
    const built = await createRenderer(canvas, tagLayer, choice);
    if (seq !== buildSeq) {
      built.scene.dispose();
      built.engine.dispose();
      return;
    }
    renderer = built;
    built.setWeatherEnabled(flags.weather);
    syncShakeUi();
    mark(bootDone ? "renderer-rebuilt" : "renderer-done");
  } catch (error) {
    building = false;
    loading.hidden = false;
    loading.textContent = "渲染器启动失败：" + (error as Error).message;
    syncQualityUi();
    throw error;
  }
  building = false;
  syncQualityUi();
}

async function switchQuality(next: QualityChoice): Promise<boolean> {
  if (building || running) return false;
  const changed = next !== choice;
  choice = next;
  writeQualityChoice(choice);
  if (!changed && renderer) {
    syncQualityUi();
    return true;
  }
  if (!bootDone) {
    syncQualityUi();
    return false;
  }
  try {
    await mountRenderer(`正在切换到「${next === "auto" ? "自动" : CHOICE_LABEL[next]}」画质…`);
    loading.hidden = true;
    updateQualityNote();
    return true;
  } catch {
    return false;
  }
}

qualityOpts.addEventListener("click", (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-quality]");
  if (!btn || btn.disabled) return;
  void switchQuality(btn.dataset.quality as QualityChoice);
});

// —— 自动档看帧率只降不升：连续 2.5 s 均值高于 ~42 fps 的预算就降一档 ——
const autoQ = { warm: 2.2, last: 0, frames: [] as number[] };
function watchAutoQuality(now: number) {
  if (choice !== "auto" || !renderer || mapOpen) {
    autoQ.frames.length = 0;
    autoQ.last = now;
    return;
  }
  const raw = now - autoQ.last;
  autoQ.last = now;
  if (raw <= 0 || raw > 1000) return;
  if (autoQ.warm > 0) {
    autoQ.warm -= raw / 1000;
    autoQ.frames.length = 0;
    return;
  }
  autoQ.frames.push(raw);
  let total = 0;
  for (const d of autoQ.frames) total += d;
  if (total < 2500) return;
  const n = autoQ.frames.length;
  const mean = total / n;
  let slow = 0;
  for (const d of autoQ.frames) if (d > 24.5) slow++;
  autoQ.frames.length = 0;
  if (mean <= 23.5 && slow / n <= 0.3) return;
  const q = renderer.quality;
  const lower = q.tier === "high" ? "mid" : q.tier === "mid" ? "low" : null;
  if (!lower) return;
  q.applyTier(lower);
  autoQ.warm = 1.5;
  updateQualityNote();
  showToast(`帧率偏低，已自动降到「${TIER_LABEL[lower]}」画质`, 3.2);
}

let yaw = 0;
// 开放世界要看得见山：俯角 0.31 会把地平线顶出画面，只剩一片树冠。
let pitch = 0.12;
let distance = 7.2;

const keys = new Set<string>();
let attackHeld = false;
let attackHeldSince = 0;
let heavyHeld = false;
let guardHeld = false;
let guardPressedAt = -1;
let climbHeld = false;
let sprintHeld = false;
let jumpQueued = false;
let rollQueued = false;
let lastTapKey = "";
let lastTapAt = -1;
let pendingWeapon: WeaponId | null = null;
let toastTimer = 0;
let bannerTimer = 0;
let relicTimer = 0;
let shrinePendingId: string | null = null;
let saveFlash = 0;
let trainingHintShown = (() => { try { return localStorage.getItem("yicun.mountain.trainingHint") === "1"; } catch { return false; } })();

// v2 完整版：四件兵器各有一手不可替代的活——首次在平静时刻持某兵器时提示一次（新文案，不改旧提示）。
const V2_WEAPON_TIPS: Record<WeaponId, string> = {
  sword: "剑 · 弹反与拨箭：看准来招举守弹反，下一刀反击更重；箭到眼前举守可弹回",
  spear: "枪 · 破盾与拒马：长按重刺破盾更久、把人推开；坡陡时枪势会偏，平地最稳",
  whip: "鞭 · 缴械：长按重扫打落近战兵器；趁敌起手时轻扫也能抽落，首领不吃缴械",
  bow: "弓 · 断招：箭射中正在起手的敌人可打断连斩与红刀；长按可蓄重箭",
};
const v2TipShown = new Set<WeaponId>();
let mapAtlas: HTMLCanvasElement | null = null;
let mapOpen = false;
let endingOpen = false;
let miniClock = 0;

function ensureMapAtlas(): HTMLCanvasElement {
  if (!mapAtlas) {
    mark("map-start");
    mapAtlas = createMapAtlas();
    drawMinimap(minimapCanvas, mapAtlas, world, battleMap());
    mark("map-done");
  }
  return mapAtlas;
}

function toggleMap(open = !mapOpen) {
  if (!running || open === mapOpen) return;
  mapOpen = open;
  mapOverlay.classList.toggle("show", mapOpen);
  mapOverlay.setAttribute("aria-hidden", String(!mapOpen));
  if (mapOpen) {
    // clearAfterthought... 看地图时收起余韵句，不挡图。
    clearAfterthought(true);
    // 看地图时别让角色继续走：清掉按住的方向和出手状态，并放开指针锁。
    keys.clear();
    attackHeld = false;
    heavyHeld = false;
    guardHeld = false;
    guardPressedAt = -1;
    rollQueued = false;
    climbHeld = false;
    sprintHeld = false;
    dragging = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    drawFullMap(mapCanvas, ensureMapAtlas(), world, battleMap());
  } else if (mapAtlas) {
    drawMinimap(minimapCanvas, mapAtlas, world, battleMap());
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

let inkTimer = 0;
function inkWash() {
  inkLayer.classList.remove("show");
  void inkLayer.offsetWidth;
  inkLayer.classList.add("show");
  if (inkTimer) clearTimeout(inkTimer);
  inkTimer = window.setTimeout(() => inkLayer.classList.remove("show"), 1800);
}

function showEnding() {
  if (endingOpen || world.ending) return;
  endingOpen = true;
  audio.music("victory");
  inkWash();
  keys.clear();
  attackHeld = false;
  guardHeld = false;
  climbHeld = false;
  sprintHeld = false;
  endingTitle.textContent = "把信怎么办？";
  endingCopy.textContent = "六片路引已经拼齐。收信人就在面前。";
  endingScreen.classList.add("show");
  endingScreen.setAttribute("aria-hidden", "false");
  if (document.pointerLockElement === canvas) document.exitPointerLock?.();
}

endingScreen.addEventListener("click", (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-ending]");
  if (!btn) return;
  const ending = btn.dataset.ending as keyof typeof ENDINGS;
  if (!world.setEnding(ending)) return;
  endingOpen = false;
  endingScreen.classList.remove("show");
  endingScreen.setAttribute("aria-hidden", "true");
  const text = ENDINGS[ending].text;
  showToast(text, 9);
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
  if (key === "escape" && relicTimer > 0) hideRelic();
  // 神龛待选时 1/2/3 用来选升级项，不切兵器（升级选完就恢复换兵器）。
  if (running && shrinePendingId && !event.repeat) {
    const stat: ShrineStat | null = key === "1" ? "hp" : key === "2" ? "stamina" : key === "3" ? "quiver" : null;
    if (stat) {
      event.preventDefault();
      chooseShrine(stat);
      return;
    }
  }
  if (key === "m") {
    if (!event.repeat) toggleMap(true);
    return;
  }
  // 攻坚模式 Q：轮换义军阵令（随行→突击→结阵→集火；集火自动锁最近敌兵）。
  if (key === "q" && world && world.assaultEnabled) {
    if (!event.repeat) {
      const orders = ["follow", "charge", "hold", "focus"];
      const next = orders[(orders.indexOf(world.assaultState.order) + 1) % orders.length];
      world.setAssaultOrder(next);
      if (next === "focus") {
        const p = world.player.body;
        let best: { id: string; d: number } | null = null;
        for (const e of world.enemies) {
          if (e.team !== "bandit" || e.dead) continue;
          const d = Math.hypot(e.body.x - p.x, e.body.z - p.z);
          if (!best || d < best.d) best = { id: e.id, d };
        }
        world.focusAssault(best?.id ?? null);
      }
    }
    return;
  }
  keys.add(key);
  if (["w", "a", "s", "d"].includes(key) && !event.repeat) {
    const t = performance.now() / 1000;
    if (lastTapKey === key && t - lastTapAt < 0.28) {
      rollQueued = true;
      lastTapAt = -1;
    } else {
      lastTapKey = key;
      lastTapAt = t;
    }
  }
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

// —— 鼠标：指针锁定后转镜头，左键攻击、右键格挡 ——
let dragging = false;
let dragX = 0;
let dragY = 0;

// 统一清空「按住类」输入：失焦、切页、指针锁丢失、指针取消都走这里。
// 真人验收反馈：鼠标键像「丢在游戏里」、移动鼠标还拖视野——根因就是 pointerup 落在窗口外
// 或指针锁被 Esc 释放后，attackHeld/guardHeld/dragging 没有被复位。
function clearHeldInputs() {
  keys.clear();
  attackHeld = false;
  heavyHeld = false;
  guardHeld = false;
  guardPressedAt = -1;
  rollQueued = false;
  jumpQueued = false;
  climbHeld = false;
  sprintHeld = false;
  dragging = false;
}
addEventListener("blur", clearHeldInputs);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearHeldInputs();
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
  }
});
document.addEventListener("pointerlockchange", () => {
  // 指针锁失去（Esc / 切窗）时浏览器不会再补 pointerup，必须主动复位。
  if (document.pointerLockElement !== canvas) clearHeldInputs();
  syncLockHint();
});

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
// 游戏中在任意位置右键都不弹系统菜单（菜单会吞掉 pointerup，导致按键卡住）。
addEventListener("contextmenu", (event) => {
  if (running) event.preventDefault();
});

canvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "touch") return;
  // 指针捕获：把鼠标移到窗口外再松手也能收到 pointerup，不再把按键状态丢在游戏里。
  try {
    if (event.pointerId !== undefined && canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
  } catch {
    /* 合成事件没有活动指针，忽略 */
  }
  if (event.button === 0) {
    if (!attackHeld) attackHeldSince = performance.now() / 1000;
    attackHeld = true;
  }
  if (event.button === 2) {
    guardHeld = true;
    guardPressedAt = performance.now() / 1000;
    if (document.pointerLockElement !== canvas) {
      dragging = true;
      dragX = event.clientX;
      dragY = event.clientY;
    }
  }
});

addEventListener("pointerup", (event) => {
  if (event.button === 0) {
    attackHeld = false;
    heavyHeld = false;
  }
  if (event.button === 2) {
    guardHeld = false;
    guardPressedAt = -1;
    dragging = false;
  }
});
canvas.addEventListener("pointercancel", clearHeldInputs);
window.addEventListener("pointercancel", clearHeldInputs);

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
let lastStickTapAt = -1;

stick.addEventListener("pointerdown", (event) => {
  stickPointer = event.pointerId;
  stick.setPointerCapture(event.pointerId);
  const rect = stick.getBoundingClientRect();
  stickX = event.clientX - (rect.left + rect.width / 2);
  stickY = event.clientY - (rect.top + rect.height / 2);
  // 不加第六个按钮：0.28 s 内双击摇杆 = 翻滚。
  const t = performance.now() / 1000;
  if (t - lastStickTapAt < 0.28) {
    rollQueued = true;
    lastStickTapAt = -1;
  } else {
    lastStickTapAt = t;
  }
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

bindHold("touch-attack", () => {
  if (!attackHeld) attackHeldSince = performance.now() / 1000;
  attackHeld = true;
}, () => {
  attackHeld = false;
  heavyHeld = false;
});
bindHold("touch-guard", () => {
  guardHeld = true;
  guardPressedAt = performance.now() / 1000;
}, () => {
  guardHeld = false;
  guardPressedAt = -1;
});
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
    // T2：枪槽独立「坡」小标（只在持枪且脚底坡度生效时显示；不与旧 kbd/名称文本混在一起）。
    const slopeMark = weapon === "spear" ? `<s class="slope-mark" hidden>坡</s>` : "";
    return `<button class="slot" data-weapon="${weapon}" aria-pressed="false"><kbd>${index + 1}</kbd>${names[weapon]}${slopeMark}</button>`;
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
  syncSlopeMark();
}

/** T2：只有 slope 开、当前持枪、脚底坡度大于阈值时才点亮枪槽「坡」小标。 */
function syncSlopeMark() {
  const mark = weaponRow.querySelector<HTMLElement>(".slope-mark");
  if (!mark || !world) return;
  const on = world.slopeEnabled && world.weapon === "spear" && slopeAt(world.player.body.x, world.player.body.z) > SLOPE_START;
  if (mark.hidden !== !on) mark.hidden = !on;
}

function showToast(text: string, seconds = 3) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  toastTimer = seconds;
}

function showBanner(camp: Camp, kind: "engaged" | "cleared") {
  bannerTitle.textContent = kind === "engaged" ? camp.name : `${camp.name} · 已清剿`;
  const story = kind === "engaged" && camp.id === "stockade" && world?.siegeEnabled
    ? "木栅拦住了最后一段路，锣手守在门楼下：破门闩、破锣，或走东侧小路。"
    : camp.story;
  bannerCopy.textContent = kind === "engaged" ? story : "就地存档，回身可继续上山。";
  banner.classList.add("show");
  banner.classList.remove("cleared");
  if (kind === "cleared") banner.classList.add("cleared");
  bannerTimer = kind === "engaged" ? 3.6 : 2.8;
}

// —— WP5：遗物卡（冷青色，与暖色「路引」提示区分）+ 神龛一次性升级面板 ——
function hideRelic() {
  relicCard.classList.remove("show");
  relicCard.setAttribute("aria-hidden", "true");
  relicTimer = 0;
}
relicCard.addEventListener("click", hideRelic);

function showRelic(event: Extract<WorldEvent, { kind: "relic" }>) {
  const kind: RelicKind = event.relicKind;
  relicOverline.textContent = `遗物 · ${RELIC_KIND_LABEL[kind]}`;
  relicTitle.textContent = event.name;
  relicLines.replaceChildren(
    ...event.lines.map((line) => {
      const p = document.createElement("p");
      p.textContent = line;
      return p;
    }),
  );
  relicCard.classList.add("show");
  relicCard.setAttribute("aria-hidden", "false");
  relicTimer = 12;
}

function refreshShrinePanel(preferId?: string) {
  const pending = SECRETS.filter((s) => s.kind === "shrine" && world.shrine[s.id] === 0);
  const cur = pending.find((s) => s.id === preferId) ?? pending.find((s) => s.id === shrinePendingId) ?? pending[0];
  if (!cur) {
    shrinePendingId = null;
    shrinePanel.classList.remove("show");
    shrinePanel.setAttribute("aria-hidden", "true");
    return;
  }
  shrinePendingId = cur.id;
  shrineName.textContent = cur.name;
  for (const btn of shrineButtons) {
    const stat = btn.dataset.stat as ShrineStat;
    const small = btn.querySelector("small");
    if (small) small.textContent = `+${SHRINE_UPGRADE[stat]} 上限`;
  }
  shrinePanel.classList.add("show");
  shrinePanel.setAttribute("aria-hidden", "false");
}

function chooseShrine(stat: ShrineStat) {
  if (!shrinePendingId) return;
  const id = shrinePendingId;
  if (!world.upgradeShrine(id, stat)) return;
  showToast(`神龛已择「${SHRINE_STAT_LABEL[stat]}」：上限 +${SHRINE_UPGRADE[stat]}`, 3.6);
  refreshShrinePanel();
  updateHud(0);
}

shrineButtons.forEach((btn) => {
  btn.addEventListener("click", () => chooseShrine(btn.dataset.stat as ShrineStat));
});

function syncSecretsUi() {
  quiverRow.hidden = !(world && world.secretsEnabled);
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

const eventHistory: WorldEvent[] = [];
function handle(events: readonly WorldEvent[]) {
  audio.handle(events);
  for (const event of events) {
    eventHistory.push(event);
    if (eventHistory.length > 120) eventHistory.shift();
    if (renderer) {
      if (event.kind === "swing") renderer.feedback({ kind: "swing" });
      if (event.kind === "hit") {
        if (event.target === world.player.id) {
          const src = world.enemies.find((e) => e.id === event.fighter);
          renderer.feedback({ kind: "hurt", x: event.x, y: event.y, z: event.z, fromX: src?.body.x, fromZ: src?.body.z });
        } else {
          renderer.feedback({ kind: "hit", x: event.x, y: event.y, z: event.z, damage: event.damage, riposte: !!event.riposte });
        }
      }
      if (event.kind === "arrowHit" && event.target !== world.player.id) {
        renderer.feedback({ kind: "hit", x: world.enemies.find((e) => e.id === event.target)?.body.x ?? 0, y: (world.enemies.find((e) => e.id === event.target)?.body.y ?? 0) + 1.05, z: world.enemies.find((e) => e.id === event.target)?.body.z ?? 0, damage: event.damage, interrupt: !!event.interrupt });
      }
      if (
        event.kind === "block" ||
        event.kind === "shieldBlock" ||
        event.kind === "shieldBreak" ||
        event.kind === "disarm" ||
        event.kind === "parry" ||
        event.kind === "guardBreak" ||
        event.kind === "execute"
      ) {
        renderer.feedback({ kind: event.kind, x: event.x, y: event.y, z: event.z });
      }
      if (event.kind === "kill") renderer.feedback({ kind: "kill" });
      if (event.kind === "camp") {
        if (event.state === "cleared") renderer.feedback({ kind: "campCleared" });
        if (event.state === "engaged" && event.camp.id === "summit") renderer.feedback({ kind: "bossIntro" });
      }
    }
    if (event.kind === "camp") showBanner(event.camp, event.state);
    if (event.kind === "camp" && event.state === "cleared") inkWash();
    if (event.kind === "fragment") showToast(`路引 ${event.title}：${event.text}`, 7);
    if (event.kind === "relic") showRelic(event);
    if (event.kind === "shrine") {
      showToast(event.first ? `神龛 · ${event.name}：已存档，气血已复原` : `神龛 · ${event.name}：气血已复原`, 3.2);
      if (event.pending) refreshShrinePanel(event.id);
    }
    if (event.kind === "gong") {
      if (event.state === "broken") {
        const opened = world.siegeEnabled && event.campId === "stockade";
        showToast(opened ? "铜锣已破：寨门开了，援兵停了" : "铜锣已破：援兵停了，敌人散开", 5);
      } else {
        const copy = world.siegeEnabled
          ? event.campId === "stockade"
            ? "铜锣响了：7 秒内射落铜锣可停援兵，或走侧路"
            : "铜锣响了：射落铜锣可停援兵"
          : "铜锣响了：射锣/杀锣手，或走侧路";
        showToast(copy, 5);
      }
    }
    if (event.kind === "gongChannel") {
      showToast("锣手要敲锣了：射伤/射杀锣手，或射落铜锣", 3.2);
    }
    if (event.kind === "gongDefused") {
      showToast("锣手已倒：铜锣没人敲了（破锣或破门闩开门）", 3.8);
    }
    if (event.kind === "bar") {
      if (event.hp > 0) showToast(`门闩受损（${event.hp}/${event.maxHp}）`, 2);
    }
    if (event.kind === "gate") {
      const copy = event.reason === "bar"
        ? "寨门已开（门闩断了）：山路通了"
        : event.reason === "gong"
          ? "寨门已开（铜锣已破）：山路通了"
          : event.reason === "stealth"
            ? "寨门已开（侧路潜入）：山路通了"
            : "守军清光，寨门已开：山路通了";
      showToast(copy, 5);
    }
    if (event.kind === "reinforce") {
      showToast(event.campId === "stockade" ? "援兵到了：南面来了两个刀匪" : "援兵到了：山道来了两个匪徒", 4);
    }
    if (event.kind === "sidepath") {
      showToast("东侧小路：贴着山岩绕到寨后，不惊动守军就能从里侧开门", 5);
    }
    if (event.kind === "camp" && event.state === "cleared" && event.camp.id === "summit") {
      if (world.fragments.length >= 6) showEnding();
      else showToast(`路引不全：还差 ${6 - world.fragments.length} 片`, 5);
    }
    if (event.kind === "message") showToast(event.text);
    if (event.kind === "saved") saveFlash = 1.2;
    if (event.kind === "weapon") syncWeaponSlots();
    if (event.kind === "deathLesson") {
      currentDeathLesson = event.lessonId;
      if (lessonsEnabled && flags.learning) deathLessonEl.textContent = DEATH_LESSONS[event.lessonId].short;
      else clearDeathLessonText();
    }
    if (event.kind === "died") {
      clearAfterthought(true);
      deathScreen.classList.add("show");
      audio.music("defeat");
    }
    if (event.kind === "respawn") {
      deathScreen.classList.remove("show");
      clearDeathLessonText();
      if (lessonsEnabled && flags.learning && currentDeathLesson) scheduleAfterthought(currentDeathLesson);
      currentDeathLesson = null;
      showToast("回到最近的检查点", 2.4);
    }
  }
}

let hudClock = 0;
function syncMusic() {
  if (!world) return;
  const p = world.player.body;
  const boss = world.enemies.find((e) => e.boss && !e.dead);
  const bossNear = !!boss && Math.hypot(boss.body.x - p.x, boss.body.z - p.z) < 40;
  const foeNear = world.enemies.some((e) => !e.dead && Math.hypot(e.body.x - p.x, e.body.z - p.z) < 22);
  const summit = world.camps.find((c) => c.id === "summit");
  audio.music(musicStateFor({
    running,
    dead: world.player.dead,
    ending: endingOpen || world.ending !== null,
    summitCleared: !!summit?.cleared,
    bossNear,
    foeNear,
  }));
}

function updateHud(dt: number) {
  syncMusic();
  syncLockHint();
  hudClock += dt;
  const player = world.player;
  if (!trainingHintShown && world.training) {
    const d = Math.hypot(player.body.x - world.training.body.x, player.body.z - world.training.body.z);
    if (d < 14) {
      trainingHintShown = true;
      try { localStorage.setItem("yicun.mountain.trainingHint", "1"); } catch {}
      const base = "木人：白招格挡/弹反 · 红招翻滚躲 · 破防别硬挡 · 长按斩重击 · 双击方向/摇杆翻滚 · 1-4 换兵器";
      const extra = flags.enemies ? " · 盾匪：重击/绕后/鞭扫破盾 · 快刀手：弹反/翻滚断连" : "";
      showToast(base + extra, flags.enemies ? 11 : 9);
    }
  }
  const hpMax = player.maxHp;
  if (hpBar.max !== hpMax) {
    hpBar.max = hpMax;
    hpBar.low = hpMax * 0.35;
    hpBar.high = hpMax * 0.7;
    hpBar.optimum = hpMax;
  }
  const staminaMax = player.body.maxStamina ?? 100;
  if (staminaBar.max !== staminaMax) staminaBar.max = staminaMax;
  hpBar.value = Math.max(0, player.hp);
  hpText.textContent = `${Math.max(0, Math.round(player.hp))}`;
  staminaBar.value = player.body.stamina;
  if (world.secretsEnabled) {
    const q = world.quiver;
    if (quiverBar.max !== q.cap) quiverBar.max = q.cap;
    quiverBar.value = q.count;
    quiverText.textContent = `${q.count}`;
  }
  if (relicTimer > 0) {
    relicTimer -= dt;
    if (relicTimer <= 0) hideRelic();
  }
  altitudeEl.textContent = `${Math.round(player.body.y)} m`;
  regionEl.textContent = regionName(player.body.x, player.body.z);
  syncSlopeMark();
  const clearedCount = world.camps.filter((c) => c.cleared).length;
  clearedEl.textContent = `${clearedCount} / ${world.camps.length}`;
  // 战争 / 攻坚模式战况条：敌军存活、士气、已破据点。
  if (warHud) {
    const showWar = world.warEnabled || world.assaultEnabled || flags.battle;
    if (warHud.hidden === showWar) {
      warHud.hidden = !showWar;
      warHud.classList.toggle("show", showWar);
    }
    if (showWar) {
      const alive = world.enemies.filter((e) => !e.dead).length;
      let text = `战争模式 · 敌军 ${alive} · 已破 ${clearedCount}/${world.camps.length}`;
      if (world.assaultEnabled) {
        const st = world.assaultState;
        const morale = st.engaged ? (st.camps[st.engaged]?.morale ?? 100) : 100;
        const orderName: Record<string, string> = { follow: "随行", charge: "突击", hold: "结阵", focus: "集火" };
        const allyAlive = st.allies.filter((a) => a.hp > 0 && a.down === 0).length;
        text = `攻坚模式 · 敌军 ${alive} · 士气 ${morale}% · 义军 ${allyAlive}/${st.allies.length} · 令：${orderName[st.order] ?? st.order} · 已破 ${clearedCount}/${world.camps.length}`;
      }
      if (flags.battle) {
        const b = battleHudSummary(battleState);
        text = `会战 · 我军 ${b.allyAlive} · 敌军 ${b.enemyAlive} · 士气 ${b.allyMorale}% / ${b.enemyMorale}%`;
        if (b.phase === "ended" && b.winner) text += b.winner === "ally" ? " · 我军胜" : " · 敌军胜";
      }
      if (warHud.textContent !== text) warHud.textContent = text;
    }
  }
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toastEl.classList.remove("show");
  }
  // v2 兵器提示：只在完整版、脱战、待机、提示槽空闲时各兵器提示一次。
  if (
    world.fullEnabled && running && !player.dead && !world.engaged
    && player.phase === "idle" && player.rollTimer <= 0 && toastTimer <= 0
    && !v2TipShown.has(player.weapon)
  ) {
    v2TipShown.add(player.weapon);
    showToast(V2_WEAPON_TIPS[player.weapon], 5.5);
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
    drawMinimap(minimapCanvas, mapAtlas, world, battleMap());
  }
}

// —— 主循环 ——
let hudCached = 0;
let firstFrameMarked = false;
let firstFrameRendered = false;
function frame(now: number) {
  if (!running || !renderer) return;
  if (!firstFrameMarked) {
    firstFrameMarked = true;
    mark("frame-first");
  }
  watchAutoQuality(now);
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (mapOpen) {
    // 地图打开时整座山暂停：不推进世界步，也不重画 3D（画面定住的最后一帧保留在
    // canvas 上，覆盖层自带半透明压暗与模糊）。暂停时每帧重画整座山只会在全屏
    // backdrop blur 下面白白多付一遍 WebGL 绘制与合成，帧率反而掉到 40 多。
    acc = 0;
    requestAnimationFrame(frame);
    return;
  }
  if (endingOpen) {
    acc = 0;
    requestAnimationFrame(frame);
    return;
  }
  acc += dt * (renderer?.feedbackStep(dt) ?? 1);
  let steps = 0;
  const nowSec = now / 1000;
  if (attackHeld && !heavyHeld && nowSec - attackHeldSince >= HEAVY_HOLD) heavyHeld = true;
  const guardAge = guardHeld && guardPressedAt >= 0 ? Math.max(0, nowSec - guardPressedAt) : undefined;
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
      heavy: heavyHeld,
      roll: rollQueued,
      guardAge,
      guard: guardHeld,
      aimYaw: yaw,
      weapon: pendingWeapon,
    };
    const events = world.update(STEP, control);
    handle(events);
    jumpQueued = false;
    rollQueued = false;
    pendingWeapon = null;
    acc -= STEP;
    steps++;
  }
  if (acc > STEP * 5) acc = 0;

  // 会战沙盘：只有 battle 开启才推进数据层并创建渲染网格；关闭时拆掉网格（no-op）。
  if (flags.battle) {
    if (!battleActive) {
      battleState = createBattle();
      battleActive = true;
    }
    stepBattle(battleState, dt);
  } else if (battleActive) {
    battleActive = false;
  }
  renderer.syncBattle(flags.battle ? battleState : null, dt);

  renderer.render(world, { yaw, pitch, distance, moving: true }, dt);
  if (firstFrameMarked && !firstFrameRendered) {
    firstFrameRendered = true;
    mark("frame-first-rendered");
  }
  updateHud(dt);
  requestAnimationFrame(frame);
}

async function boot() {
  mark("boot-start");
  // WP8：匾额/标题用的字帖字体先就绪，避免第一帧 plaqueCanvas 用回退字体画死。
  try {
    await Promise.race([
      document.fonts.load('48px "YicunBrush"', "一寸山地聚义寨"),
      new Promise<void>((resolve) => setTimeout(resolve, 1200)),
    ]);
  } catch {
    /* 字体不可用就用系统楷体/宋体回退 */
  }
  world = createWorld(saved);
  world.setSecretsEnabled(flags.secrets);
  world.setEnemiesEnabled(flags.enemies);
  world.setSiegeEnabled(flags.siege);
  world.setTempoEnabled(flags.tempo);
  world.setLearningEnabled(flags.learning);
  world.setSlopeEnabled(flags.slope);
  world.setFullEnabled(flags.full);
  world.setWarEnabled(flags.war);
  world.setAssaultEnabled(flags.assault);
  syncSecretsUi();
  syncLessonsUi();
  applyEasy();
  mark("world-done");
  weaponSlots();
  syncWeaponSlots();
  loading.hidden = false;
  loading.textContent = "正在生成山体…";
  syncQualityUi();
  try {
    await mountRenderer("正在生成山体…");
  } catch (error) {
    throw error;
  }
  loading.hidden = true;
  bootDone = true;
  startButton.textContent = saved ? "继续上山" : "上山";
  if (saved) continueButton.textContent = "继续上次";
  continueButton.hidden = !saved;
  startScreen.classList.add("ready");
  syncQualityUi();
  mark("ready");
  // 山海图（地形底色烘焙）不是开局必需：开始页空闲时再生成，不占冷启动关键路径；
  // 若玩家很快点开始，则由 begin() 的定时器在跑起来后补建（开图时也会按需补建）。
  setTimeout(() => {
    if (!mapAtlas && !running) ensureMapAtlas();
  }, 2500);
  addEventListener("resize", () => renderer?.resize());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      audio.suspend();
      if (running) world.save();
    } else if (running) {
      audio.resume();
    }
  });
  addEventListener("beforeunload", () => {
    if (running) world.save();
  });
}

function begin(fresh: boolean) {
  mark("begin");
  if (fresh) {
    world.reset();
    syncWeaponSlots();
    hideRelic();
    refreshShrinePanel();
    syncSecretsUi();
    clearAfterthought(true);
    clearDeathLessonText();
    currentDeathLesson = null;
    lastAfterthoughtId = null;
    afterthoughtRepeat = 0;
  }
  startScreen.classList.add("hidden");
  if (isTouch) touch.classList.add("show");
  running = true;
  last = performance.now();
  requestAnimationFrame(frame);
  if (!mapAtlas) {
    // 若开始页停留极短（地图烘焙还没轮到），开局后再补，避免挡住最初的移动帧。
    setTimeout(() => {
      if (!mapAtlas) ensureMapAtlas();
    }, 1200);
  }
  // 会战模式：开局把镜头转向南侧平原的战场（我军在前、敌军在后）。
  yaw = flags.battle ? 0 : world.player.yaw;
  if (flags.battle) {
    world.player.yaw = 0;
  }
  const controls = isTouch ? "左摇杆行走 · 右下出手 · 守字挡" : "WASD 行走 · 空格跳 · 左键攻击 · 右键格挡";
  showToast(`${OPENING}  ${controls}`, 6);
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
    /** 输入验收用：按住类输入、指针锁与拖动状态（只读快照）；clear 等价于失焦复位。 */
    input: {
      get state() {
        return {
          attackHeld,
          heavyHeld,
          guardHeld,
          dragging,
          pointerLocked: document.pointerLockElement === canvas,
          keys: [...keys],
          lockHintVisible: !!lockHint && !lockHint.hidden,
        };
      },
      clear: clearHeldInputs,
    },
    /** 画质档位：只读当前状态；手册换档走开始页按钮或 quality.set（未开局时）。 */
    quality: {
      get choice() { return choice; },
      get tier() { return renderer?.quality.tier ?? null; },
      get deviceTier() { return renderer?.quality.deviceTier ?? null; },
      get rendererName() { return renderer?.quality.rendererName ?? ""; },
      get config() { return renderer?.quality.config ?? null; },
      get rebuilding() { return building; },
      set(next: QualityChoice) { return switchQuality(next); },
    },
    /** 验收脚本用：只读音频状态，便于确认真实手势后 AudioContext 已 running。 */
    audio: {
      get state() { return audio.state; },
      get muted() { return audio.muted; },
      get music() { return audio.musicState; },
    },
    /** 验收脚本用：送信主线状态。 */
    story: {
      get fragments() { return world.fragments.slice(); },
      get ending() { return world.ending; },
      get endingOpen() { return endingOpen; },
    },
    /** WP5 验收用：功能开关与隐藏点状态（默认全关，探针/试玩显式打开）。 */
    flags: {
      get all() { return { ...flags }; },
      set(name: FeatureName, on: boolean) {
        setFlag(name, on);
        if (world) {
          world.setSecretsEnabled(flags.secrets);
          world.setEnemiesEnabled(flags.enemies);
          world.setSiegeEnabled(flags.siege);
          world.setTempoEnabled(flags.tempo);
          world.setLearningEnabled(flags.learning);
          world.setSlopeEnabled(flags.slope);
          world.setFullEnabled(flags.full);
          world.setWarEnabled(flags.war);
          world.setAssaultEnabled(flags.assault);
          syncWeaponSlots();
        }
        renderer?.setWeatherEnabled(flags.weather);
        syncBattleUi();
        syncSecretsUi();
        syncLessonsUi();
        if (!flags.learning) {
          clearAfterthought(true);
          clearDeathLessonText();
          currentDeathLesson = null;
        }
      },
    },
    /** WP6 验收用：敌人种类/存活/出手名额与群战导演快照。 */
    enemies: {
      get enabled() { return !!world && world.enemiesEnabled; },
      get roster() {
        if (!world) return [];
        return world.enemies.map((e) => ({
          id: e.id,
          kind: e.kind,
          name: e.name,
          hp: Math.round(e.hp),
          maxHp: e.maxHp,
          dead: e.dead,
          x: e.body.x,
          y: e.body.y,
          z: e.body.z,
          yaw: e.yaw,
          phase: e.phase,
          attackKind: e.attackKind,
          shield: e.shield,
          shieldBroken: e.shieldBroken,
          comboLeft: e.comboLeft,
          weapon: e.weapon,
          cooldown: e.cooldown,
          attackSeq: e.attackSeq,
          slipReady: e.slipReady,
          slipT: e.slipT,
          slipSeq: e.slipSeq,
          slipMoved: e.slipMoved,
          slipExposed: e.slipExposed,
          riposte: e.riposte,
          disarmed: e.disarmed,
        }));
      },
      get director() { return world ? world.director : null; },
    },
    /** v2 战斗重制验收用：开关与只读战斗读数（反击窗、缴械、玩家硬直/断招）。 */
    combat: {
      get enabled() { return !!world && world.fullEnabled; },
      get state() {
        if (!world) return null;
        const p = world.player;
        return {
          playerRiposte: p.riposte,
          playerStagger: p.stagger,
          playerPhase: p.phase,
          playerHeavy: p.heavy,
          playerAttackKind: p.attackKind,
          disarmed: world.enemies.filter((e) => e.disarmed > 0).map((e) => ({ id: e.id, kind: e.kind, disarmed: e.disarmed })),
          directorMax: world.director.maxAttackers,
          directorGap: world.director.gap,
        };
      },
    },
    /** 会战沙盘验收用：只读快照（双军编成/存活/士气/阶段/事件）；未开启时 enabled:false。 */
    get battle() { return battleSnapshot(battleState, flags.battle); },
    /** WP7 验收用：天气开关与只读快照（雾/雪只影响视觉）。 */
    weather: {
      get enabled() { return !!renderer && renderer.weather.enabled; },
      get state() { return renderer ? renderer.weather : null; },
    },
    /** WP3/WP4 验收用：寨门/门闩/锣手/援兵/侧路/逃散只读快照。 */
    siege: {
      get enabled() { return !!world && world.siegeEnabled; },
      get state() { return world ? world.siege : null; },
    },
    /** 只读事件历史（最近 120 条）：探针断言 sidestep/deathLesson 是否发出、默认关是否零发出。 */
    events: {
      get all() { return eventHistory.slice(); },
      clear() { eventHistory.length = 0; },
    },
    /** learning 验收用：复盘开关可见性与当前显示状态（只读）。 */
    lessons: {
      get enabled() { return !!world && world.learningEnabled && lessonsEnabled; },
      get toggleVisible() { return !lessonsToggle.hidden; },
      get shortText() { return deathLessonEl.textContent ?? ""; },
      get afterthoughtText() { return afterthoughtEl.textContent ?? ""; },
      get afterthoughtShown() { return afterthoughtEl.classList.contains("show"); },
    },
    /** WP8 验收用：手动触发一次水墨转场（与清寨/结局走同一个函数）。 */
    fx: {
      ink() { inkWash(); },
    },
    secrets: {
      get enabled() { return !!world && world.secretsEnabled; },
      get list() {
        if (!world) return [];
        return SECRETS.map((s) => ({
          id: s.id,
          kind: s.kind,
          name: s.name,
          x: s.x,
          y: secretY(s),
          z: s.z,
          radius: s.radius,
          clue: s.clue,
          discovered: world.hidden.includes(s.id),
          shrine: world.shrine[s.id] ?? null,
        }));
      },
      get pendingShrine() { return shrinePendingId; },
    },
    /** WP1 验收用：在玩家周围摆一组新道具，仅用于截图/预算核对。 */
    previewProps() {
      if (renderer && world) renderer.previewProps(world);
    },
  },
});

document.addEventListener("keydown", (event) => {
  if (!running && event.key === "Enter") begin(false);
});

void boot();
