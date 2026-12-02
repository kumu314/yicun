// 移动端触控层：虚拟摇杆 + 屏幕按钮 + 拖动瞄向。
// 只依赖 bindControls 暴露的注入接口；不 import 引擎/契约，不改桌面键鼠路径。
import type { WeaponId } from "../../contracts/v2/realtime.ts";
import { stickToMove } from "./touch-math.ts";

export interface TouchBridge {
  playing(): boolean;
  setVirtualMove(x: number, z: number): void;
  pushEdge(edge: { kind: "attack" | "dodge" | "parry" } | { kind: "equip"; weapon: WeaponId }): void;
  rotateAim(delta: number): void;
  pointAt(x: number, y: number): boolean;
  carriedWeapons(): readonly WeaponId[];
  selectedWeapon(): WeaponId;
  restart(): void;
  togglePause(): void;
  toggleLock(): void;
  switchCamera(): void;
}

const AIM_SENSITIVITY = 0.008; // 与 controls.ts 右键拖动一致

/** 仅粗指针设备安装触控 UI；桌面端完全不挂 DOM 监听器。 */
export function mountTouch(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  bridge: TouchBridge,
) {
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
        <!-- #108：「重」原在最右，正好压在主键「斩」上方（两行右对齐、间距仅 4px），
             点斩极易误触重开、丢掉当前对局。把「重」换到最左，离斩三个键位；
             正上方改成「锁」，最坏只是锁定目标，代价可控。CSS 与其它键位不动。 -->
        <button type="button" data-act="restart" aria-label="重开">重</button>
        <button type="button" data-act="camera" aria-label="切换镜头">镜</button>
        <button type="button" data-act="pause" aria-label="暂停">停</button>
        <button type="button" data-act="lock" aria-label="锁定">锁</button>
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
  let aimPointer: number | null = null;
  let aimLastX = 0;
  let viewportWidth = window.innerWidth;
  let viewportHeight = window.innerHeight;

  // A layout resize can become visible before the browser delivers its resize event.
  function syncViewport() {
    if (stickPointer === null && aimPointer === null) return;
    if (viewportWidth !== window.innerWidth || viewportHeight !== window.innerHeight) release();
  }

  function beginGesture() {
    syncViewport();
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;
  }

  function updateStick(clientX: number, clientY: number) {
    const rect = stick.getBoundingClientRect();
    const radius = rect.width * 0.345;
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const move = stickToMove(dx, dy, radius);
    bridge.setVirtualMove(move.x, move.z);
    knob.style.transform = `translate(${move.x * radius}px, ${-move.z * radius}px)`;
  }
  function releaseStick() {
    const pointer = stickPointer;
    stickPointer = null;
    if (pointer !== null && stick.hasPointerCapture(pointer)) stick.releasePointerCapture(pointer);
    bridge.setVirtualMove(0, 0);
    knob.style.transform = "";
    stick.classList.remove("pressed");
  }
  stick.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || !bridge.playing() || stickPointer !== null) return;
    beginGesture();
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

  pad.querySelectorAll<HTMLButtonElement>(".touch-actions button").forEach((btn) => {
    btn.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      event.preventDefault();
      event.stopPropagation();
      // 重开与暂停是「随时可点」的两个键：暂停面板要靠暂停键恢复，
      // 结算面板要靠重开键再战。playing() 只能拦「战斗中的操作键」，
      // 放在这两个之后判断，否则一按暂停就把自己锁死在暂停态。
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
  canvas.addEventListener("pointerdown", (event) => {
    if (!bridge.playing() || event.pointerType !== "touch") return;
    if (aimPointer !== null) return;
    beginGesture();
    aimPointer = event.pointerId;
    aimLastX = event.clientX;
    canvas.setPointerCapture(event.pointerId);
    bridge.pointAt(event.clientX, event.clientY);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== aimPointer) return;
    if (!bridge.pointAt(event.clientX, event.clientY)) {
      bridge.rotateAim((event.clientX - aimLastX) * AIM_SENSITIVITY);
    }
    aimLastX = event.clientX;
  });
  function releaseAim() {
    const pointer = aimPointer;
    aimPointer = null;
    if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  }
  const endAim = (event: PointerEvent) => {
    if (event.pointerId === aimPointer) releaseAim();
  };
  canvas.addEventListener("pointerup", endAim);
  canvas.addEventListener("pointercancel", endAim);
  canvas.addEventListener("lostpointercapture", endAim);

  function release() {
    releaseStick();
    releaseAim();
  }
  window.addEventListener("resize", release);
  matchMedia("(orientation: portrait)").addEventListener("change", release);
  return { release, syncViewport };
}
