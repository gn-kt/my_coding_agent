// tools 登记簿与场景子集单测（想法 #10）：只读三件、schema 裁剪、侧枝执行器拒写类
import { test } from "node:test";
import assert from "node:assert/strict";
import { registry, getToolSchemas, executeTool, executeReadonlyTool, READONLY_TOOLS } from "../src/tools.js";
import type { ToolCall } from "../src/types.js";

const call = (name: string, args: object): ToolCall => ({
  id: "t1",
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

test("登记簿五件齐：只读三件 + 写 + 执行", () => {
  for (const name of ["read_file", "list_dir", "grep", "write_file", "execute_command"]) {
    assert.ok(registry.has(name), `登记本里缺 ${name}`);
  }
  assert.equal(registry.size, 5);
});

test("READONLY_TOOLS 三件都在登记簿里（子集是登记簿的子集，不是平行登记簿）", () => {
  for (const name of READONLY_TOOLS) {
    assert.ok(registry.has(name));
  }
  assert.equal(READONLY_TOOLS.length, 3);
});

test("getToolSchemas() 全集含写/执行；子集物理不含（反例 5：侧枝写单开不出来）", () => {
  const all = getToolSchemas().map((s) => s.function.name);
  assert.ok(all.includes("write_file"));
  assert.ok(all.includes("execute_command"));

  const readonly = getToolSchemas(READONLY_TOOLS).map((s) => s.function.name);
  assert.deepEqual(readonly.sort(), ["grep", "list_dir", "read_file"]);
});

test("侧枝 schema 的参数面：list_dir 必填 dir、grep 必填 pattern（给围挡核对留格子）", () => {
  const schemas = new Map(getToolSchemas(READONLY_TOOLS).map((s) => [s.function.name, s.function.parameters]));
  const ld = schemas.get("list_dir") as { required: string[] };
  assert.deepEqual(ld.required, ["dir"]);
  const g = schemas.get("grep") as { required: string[]; properties: Record<string, unknown> };
  assert.deepEqual(g.required, ["pattern"]);
  assert.ok("dir" in g.properties); // dir 可选但存在——给了就要过围挡
});

test("executeTool 未登记名 → 登记本报错（不炸）", () => {
  const m = executeTool(call("no_such_tool", {}));
  assert.equal(m.role, "tool");
  assert.match(m.content, /登记本里没有/);
});

test("executeReadonlyTool 拒写类/执行类——只认场景子集（双重兜底第二层）", () => {
  for (const name of ["write_file", "execute_command"]) {
    const m = executeReadonlyTool(call(name, {}));
    assert.match(m.content, /只读工具/);
    assert.match(m.content, /\[.*\] 不在其中/);
  }
  const unknown = executeReadonlyTool(call("no_such_tool", {}));
  assert.match(unknown.content, /登记本里没有/); // 真未登记名：登记本报错更诚实，先于子集话术
});
