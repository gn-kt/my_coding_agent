# spec：Phase 3+ 想法#14——会话回滚 `/rollback` + `/unrevert`（换叶子不删珠）

> 上游：`docs/intent.md`（#14，2026-12-06 用户确认；2026-12-11 spec 审查钉两处）· 想法池 #14 · 2026-12-11 开工
> 红线对照：append-only 红线 ✅——rollback **零写入**，纯内存 redirect；少做做成架构 ✅——「数组尾 = 叶子指针」语义白送一半，投影 / 观测者 / detectBranch 全部零改动自动看到回滚视图。
> 口诀锚点：**回滚不回树，回的是「脚下这条线」**——旧珠一颗不删，下一句挂到目标珠下，弃线自动线外。

## 一、方案选型（4 处，已定）

| 决策点 | 方案 | 选定 |
|------|------|------|
| 回滚动作落在哪层 | ① 写「回滚标记珠」落盘 ② REPL 内存 redirect（下一句 parent=目标珠）③ 改写旧行 | **②**——③ 违反 append-only 红线直接排除；① 是将来升级（intent 范围外已标价：rollback 后 /exit 不输入 = 回滚丢失）；② 零写入，且「数组尾 = 叶子」语义让投影/观测者白送 |
| 非法落点处置 | ① 自动滑到最近合法珠 ② fail-loud 报错 + 人话提示最近合法落点 | **②**（12-06 spec 审查钉，intent 已改）——自动滑 = 替用户做决定，与全项目 fail-loud 口径不一致 |
| 暗号语义 | ① 只许回滚到「干净主线珠」 ② 回滚后判态 = detectBranch 走 根..目标 路径，带暗号判 explain = 正确语义不特判 | **②**（12-06 spec 审查钉，跟 intent 版）——① 是坑注：白造一个限制 + 第二套判态逻辑（两法官打架是站 5 亲手撞过的坑） |
| N 参数语义 | ① 活跃路径 1-based 正数序号 ② 倒数第 N 颗 | **①**——「回到第 3 颗」是自然语言直觉；`/tree` 每行带 id，id 定位始终可用 |

## 二、核心模型

```ts
// repl.ts —— redirect 状态（唯一新状态，生命周期 = 本次 REPL 进程，不落盘）
let leafOverride: string | null = null;  // 非空 = 下一句挂这个 id 下（换叶子不删珠）
let revertOldTail: string | null = null; // /unrevert 的回程票：rollback 时刻的数组尾 id

// /rollback <id|N> 五步：摸线定位 → 线上校验 → 配平校验 → 设 redirect → 重算判态
// ① 定位：N（纯数字）= 活跃路径第 N 颗（1-based，pathFromLeaf(entries, tailId)），越界 fail-loud
//         id = entries 里查 id（找不到 fail-loud）→ 再查在活跃路径上（线外 fail-loud，intent 反例 2）
// ② 配平（intent 反例 1，协议成对硬校验同族）：从路径头扫到落点，pending 计数——
//         assistant 带 tool_calls → pending += calls.length；role="tool" → pending -= 1
//         落点处 pending ≠ 0 = 劈开了 调用/结果 对 → fail-loud + 提示最近合法落点（不自动滑）
// ③ 落点：leafOverride = 目标 id；revertOldTail = 旧数组尾 id
// ④ 判态：mode = detectBranch(entries, 目标id)——同一把刀重算，白送：暗号在线上→explain，不在→idle
// ⑤ 人话：回滚到哪颗（entryLabel）/ 弃了几颗 / 被弃线 /tree 原样可见 / /unrevert 可回

// /unrevert：revertOldTail 非空 → leafOverride = revertOldTail（下一句挂回老尾），票清空；
//            空 → 「没有可撤销的回滚」。mode 同样重算（老线可能带暗号 → explain 是正确语义）。

// 下一句分派（leafOverride 仅有的两个消费点，消费后清空——redirect 是一次性票，
// 下一句入树后数组尾 = 新珠，叶子指针自然接管，redirect 归零）：
//   idle   → runAgent({ ..., parentOverride: leafOverride })
//   explain → talk(..., parentOverride: leafOverride)   // 回滚到侧枝线上继续追问

// agent.ts —— runAgent 签名 +1 参：parentOverride?: string | null
//   lastId = parentOverride ?? (数组尾) —— 只决定第一颗任务珠挂点，之后照旧数组尾链
// explain.ts —— talk 签名 +1 参：parentOverride?: string | null
//   第一颗 q 珠 parent = parentOverride ?? tailId(entries)，之后照旧
// repl.ts —— detectBranch 加可选叶子：detectBranch(entries, leafId = tailId(entries))
//   resume 路径零变化；rollback/unrevert 后传目标 id 重算判态
```

## 三、改动清单（文件级）

| 文件 | 改动 | 说明 |
|------|------|------|
| `repl.ts` | `/rollback` `/unrevert` 命令 + redirect 两变量 + 下一句分派传参 + HELP 文本 + `detectBranch` 加参 | 主战场 |
| `agent.ts` | `runAgent` 签名 +1 参（1 行） | 第一颗珠挂点 |
| `explain.ts` | `talk` 签名 +1 参（1 行） | 第一颗珠挂点 |
| `projection.ts` / `session.ts` / `types.ts` / `watch.ts` / `main.ts` | **零改动** | 摸线/投影/校验/观测者/入口全白送——回滚视图 = 新树尾摸线重算，v2.0 起就是这口径 |

## 四、验收标准（intent 5 条 → 证据落点）

| # | 标准 | 证据 |
|---|------|------|
| 1 | 回滚后 jsonl 字节**只增不改**（append-only 实证） | 单测：rollback 零写入断言；真跑：回滚前后文件字节数不变，下一句入树后才增长 |
| 2 | 回滚后投影 = 新树尾摸线重算，被弃珠全部线外；`/tree` 仍显示全树含弃线 | 单测：挂目标珠下 → pathFromLeaf 不含弃珠 + renderTree 全树可见 |
| 3 | tool_calls 配平：落点不在 调用/结果 对中间（劈对 fail-loud + 提示最近合法落点，不自动滑）；线外 id / N 越界 fail-loud | 单测：tool 结果珠落点 / 半配平点 / 线外 id / N 越界四反例 |
| 4 | 回滚后 resume 三动作 + detectBranch 判态正确（干净线 idle / 带暗号线 explain） | 单测：暗号线落点 → explain；主线落点 → idle；真跑：--resume 还原 |
| 5 | `/unrevert` 一次成功回到老线（同会话内） | 单测 + 真跑：unrevert 后下一句挂回老树尾 |

## 五、范围外（照 intent 明码标价，不实现）

- opencode 的文件层回滚（快照/patch 反向）——MVP 只回对话视图不动工作区文件
- rollback 后直接 `/exit` 不输入 = 回滚丢失（redirect 只在 REPL 内存，resume 沿老线）——将来可升级为落盘标记珠
- `/unrevert` 只在同 REPL 会话有效；多次 `/rollback` 取最近一张回程票
- 跨 compaction 珠回滚 = 原文重进上下文（原文永不毁的赠送，非 bug）
