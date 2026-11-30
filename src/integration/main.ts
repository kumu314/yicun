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
import { combatEngine as standardEngine, createCombatEngine, standardRules } from "../engine/index.ts";
import { gap, yawTo } from "../engine/geometry.ts";
import { weapons } from "../engine/weapons.ts";
import { blocksLine } from "../engine/index.ts";
import type { DifficultyId } from "../ai/difficulty.ts";
import { createOpponents } from "../ai/opponents.ts";
import { recapBattle } from "../report/recap.ts";
import encounterReplays from "../../fixtures/v2/encounters.json";

// 试玩构建的三档难度（不出现在 main）：
//   简单 = 现状 main（直刺 52，原地不衰减）
//   标准 = #74（原地直刺 ×0.6，站桩必败、走位 @51 胜）
//   难   = #48 之前（直刺 34），要三刺才打死，走位 @90 胜
// 用 ?d=easy|standard|hard 指定，重载生效；手机顶部横条可直接切。
// #76：难度现在同时管两侧 —— 玩家侧（直刺伤害、原地衰减）与敌人侧（蓄势、站位、出手间隔）。
//   简单 = 敌人宽松档，站桩也不至于一秒被捅死
//   标准 = 敌人恒等，原地刺 ×0.6
//   难   = 敌人恒等 + 直刺 34，要三刺
type PlayTier = "easy" | "standard" | "hard";
type PlayTierSpec = Readonly<{
  label: string;
  hint: string;
  thrust: number;
  still: number;
  recover: number;
  ai: DifficultyId;
  /** 敌人单次伤害；简单档压到「四下才死」，让玩家有试错余地。 */
  threat: { thrust: number; sweep: number; shot: number };
  /** 闪步冷却（步）。tick 率降到 30 后 30 步 = 1 秒，简单档压到 14 步（约 0.47 秒）。 */
  dodge: number;
  guardSweep: number;
}>;
const PLAY_TIERS: Record<PlayTier, PlayTierSpec> = {
  easy: {
    label: "简单", hint: "敌人出手慢·四下才死", thrust: 1, still: 1, recover: 34, ai: "relaxed",
    threat: { thrust: 26, sweep: 14, shot: 12 }, guardSweep: 24, dodge: 14,
  },
  standard: {
    label: "标准", hint: "敌人正常·原地刺×0.6", thrust: 1, still: 0.6, recover: 16, ai: "standard",
    threat: { thrust: 52, sweep: 24, shot: 20 }, guardSweep: 48, dodge: 30,
  },
  hard: {
    label: "难", hint: "直刺34·两下就死", thrust: 34 / 52, still: 1, recover: 12, ai: "standard",
    threat: { thrust: 52, sweep: 24, shot: 20 }, guardSweep: 48, dodge: 30,
  },
};
const requestedTier = new URLSearchParams(window.location.search).get("d");
const playTierId: PlayTier =
  requestedTier === "easy" || requestedTier === "standard" || requestedTier === "hard"
    ? requestedTier
    : "easy";
const playTier = PLAY_TIERS[playTierId];
const engine = createCombatEngine({
  ...standardRules,
  playerThrustScale: playTier.thrust,
  stationaryThrustScale: playTier.still,
  enemyRecover: playTier.recover,
  threatDamage: playTier.threat,
  guardSweepDamage: playTier.guardSweep,
  dodgeCooldown: playTier.dodge,
});

(function mountPlaytestBar() {
  const bar = document.createElement("div");
  bar.id = "tier-bar";
  bar.style.cssText =
    "position:fixed;left:0;right:0;top:0;z-index:9999;display:flex;gap:6px;align-items:center;" +
    "justify-content:center;flex-wrap:wrap;padding:4px 8px;font:12px/1.4 system-ui,sans-serif;" +
    "color:#fff;background:rgba(0,0,0,.62)";
  const tip = document.createElement("span");
  tip.textContent = "试玩难度";
  tip.style.opacity = ".7";
  bar.appendChild(tip);
  (Object.keys(PLAY_TIERS) as PlayTier[]).forEach((id) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = PLAY_TIERS[id].label;
    b.title = PLAY_TIERS[id].hint;
    const on = id === playTierId;
    b.style.cssText =
      "font:12px/1 system-ui;padding:5px 10px;border-radius:10px;" +
      `border:1px solid ${on ? "#fff" : "rgba(255,255,255,.35)"};` +
      `background:${on ? "#fff" : "transparent"};color:${on ? "#111" : "#fff"}`;
    b.addEventListener("click", () => {
      const url = new URL(location.href);
      url.searchParams.set("d", id);
      location.href = url.toString();
    });
    bar.appendChild(b);
  });
  const note = document.createElement("span");
  note.textContent = playTier.hint;
  note.style.opacity = ".75";
  bar.appendChild(note);
  document.body.appendChild(bar);
})();

// 方向提示：不遮挡画面、不拦操作。竖屏时在底部出现一条小字，横过来自动消失。
// 不用 media query 判方向——部分手机浏览器旋转后不重新求值，用宽高比更可靠。
(function mountOrientationHint() {
  if (typeof matchMedia !== "function" || !matchMedia("(pointer: coarse)").matches) return;
  const tip = document.createElement("div");
  tip.id = "orient-hint";
  tip.textContent = "横过来更好操作";
  tip.style.cssText =
    "position:fixed;left:50%;transform:translateX(-50%);bottom:64px;z-index:9998;" +
    "padding:5px 12px;border-radius:14px;background:rgba(0,0,0,.66);color:#fff;" +
    "font:12px/1.4 system-ui,sans-serif;display:none;pointer-events:none";
  document.body.appendChild(tip);
  const sync = () => {
    tip.style.display = window.innerHeight > window.innerWidth ? "block" : "none";
  };
  window.addEventListener("resize", sync);
  window.addEventListener("orientationchange", () => setTimeout(sync, 150));
  sync();
})();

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
type Replay = Readonly<{ id: string; setup: EncounterSetup; inputs: readonly InputFrame[] }>;
function setText(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value;
}
async function boot() {
  let stage: Awaited<ReturnType<typeof makeStage>>;
  try {
    stage = await makeStage(canvas);
  } catch (error) {
    showFatal("引擎启动失败", error);
    throw error;
  }
  const sound = battleSound();
  const challenge = el<HTMLSelectElement>("challenge");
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
  function readSetup(): EncounterSetup {
    if (replay) return replay.setup;
    const encounterId = challenge.value as EncounterId;
    const weapons = gear.filter((box) => box.checked).map((box) => box.value as WeaponId);
    return { encounterId, seed: encounters[encounterId].seed, weapons };
  }
  let setup = readSetup();
  let state = engine.start(setup);
  let decide = createOpponents("thrust", playTier.ai);
  let mode: "ready" | "play" | "paused" | "ended" = "ready";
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
    setup = readSetup();
    state = engine.start(setup);
    decide = createOpponents("thrust", playTier.ai);
    replayCursor = 0;
    history.length = 0;
    delete trace.dataset.events;
    mode = "ready";
    lockId = null;
    cameraMode = "rear";
    input.aimAt(engine.view(state).player.yaw);
    lastEvent = "—";
    message = "";
    until = 0;
    const encounter = encounters[setup.encounterId];
    setText(el("encounter-name"), "山道驿站 · " + encounter.name);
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
    else panel("试兵", encounter.intro, "入场试兵");
  }
  function pause() {
    if (mode !== "play") return;
    clear();
    mode = "paused";
    panel("歇手", "继续后从同一刻交手。", "继续对练");
  }
  function begin() {
    if (mode === "ended") reset();
    const entering = mode === "ready";
    void sound.unlock().then(() => {
      if (entering) sound.play("entry");
    });
    mode = "play";
    clear();
    el("panel").hidden = true;
    canvas.focus();
  }
  el("enter").onclick = begin;
  el("restart").onclick = reset;
  fixedButton.onclick = () => selectFixedView(!fixedView);
  el("sound").onclick = () => el("sound").setAttribute("aria-pressed", String(sound.toggle()));
  challenge.addEventListener("change", reset);
  loadout.addEventListener("change", reset);
  el("debug").onclick = () => {
    trace.hidden = !trace.hidden;
    el("debug").setAttribute("aria-pressed", String(!trace.hidden));
  };
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  const input = bindControls(canvas, () => setup.weapons, {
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
    pointAt(x, y) {
      if (!fixedView || replay) return false;
      const point = stage.groundPoint(x, y);
      if (point) groundAim = point;
      return true;
    },
    toggleLock() {
      const v = engine.view(state);
      lockId = lockedTarget(v) ? null : nearestEnemy(v)?.id ?? null;
    },
  });
  // 移动端触控层：仅粗指针设备挂载，桌面键鼠路径完全不变。
  mountTouch(document.body, canvas, {
    playing: () => mode === "play",
    setVirtualMove: (x, z) => input.setVirtualMove(x, z),
    pushEdge: (edge) => input.pushEdge(edge),
    rotateAim: (delta) => input.rotateAim(delta),
    carriedWeapons: () => setup.weapons,
    selectedWeapon: () => engine.view(state).selectedWeapon,
    restart: reset,
    pause,
    togglePause() {
      if (mode === "paused") begin();
      else pause();
    },
    toggleLock() {
      const v = engine.view(state);
      lockId = lockedTarget(v) ? null : nearestEnemy(v)?.id ?? null;
    },
    switchCamera() {
      if (fixedView) selectFixedView(false);
      else if (cameraMode === "rear") cameraMode = "first";
      else if (cameraMode === "first" && setup.encounterId !== "duel") cameraMode = "high";
      else cameraMode = "rear";
    },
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
      else if (e.kind === "miss")
        message = e.actorId === "player" ? "未命中" : "避开了";
      else continue;
      until = v.tick + 35;
    }
    const view = engine.view(state);
    if (lockId && !lockedTarget(view)) lockId = null;
    if (view.outcome !== "running") {
      mode = "ended";
      clear();
      trace.dataset.events = JSON.stringify(history);
      const recap = recapBattle(view, history);
      el<HTMLDetailsElement>("recap").open = false;
      el("recap-events").replaceChildren(...recap.lines.map((event) => {
        const line = document.createElement("li");
        line.dataset.eventId = event.id;
        line.textContent = event.text;
        return line;
      }));
      panel(
        view.outcome === "win" ? "过关" : "再会一招",
        `${recap.noHit ? "无伤　" : ""}${recap.seconds.toFixed(1)} 秒，伤害 ${recap.dealt}，受伤 ${recap.taken}。` +
          `闪避 ${recap.dodges} 次，拨开 ${recap.parries} 次，换兵器 ${recap.equips} 次。`,
        replay ? "再播一次" : "再试一次",
      );
    }
  }
  const hpbar = el<HTMLMeterElement>("hpbar");
  const enemyList = el("enemies");
  const enemyTemplate = el<HTMLTemplateElement>("enemy-health");
  const danger = el("danger"),
    feedback = el("feedback"),
    action = el("action"),
    dodge = el("dodge"),
    lock = el("lock-state"),
    combatRange = el("combat-range"),
    reticle = el("reticle");
  function render() {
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
        card.querySelector("span")!.textContent = enemyNames[enemy.archetype] + (v.enemies.length > 1 ? " " + (index + 1) : "");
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
    const threats = mode === "play" ? [...v.intents]
      .sort((a, b) => a.impactAt - b.impactAt)
      .flatMap((intent) => {
        const source = v.enemies.find((enemy) => enemy.id === intent.actorId);
        if (!source || source.hp <= 0) return [];
        const direction = facing(yawTo(v.player.position, source.position) - cameraYaw);
        return `${direction} · ${enemyNames[source.archetype]}${dangerLabels[intent.kind]}`;
      }) : [];
    setText(danger, threats.join("\n"));
    setText(feedback, mode === "play" && v.tick < until ? message : "");
    setText(
      action,
      v.attackPhase === "idle" ? "候招" : names[strikeWeapon] + " · " + phaseNames[v.attackPhase],
    );
    setText(dodge, v.dodgeReady ? "闪步可用" : "闪步恢复中");
    setText(lock, target ? "锁定" + enemyNames[target.archetype] : "未锁定");
    lock.dataset.locked = String(!!target);
    if (!trace.hidden) {
      const { position, pitch } = stage.cameraPose();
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
    // 让触控层只在战斗态出现（准备界面不给摇杆挡按钮的机会）。
    if (document.body.dataset.mode !== mode) document.body.dataset.mode = mode;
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
  if (quadrant === 0) return "前方";
  if (Math.abs(quadrant) === 2) return "后方";
  return quadrant > 0 ? "右侧" : "左侧";
}
el<HTMLButtonElement>("enter").disabled = true;
void boot().catch((error) => {
  el("headline").textContent = "场景未启动";
  el("copy").textContent = "请用支持 WebGL 的桌面浏览器打开完整的离线文件。";
  el("enter").hidden = true;
  console.error(error);
});
