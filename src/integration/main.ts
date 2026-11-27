import "./style.css";
import {
  TICKS_PER_SECOND,
  type InputEdge,
  type InputFrame,
} from "../../contracts/v2/realtime.ts";
import { makeStage } from "./scene";
import {
  practiceEngine as engine,
  practiceOpponent as decide,
  practiceSetup,
} from "./practice";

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
function boot() {
  const stage = makeStage(canvas);
  let state = engine.start(practiceSetup);
  let mode: "ready" | "play" | "paused" | "ended" = "ready";
  const held = new Set<string>();
  const edges: InputEdge[] = [];
  let strikeYaw = 0;
  let yaw = 0,
    dragging = false,
    lastX = 0,
    bank = 0,
    previousTime = 0,
    until = 0;
  let lastMove = { x: 0, z: 0 };
  let lastEvent = "—",
    message = "";
  function clear() {
    held.clear();
    edges.length = 0;
    dragging = false;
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
    state = engine.start(practiceSetup);
    mode = "ready";
    yaw = engine.view(state).player.yaw;
    lastEvent = "—";
    message = "";
    until = 0;
    panel(
      "试兵",
      "枪手扼住了山门。等他亮出枪路，向左后方让开半步，再换枪回刺。",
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
  el("debug").onclick = () => {
    const trace = el("trace");
    trace.hidden = !trace.hidden;
    el("debug").setAttribute("aria-pressed", String(!trace.hidden));
  };
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  const controls = [
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "Digit1",
    "Digit2",
    "ShiftLeft",
    "ShiftRight",
    "KeyF",
  ];
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code === "KeyR" && !e.repeat) {
      reset();
      return;
    }
    if (e.code === "Escape" && !e.repeat) {
      if (mode === "paused") begin();
      else pause();
      return;
    }
    if (mode !== "play" || !controls.includes(e.code)) return;
    e.preventDefault();
    held.add(e.code);
    if (e.repeat) return;
    if (e.code === "Digit1" || e.code === "Digit2")
      edges.push({
        kind: "equip",
        weapon: e.code === "Digit1" ? "sword" : "spear",
      });
    if (e.code.startsWith("Shift")) edges.push({ kind: "dodge" });
    if (e.code === "KeyF") edges.push({ kind: "parry" });
  });
  window.addEventListener("keyup", (e) => held.delete(e.code));
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    if (mode !== "play") return;
    canvas.focus();
    if (e.button === 0) edges.push({ kind: "attack" });
    if (e.button === 2) {
      dragging = true;
      lastX = e.clientX;
      canvas.setPointerCapture(e.pointerId);
    }
  };
  canvas.onpointermove = (e) => {
    if (dragging) {
      yaw += (e.clientX - lastX) * 0.008;
      lastX = e.clientX;
    }
  };
  canvas.onpointerup = (e) => {
    if (e.button === 2) dragging = false;
  };
  canvas.onpointercancel = pause;
  canvas.onlostpointercapture = () => {
    dragging = false;
  };
  function step() {
    const v = engine.view(state);
    const x = Number(held.has("KeyD")) - Number(held.has("KeyA"));
    const z = Number(held.has("KeyW")) - Number(held.has("KeyS"));
    const norm = Math.max(1, Math.hypot(x, z));
    lastMove = { x: x / norm, z: z / norm };
    const frame: InputFrame = {
      tick: v.tick,
      move: lastMove,
      aimYaw: yaw,
      edges: edges.splice(0),
    };
    const result = engine.step(state, frame, decide(engine.enemyView(state)));
    state = result.state;
    for (const e of result.events) {
      if (e.kind === "attackStart" && e.actorId === "player")
        strikeYaw = frame.aimYaw;
      lastEvent = e.tick + " " + e.actorId + " " + e.kind;
      if (e.kind === "hit")
        message =
          e.targetId === "player" ? "中招 · " + e.damage : "命中 · " + e.damage;
      else if (e.kind === "parry") message = "拨开枪尖";
      else if (e.kind === "miss")
        message = e.actorId === "guard" ? "避开了" : "刺空";
      else continue;
      until = v.tick + 35;
    }
    const view = engine.view(state);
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
  function render() {
    const v = engine.view(state),
      i = v.intents[0];
    stage.render(v, mode === "play" && !!(lastMove.x || lastMove.z), strikeYaw);
    el("hp").textContent = String((hpbar.value = v.player.hp));
    el("enemyHp").textContent = String((enemybar.value = v.enemies[0].hp));
    el("sword").classList.toggle("selected", v.selectedWeapon === "sword");
    el("spear").classList.toggle("selected", v.selectedWeapon === "spear");
    el("feedback").textContent =
      mode !== "play"
        ? ""
        : i
          ? i.kind === "thrust"
            ? "直刺 · 让开枪路"
            : "横扫 · 拉开距离"
          : v.tick < until
            ? message
            : "";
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
try {
  boot();
} catch (error) {
  el("headline").textContent = "场景未启动";
  el("copy").textContent = "请在支持 WebGL 的桌面浏览器打开，并启用图形加速。";
  el("enter").hidden = true;
  console.error(error);
}
