// argv.ts —— L1 调用策略上半句（想法 #9-L1，DSH 款「拆」半句）：命令字符串 → argv 词数组。
// 启发式眼睛（intent 反例 2/3 的地基）：认得出的越界必拦，认不出的形态（组合符 / 变量展开 /
// 拆不开）如实标出来交给策略层降级问人——宁问勿放，绝不静默当「没事」。
// 拆完一坨话变成一组格子，路径从话里搬进格子，围挡的手才有处抓（2026-11-29 G0 补课课眼）。

export interface ArgvOk {
  kind: "parse-ok";
  argv: string[];
  opaque: boolean; // 看不清组合效果：引号外组合符（cmd 会改变「词→效果」映射）或 %VAR% 展开
  opaqueWhy: string; // 人话理由，ask prompt 用（opaque 时才有意义）
}

export interface ArgvFail {
  kind: "parse-fail";
  reason: string;
}

export type ArgvParse = ArgvOk | ArgvFail;

// 引号外的组合符：重定向 / 管道 / 命令连接 / 转义——任何一个出现，命令的效果都不再是
// 「逐词可判」的（`type a > b` 是读 + 写，白名单就管不住它了）。引号内的组合符是字面量，
// cmd 不会当元字符，不算 opaque。
const COMPOSE_CHARS = new Set(["<", ">", "|", "&", ";", "(", ")", "^"]);
// % 例外：cmd.exe 对 %VAR% 的展开连双引号都拦不住（`type "%APPDATA%\x"` 照样展开）。
// 任何字面 % 一律触发 opaque——故意不做 %VAR% 形态正则（畸形 % 注入面会漏），宁可错问。
const VAR_EXPAND = "%";

export function parseArgv(command: string): ArgvParse {
  const argv: string[] = [];
  let cur = "";
  let hasWord = false; // 连续空格与空引号 "" 的记账——没有它空引号会凭空丢词
  let inQuote: '"' | null = null;
  let opaque = false;
  let opaqueWhy = "";

  const markOpaque = (why: string) => {
    if (!opaque) {
      opaque = true;
      opaqueWhy = why;
    }
  };

  for (const ch of command) {
    if (inQuote) {
      if (ch === inQuote) {
        inQuote = null; // 闭引号：词还没出（可能还有后缀，如 "a"b）
      } else {
        cur += ch;
        if (ch === VAR_EXPAND) markOpaque("含 % 变量展开");
      }
      continue;
    }
    if (ch === '"') {
      // 方言对齐（OCR 应修）：只认双引号——cmd.exe 不把单引号当引用符（`echo it's` 是三个
      // 普通词），单引号也当引用的话合法命令会误报「引号不闭合」。本作品 Windows 款。
      inQuote = '"';
      hasWord = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      if (hasWord) {
        argv.push(cur);
        cur = "";
        hasWord = false;
      }
      continue;
    }
    if (COMPOSE_CHARS.has(ch)) {
      markOpaque(ch === ">" || ch === "<" ? "含重定向" : "含管道/组合/分隔符");
      hasWord = true; // 组合符保留在词面里给 ask prompt 看原样
      cur += ch;
      continue;
    }
    if (ch === VAR_EXPAND) markOpaque("含 % 变量展开");
    hasWord = true;
    cur += ch;
  }

  if (inQuote) return { kind: "parse-fail", reason: `引号 ${inQuote} 不闭合` };
  if (hasWord) argv.push(cur);
  if (argv.length === 0) return { kind: "parse-fail", reason: "空命令" };
  return { kind: "parse-ok", argv, opaque, opaqueWhy };
}

// 路径样词识别（启发式）：含 \ 或 ..、盘符开头、./ 或 ~ 开头——像路径就交围挡核对。
// 正斜杠绝对路径/UNC（//server/share/x、/etc/passwd）也算：第一个 / 之后还有 / 就是路径
// 不是开关（开关风格 /q /s 只有一段）——不认这条，白名单头会带着界外读直接 pass（OCR 必修）。
// 剩下认不出的形态策略层兜底问人，不在眼睛里硬猜（宁问勿放）。
export function looksLikePath(word: string): boolean {
  if (word.includes("\\") || word.includes("..")) return true;
  if (/^[a-zA-Z]:/.test(word)) return true;
  if (word.startsWith("/") && word.includes("/", 1)) return true;
  return word.startsWith("./") || word.startsWith(".\\") || word.startsWith("~");
}
