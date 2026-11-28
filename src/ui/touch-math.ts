// 触控输入层的纯函数：只做向量/边沿的换算，不碰 DOM、引擎与共享契约。
// 抽成纯函数便于自动化验证，且桌面键鼠路径完全不经过这里。

export interface StickVector {
  readonly x: number;
  readonly z: number;
}

/** 把摇杆像素位移换算成归一化移动向量（长度 ≤ 1），与 WASD 的本地坐标语义一致。 */
export function stickToMove(dx: number, dy: number, radius: number): StickVector {
  if (!(radius > 0)) return { x: 0, z: 0 };
  // 屏幕上：右为 +x，上为 -y → 游戏里上/前对应 +z，故取 -dy。
  let x = dx / radius;
  let z = -dy / radius;
  const length = Math.hypot(x, z);
  if (length > 1) {
    x /= length;
    z /= length;
  }
  // 消除 -0，避免与 0 的严格比较不一致（数值语义无差异）。
  return { x: x === 0 ? 0 : x, z: z === 0 ? 0 : z };
}

/** 键盘移动向量与虚拟摇杆向量叠加，再按镜头朝向旋转，产出 InputFrame.move。 */
export function composeMove(
  keyboardX: number,
  keyboardZ: number,
  virtualX: number,
  virtualZ: number,
  referenceYaw: number,
): StickVector {
  let x = keyboardX + virtualX;
  let z = keyboardZ + virtualZ;
  const length = Math.max(1, Math.hypot(x, z));
  const sin = Math.sin(referenceYaw);
  const cos = Math.cos(referenceYaw);
  return {
    x: (x * cos + z * sin) / length,
    z: (z * cos - x * sin) / length,
  };
}
