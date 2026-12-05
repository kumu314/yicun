# 左胸印章的验收证据

- `chest.png`：`art/acceptance.html` 运行时截图（1100×900 里裁 `(532,260)-(624,352)` 后放大 8 倍）。相机为 `ArcRotateCamera(alpha 1.2, beta 1.2, radius 4)`，正面上方偏右机位。印面在人物左胸（面向镜头时的画面右侧），与交叉绑带分处两侧。
- `verdict.json`：同一次运行写出的 `window.__VERDICT` 原样存档，含 8 组动作与两个加密窗的挂点距离、根骨位移。

复跑：`npx vite` 后打开 `http://127.0.0.1:5173/art/acceptance.html`，`#done` 变为 `VERDICT_READY` 即完成；读数由页面写入 `window.__VERDICT`。

读数摘要（与 #12 基线逐项一致）：

| 动作 | socketGapR | socketGapL | 备注 |
|---|---|---|---|
| `idle` `step` `sword_cut` `spear_thrust` `whip_cast` `bow_draw` `sword_parry` `hit` | 0.0356–0.0358 m | 0.0356–0.0358 m | 全程恒定，无脱手 |
| `step` | — | — | 根骨水平位移 0.0000 m，无脚滑 |
