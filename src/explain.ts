// explain.ts —— 解释树（想法 #7）：侧枝问答 + 复述检验 + 注脚生成
// 侧枝三铁律（intent 反例 2/3/4）：全文不进主线上下文（回主线只靠注脚）；
// 复述不过不静默回主线（注脚带「待巩固」）；工具面按场景裁剪——L1+#10 升级后只发只读三件
// （物理开不出写单，替代原「零工具」），模型可边查文件边讲解（治「没读过的文件」盲区）。
import type { Entry, Message, SessionHeader } from "./types.js";
import { chat } from "./llm.js";
import { appendMessage } from "./session.js";
import { buildProjection } from "./projection.js";
import { READONLY_TOOLS, getToolSchemas, executeReadonlyTool } from "./tools.js";
import { decideGate, parseToolArgs, blockResult } from "./approval.js";

// 侧枝根标记：/explain 的首条 user 条目前缀——resume 靠它在活跃路径上认出「正站在侧枝里」
export const BRANCH_MARKER = "【侧枝提问】";

// 侧枝系统提示后缀：主 system prompt 要求「必须调用工具」，侧枝把工具面说明白——
// 只读三件可以真查（文件盲区的解药），写入/执行物理不存在（schema 没发 + 子集执行器双保险）
const BRANCH_SYSTEM_SUFFIX =
  "\n当前处于解释模式侧枝：你只有只读工具（read_file 读文件 / list_dir 列目录 / grep 搜内容），需要看代码或文件时就真的调用工具去查，不要凭空猜；你没有写入文件和执行命令的能力。";

// 侧枝步数预算：只读查证 + 讲解用不了几圈；最后一圈摘工具强制文本收口（同主循环软着陆手法）
const BRANCH_MAX_STEPS = 4;

export function makeBranchQuestion(term: string): string {
  return `${BRANCH_MARKER}${term}——请解释这个概念，用大白话。`;
}

export function parseBranchTerm(content: string): string {
  return content.slice(BRANCH_MARKER.length).split("——")[0].trim();
}

// 复述检验判定标记：prompt 与 parser 共用同一常量——两处各写一份迟早漂移（OCR 评审采纳）
export const VERDICT_PASS = "【判定：通过】";
export const VERDICT_FAIL = "【判定：不通过】";

// 复述检验判定：回复里必须带标记；缺失或不通过都算不过（宁严勿松，intent 反例 3）。
// 模型输出的冒号/空格是方言（坑 4 家族）：半角「判定:」、标记里混空格都会漏判——先收编再匹配。
export function parseVerdict(text: string): boolean {
  const t = text.replace(/\s+/g, "").replace(/判定:/g, "判定：");
  if (t.includes(VERDICT_FAIL)) return false;
  return t.includes(VERDICT_PASS);
}

export const PROMPTS = {
  checkQuestion: "【系统】用户要回主线了。请基于本次解释出一道复述检验题：一题、考核核心理解、不要超纲。只出题，不要自己回答。",
  judge: `【系统】上面是用户的复述。请先一句话点评，然后判定是否抓住要点，回复末尾必须带${VERDICT_PASS}或${VERDICT_FAIL}。`,
  reexplain: "【系统】复述没答到点上。请针对没答对的地方再用大白话讲一遍，讲完另出一道新的复述检验题。",
  footnote: "【系统】回主线前把本次解释链压成注脚：术语是什么、核心结论、追问过哪些点。150 字以内，纯文本。",
} as const;

// 树尾 id：追加写 ⇒ 数组最后一条就是活跃叶（主线/侧枝通用）
export function tailId(entries: Entry[]): string | null {
  return entries.length > 0 ? entries[entries.length - 1].id : null;
}

// 侧枝通用一问（L1+#10 升级：有界只读小循环）：content 入账 → ≤ BRANCH_MAX_STEPS 圈
// 「按活跃路径投影 + 只读三件 schema 发车 → 开单过同一道围挡（decideGate safe 口径）→
// 只读直落执行 / 拦截结果如实入账」→ 不开单 = 讲解完成。工具法律只有一条：主线侧枝
// 同一个法官（两法官打架是站 5 亲手撞过的坑）；侧枝无问人通道，问不了 = 拒（宁可拒服务）。
export async function talk(
  stem: string,
  header: SessionHeader,
  entries: Entry[],
  workspaceRoot: string,
  content: string,
  instruction?: string,
  parentOverride?: string | null, // /rollback redirect（想法 #14）：第一颗珠挂点；缺省挂数组尾
): Promise<string> {
  // 存在性校验（OCR 应修）：挂点 id 不在树里就落珠 = 悬空 parentId，resume 被 validateTree 永久拒载
  if (parentOverride && !entries.some((e) => e.id === parentOverride)) {
    throw new Error(`redirect 挂点失效：${parentOverride} 不在会话树里`);
  }
  const q = appendMessage(stem, parentOverride ?? tailId(entries), { role: "user", content });
  entries.push(q);
  if (instruction) {
    const inst = appendMessage(stem, tailId(entries), { role: "user", content: instruction });
    entries.push(inst);
  }

  for (let step = 1; step <= BRANCH_MAX_STEPS; step++) {
    const messages: Message[] = [
      { role: "system", content: header.systemPrompt + BRANCH_SYSTEM_SUFFIX },
      ...buildProjection(entries),
    ];
    const isFinalRound = step === BRANCH_MAX_STEPS;
    const { message } = await chat(messages, getToolSchemas(READONLY_TOOLS), isFinalRound ? "none" : "auto");
    const replyEntry = appendMessage(stem, tailId(entries), message);
    entries.push(replyEntry);

    if (!message.tool_calls || message.tool_calls.length === 0) {
      return message.content; // 不开单 = 侧枝这一问收工（最后一圈摘了工具，必然走到这）
    }

    // 协议成对硬校验（OCR 应修）：assistant 带 tool_calls 必须有 tool 结果配平，否则 resume
    // 再投影就炸协议 400。最后一圈模型方言不守「none」仍开单 → 一律不执行，逐单入账「步数
    // 用尽未执行」配平，然后 fail-loud——repl 单圈隔离接住，注脚永远吃不到哨兵串。
    if (isFinalRound) {
      for (const call of message.tool_calls) {
        const orphan = appendMessage(stem, tailId(entries), {
          role: "tool",
          tool_call_id: call.id,
          content: "侧枝步数用尽，本单未执行。",
        });
        entries.push(orphan);
      }
      throw new Error("侧枝步数用尽仍收到工单——强制中止（树已配平存盘，可直接续）");
    }

    for (const call of message.tool_calls) {
      console.log(`侧枝开单：${call.function.name} 参数：${call.function.arguments}`);
      const args = parseToolArgs(call);
      const decision =
        args === null
          ? { kind: "block" as const, tool: call.function.name, reason: "工单参数解析失败，无法核对围挡" }
          : decideGate(call.function.name, args, "safe", workspaceRoot);

      let result: Message;
      if (decision.kind === "block") {
        console.log(`🚫 侧枝围挡拦截：${decision.reason}`);
        result = blockResult(call, decision.reason);
      } else if (decision.kind === "ask") {
        // 侧枝没有问人通道（复述检验/追问不该被打断）——问不了 = 拒（宁可拒服务）。
        // 文案专用（OCR 应修）：别借围挡话术——「改到工作区内」会把模型引去改路径重试，
        // 而这里该指的路是「换只读工具或直接讲解」。
        result = {
          role: "tool",
          tool_call_id: call.id,
          content: `拒绝（未执行）：侧枝只有只读工具（${READONLY_TOOLS.join("/")}），${call.function.name} 没有批准通道。请改用只读工具查证，或直接用讲解回答。`,
        };
      } else {
        result = executeReadonlyTool(call); // 只认场景子集登记簿——写类幻觉单进不了执行区
      }
      const resultEntry = appendMessage(stem, tailId(entries), result);
      entries.push(resultEntry);
    }
  }
  // 理论不可达：最后一圈 toolChoice "none" 必返文本；这行只防 API 异常路径（与主循环同口径）
  return "（侧枝步数用尽，强制收口）";
}
