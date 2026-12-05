import "./style.css";
import {
  TICKS_PER_SECOND,
  type ActorId,
  type BattleEvent,
  type BattleView,
  type EncounterId,
  type EncounterSetup,
  type InputFrame,
  type VecXZ,
  type WeaponId,
} from "../../contracts/v2/realtime.ts";
import { bindControls } from "../ui/controls";
import { mountTouch } from "../ui/touch";
import { battleSound } from "../ui/battle-sound";
import type { CameraMode } from "../ui/camera";
import { makeStage } from "./scene";
import { backdropOf } from "./backdrops";
import { createCombatEngine } from "../engine/index.ts";
import { gap, yawTo } from "../engine/geometry.ts";
import { weapons } from "../engine/weapons.ts";
import { blocksLine } from "../engine/index.ts";
import { createOpponents } from "../ai/opponents.ts";
import { campaignStages, campaignSetup } from "../engine/campaign.ts";
import { rulesFor, tierOf, type DifficultyId } from "../ai/difficulty.ts";
import { recapBattle } from "../report/recap.ts";
import encounterReplays from "../../fixtures/v2/encounters.json";

// 启动失败时把原因摆到屏幕上，别让它静默白屏（真机调试只能靠这行字）。
function showFatal(title: string, error?: unknown) {
  const probe = document.createElement("canvas");
  const gl = probe.getContext("webgl2") || probe.getContext("webgl");
  const box = document.createElement("pre");
  box.textContent = [
    title,
    "",
    error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? ""),
    (error instanceof Error && error.stack ? error.stack.split("\n").slice(1, 4).join("\n") : ""),
    "",
    `WebGL: ${gl ? "ok" : "none"}`,
    `UA: ${navigator.userAgent}`,
    `viewport: ${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`,
  ].join("\n");
  box.style.cssText =
    "position:fixed;inset:0;z-index:10002;margin:0;padding:16px;background:#12100e;" +
    "color:#ffb4a2;font:12px/1.65 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow:auto";
  document.body.appendChild(box);
}
window.addEventListener("unhandledrejection", (event) => {
  showFatal("启动失败（未捕获的 Promise）", event.reason);
});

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
const encounters = {
  duel: { seed: 1501, name: "驿站单挑", intro: "斜移让开直刺，再换枪回刺。遇到横扫时先拉开距离。" },
  pair: { seed: 1502, name: "刀弓双敌", intro: "刀兵在近处逼位。用门柱挡箭，再绕到弓手一侧。" },
  four: { seed: 1504, name: "四敌试炼", intro: "留意两侧来招。保持退路，逐个解决对手。" },
};
const cameraNames = { rear: "第三人称", first: "第一人称", high: "高位俯视", fixed: "固定全景" };
const dangerLabels = { thrust: "直刺，离开枪路", sweep: "横扫，拉开距离", shot: "箭路，横移或借柱" };
const dangerSides = ["front", "right", "rear", "left"] as const;
const directionLabels = { front: "前方", right: "右侧", rear: "后方", left: "左侧" };
type Replay = Readonly<{ id: string; setup: EncounterSetup; inputs: readonly InputFrame[] }>;
function setText(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value;
}
async function boot() {
  let stage: Awaited<ReturnType<typeof makeStage>>;
  try {
    // ?bg=station|bridge-snow|mountain-road 优先于面板默认，便于分享特定画面。
    stage = await makeStage(canvas, backdropOf(new URLSearchParams(location.search).get("bg")));
  } catch (error) {
    showFatal("引擎启动失败", error);
    throw error;
  }
  // 仅本地量测用（dev server）：把场景句柄挂到 window，生产构建里 import.meta.env.DEV 是常量 false，
  // 这段会被摇掉。scripts/measure-foot-slide.mjs 靠它读运行时的骨骼世界坐标（#71 复核：脚滑证据）。
  if (import.meta.env.DEV) (window as unknown as { __yicunScene?: unknown }).__yicunScene = stage.scene;
  const sound = battleSound();
  const challenge = el<HTMLSelectElement>("challenge");
  const difficulty = el<HTMLSelectElement>("difficulty");
  const backdrop = el<HTMLSelectElement>("backdrop");
  backdrop.value = stage.backdropId;
  backdrop.addEventListener("change", () => stage.setBackdrop(backdropOf(backdrop.value)));
  // 兼容试玩链接与灰盒验收：?d=intro|standard|guarded|origin 覆盖准备面板的默认档。
  // 没有参数时沿用 index.html 的默认（guarded 标准）。切档仍以面板下拉为准。
  const requestedTier = new URLSearchParams(location.search).get("d");
  const tierAllowed = requestedTier && Array.from({ length: difficulty.options.length }, (_, i) =>
    difficulty.options[i].value,
  ).includes(requestedTier);
  if (requestedTier && tierAllowed) difficulty.value = requestedTier;
  const loadout = el("loadout");
  const trace = el("trace");
  const fixedButton = el<HTMLButtonElement>("fixed-view");
  const aimHint = el("aim-hint");
  const gear = Array.from(loadout.querySelectorAll<HTMLInputElement>("input"));
  const enemyCards = new Map<ActorId, HTMLLIElement>();
  const slots = new Map<WeaponId, HTMLSpanElement>();
  const history: BattleEvent[] = [];
  const replayId = new URLSearchParams(location.hash.slice(1)).get("replay");
  const replay = (encounterReplays as readonly Replay[]).find((route) => route.id === replayId);
  let replayCursor = 0;
  // 闯关状态：必须在 readSetup() 首次调用前初始化，否则 readSetup 读到 TDZ 变量。
  // 关号 / 入关时血量快照（失败重试）/ 是否已通关 / 是否处于闯关模式。
  let campaignIndex = 0;
  let campaignHp: number | undefined;
  let campaignCleared = false;
  const inCampaign = () => challenge.value === "campaign";
  function readSetup(): EncounterSetup {
    if (replay) return replay.setup;
    const weapons = gear.filter((box) => box.checked).map((box) => box.value as WeaponId);
    if (inCampaign()) return campaignSetup(campaignIndex, weapons, campaignHp);
    const encounterId = challenge.value as EncounterId;
    return { encounterId, seed: encounters[encounterId].seed, weapons };
  }
  let setup = readSetup();
  let engine = createCombatEngine();
  let state = engine.start(setup);
  let decide = createOpponents();
  let mode: "ready" | "play" | "paused" | "ended" | "trail" = "ready";
  function setMode(next: typeof mode) {
    mode = next;
    // 触控层只在 play 挂载（样式里按 body[data-mode] 显示），准备/暂停/结算界面不能有热区。
    document.body.dataset.mode = next;
  }
  let campaignBooted = false; // 本轮是否已从山脚启程（首段只走一次）
  // 闯关行走：从山脚/当前关走到目标关的过场。目标关在行走开始前已经写进 campaignIndex，
  // 到达后 openStage() 把引擎重开到该关的准备态；首段到达后自动入战。
  function walkToStage(nextIndex: number, fromIndex: number, autoBegin = false) {
    setMode("trail");
    el("panel").hidden = true;
    clear();
    stage.enterTrail();
    const stageName = campaignStages[nextIndex].name;
    setText(el("trail-target"), fromIndex < 0
      ? `从山脚启程 · 前往第 ${nextIndex + 1} 关 · ${stageName}`
      : `前往第 ${nextIndex + 1} 关 · ${stageName}`);
    el("trail").hidden = false;
    stage.trail.beginWalk(fromIndex, nextIndex, () => openStage(autoBegin));
  }
  function openStage(autoBegin = false) {
    stage.leaveTrail();
    el("trail").hidden = true;
    reset();
    if (autoBegin) begin();
  }
  let strikeYaw = 0;
  let strikeWeapon: WeaponId = "sword";
  let lockId: ActorId | null = null;
  let cameraMode: Exclude<CameraMode, "fixed"> = "rear";
  let fixedView = false;
  let groundAim: VecXZ | null = null;
  let bank = 0,
    previousTime = 0,
    until = 0;
  let lastMove = { x: 0, z: 0 };
  let lastEvent = "—",
    message = "";
  function clear() {
    if (groundAim) input.aimAt(manualAim(engine.view(state)));
    groundAim = null;
    touch?.release();
    input.clear();
    bank = 0;
    previousTime = 0;
    lastMove = { x: 0, z: 0 };
  }
  function panel(title: string, copy: string, action: string) {
    el("panel").hidden = false;
    el("preparation").hidden = mode !== "ready" || !!replay;
    el("recap").hidden = mode !== "ended";
    el("headline").textContent = title;
    el("copy").textContent = copy;
    el("enter").textContent = action;
  }
  function reset() {
    clear();
    // 难度档同时决定玩家侧规则与敌人决策；切档等于重开，引擎规则在闭包里不能热改。
    // 回放用的是按简单档录制的固定输入，必须沿用该档，否则与录像错位。
    const tier = tierOf(replay ? "standard" : (difficulty.value as DifficultyId));
    engine = createCombatEngine(rulesFor(tier.id));
    setup = readSetup();
    state = engine.start(setup);
    decide = createOpponents(undefined, tier.id);
    replayCursor = 0;
    history.length = 0;
    delete trace.dataset.events;
    setMode("ready");
    lockId = null;
    cameraMode = "rear";
    input.aimAt(engine.view(state).player.yaw);
    lastEvent = "—";
    message = "";
    until = 0;
    const encounter = encounters[setup.encounterId];
    const track = el("campaign-track");
    track.hidden = !inCampaign();
    if (inCampaign()) {
      const stage = campaignStages[campaignIndex];
      setText(el("encounter-name"), `上山剿匪 · 第 ${campaignIndex + 1}/${campaignStages.length} 关 · ${stage.name}`);
      track.replaceChildren(...campaignStages.map((item, index) => {
        const node = document.createElement("span");
        node.textContent = String(index + 1);
        node.title = item.name;
        node.dataset.state = index < campaignIndex ? "done" : index === campaignIndex ? "current" : "todo";
        return node;
      }));
    } else {
      setText(el("encounter-name"), "山道驿站 · " + encounter.name);
    }
    for (const box of gear) box.disabled = box.checked && setup.weapons.length === 1;
    el("enemies").replaceChildren();
    enemyCards.clear();
    slots.clear();
    const equipment = el("equipment");
    equipment.replaceChildren();
    setup.weapons.forEach((weapon, index) => {
      const slot = document.createElement("span");
      const key = document.createElement("kbd");
      key.textContent = String(index + 1);
      slot.append(key, names[weapon]);
      equipment.append(slot);
      slots.set(weapon, slot);
    });
    if (replay) panel("实战回放", "观看固定输入的无伤路线，可按 V 切镜头。", "播放回放");
    else if (inCampaign()) {
      const stage = campaignStages[campaignIndex];
      panel(
        `第 ${campaignIndex + 1} 关 · ${stage.name}`,
        stage.intro + (campaignHp !== undefined ? `　带入气血 ${campaignHp}。` : ""),
        "继续上山",
      );
    } else panel("试兵", encounter.intro, "入场试兵");
  }
  function pause() {
    if (mode !== "play") return;
    clear();
    setMode("paused");
    panel("歇手", "继续后从同一刻交手。", "继续对练");
  }
  function begin() {
    if (mode === "ended") {
      // 通关后再点按钮 = 从第一关重开；中途失败则带着入关时的血量重试本关。
      if (campaignCleared) {
        campaignIndex = 0;
        campaignHp = undefined;
        campaignCleared = false;
        campaignBooted = false;
      }
      reset();
    }
    // 闯关首段：从山脚启程走到第 1 关，到达后自动入战；只在每轮开头走一次。
    if (inCampaign() && campaignIndex === 0 && !campaignBooted) {
      campaignBooted = true;
      walkToStage(0, -1, true);
      return;
    }
    const entering = mode === "ready";
    void sound.unlock().then(() => {
      if (entering) sound.play("entry");
    });
    setMode("play");
    clear();
    el("panel").hidden = true;
    canvas.focus();
  }
  const guide = el("guide");
  let guideResume = false;
  function closeGuide() {
    if (guide.hidden) return;
    guide.hidden = true;
    const resume = guideResume && mode === "paused" && !document.hidden && document.hasFocus();
    guideResume = false;
    if (resume) begin();
  }
  function openGuide() {
    if (!guide.hidden) return;
    guideResume = mode === "play";
    if (guideResume) pause();
    guide.hidden = false;
    el<HTMLButtonElement>("guide-close").focus();
  }
  window.addEventListener("blur", () => { if (!guide.hidden) guideResume = false; });
  window.addEventListener("keydown", (event) => {
    if (event.code === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) guide.hidden ? openGuide() : closeGuide();
    } else if (!guide.hidden) {
      event.stopImmediatePropagation();
      if (event.code === "Escape" && !event.repeat) {
        event.preventDefault();
        closeGuide();
      }
    }
  }, true);
  el("guide-close").onclick = closeGuide;
  el("guide-open").onclick = openGuide;
  el("enter").onclick = begin;
  el("restart").onclick = reset;
  el("trail-skip").onclick = () => { if (mode === "trail") stage.trail.skip(); };
  fixedButton.onclick = () => selectFixedView(!fixedView);
  el("sound").onclick = () => el("sound").setAttribute("aria-pressed", String(sound.toggle()));
  challenge.addEventListener("change", () => {
    campaignIndex = 0;
    campaignHp = undefined;
    campaignCleared = false;
    campaignBooted = false;
    stage.leaveTrail();
    el("trail").hidden = true;
    reset();
  });
  difficulty.addEventListener("change", reset);
  loadout.addEventListener("change", reset);
  el("debug").onclick = () => {
    trace.hidden = !trace.hidden;
    el("debug").setAttribute("aria-pressed", String(!trace.hidden));
  };
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  const actions = {
    playing: () => mode === "play",
    restart: reset,
    pause,
    togglePause() {
      if (mode === "paused") begin();
      else pause();
    },
    selectedWeapon: () => engine.view(state).selectedWeapon,
    switchCamera() {
      if (fixedView) selectFixedView(false);
      else if (cameraMode === "rear") cameraMode = "first";
      else if (cameraMode === "first" && setup.encounterId !== "duel") cameraMode = "high";
      else cameraMode = "rear";
    },
    pointAt(x: number, y: number) {
      if (!fixedView || replay) return false;
      const point = stage.groundPoint(x, y);
      if (point) groundAim = point;
      return true;
    },
    toggleLock() {
      const v = engine.view(state);
      lockId = lockedTarget(v) ? null : nearestEnemy(v)?.id ?? null;
    },
  };
  // #108 横屏引导：微信 webview 无法用 JS 强制横屏（平台限制，非代码缺陷），
  // 只在竖屏 + 粗指针时给一句可读提示，横屏或桌面端自动消失。文案按是否微信分流：
  // 微信里明确指向「用浏览器打开」，其它触屏设备给出「旋转手机」提示。
  const orientHint = el<HTMLDivElement>("orient-hint");
  const coarsePointer = matchMedia("(pointer: coarse)");
  const portraitQuery = matchMedia("(orientation: portrait)");
  const inWeChat = /MicroMessenger/i.test(navigator.userAgent);
  orientHint.textContent = inWeChat
    ? "横屏游玩更佳 · 点右上角 … 用浏览器打开"
    : "横屏游玩更佳 · 旋转手机至横向";
  function updateOrientationHint() {
    orientHint.style.display = coarsePointer.matches && portraitQuery.matches ? "block" : "none";
  }
  coarsePointer.addEventListener("change", updateOrientationHint);
  portraitQuery.addEventListener("change", updateOrientationHint);
  updateOrientationHint();

  const input = bindControls(canvas, () => setup.weapons, actions);
  const touch = mountTouch(document.body, canvas, {
    ...actions,
    setVirtualMove: input.setVirtualMove,
    pushEdge: input.pushEdge,
    rotateAim: input.rotateAim,
    carriedWeapons: () => setup.weapons,
  });
  function selectFixedView(selected: boolean) {
    if (!selected) input.aimAt(manualAim(engine.view(state)));
    fixedView = selected;
    groundAim = null;
    fixedButton.setAttribute("aria-pressed", String(selected));
    setText(aimHint, selected ? "鼠标指向地面瞄准" : "右键拖动瞄准");
  }
  function lockedTarget(v: BattleView) {
    return v.enemies.find((enemy) => enemy.id === lockId && enemy.hp > 0);
  }
  function manualAim(v: BattleView) {
    if (replay) return v.player.yaw;
    if (fixedView && groundAim && gap(v.player.position, groundAim) > 0.001) {
      return yawTo(v.player.position, groundAim);
    }
    return input.aimYaw;
  }
  function headings(v: BattleView) {
    const target = lockedTarget(v);
    const manualYaw = manualAim(v);
    const viewMode: CameraMode = fixedView ? "fixed" : cameraMode;
    return {
      viewMode,
      cameraYaw: viewMode === "fixed" || viewMode === "high" ? 0 : manualYaw,
      aim: target ? yawTo(v.player.position, target.position) : manualYaw,
      target,
    };
  }
  function step() {
    touch?.syncViewport();
    const v = engine.view(state);
    const { cameraYaw, aim } = headings(v);
    let frame = input.consume(v.tick, cameraYaw, aim);
    // #76 自动索敌：按下出招的那一步，把瞄向拉向射程内最近的敌人。
    // 只修正这一帧的 aimYaw（引擎在起手步冻结朝向），不干预走位方向；
    // 敌人若在蓄势期间走出射程，这一招照样落空 —— 即「自动瞄准，但能被走位躲掉」。
    if (!replay && frame.edges.some((edge) => edge.kind === "attack")) {
      const auto = autoAimTarget(v, lockId);
      if (auto) frame = { ...frame, aimYaw: yawTo(v.player.position, auto.position) };
    }
    if (replay) {
      if (replay.inputs[replayCursor]?.tick === v.tick) replayCursor++;
      const recorded = replay.inputs[replayCursor - 1];
      frame = { ...recorded, tick: v.tick, edges: recorded.tick === v.tick ? recorded.edges : [] };
    }
    lastMove = frame.move;
    const result = engine.step(state, frame, decide(engine.enemyView(state)));
    state = result.state;
    stage.record(result.events);
    history.push(...result.events);
    for (const e of result.events) {
      if (e.kind === "intent") {
        const source = v.enemies.find((enemy) => enemy.id === e.actorId);
        const angle = source ? yawTo(v.player.position, source.position) - cameraYaw : 0;
        sound.play(e.intent.kind, Math.sin(angle));
      } else if (e.kind === "hit") sound.play("hit");
      else if (e.kind === "parry" || e.kind === "interrupt") sound.play("parry");
      if (e.kind === "attackStart" && e.actorId === "player") {
        strikeYaw = frame.aimYaw;
        strikeWeapon = e.weapon;
      }
      lastEvent = e.tick + " " + e.actorId + " " + e.kind;
      if (e.kind === "hit")
        message =
          e.targetId === "player" ? "中招 · " + e.damage : "命中 · " + e.damage;
      else if (e.kind === "parry") message = "拨开枪尖";
      else if (e.kind === "dodge") message = "闪开攻击";
      else if (e.kind === "interrupt") message = "打断蓄招";
      else if (e.kind === "miss") {
        // #102 F4：只给玩家落空发声。四敌围攻时敌方 whiff 频繁，全响会糊成噪声、
        // 反而降低「我打空了」的辨识度。pan 沿用事件方向，无明确来源时居中。
        if (e.actorId === "player") {
          const source = v.enemies.find((enemy) => enemy.id === e.targetId);
          const angle = source ? yawTo(v.player.position, source.position) - cameraYaw : 0;
          sound.play("miss", Math.sin(angle));
        }
        message = e.actorId === "player" ? "未命中" : "避开了";
      }
      else continue;
      until = v.tick + 35;
    }
    const view = engine.view(state);
    if (lockId && !lockedTarget(view)) lockId = null;
    if (view.outcome !== "running") {
      setMode("ended");
      clear();
      trace.dataset.events = JSON.stringify(history);
      const recap = recapBattle(view, history);
      const summary =
        `${recap.noHit ? "无伤　" : ""}${recap.seconds.toFixed(1)} 秒，伤害 ${recap.dealt}，受伤 ${recap.taken}。` +
        `闪避 ${recap.dodges} 次，拨开 ${recap.parries} 次，换兵器 ${recap.equips} 次。`;
      el<HTMLDetailsElement>("recap").open = false;
      el("recap-events").replaceChildren(...recap.lines.map((event) => {
        const line = document.createElement("li");
        line.dataset.eventId = event.id;
        line.textContent = event.text;
        return line;
      }));
      // 闯关胜出且还有下一关：带剩余气血 + 本关回复，沿山路走到下一关再开战。
      if (inCampaign() && view.outcome === "win" && campaignIndex < campaignStages.length - 1) {
        campaignHp = Math.min(view.player.maxHp, view.player.hp + campaignStages[campaignIndex].heal);
        const from = campaignIndex;
        campaignIndex++;
        walkToStage(campaignIndex, from);
        return;
      }
      if (inCampaign() && view.outcome === "win") {
        campaignCleared = true;
        panel("通关 · 匪首伏诛", summary + "　五关全破。", "再闯一次");
        return;
      }
      panel(
        view.outcome === "win" ? "过关" : "再会一招",
        summary,
        inCampaign() ? "重试本关" : replay ? "再播一次" : "再试一次",
      );
    }
  }
  const hpbar = el<HTMLMeterElement>("hpbar");
  const enemyList = el("enemies");
  const enemyTemplate = el<HTMLTemplateElement>("enemy-health");
  const dangerSlots = Array.from(el("danger").querySelectorAll<HTMLElement>("[data-side]"));
  const feedback = el("feedback"),
    action = el("action"),
    dodge = el("dodge"),
    lock = el("lock-state"),
    combatRange = el("combat-range"),
    reticle = el("reticle");
  let lastFrameAt = 0;
  function render() {
    const now = performance.now();
    const dt = lastFrameAt ? Math.min(100, now - lastFrameAt) : 16;
    lastFrameAt = now;
    if (mode === "trail") {
      const active = stage.renderTrail(dt);
      const progress = stage.trail.progress();
      setText(el("trail-altitude"), progress.elevation.toFixed(1) + " 米");
      el<HTMLElement>("trail-fill").style.width = Math.round(progress.ratio * 100) + "%";
      void active;
      return;
    }
    const v = engine.view(state);
    const { cameraYaw, aim, target, viewMode } = headings(v);
    const distance = stage.render(
      v,
      mode === "play" && !!(lastMove.x || lastMove.z),
      strikeYaw,
      cameraYaw,
      viewMode,
    );
    reticle.hidden = viewMode !== "first" || mode !== "play";
    setText(el("hp"), String((hpbar.value = v.player.hp)));
    for (const [index, enemy] of v.enemies.entries()) {
      let card = enemyCards.get(enemy.id);
      if (!card) {
        card = enemyTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
        card.querySelector("span")!.textContent = enemy.boss
          ? "匪首"
          : enemyNames[enemy.archetype] + (v.enemies.length > 1 ? " " + (index + 1) : "");
        enemyCards.set(enemy.id, card);
        enemyList.append(card);
      }
      const meter = card.querySelector("meter")!;
      meter.max = enemy.maxHp;
      meter.value = enemy.hp;
      setText(card.querySelector("b")!, String(enemy.hp));
    }
    for (const [weapon, slot] of slots) {
      slot.classList.toggle("selected", v.selectedWeapon === weapon);
    }
    const rangeTarget = target ?? nearestEnemy(v);
    combatRange.hidden = !rangeTarget;
    if (rangeTarget) {
      const metres = gap(v.player.position, rangeTarget.position).toFixed(2);
      setText(combatRange, "交手距离 " + metres + " 米");
    }
    const threats: Record<(typeof dangerSides)[number], string[]> = { front: [], right: [], rear: [], left: [] };
    if (mode === "play") {
      for (const intent of [...v.intents].sort((a, b) => a.impactAt - b.impactAt)) {
        const source = v.enemies.find((enemy) => enemy.id === intent.actorId);
        if (!source || source.hp <= 0) continue;
        const direction = facing(yawTo(v.player.position, source.position) - cameraYaw);
        threats[direction].push(`${directionLabels[direction]} · ${enemyNames[source.archetype]}${dangerLabels[intent.kind]}`);
      }
    }
    for (const slot of dangerSlots) {
      setText(slot, threats[slot.dataset.side as (typeof dangerSides)[number]].join("\n"));
    }
    setText(feedback, mode === "play" && v.tick < until ? message : "");
    setText(
      action,
      v.attackPhase === "idle" ? "候招" : names[strikeWeapon] + " · " + phaseNames[v.attackPhase],
    );
    setText(dodge, v.dodgeReady ? "闪步可用" : "闪步恢复中");
    setText(lock, target ? "锁定" + enemyNames[target.archetype] : "未锁定");
    lock.dataset.locked = String(!!target);
    if (!trace.hidden) {
      const { position, pitch, fov } = stage.cameraPose();
      trace.textContent = [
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
        "瞄向 " + aim.toFixed(3),
        "镜头 " + cameraNames[viewMode],
        "镜头朝向 " + cameraYaw.toFixed(3),
        "镜头距 " + distance.toFixed(2),
        "镜头坐标 " + [position.x, position.y, position.z].map(n => n.toFixed(3)).join(" / "),
        "镜头俯仰 " + pitch.toFixed(3),
        "镜头FOV " + fov.toFixed(3),
        "锁定 " + (target?.id ?? "—"),
        "最近事件 " + lastEvent,
      ].join("\n");
    }
  }
  reset();
  canvas.dataset.ready = "true";
  el<HTMLButtonElement>("enter").disabled = false;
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

// #76：射程内最近、视线不遮挡的敌人。锁定目标优先，其次按距离。
function autoAimTarget(view: BattleView, lockId: ActorId | null) {
  const spec = weapons[view.shownWeapon];
  const locked = view.enemies.find((enemy) => enemy.id === lockId && enemy.hp > 0);
  const within = (enemy: BattleView["enemies"][number]) => {
    const d = gap(view.player.position, enemy.position);
    return d >= spec.min && d <= spec.max && !blocksLine(view.player.position, enemy.position);
  };
  if (locked && within(locked)) return locked;
  let best: BattleView["enemies"][number] | undefined;
  let bestGap = Infinity;
  for (const enemy of view.enemies) {
    if (enemy.hp <= 0 || !within(enemy)) continue;
    const d = gap(view.player.position, enemy.position);
    if (d < bestGap) {
      bestGap = d;
      best = enemy;
    }
  }
  return best;
}

function nearestEnemy(view: BattleView) {
  let nearest: BattleView["enemies"][number] | undefined;
  let distance = Infinity;
  for (const enemy of view.enemies) {
    if (enemy.hp <= 0) continue;
    const candidate = gap(view.player.position, enemy.position);
    if (candidate < distance) {
      distance = candidate;
      nearest = enemy;
    }
  }
  return nearest;
}

function facing(angle: number) {
  const relative = Math.atan2(Math.sin(angle), Math.cos(angle));
  const quadrant = Math.round(relative / (Math.PI / 2));
  return dangerSides[(quadrant + 4) % 4];
}
el<HTMLButtonElement>("enter").disabled = true;
void boot().catch((error) => {
  el("headline").textContent = "场景未启动";
  el("copy").textContent = "请用支持 WebGL 的桌面浏览器打开完整的离线文件。";
  el("enter").hidden = true;
  console.error(error);
});
