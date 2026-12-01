import type {
  InputEdge,
  InputFrame,
  WeaponId,
} from "../../contracts/v2/realtime.ts";
import { composeMove } from "./touch-math.ts";

const movement = new Set(["KeyW", "KeyA", "KeyS", "KeyD"]);
const attackButton = 1;
const aimButton = 2;
const gameButtons = attackButton | aimButton;

export function bindControls(
  canvas: HTMLCanvasElement,
  carriedWeapons: () => readonly WeaponId[],
  actions: {
    playing(): boolean;
    restart(): void;
    pause(): void;
    togglePause(): void;
    toggleLock(): void;
    switchCamera(): void;
    pointAt(x: number, y: number): boolean;
    selectedWeapon(): WeaponId;
  },
) {
  const held = new Set<string>();
  const edges: InputEdge[] = [];
  let aimYaw = 0;
  let pointerId: number | null = null;
  let buttons = 0;
  let chordRelease = 0;
  let lastX = 0;
  // 虚拟摇杆/按钮的输入注入。桌面键鼠不写这些字段，保持恒为 0 / 空。
  let virtualX = 0;
  let virtualZ = 0;

  function clearPointer() {
    const captured = pointerId;
    pointerId = null;
    buttons = 0;
    chordRelease = 0;
    if (captured !== null && canvas.hasPointerCapture(captured)) {
      canvas.releasePointerCapture(captured);
    }
  }

  function updatePointer(event: PointerEvent) {
    // Chromium can release capture when one button in a chord comes up.
    const remaining = event.buttons & gameButtons;
    chordRelease = (buttons & gameButtons) === gameButtons && remaining && remaining !== gameButtons
      ? event.buttons
      : 0;
    if ((event.buttons & attackButton) && !(buttons & attackButton)) {
      edges.push({ kind: "attack" });
    }
    if (!actions.pointAt(event.clientX, event.clientY) && (event.buttons & buttons & aimButton)) {
      aimYaw += (event.clientX - lastX) * 0.008;
    }
    buttons = event.buttons;
    lastX = event.clientX;
    if (!buttons) clearPointer();
  }

  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code === "KeyR" && !event.repeat) {
      actions.restart();
      return;
    }
    if (event.code === "Escape" && !event.repeat) {
      actions.togglePause();
      return;
    }
    if (!actions.playing()) return;
    if (movement.has(event.code)) {
      event.preventDefault();
      held.add(event.code);
      return;
    }
    const weapon = /^Digit([1-4])$/.exec(event.code);
    const equip = weapon && carriedWeapons()[Number(weapon[1]) - 1];
    const dodge = event.code === "ShiftLeft" || event.code === "ShiftRight";
    const parry = event.code === "KeyF";
    const lock = event.code === "KeyQ";
    const camera = event.code === "KeyV";
    if (!equip && !dodge && !parry && !lock && !camera) return;
    event.preventDefault();
    if (event.repeat) return;
    if (equip) edges.push({ kind: "equip", weapon: equip });
    if (dodge) edges.push({ kind: "dodge" });
    if (parry) edges.push({ kind: "parry" });
    if (lock) actions.toggleLock();
    if (camera) actions.switchCamera();
  });
  window.addEventListener("keyup", (event) => held.delete(event.code));
  canvas.addEventListener(
    "wheel",
    (event) => {
      const weapons = carriedWeapons();
      if (!actions.playing() || event.ctrlKey || !event.deltaY || weapons.length < 2) return;
      event.preventDefault();
      let selected = actions.selectedWeapon();
      for (const edge of edges) {
        if (edge.kind === "equip") selected = edge.weapon;
      }
      const index = weapons.indexOf(selected);
      const next = (index + Math.sign(event.deltaY) + weapons.length) % weapons.length;
      edges.push({ kind: "equip", weapon: weapons[next] });
    },
    { passive: false },
  );
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("pointermove", (event) => {
    // 触摸交给 touch.ts 处理；否则单指拖动会被当成鼠标左键并误触发出招/固定视角瞄准。
    if (event.pointerType === "touch") return;
    if (actions.playing() && event.isPrimary && event.pointerId !== pointerId) {
      actions.pointAt(event.clientX, event.clientY);
    }
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") return;
    if (!actions.playing() || !event.isPrimary || pointerId !== null) return;
    if (!(event.buttons & gameButtons)) return;
    canvas.focus({ preventScroll: true });
    pointerId = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    updatePointer(event);
  });
  // Chords change the mask on pointermove and can end capture before all buttons are up.
  window.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    if (event.pointerId === pointerId) updatePointer(event);
  });
  window.addEventListener("pointerup", (event) => {
    if (event.pointerType === "touch") return;
    if (event.pointerId === pointerId) updatePointer(event);
  });
  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === pointerId) actions.pause();
  });
  canvas.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== pointerId) return;
    const remaining = event.buttons & gameButtons;
    const releasedOne = (buttons & gameButtons) === gameButtons && remaining !== 0 && remaining !== gameButtons;
    const chord = releasedOne || (chordRelease !== 0 && event.buttons === chordRelease);
    chordRelease = 0;
    if (!chord) actions.pause();
  });

  return {
    clear() {
      held.clear();
      edges.length = 0;
      virtualX = 0;
      virtualZ = 0;
      clearPointer();
    },
    aimAt(yaw: number) {
      aimYaw = yaw;
    },
    get aimYaw() {
      return aimYaw;
    },
    // 触屏输入注入点：仅由移动端触控层调用，桌面路径不触碰。
    setVirtualMove(x: number, z: number) {
      const playing = actions.playing();
      virtualX = playing ? x : 0;
      virtualZ = playing ? z : 0;
    },
    pushEdge(edge: InputEdge) {
      if (!actions.playing()) return;
      edges.push(edge);
    },
    rotateAim(delta: number) {
      if (actions.playing()) aimYaw += delta;
    },
    consume(tick: number, referenceYaw: number, aimYaw: number): InputFrame {
      const x = Number(held.has("KeyD")) - Number(held.has("KeyA"));
      const z = Number(held.has("KeyW")) - Number(held.has("KeyS"));
      return {
        tick,
        move: composeMove(x, z, virtualX, virtualZ, referenceYaw),
        aimYaw,
        edges: edges.splice(0),
      };
    },
  };
}
