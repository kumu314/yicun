// 《一寸》#12 资产逐帧验收台（由 Vite 提供服务；不是正式游戏入口）
// 用与正式入口相同的 loadArtwork/mountFigure/mountArms API 逐组采样动画分段，
// 输出 window.__VERDICT 供外部读取：
//   - frames: 与 art/README.md 分段表对应的采样帧读数（手骨/挂点/根骨世界坐标）
//   - socketGapR/L: 挂点与手骨距离（武器脱手检查，应≈0）
//   - handRAmplitude: 起手帧->有效帧右手位移（动作是否真实发生）
//   - stepSlide: step 全程根骨水平位移（滑步检查，|值|应≈0，位移由引擎驱动）
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { loadArtwork, mountFigure, mountArms } from "./artwork";
import type { Bone } from "@babylonjs/core/Bones/bone";

// 验收台把读数挂在 window 上供外部（E 的复核脚本 / 手动验收）读取，
// 需要给 tsc 声明这两个全局字段的类型。
declare global {
  interface Window {
    scene: Scene;
    __VERDICT: unknown;
  }
}

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
window.scene = scene;
const camera = new ArcRotateCamera("c", 1.2, 1.2, 4, new Vector3(0, 0.9, 0), scene);
camera.attachControl(canvas, true);
new HemisphericLight("h", new Vector3(0, 1, 0), scene).intensity = 0.9;
CreateGround("g", { width: 8, height: 8 }, scene);

// 分段表：来自 art/README.md（1 基帧号 -> 引擎 goToFrame 直接使用）
const SEGMENTS: Record<string, { range: string; marks: [number, number, number] }> = {
  idle:         { range: "1–61", marks: [1, 30, 61] },
  step:         { range: "1–33", marks: [1, 16, 33] },
  sword_cut:    { range: "1–26", marks: [4, 9, 20] },   // 1–7 起手 / 8–11 有效 / 12–25 收招
  spear_thrust: { range: "1–39", marks: [6, 14, 28] },  // 1–11 / 12–16 / 17–38
  whip_cast:    { range: "1–39", marks: [6, 13, 28] },  // 1–10 / 11–15 / 16–38
  bow_draw:     { range: "1–44", marks: [10, 19, 36] }, // 1–18 蓄力 / 19 放箭
  sword_parry:  { range: "1–15", marks: [1, 4, 12] },
  hit:          { range: "1–15", marks: [2, 5, 12] },
};

async function main() {
  const { figures, arms } = await loadArtwork(scene);
  const root = new TransformNode("probe", scene);
  const figure = mountFigure(figures, "probe", root);
  const armSet = mountArms(arms, "probe", root);

  // 挂点/武器原点对齐检查：arms 的握把原点应对到挂点
  armSet.sword.parent = figure.socket;
  armSet.spear.parent = figure.socket;
  // #51：四兵器同场。鞭挂右手（与剑/枪错位摆放便于目视），弓挂左手（bow_draw 左手持弓右手拉弦）。
  const byName = (suffix: string) => {
    const node = scene.transformNodes.find((n) => n.name.endsWith("/" + suffix));
    if (!node) throw Error("Missing arms node: " + suffix);
    return node;
  };
  const whip = byName("whip");
  const bow = byName("bow");
  const socketL = byName("weapon_socket_l");
  whip.parent = figure.socket;
  whip.position = new Vector3(-0.07, 0, 0.05);
  armSet.sword.position = new Vector3(0, 0, 0.02);
  armSet.spear.position = new Vector3(0.07, 0, 0.05);
  bow.parent = socketL;
  bow.position = new Vector3(0, 0, 0.03);

  const skel = figure.meshes.map((m) => m.skeleton).find(Boolean);
  const bone = (name: string): Bone | undefined =>
    skel?.bones.find((b) => b.name === name);

  const P = (o: { getAbsolutePosition(): Vector3 }) => {
    const v = o.getAbsolutePosition();
    return [+v.x.toFixed(4), +v.y.toFixed(4), +v.z.toFixed(4)];
  };
  const dist = (a: number[], b: number[]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const verdict: Record<string, unknown> = {};
  for (const name of Object.keys(SEGMENTS)) {
    const seg = SEGMENTS[name];
    const frames: Record<number, Record<string, unknown>> = {};
    for (const f of seg.marks) {
      figure.animate(name, (f - 1) / 30, 0); // progress 以 30 帧尺度传入
      scene.render();
      frames[f] = {
        handR: bone("hand.R") ? P(bone("hand.R")!) : null,
        handL: bone("hand.L") ? P(bone("hand.L")!) : null,
        sockR: P(figure.socket),
        sockL: P(socketL),
        root: skel?.bones[0] ? P(skel.bones[0]) : null,
      };
    }
    const [a, mid, z] = seg.marks;
    verdict[name] = {
      range: seg.range,
      socketGapR: +dist(frames[a].sockR as number[], frames[a].handR as number[]).toFixed(4),
      socketGapR_mid: +dist(frames[mid].sockR as number[], frames[mid].handR as number[]).toFixed(4),
      socketGapL: +dist(frames[a].sockL as number[], frames[a].handL as number[]).toFixed(4),
      socketGapL_mid: +dist(frames[mid].sockL as number[], frames[mid].handL as number[]).toFixed(4),
      handRAmplitude: +dist(frames[a].handR as number[], frames[mid].handR as number[]).toFixed(4),
      stepSlide: name === "step" && frames[a].root && frames[z].root
        ? +Math.hypot(
            (frames[z].root as number[])[0] - (frames[a].root as number[])[0],
            (frames[z].root as number[])[2] - (frames[a].root as number[])[2],
          ).toFixed(4)
        : null,
      frames,
    };
  }
  // #51 加密采样：鞭展开有效窗（whip_cast 11–15 帧，右手挂点）与弓放箭窗（bow_draw 17–21 帧，19 帧放箭，左手持弓）。
  // 动画帧号与模拟 tick 一一对应（art/README.md），此处用 goToFrame 直取精确帧，
  // 不走 mountFigure.animate 的 progress 换算（该公式为 #40 已签收读数的口径，保持不动）。
  const rawClip = (suffix: string) => {
    const g = scene.animationGroups.find((x) => x.name.endsWith("/" + suffix));
    if (!g) throw Error("Missing clip: " + suffix);
    g.stop();
    g.start(false, 1, g.from, g.to);
    return g;
  };
  const dense: Record<string, Record<number, Record<string, number | null>>> = {
    whipUnfurl: {}, bowRelease: {},
  };
  for (const f of [11, 12, 13, 14, 15]) {
    const g = rawClip("whip_cast");
    g.goToFrame(f);
    g.pause();
    scene.render();
    dense.whipUnfurl[f] = {
      socketGapR: +dist(P(figure.socket), P(bone("hand.R")!)).toFixed(4),
      handR: P(bone("hand.R")!)[1],
    };
  }
  for (const f of [17, 18, 19, 20, 21]) {
    const g = rawClip("bow_draw");
    g.goToFrame(f);
    g.pause();
    scene.render();
    dense.bowRelease[f] = {
      socketGapL: +dist(P(socketL), P(bone("hand.L")!)).toFixed(4),
      socketGapR: +dist(P(figure.socket), P(bone("hand.R")!)).toFixed(4),
      handL: P(bone("hand.L")!)[1],
      handR: P(bone("hand.R")!)[1],
    };
  }
  verdict.whipUnfurl = dense.whipUnfurl;
  verdict.bowRelease = dense.bowRelease;
  window.__VERDICT = verdict;
  const done = document.getElementById("done");
  if (done) done.textContent = "VERDICT_READY";
}

main().catch((e) => {
  const done = document.getElementById("done");
  if (done) done.textContent = "FAILED: " + e;
});
engine.runRenderLoop(() => scene.render());
