// approval 判定单矩阵单测（想法 #9：L0 三面单 × 两档 + L1 策略表）：围挡越界 / 只读白名单 /
// opaque 降级 / parse-fail / 读类围挡（围挡随工具不随场景）/ 方案 A 结果正文
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideGate,
  isInsideWorkspace,
  denyResult,
  blockResult,
  isYes,
  parseToolArgs,
} from "../src/approval.js";
import type { ToolCall } from "../src/types.js";

const ROOT = "D:/tmp/work"; // 围挡根（win32 语义：异盘绝对路径判越界）

// —— L0 既有口径（验收 5：write_file 围挡与 y/n 行为与 v3.3 一致）——

test("safe 档 read_file 界内直放零弹卡", () => {
  const d = decideGate("read_file", { path: "notes/a.md" }, "safe", ROOT);
  assert.equal(d.kind, "pass");
});

test("safe 档 write 问人——ask 面单带参数摘录", () => {
  const w = decideGate("write_file", { path: "notes/a.md", content: "x" }, "safe", ROOT);
  assert.equal(w.kind, "ask");
  if (w.kind === "ask") assert.match(w.prompt, /notes\/a\.md/);
});

test("safe 档写类命令问人（人审保留）", () => {
  const e = decideGate("execute_command", { command: "rm -rf draft" }, "safe", ROOT);
  assert.equal(e.kind, "ask");
  if (e.kind === "ask") assert.match(e.prompt, /rm -rf draft/);
});

test("yolo 档三工具全直放零弹卡（读类带界内路径）", () => {
  assert.equal(decideGate("read_file", { path: "notes/a.md" }, "yolo", ROOT).kind, "pass");
  assert.equal(decideGate("write_file", { path: "notes/a.md" }, "yolo", ROOT).kind, "pass");
  assert.equal(decideGate("execute_command", { command: "dir" }, "yolo", ROOT).kind, "pass");
});

test("write_file 围挡越界两档都 block，yolo 不豁免", () => {
  for (const mode of ["safe", "yolo"] as const) {
    const up = decideGate("write_file", { path: "../escape.txt" }, mode, ROOT); // .. 漂移
    assert.equal(up.kind, "block");
    if (up.kind === "block") assert.match(up.reason, /工作区 .* 之外/);

    const abs = decideGate("write_file", { path: "C:/elsewhere/x.txt" }, mode, ROOT); // 异盘绝对
    assert.equal(abs.kind, "block");
  }
});

test("write_file 缺 path / 非字符串 path → block（强转造假与缺失静默都封死）", () => {
  for (const bad of [{}, { path: "" }, { path: "   " }, { path: ["../escape.txt"] }, { path: { evil: 1 } }]) {
    const d = decideGate("write_file", bad as Record<string, unknown>, "yolo", ROOT);
    assert.equal(d.kind, "block");
    if (d.kind === "block") assert.match(d.reason, /path/);
  }
});

// —— L1 读类判定单（围挡随工具不随场景：主线侧枝同一条法）——

test("读类界外 block，两档不豁免（验收口径：主线 read_file 行为变化点）", () => {
  for (const mode of ["safe", "yolo"] as const) {
    assert.equal(decideGate("read_file", { path: "../secret.txt" }, mode, ROOT).kind, "block");
    assert.equal(decideGate("read_file", { path: "C:/elsewhere/x.txt" }, mode, ROOT).kind, "block");
    assert.equal(decideGate("list_dir", { dir: "D:/temp" }, mode, ROOT).kind, "block");
    assert.equal(decideGate("grep", { pattern: "x", dir: "../outside" }, mode, ROOT).kind, "block");
  }
});

test("读类缺路径 / 非字符串路径 → block（围挡算不出 = 宁拦不放）", () => {
  for (const bad of [{}, { path: "" }, { path: "   " }, { path: ["x"] }]) {
    const d = decideGate("read_file", bad as Record<string, unknown>, "safe", ROOT);
    assert.equal(d.kind, "block");
    if (d.kind === "block") assert.match(d.reason, /围挡无从核对/);
  }
  const ld = decideGate("list_dir", {}, "safe", ROOT);
  assert.equal(ld.kind, "block");
  const g = decideGate("grep", { pattern: "x", dir: 42 }, "safe", ROOT);
  assert.equal(g.kind, "block");
});

test("读类界内 pass；grep 无 dir = 缺省工作区根，天然界内 pass", () => {
  assert.equal(decideGate("list_dir", { dir: "src" }, "safe", ROOT).kind, "pass");
  assert.equal(decideGate("grep", { pattern: "x" }, "safe", ROOT).kind, "pass");
  assert.equal(decideGate("grep", { pattern: "x", dir: "src" }, "safe", ROOT).kind, "pass");
});

// —— L1 命令判定单（execute_command 拆 argv 后有得判）——

test("验收 1：safe 档界内只读命令免弹卡直执行", () => {
  assert.equal(decideGate("execute_command", { command: "dir" }, "safe", ROOT).kind, "pass");
  assert.equal(decideGate("execute_command", { command: "cat notes/a.md" }, "safe", ROOT).kind, "pass");
  assert.equal(decideGate("execute_command", { command: 'dir "my folder"' }, "safe", ROOT).kind, "pass");
  assert.equal(decideGate("execute_command", { command: "DIR /w" }, "safe", ROOT).kind, "pass"); // 大小写不敏感
});

test("验收 1 反例：safe 档写类命令仍弹卡（del/mkdir 不豁免）", () => {
  for (const cmd of ["del x.txt", "mkdir sub", "node script.js"]) {
    const d = decideGate("execute_command", { command: cmd }, "safe", ROOT);
    assert.equal(d.kind, "ask");
    if (d.kind === "ask") assert.match(d.prompt, /执行命令/);
  }
});

test("验收 2：白名单头带越界路径词 → block，yolo 也不豁免（看得见的越界必拦，与首词无关）", () => {
  for (const mode of ["safe", "yolo"] as const) {
    const d = decideGate("execute_command", { command: "dir D:\\temp" }, mode, ROOT);
    assert.equal(d.kind, "block");
    if (d.kind === "block") assert.match(d.reason, /D:\\temp/);

    // 写类首词 + 越界实锤：同罪（11-27 mkdir D:\temp 靠问人的洞，这行堵上）
    const del = decideGate("execute_command", { command: 'del /q "..\\秘密.txt"' }, mode, ROOT);
    assert.equal(del.kind, "block");
  }
});

test("OCR 必修反例：正斜杠绝对路径/UNC 界外读 → block（白名单头也拦）", () => {
  const posix = decideGate("execute_command", { command: "cat /etc/passwd" }, "safe", ROOT);
  assert.equal(posix.kind, "block");
  const unc = decideGate("execute_command", { command: "type //server/share/x" }, "yolo", ROOT);
  assert.equal(unc.kind, "block"); // 两档不豁免
});

test("验收 3：组合符不吃白名单——safe 降级 ask，yolo 维持全放", () => {
  const safe = decideGate("execute_command", { command: "type a.txt > out.txt" }, "safe", ROOT);
  assert.equal(safe.kind, "ask");
  if (safe.kind === "ask") assert.match(safe.prompt, /重定向/);

  assert.equal(decideGate("execute_command", { command: "type a.txt > out.txt" }, "yolo", ROOT).kind, "pass");
});

test("% 变量展开：safe ask（cmd 引号内也展开，眼睛不装看得清）", () => {
  const d = decideGate("execute_command", { command: 'type "%APPDATA%\\x.txt"' }, "safe", ROOT);
  assert.equal(d.kind, "ask");
  if (d.kind === "ask") assert.match(d.prompt, /变量展开/);
});

test("parse-fail：引号不闭合 safe ask（不比 v3.1 松）/ yolo pass（yolo 全放现状）", () => {
  const safe = decideGate("execute_command", { command: 'type "a.txt' }, "safe", ROOT);
  assert.equal(safe.kind, "ask");
  if (safe.kind === "ask") assert.match(safe.prompt, /拆不开/);
  assert.equal(decideGate("execute_command", { command: 'type "a.txt' }, "yolo", ROOT).kind, "pass");
});

test("缺 command 参数 → block（围挡无从核对，宁拦不放）", () => {
  for (const bad of [{}, { command: "" }, { command: ["dir"] }]) {
    const d = decideGate("execute_command", bad as Record<string, unknown>, "yolo", ROOT);
    assert.equal(d.kind, "block");
    if (d.kind === "block") assert.match(d.reason, /command/);
  }
});

test("未登记工具：无围挡知识走档位——safe ask / yolo pass（executeTool 会报登记本无名）", () => {
  assert.equal(decideGate("mystery_tool", {}, "safe", ROOT).kind, "ask");
  assert.equal(decideGate("mystery_tool", {}, "yolo", ROOT).kind, "pass");
});

// —— 围挡语义（既有，原样保留）——

test("isInsideWorkspace：相对在内 / .. 被 resolve 吸掉 / 根本身不算逃逸 / 异盘在外", () => {
  assert.equal(isInsideWorkspace("notes/a.md", ROOT), true);
  assert.equal(isInsideWorkspace("notes/../b.txt", ROOT), true);
  assert.equal(isInsideWorkspace("../outside.txt", ROOT), false);
  assert.equal(isInsideWorkspace("C:/elsewhere/x.txt", ROOT), false);
  assert.equal(isInsideWorkspace(".", ROOT), true); // 根本身：写目录会自然报错，不算越界
});

test("isInsideWorkspace：..foo.txt 是合法文件名不算逃逸；父目录本体算逃逸（OCR 采纳·精确分量）", () => {
  assert.equal(isInsideWorkspace("..foo.txt", ROOT), true);
  assert.equal(isInsideWorkspace("notes/..foo.txt", ROOT), true);
  assert.equal(isInsideWorkspace("..", ROOT), false);
  assert.equal(isInsideWorkspace("../", ROOT), false);
});

test("parseToolArgs：坏 JSON / 非对象 / 数组 = null——围挡算不出按 block 处理（宁严勿松）", () => {
  const call = (raw: string): ToolCall => ({
    id: "c1",
    type: "function",
    function: { name: "write_file", arguments: raw },
  });
  assert.deepEqual(parseToolArgs(call('{"path":"a.txt"}')), { path: "a.txt" });
  assert.equal(parseToolArgs(call("not-json")), null);
  assert.equal(parseToolArgs(call("[1,2]")), null);
  assert.equal(parseToolArgs(call("null")), null);
});

test("方案 A：拒/拦结果正文讲真话——role=tool、含「未执行」，模型看得到被拒", () => {
  const c: ToolCall = { id: "c9", type: "function", function: { name: "execute_command", arguments: "{}" } };
  const deny = denyResult(c);
  assert.equal(deny.role, "tool");
  assert.equal(deny.tool_call_id, "c9");
  assert.match(deny.content, /拒绝/);
  assert.match(deny.content, /未执行/);

  const block = blockResult(c, "落点在工作区外");
  assert.match(block.content, /围挡拦截/);
  assert.match(block.content, /未执行/);
});

test("isYes：只有 y 开头算批准——空串/n/乱按都当拒绝（宁严勿松）", () => {
  assert.equal(isYes("y"), true);
  assert.equal(isYes(" Yes "), true);
  assert.equal(isYes(""), false);
  assert.equal(isYes("n"), false);
  assert.equal(isYes("ok"), false);
});
