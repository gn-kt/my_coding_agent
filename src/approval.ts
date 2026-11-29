// approval.ts —— 调用策略门（想法 #9：L0 两档审批门 → L1 逐调用策略表）：门只有一个下手点
// （agent.ts 哨兵前），按工具查判定单，pass/ask/block 三面单不变，章（kind）盖在面单上。
// 每张判定单内的顺序：硬围挡（两档不豁免，yolo 不松）→ 档位（yolo 全放）→ safe 的问/放。
// fail-closed 口径不变：看不清 = 问人/拦，绝不静默放行。
import path from "node:path";
import { parseArgv, looksLikePath } from "./argv.js";
import type { Message, ToolCall } from "./types.js";

export type GateMode = "safe" | "yolo";

export type GateDecision =
  | { kind: "pass"; tool: string } // 直放（safe 的 read / 只读命令 / yolo 除硬围挡外）
  | { kind: "ask"; tool: string; prompt: string } // 问人（safe 的 write/写类命令/看不清的形态）
  | { kind: "block"; tool: string; reason: string }; // 硬拦（围挡越界 / 参数算不出围挡）

export type Asker = (prompt: string) => Promise<boolean>;

// 工作区围挡：resolve 吸掉 .. 漂移，relative 判越界——精确分量判断（OCR 采纳）：
// "..foo.txt" 是合法文件名不算逃逸，".." 与 "..<sep>" 前缀才是；异盘绝对路径 relative
// 回原样（isAbsolute 命中）→ 也算越界。
export function isInsideWorkspace(target: string, workspaceRoot: string): boolean {
  const rel = path.relative(workspaceRoot, path.resolve(workspaceRoot, target));
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// —— L1 只读命令白名单：首词命中 + 词面干净（无组合符/无 %）+ 路径词全界内 → safe 免问直放。
// cmd.exe / PowerShell 大小写都不敏感 → 统一小写比对。显式常量表：白名单必须可一眼审计，
// 散在 if 里迟早漂移。列进来的都是纯读/纯显示（写文件走组合符已被 opaque 拦在白名单前）。
const READONLY_HEADS = new Set([
  "dir",
  "ls",
  "pwd",
  "cat",
  "type",
  "head",
  "tail",
  "tree",
  "findstr",
  "where",
  "get-content",
  "get-childitem",
]);

// —— 读类判定单（read_file/list_dir/grep 共用：围挡随工具不随场景，主线侧枝同一条法）。
// 路径参数给了但不是干净字符串 = 围挡无从核对 = block（宁拦不放）；界外 block 两档不豁免；
// grep 的 dir 可选（缺省 = 工作区根，天然界内），其余缺路径即 block。
function judgeRead(
  toolName: string,
  args: Record<string, unknown>,
  workspaceRoot: string,
): GateDecision {
  const raw = toolName === "read_file" ? args.path : args.dir;
  const required = toolName !== "grep";
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== "string" || raw.trim() === "") {
      return {
        kind: "block",
        tool: toolName,
        reason: `${toolName} 的路径参数不合法（${JSON.stringify(raw)}），围挡无从核对`,
      };
    }
    if (!isInsideWorkspace(raw, workspaceRoot)) {
      return { kind: "block", tool: toolName, reason: `读取目标「${raw}」在工作区 ${workspaceRoot} 之外` };
    }
  } else if (required) {
    return {
      kind: "block",
      tool: toolName,
      reason: `${toolName} 缺少合法路径参数（${JSON.stringify(raw ?? null)}），围挡无从核对`,
    };
  }
  return { kind: "pass", tool: toolName };
}

// —— 写类判定单（write_file，L0 现状原样）：path 必须是非空字符串才核对围挡——String() 强转
// 会把数组/对象捏成「看着合法」的路径、缺 path 会静默当根目录——围挡算不出 = 宁拦不放。
function judgeWrite(args: Record<string, unknown>, mode: GateMode, workspaceRoot: string): GateDecision {
  const raw = args.path;
  if (typeof raw !== "string" || raw.trim() === "") {
    return {
      kind: "block",
      tool: "write_file",
      reason: `write_file 缺少合法 path 参数（${JSON.stringify(raw ?? null)}），围挡无从核对`,
    };
  }
  if (!isInsideWorkspace(raw, workspaceRoot)) {
    return { kind: "block", tool: "write_file", reason: `落点「${raw}」在工作区 ${workspaceRoot} 之外` };
  }
  if (mode === "yolo") return { kind: "pass", tool: "write_file" };
  return { kind: "ask", tool: "write_file", prompt: `safe 档需要批准写入：${raw}` };
}

// —— 命令判定单（execute_command，L1 新眼）：拆 argv 让围挡有得判。
// 顺序：缺参 block → parse-fail（safe ask / yolo pass）→ 越界路径词 block（任意首词，
// 两档不豁免）→ opaque（safe ask / yolo pass）→ 白名单头 pass → 其余（safe ask / yolo pass）。
function judgeExecute(args: Record<string, unknown>, mode: GateMode, workspaceRoot: string): GateDecision {
  const raw = args.command;
  if (typeof raw !== "string" || raw.trim() === "") {
    return {
      kind: "block",
      tool: "execute_command",
      reason: `execute_command 缺少合法 command 参数（${JSON.stringify(raw ?? null)}），围挡无从核对`,
    };
  }
  const parsed = parseArgv(raw);
  if (parsed.kind === "parse-fail") {
    if (mode === "yolo") return { kind: "pass", tool: "execute_command" };
    return {
      kind: "ask",
      tool: "execute_command",
      prompt: `safe 档需要批准执行命令：${raw}（拆不开：${parsed.reason}，看不清要动什么）`,
    };
  }
  // 硬围挡第一刀：任何词里看得见的越界路径都拦，与首词无关——dir 的 D:\temp 和 del 的 ..\x
  // 同罪（两档不豁免；「mkdir D:\temp 靠问人」这个洞就是这行堵上的）
  const outside = parsed.argv.filter(looksLikePath).filter((w) => !isInsideWorkspace(w, workspaceRoot));
  if (outside.length > 0) {
    return {
      kind: "block",
      tool: "execute_command",
      reason: `命令要碰的「${outside.join("、")}」在工作区 ${workspaceRoot} 之外`,
    };
  }
  if (parsed.opaque) {
    if (mode === "yolo") return { kind: "pass", tool: "execute_command" };
    return {
      kind: "ask",
      tool: "execute_command",
      prompt: `safe 档需要批准执行命令：${raw}（${parsed.opaqueWhy}，组合效果看不清）`,
    };
  }
  if (READONLY_HEADS.has(parsed.argv[0].toLowerCase())) {
    return { kind: "pass", tool: "execute_command" }; // 界内只读：免问直放
  }
  if (mode === "yolo") return { kind: "pass", tool: "execute_command" };
  return { kind: "ask", tool: "execute_command", prompt: `safe 档需要批准执行命令：${raw}` };
}

// 判定总入口（哨兵前唯一一道门）：按工具查表。未登记工具无围挡知识，走档位——
// safe 问人 / yolo 放（executeTool 会报「登记本里没有」，模型看得到）。
export function decideGate(
  toolName: string,
  args: Record<string, unknown>,
  mode: GateMode,
  workspaceRoot: string,
): GateDecision {
  switch (toolName) {
    case "read_file":
    case "list_dir":
    case "grep":
      return judgeRead(toolName, args, workspaceRoot);
    case "write_file":
      return judgeWrite(args, mode, workspaceRoot);
    case "execute_command":
      return judgeExecute(args, mode, workspaceRoot);
    default:
      if (mode === "yolo") return { kind: "pass", tool: toolName };
      return { kind: "ask", tool: toolName, prompt: `safe 档需要批准调用 ${toolName}` };
  }
}

// 工单参数解析（给围挡核对用）：解析失败 / 非对象 = null → 调用方按 block 处理
// （围挡算不出 = 拦，宁严勿松；原来 executeTool 的 catch 报错路径对坏参数会照跑，门这层先挡）。
export function parseToolArgs(call: ToolCall): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(call.function.arguments);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// 方案 A（intent 已定）：拒绝/拦截折进工具结果正文——树里这条结果就是审计记录，
// 模型天然看得到被拒（反例 3），零新条目类型、投影零改动。
export function denyResult(call: ToolCall): Message {
  return {
    role: "tool",
    tool_call_id: call.id,
    content: `用户拒绝了这次 ${call.function.name}：未执行。请调整方案（换路径或换做法），不要原样重试。`,
  };
}

export function blockResult(call: ToolCall, reason: string): Message {
  return {
    role: "tool",
    tool_call_id: call.id,
    content: `工作区围挡拦截（未执行）：${reason}。请把目标改到工作区内再试。`,
  };
}

// y/n 解析：只有明确 y 开头才算批准（宁严勿松——空串/乱按都当拒绝）
export function isYes(answer: string): boolean {
  return answer.trim().toLowerCase().startsWith("y");
}
