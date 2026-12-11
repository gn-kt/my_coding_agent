// rollback.ts —— /rollback 纯逻辑（想法 #14）：定位 + 配平校验，零 IO 零状态。
// 回滚 = 换叶子不删珠：这里只算「落到哪颗、落点合不合法」；设 redirect 和重算判态在 repl.ts，
// 旧珠一颗不删——弃线由投影（摸线）自动变线外，/tree 原样可见。
import type { Entry } from "./types.js";
import { entryLabel, pathFromLeaf } from "./projection.js";
import { tailId } from "./explain.js";

// 协议成对硬校验（与 compaction 切点同一条铁律：调用与结果不可分）：
// 从路径头扫到落点（含落点）——assistant 带 tool_calls 各欠一张结果，role="tool" 还一张账。
// 落点处 pending ≠ 0 = 落点劈在 调用/结果 对中间，下一句投影必炸协议 400。
export function pendingCallsAt(path: Entry[], uptoIncl: number): number {
  let pending = 0;
  for (let i = 0; i <= uptoIncl; i++) {
    const e = path[i];
    if (e.type !== "message") continue;
    if (e.message.role === "assistant" && e.message.tool_calls) pending += e.message.tool_calls.length;
    else if (e.message.role === "tool") pending -= 1;
  }
  return pending;
}

// 最近合法落点：从落点往前找第一个配平位置（含落点自己），返回路径下标。
// 循环走尽仍没配平点 = 树协议损坏（root 都不配平）——fail-loud 拒绝，不静默给误导落点（OCR 应修）
export function nearestLegalIndex(path: Entry[], k: number): number {
  for (let i = k; i >= 0; i--) {
    if (pendingCallsAt(path, i) === 0) return i;
  }
  throw new Error("整条活跃路径（含根）找不到配平点——会话树协议损坏");
}

// 落点配平校验：非法 = fail-loud + 人话提示最近合法落点（**不自动滑**——滑 = 替用户做决定，
// intent 反例 1 的 12-06 spec 审查钉；与全项目 fail-loud 口径一致）。
export function assertCutLegal(path: Entry[], index: number): void {
  if (pendingCallsAt(path, index) === 0) return;
  const near = nearestLegalIndex(path, index);
  throw new Error(
    `回滚失败：落点劈开了 工具调用/结果 对（第 ${index + 1} 颗还欠着工具结果）` +
      `——最近合法落点是第 ${near + 1} 颗 [${path[near].id}] ${entryLabel(path[near])}` +
      `（不自动滑，请带该 id 重试）`,
  );
}

// /rollback <id|N> 定位：N = 活跃路径第 N 颗（1-based）；id = 必须在活跃路径上（线外珠不可落点，
// intent 反例 2）。全部 fail-loud 人话报错。返回活跃路径（根→叶序）与落点下标。
export function locateRollbackTarget(arg: string, entries: Entry[]): { path: Entry[]; index: number } {
  const leafId = tailId(entries);
  if (leafId === null) throw new Error("空会话无从回滚");
  const path = pathFromLeaf(entries, leafId);

  if (/^\d+$/.test(arg)) {
    const n = Number(arg);
    if (n >= 1 && n <= path.length) return { path, index: n - 1 };
    // 纯数字也可能是 8 位 id（newId = randomUUID().slice(0, 8)，全数字概率 ~2.3%/珠）——
    // N 越界时回退按 id 找：在树里 = 按 id 口径走（线上校验照过）；不在树里才报 N 越界（OCR 应修）
    if (entries.some((e) => e.id === arg)) {
      const idx = path.findIndex((e) => e.id === arg);
      if (idx !== -1) return { path, index: idx };
      throw new Error(`回滚失败：${arg} 不在活跃路径上（线外珠不可作为落点）——/tree 查活跃线上的 id`);
    }
    throw new Error(`回滚失败：第 ${n} 颗超出活跃路径范围（1-${path.length}）`);
  }

  const idx = path.findIndex((e) => e.id === arg);
  if (idx === -1) {
    const known = entries.some((e) => e.id === arg);
    throw new Error(
      known
        ? `回滚失败：${arg} 不在活跃路径上（线外珠不可作为落点）——/tree 查活跃线上的 id`
        : `回滚失败：找不到 id=${arg}——/tree 查看全树 id`,
    );
  }
  return { path, index: idx };
}
