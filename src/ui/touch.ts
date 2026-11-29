// 移动端触控层：虚拟摇杆 + 屏幕按钮 + 拖动瞄向。
// 只依赖 bindControls 暴露的注入接口；不 import 引擎/契约，不改桌面键鼠路径。
import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { stickToMove } from "./touch-math.ts";

export interface TouchBridge {
  playing(): boolean;
  setVirtualMove(x: number, z: number): void;
  pushEdge(edge: { kind: "attack" | "dodge" | "parry" } | { kind: "equip"; weapon: WeaponId }): void;
  rotateAim(delta: number): void;
  carriedWeapons(): readonly WeaponId[];
  selectedWeapon(): WeaponId;
  restart(): void;
  pause(): void;
  togglePause(): void;
  toggleLock(): void;
  switchCamera(): void;
}

// 摇杆热区 168px（调研：合理尺寸 160–280px），实际位移半径 58px。
// 固定式摇杆触发快，符合本项目"向前操作多、需要快速反应"的动作玩法。
const STICK_RADIUS = 58;
const AIM_SENSITIVITY = 0.008; // 与 controls.ts 右键拖动一致

/** 仅粗指针设备安装触控 UI；桌面端完全不挂 DOM 监听器。 */
export function mountTouch(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  bridge: TouchBridge,
): void {
  // 设备门控：不是粗指针就不安装任何东西。
  if (typeof matchMedia === "function" && !matchMedia("(pointer: coarse)").matches) return;

  const pad = document.createElement("div");
  pad.className = "touch-pad";
  pad.innerHTML = `
    <div class="touch-stick" aria-label="虚拟摇杆">
      <div class="touch-stick-ring"></div>
      <div class="touch-stick-knob"></div>
    </div>
    <div class="touch-actions">
      <div class="touch-actions-secondary">
        <button type="button" data-act="lock" aria-label="锁定">锁</button>
        <button type="button" data-act="camera" aria-label="切换镜头">镜</button>
        <button type="button" data-act="pause" aria-label="暂停">停</button>
        <button type="button" data-act="restart" aria-label="重开">重</button>
      </div>
      <div class="touch-actions-primary">
        <button type="button" data-act="parry" aria-label="拨开">拨</button>
        <button type="button" data-act="equip" aria-label="换兵器">兵</button>
        <button type="button" data-act="dodge" aria-label="闪步">闪</button>
        <button type="button" data-act="attack" aria-label="出招">斩</button>
      </div>
    </div>`;
  root.appendChild(pad);

  const stick = pad.querySelector(".touch-stick") as HTMLDivElement;
  const knob = pad.querySelector(".touch-stick-knob") as HTMLDivElement;
  let stickPointer: number | null = null;

  function updateStick(clientX: number, clientY: number) {
    const rect = stick.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const move = stickToMove(dx, dy, STICK_RADIUS);
    bridge.setVirtualMove(move.x, move.z);
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // 把 knob 视觉半径也夹在 STICK_RADIUS 内。
    const d = Math.hypot(dx, dy);
    if (d > STICK_RADIUS) {
      knob.style.transform = `translate(${(dx / d) * STICK_RADIUS}px, ${(dy / d) * STICK_RADIUS}px)`;
    }
  }
  function releaseStick() {
    stickPointer = null;
    bridge.setVirtualMove(0, 0);
    knob.style.transform = "";
    stick.classList.remove("pressed");
  }
  stick.addEventListener("pointerdown", (event) => {
    if (!bridge.playing() || stickPointer !== null) return;
    event.preventDefault();
    stickPointer = event.pointerId;
    stick.setPointerCapture(event.pointerId);
    stick.classList.add("pressed");
    updateStick(event.clientX, event.clientY);
  });
  stick.addEventListener("pointermove", (event) => {
    if (event.pointerId !== stickPointer) return;
    event.preventDefault();
    updateStick(event.clientX, event.clientY);
  });
  const endStick = (event: PointerEvent) => {
    if (event.pointerId === stickPointer) releaseStick();
  };
  stick.addEventListener("pointerup", endStick);
  stick.addEventListener("pointercancel", endStick);
  stick.addEventListener("lostpointercapture", endStick);

  // 屏幕按钮：pointAction 返回 true 表示该按钮已处理。
  pad.querySelectorAll<HTMLButtonElement>(".touch-actions button").forEach((btn) => {
    btn.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const act = btn.dataset.act;
      if (act === "restart") return bridge.restart();
      if (act === "pause") return bridge.togglePause();
      if (!bridge.playing()) return;
      switch (act) {
        case "attack": return bridge.pushEdge({ kind: "attack" });
        case "dodge": return bridge.pushEdge({ kind: "dodge" });
        case "parry": return bridge.pushEdge({ kind: "parry" });
        case "lock": return bridge.toggleLock();
        case "camera": return bridge.switchCamera();
        case "equip": {
          const weapons = bridge.carriedWeapons();
          if (weapons.length < 2) return;
          const index = weapons.indexOf(bridge.selectedWeapon());
          const next = weapons[(index + 1 + weapons.length) % weapons.length];
          return bridge.pushEdge({ kind: "equip", weapon: next });
        }
      }
    });
  });

  // 场景区单指拖动瞄向：用独立 pointerId，避免与摇杆互相抢占。
  let aimPointer: number | null = null;
  let aimLastX = 0;
  canvas.addEventListener("pointerdown", (event) => {
    if (!bridge.playing() || event.pointerType !== "touch") return;
    if (aimPointer !== null) return;
    aimPointer = event.pointerId;
    aimLastX = event.clientX;
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== aimPointer) return;
    bridge.rotateAim((event.clientX - aimLastX) * AIM_SENSITIVITY);
    aimLastX = event.clientX;
  });
  const endAim = (event: PointerEvent) => {
    if (event.pointerId === aimPointer) aimPointer = null;
  };
  canvas.addEventListener("pointerup", endAim);
  canvas.addEventListener("pointercancel", endAim);
}
