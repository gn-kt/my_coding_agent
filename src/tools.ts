// tools.ts —— 工具登记簿（Phase 1）+ L1 场景子集（想法 #10）：只读三件按场景裁剪发出，
// 物理堵死侧枝开写单的通道（「工具集按场景裁剪，不是全有全无」）。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import type { Message, ToolCall } from "./types.js"

interface Tool {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    execute: (args: Record<string, unknown>) => string;
}

const readFile: Tool = {
    name: "read_file",
    description: "读取指定路径的文本文件，返回全部内容",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "要读的文件路径" },
        },
        required: ["path"],
    },
    execute: (args) => {
        const path = String(args.path);
        return readFileSync(path, "utf-8");
    },
};

const listDir: Tool = {
    name: "list_dir",
    description: "列出目录内容（只读）：每行一个名字，[目录]/[文件] 标注类型",
    parameters: {
        type: "object",
        properties: {
            dir: { type: "string", description: "要列的目录路径（相对工作区或绝对路径，须在工作区内）" },
        },
        required: ["dir"],
    },
    execute: (args) => {
        const dir = String(args.dir);
        const list = readdirSync(dir, { withFileTypes: true });
        if (list.length === 0) return `（空目录：${dir}）`;
        return list.map((ent) => `${ent.isDirectory() ? "[目录]" : "[文件]"} ${ent.name}`).join("\n");
    },
};

// grep 搜索是尽力而为：读不了的目录/文件（权限、二进制、编码错）跳过不报错；
// 上限 500 文件 / 40 命中——大仓不扫穿，超限在结果里注明「未扫完」，不假装「就这些」。
const GREP_SKIP_DIRS = new Set(["node_modules", ".git", "sessions", "dist", "coverage"]);
const GREP_MAX_FILES = 500;
const GREP_MAX_HITS = 40;

function grepWorkspace(pattern: string, rootDir?: string): string {
    // 缺省根 = process.cwd()：与 main.ts 启动时定死的 workspaceRoot 同源（今天恒等）。
    // 哪天两者分家（workspaceRoot 改传别处），这里必须改穿真根——围挡判的是 workspaceRoot，
    // 执行与判定不能各用各的基准（两法官打架家族，OCR 记档）。
    const base = rootDir ?? process.cwd();
    const needle = pattern.toLowerCase();
    let scanned = 0;
    const hits: string[] = [];
    const walk = (dir: string): void => {
        if (scanned >= GREP_MAX_FILES || hits.length >= GREP_MAX_HITS) return;
        let list: import("node:fs").Dirent[];
        try {
            list = readdirSync(dir, { withFileTypes: true });
        } catch {
            return; // 目录打不开：跳过（尽力而为，不中断整场搜索）
        }
        for (const ent of list) {
            if (scanned >= GREP_MAX_FILES || hits.length >= GREP_MAX_HITS) return;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                if (!GREP_SKIP_DIRS.has(ent.name)) walk(full);
                continue;
            }
            if (!ent.isFile()) continue;
            scanned++;
            let text: string;
            try {
                text = readFileSync(full, "utf-8");
            } catch {
                continue; // 二进制/编码错：跳过
            }
            const lines = text.split("\n");
            for (let i = 0; i < lines.length; i++) {
                if (lines[i].toLowerCase().includes(needle)) {
                    hits.push(`${full}:${i + 1}: ${lines[i].trim().slice(0, 120)}`);
                    if (hits.length >= GREP_MAX_HITS) return;
                }
            }
        }
    };
    walk(base);
    if (hits.length === 0) return `没有命中「${pattern}」（范围：${rootDir ?? "工作区根"}，扫了 ${scanned} 个文件）`;
    const capped = hits.length >= GREP_MAX_HITS ? `\n（已达 ${GREP_MAX_HITS} 条命中上限，可能未扫完）` : "";
    return hits.join("\n") + capped;
}

const grepTool: Tool = {
    name: "grep",
    description: "在指定目录（缺省=工作区根）按关键字搜文本文件内容（只读，大小写不敏感），返回 文件:行号:行内容",
    parameters: {
        type: "object",
        properties: {
            pattern: { type: "string", description: "要搜的关键字（按子串匹配）" },
            dir: { type: "string", description: "搜索根目录（可选，缺省=工作区根）" },
        },
        required: ["pattern"],
    },
    execute: (args) => grepWorkspace(String(args.pattern), args.dir === undefined ? undefined : String(args.dir)),
};

const writeFileTool: Tool = {
  name: "write_file",
  description: "把内容写入指定路径的文件（覆盖式）",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "目标文件路径" },
      content: { type: "string", description: "要写入的内容" },
    },
    required: ["path", "content"],
  },
  execute: (args) => {
    const path = String(args.path);
    const content = String(args.content);
    writeFileSync(path, content);
    return `已写入 ${path}（${content.length} 个字符）`;
  },
};

const executeCommand: Tool = {
  name: "execute_command",
  description: "在用户电脑上执行一条 shell 命令，返回输出",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "要执行的命令" },
    },
    required: ["command"],
  },
  execute: (args) => {
    const command = String(args.command);
    return execSync(command, { encoding: "utf-8" });
  },
};

export const registry = new Map<string, Tool>();

registry.set(readFile.name, readFile);
registry.set(listDir.name, listDir);
registry.set(grepTool.name, grepTool);
registry.set(writeFileTool.name, writeFileTool);
registry.set(executeCommand.name, executeCommand);

// 场景子集（想法 #10）：侧枝只发只读三件——写类/执行类 schema 物理不发，写单开不出来。
export const READONLY_TOOLS: readonly string[] = ["read_file", "list_dir", "grep"];

export function getToolSchemas(names?: readonly string[]) {
    const list = names ? [...registry.values()].filter((tool) => names.includes(tool.name)) : [...registry.values()];
    return list.map((tool) => ({
        type: "function",
        function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
        },
    }));
}

// 执行器公共体：scope 给 null = 放行，给字符串 = 拒绝文本（场景越界的统一出口）。
function runTool(call: ToolCall, scope: (name: string) => string | null): Message {
    const tool = registry.get(call.function.name);
    if (!tool) {
        return {
            role: "tool",
            tool_call_id: call.id,
            content: `错误：登记本里没有叫 [${call.function.name}] 的工具`,
        };
    }
    const denied = scope(call.function.name);
    if (denied) {
        return { role: "tool", tool_call_id: call.id, content: denied };
    }
    try {
        const args = JSON.parse(call.function.arguments);
        const result = tool.execute(args);
        return { role: "tool", tool_call_id: call.id, content: result };
    } catch (err) {
        return { role: "tool", tool_call_id: call.id, content: `工具执行出错：${String(err)}` };
    }
}

export function executeTool(call: ToolCall): Message {
    return runTool(call, () => null);
}

// 侧枝只读执行器：只认场景子集——幻觉出的写单就算过了围挡，也进不了这个登记簿（双重兜底）。
export function executeReadonlyTool(call: ToolCall): Message {
    return runTool(call, (name) =>
        READONLY_TOOLS.includes(name)
            ? null
            : `错误：侧枝只有只读工具（${READONLY_TOOLS.join("/")}），[${name}] 不在其中，不可调用`,
    );
}
