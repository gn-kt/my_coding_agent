// /rollback 纯逻辑单测（想法 #14）：定位（N/id/线外/越界 fail-loud）+ 协议成对硬校验
// （劈对拒 + 最近合法落点提示不自动滑）+ 换叶子白送链路（挂目标珠下 → 弃线自动线外、全树可见）
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertCutLegal,
  locateRollbackTarget,
  nearestLegalIndex,
  pendingCallsAt,
} from "../src/rollback.js";
import { pathFromLeaf, projectPath, renderTree } from "../src/projection.js";
import { detectBranch } from "../src/repl.js";
import type { Entry, MessageEntry, ToolCall } from "../src/types.js";

function msg(
  id: string,
  parentId: string | null,
  role: MessageEntry["message"]["role"],
  content: string,
  extra?: Partial<MessageEntry["message"]>,
): MessageEntry {
  return { id, parentId, type: "message", message: { role, content, ...extra } };
}

function call(id: string): ToolCall {
  return { id, type: "function", function: { name: "read_file", arguments: '{"path":"a.md"}' } };
}

// 手造树（追加序 = 真实时序，数组尾 u7 = 活跃叶）：
//   u1 → a2(tool_calls[c1,c2]) → t3 → t4 → u5 → b8(侧枝提问) → a9(线外讲解)
//                                            └── b10(注脚, 挂回分叉点) → a6 → u7
// 活跃路径 = u1,a2,t3,t4,u5,b10,a6,u7（8 颗）；线外 = b8,a9（老侧枝，收枝后摸不到）
const u1 = msg("u1", null, "user", "任务1");
const a2 = msg("a2", "u1", "assistant", "", { tool_calls: [call("c1"), call("c2")] });
const t3 = msg("t3", "a2", "tool", "结果1", { tool_call_id: "c1" });
const t4 = msg("t4", "t3", "tool", "结果2", { tool_call_id: "c2" });
const u5 = msg("u5", "t4", "user", "继续");
const b8 = msg("b8", "u5", "user", "【侧枝提问】投影——请解释这个概念");
const a9 = msg("a9", "b8", "assistant", "投影是……");
const b10: Entry = {
  id: "b10",
  parentId: "u5",
  type: "branch_summary",
  term: "投影",
  summary: "投影是路径重算出的视图",
  branchLeafId: "a9",
  passed: true,
};
const a6 = msg("a6", "b10", "assistant", "答好了");
const u7 = msg("u7", "a6", "user", "再继续");
const entries: Entry[] = [u1, a2, t3, t4, u5, b8, a9, b10, a6, u7];

// —— 定位：N 口径（1-based 正数序号）——

test("定位 N：第 3 颗 = t3（含 tool 结果珠）", () => {
  const { path, index } = locateRollbackTarget("3", entries);
  assert.equal(path.length, 8);
  assert.equal(path[index].id, "t3");
});

test("定位 N：第 1 颗 = 根；第 8 颗 = 当前叶（弃 0 颗合法）", () => {
  assert.equal(locateRollbackTarget("1", entries).path[0].id, "u1");
  const { path, index } = locateRollbackTarget("8", entries);
  assert.equal(path[index].id, "u7");
});

test("定位 N：0 与越界 fail-loud", () => {
  assert.throws(() => locateRollbackTarget("0", entries), /超出活跃路径范围/);
  assert.throws(() => locateRollbackTarget("9", entries), /超出活跃路径范围/);
});

// —— 定位：id 口径（线上校验，intent 反例 2）——

test("定位 id：u5 = 第 5 颗", () => {
  const { index } = locateRollbackTarget("u5", entries);
  assert.equal(index, 4);
});

test("定位 id：线外珠（老侧枝 b8）拒——人话指向 /tree", () => {
  assert.throws(() => locateRollbackTarget("b8", entries), /不在活跃路径上/);
});

test("定位 id：不存在的 id 拒——人话指向 /tree", () => {
  assert.throws(() => locateRollbackTarget("deadbee", entries), /找不到 id/);
});

test("空会话无从回滚", () => {
  assert.throws(() => locateRollbackTarget("1", []), /空会话/);
});

test("纯数字 id 撞 N（newId 全数字 ~2.3%/珠）：N 越界回退按 id 落点；线外报线外", () => {
  const digitLeaf = msg("12345678", "u7", "user", "全数字id珠"); // 数组尾 = 活跃叶
  const e2: Entry[] = [...entries, digitLeaf];
  const { path, index } = locateRollbackTarget("12345678", e2); // N=12345678 越界 → 回退 id 命中
  assert.equal(path[index].id, "12345678");
  const outside = msg("87654321", "a9", "user", "线外全数字"); // a9 本身线外
  const e3 = [...entries];
  e3.splice(e3.length - 1, 0, outside); // 插在数组尾之前——数组尾必须保持 u7（追加序=活跃叶）
  assert.throws(() => locateRollbackTarget("87654321", e3), /不在活跃路径上/);
});

// —— 协议成对硬校验：pending 计数（调用与结果不可分，compaction 切点同族铁律）——

test("pending：a2 处欠 2 张，t3 处欠 1 张，t4 处配平", () => {
  const { path } = locateRollbackTarget("7", entries);
  assert.equal(pendingCallsAt(path, 0), 0); // u1
  assert.equal(pendingCallsAt(path, 1), 2); // a2 开两张单
  assert.equal(pendingCallsAt(path, 2), 1); // t3 还了一张
  assert.equal(pendingCallsAt(path, 3), 0); // t4 配平
});

test("劈对拒：a2 落点非法，最近合法落点 = 第 1 颗 u1（提示不自动滑）", () => {
  const { path, index } = locateRollbackTarget("2", entries); // a2
  assert.throws(() => assertCutLegal(path, index), (e: Error) => {
    return /劈开了 工具调用\/结果 对/.test(e.message) && /第 1 颗 \[u1\]/.test(e.message) && /不自动滑/.test(e.message);
  });
});

test("劈对拒：t3 落点仍欠 c2 结果，最近合法 = u1", () => {
  const { path, index } = locateRollbackTarget("3", entries); // t3
  assert.throws(() => assertCutLegal(path, index), /最近合法落点是第 1 颗 \[u1\]/);
});

test("合法落点：t4（配平点）/ a6 / 当前叶全过", () => {
  const { path } = locateRollbackTarget("8", entries);
  assert.doesNotThrow(() => assertCutLegal(path, 3)); // t4
  assert.doesNotThrow(() => assertCutLegal(path, 6)); // a6
  assert.doesNotThrow(() => assertCutLegal(path, 7)); // u7
});

test("nearestLegalIndex 兜底：路径头恒合法（自家树根必是 user 珠）", () => {
  const { path } = locateRollbackTarget("8", entries);
  assert.equal(nearestLegalIndex(path, 2), 0);
});

// —— 换叶子白送链路（验收 2：投影 = 新树尾摸线重算，弃线线外；/tree 全树可见）——

test("rollback 后下一句挂目标珠下：弃线自动线外，投影只走新线", () => {
  const { path, index } = locateRollbackTarget("u5", entries);
  assertCutLegal(path, index);
  const fresh: Entry[] = [...entries, msg("new01", "u5", "user", "重来")]; // 下一句挂 u5 下（redirect 消费后）
  const newPath = pathFromLeaf(fresh, "new01");
  assert.deepEqual(newPath.map((e) => e.id), ["u1", "a2", "t3", "t4", "u5", "new01"]); // a6/u7/b8 全线外
  assert.equal(projectPath(newPath).length, 6); // 六条 message 投影零缺失
  assert.match(renderTree(fresh), /u7/); // /tree 仍显示全树含弃珠
  assert.match(renderTree(fresh), /b8/);
});

// —— /tree ★ 活跃线标记（回滚不改树，「脚下在哪条线」得标出来看）——

test("renderTree ★ 标记：活跃线带星，弃线与未传叶子时不标", () => {
  const fresh: Entry[] = [...entries, msg("new01", "u5", "user", "重来")];
  const marked = renderTree(fresh, "new01"); // 脚下 = 挂 u5 下的新珠（redirect 消费后）
  const starred = marked.split("\n").filter((l) => l.includes("★"));
  assert.deepEqual(
    starred.map((l) => (l.match(/\[([a-z0-9]+)\]$/) ?? [])[1]),
    ["u1", "a2", "t3", "t4", "u5", "new01"], // ★ 恰好整条活跃线，b8/a9/a6/u7 一颗不多
  );
  assert.doesNotMatch(marked.split("\n").find((l) => l.includes("a6")) ?? "", /★/); // 弃线不标
  assert.doesNotMatch(renderTree(fresh), /★/); // 不传叶子 = 老口径，零标（观测者格式不受影响）
});

// —— 判态白送（验收 4：同一把刀重算，带暗号判 explain = 正确语义不特判）——

test("rollback 后判态：主线落点 idle；侧枝线落点 explain（还原侧枝中）", () => {
  assert.equal(detectBranch(entries, "u5").state, "idle"); // 暗号珠 b8 在线外 → 干净线
  const inBranch = detectBranch(entries, "b8");
  assert.equal(inBranch.state, "explain"); // 回滚进暗号线 → 还原侧枝中
  assert.equal(inBranch.state === "explain" ? inBranch.term : "", "投影");
});
