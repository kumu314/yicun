// #71 复核补充：用运行时的骨骼世界坐标量「移动中的落地脚漂移」（脚滑证据）。
//
// 为什么不用验收台的 stepSlide：那是 step 片段首尾的**根骨**水平位移，只能说明片段本身不位移，
// 证明不了「引擎推着角色走时，落地脚相对地面是否打滑」。这里在真游戏里按住 W，逐帧读
// root / shin.L / shin.R 的世界坐标：落地脚（世界 Y 更低的那只）在着地帧的世界水平位移应 ≈ 0。
//
// 采样用假时钟按 33 ms 定步推进（与游戏 30 tick/s 对齐），避免软渲染下帧间隔抖动。
// 前置：`npm run dev`（脚本只挂 dev server，生产包不含 __yicunScene 句柄）。
// 用法：CHROME_PATH=<浏览器> node scripts/measure-foot-slide.mjs [url]
import { chromium } from "playwright-core";

const url = process.argv[2] || process.env.GAME_URL || "http://127.0.0.1:5173/";
const args = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
];

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  headless: true,
  args,
});
const page = await browser.newPage({ viewport: { width: 1100, height: 680 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  // dev server 下缺失的 favicon/字体等资源 404 与玩法无关，不计入错误。
  if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
});

try {
  const epoch = new Date("2026-01-01T00:00:00Z");
  await page.clock.install({ time: epoch });
  await page.clock.pauseAt(new Date(+epoch + 1000));

  await page.goto(url);
  await page.locator("#stage[data-ready=true]").waitFor({ timeout: 20000 });

  const hasHandle = await page.evaluate(() => Boolean(window.__yicunScene));
  if (!hasHandle) throw Error("缺少 __yicunScene：请用 dev server（npm run dev）打开，生产构建不含该句柄");

  await page.locator("#enter").click({ force: true });
  await page.clock.runFor(200);

  // 逐帧采集：traveller/ 前缀且带骨架的网格 = 玩家。骨骼坐标是模型空间，
  // 乘上网格世界矩阵才是渲染出来的世界坐标（角色位移在父节点上，不在骨骼里）。
  await page.evaluate(() => {
    const scene = window.__yicunScene;
    const mesh = scene.meshes.find((m) => m.name.startsWith("traveller/") && m.skeleton);
    if (!mesh) throw Error("找不到玩家骨架");
    const skel = mesh.skeleton;
    const named = (name) => {
      const bone = skel.bones.find((b) => b.name === name);
      if (!bone) throw Error("缺少骨骼: " + name);
      return bone;
    };
    const bones = { root: named("root"), l: named("shin.L"), r: named("shin.R") };
    const world = (bone) => {
      const p = bone.getAbsolutePosition();
      const m = mesh.getWorldMatrix().m;
      return [
        p.x * m[0] + p.y * m[4] + p.z * m[8] + m[12],
        p.x * m[1] + p.y * m[5] + p.z * m[9] + m[13],
        p.x * m[2] + p.y * m[6] + p.z * m[10] + m[14],
      ];
    };
    window.__footSamples = [];
    scene.onAfterRenderObservable.add(() => {
      window.__footSamples.push({ root: world(bones.root), l: world(bones.l), r: world(bones.r) });
    });
  });

  await page.clock.runFor(33);
  await page.keyboard.down("w");
  for (let i = 0; i < 60; i++) await page.clock.runFor(33);
  await page.keyboard.up("w");
  await page.clock.runFor(66);

  const samples = await page.evaluate(() => window.__footSamples);
  if (samples.length < 10) throw Error("采样帧太少: " + samples.length);

  const hd = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  const rows = [];
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    const planted = cur.l[1] <= cur.r[1] ? "L" : "R";
    const wasPlanted = prev.l[1] <= prev.r[1] ? "L" : "R";
    rows.push({
      rootStep: +hd(prev.root, cur.root).toFixed(5),
      footStep: +hd(prev[planted === "L" ? "l" : "r"], cur[planted === "L" ? "l" : "r"]).toFixed(5),
      samePlanted: planted === wasPlanted,
      planted,
      footY: +cur[planted === "L" ? "l" : "r"][1].toFixed(4),
    });
  }

  const same = rows.filter((r) => r.samePlanted);
  const totalRoot = rows.reduce((s, r) => s + r.rootStep, 0);
  const foot = same.map((r) => r.footStep).sort((a, b) => a - b);
  const q = (p) => +foot[Math.min(foot.length - 1, Math.floor(foot.length * p))].toFixed(5);
  const summary = {
    frames: rows.length,
    stanceFrames: same.length,
    rootTravel: +totalRoot.toFixed(3),
    rootPerFrame: +(totalRoot / rows.length).toFixed(5),
    plantedFootStepPerFrame: {
      mean: +(foot.reduce((a, b) => a + b, 0) / foot.length).toFixed(5),
      p50: q(0.5),
      p95: q(0.95),
      max: foot.at(-1),
    },
    errors,
  };
  console.log(JSON.stringify({ summary, firstRows: rows.slice(0, 24) }, null, 1));
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
