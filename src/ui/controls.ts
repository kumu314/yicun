import type {
  InputEdge,
  InputFrame,
  WeaponId,
} from "../../contracts/v2/realtime.ts";

const movement = new Set(["KeyW", "KeyA", "KeyS", "KeyD"]);
const attackButton = 1;
const switchButton = 2;
const turnKeys = new Set(["ArrowLeft", "ArrowRight"]);

export function bindControls(
  canvas: HTMLCanvasElement,
  weapons: readonly WeaponId[],
  actions: {
    playing(): boolean;
    restart(): void;
    pause(): void;
    togglePause(): void;
    toggleLock(): void;
    switchCamera(): void;
    pointAt?(x: number, y: number): boolean;
    selectedWeapon(): WeaponId;
  },
) {
  const held = new Set<string>();
  const edges: InputEdge[] = [];
  let aimYaw = 0;
  let pointerId: number | null = null;
  let buttons = 0;
  let lastX: number | null = null;

  function clearPointer() {
    const captured = pointerId;
    pointerId = null;
    buttons = 0;
    if (captured !== null && canvas.hasPointerCapture(captured)) {
      canvas.releasePointerCapture(captured);
    }
  }

  function cycleWeapon(direction: number) {
    if (weapons.length < 2) return;
    let selected = actions.selectedWeapon();
    for (const edge of edges) {
      if (edge.kind === "equip") selected = edge.weapon;
    }
    const index = weapons.indexOf(selected);
    const next = (index + direction + weapons.length) % weapons.length;
    edges.push({ kind: "equip", weapon: weapons[next] });
  }

  function updatePointer(event: PointerEvent) {
    if (event.buttons & switchButton && !(buttons & switchButton))
      cycleWeapon(1);
    if (event.buttons & attackButton && !(buttons & attackButton)) {
      edges.push({ kind: "attack" });
    }
    buttons = event.buttons;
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
    if (movement.has(event.code) || turnKeys.has(event.code)) {
      event.preventDefault();
      held.add(event.code);
      return;
    }
    const weapon = /^Digit([1-4])$/.exec(event.code);
    const equip = weapon && weapons[Number(weapon[1]) - 1];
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
      if (
        !actions.playing() ||
        event.ctrlKey ||
        !event.deltaY ||
        weapons.length < 2
      )
        return;
      event.preventDefault();
      cycleWeapon(Math.sign(event.deltaY));
    },
    { passive: false },
  );
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("pointerdown", (event) => {
    if (!actions.playing() || !event.isPrimary || pointerId !== null) return;
    if (!(event.buttons & (attackButton | switchButton))) return;
    canvas.focus({ preventScroll: true });
    actions.pointAt?.(event.clientX, event.clientY);
    pointerId = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    updatePointer(event);
  });
  canvas.addEventListener("pointerleave", () => {
    lastX = null;
  });
  window.addEventListener("pointermove", (event) => {
    if (!actions.playing() || !event.isPrimary || event.pointerType !== "mouse")
      return;
    if (event.target === canvas || event.pointerId === pointerId) {
      if (!actions.pointAt?.(event.clientX, event.clientY) && lastX !== null)
        aimYaw += (event.clientX - lastX) * 0.007;
      lastX = event.clientX;
    }
    if (event.pointerId === pointerId) updatePointer(event);
  });
  canvas.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === pointerId) actions.pause();
  });
  window.addEventListener("pointerup", (event) => {
    if (event.pointerId === pointerId) updatePointer(event);
  });
  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === pointerId) actions.pause();
  });

  return {
    clear() {
      held.clear();
      edges.length = 0;
      lastX = null;
      clearPointer();
    },
    aimAt(yaw: number) {
      aimYaw = yaw;
    },
    resetPointerMotion() {
      lastX = null;
    },
    get aimYaw() {
      return aimYaw;
    },
    advanceAim() {
      const turn =
        Number(held.has("ArrowRight")) - Number(held.has("ArrowLeft"));
      aimYaw += turn * 0.045;
      return turn !== 0;
    },
    consume(
      tick: number,
      viewYaw: number,
      targetYaw: number = viewYaw,
    ): InputFrame {
      const x = Number(held.has("KeyD")) - Number(held.has("KeyA"));
      const z = Number(held.has("KeyW")) - Number(held.has("KeyS"));
      const length = Math.max(1, Math.hypot(x, z));
      const sin = Math.sin(viewYaw);
      const cos = Math.cos(viewYaw);
      return {
        tick,
        move: {
          x: (x * cos + z * sin) / length,
          z: (z * cos - x * sin) / length,
        },
        aimYaw: targetYaw,
        edges: edges.splice(0),
      };
    },
  };
}
