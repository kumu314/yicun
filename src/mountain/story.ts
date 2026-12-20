// 送信主线的最小剧情数据：六片路引、开场动机、三结局短句。
// 不做对话系统；所有文本都短，表现交给旗、火、声音与镜头。

import type { Ending } from "./world.ts";

export const OPENING = "行者的活：把信送上山顶。别拆开。";

export const FRAGMENTS: Readonly<Record<string, Readonly<{ title: string; text: string }>>> = {
  foothill: {
    title: "第一片 · 哨卡",
    text: "哨卡换防的时辰写在挑夫的草鞋上，匪徒连这个也要抢。",
  },
  "pine-ambush": {
    title: "第二片 · 松林",
    text: "绊索是猎户的手艺。他们被逼着教匪徒下套，换一口粮。",
  },
  "creek-ford": {
    title: "第三片 · 渡口",
    text: "石梁是村里凑钱修的，如今过桥要交买路钱。",
  },
  "cliff-pass": {
    title: "第四片 · 隘口",
    text: "枪手原是护山的团丁。旗换了，人没换。",
  },
  stockade: {
    title: "第五片 · 寨门",
    text: "寨门的木料来自山下祠堂，拆的是「义」字旧匾。",
  },
  summit: {
    title: "第六片 · 山顶",
    text: "收信人姓名被烟熏黑了，只剩「山顶寨主」四个字。",
  },
};

export const ENDINGS: Readonly<Record<Ending, Readonly<{ title: string; text: string }>>> = {
  give: {
    title: "把信给他",
    text: "你把信递过去。他读完，旗降了，鼓也停了。",
  },
  burn: {
    title: "当面烧掉",
    text: "你把信放进火盆。纸灰升起来，他第一次没有拔刀。",
  },
  read: {
    title: "自己拆开",
    text: "你拆开信。里面只有一句：山上的「义」，早已不是当年的义。",
  },
};

export const CAMP_NOTES: Readonly<Record<string, string>> = {
  foothill: "哨卡已清：挑夫重新上路",
  "pine-ambush": "松林已清：猎户收回绊索",
  "creek-ford": "渡口已清：过桥不再收钱",
  "cliff-pass": "隘口已清：团丁放下枪",
  stockade: "寨门已开：山路通了",
  summit: "山顶已清：信已到寨主面前",
};

export const FRAGMENT_ORDER = ["foothill", "pine-ambush", "creek-ford", "cliff-pass", "stockade", "summit"] as const;
