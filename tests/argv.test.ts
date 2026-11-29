// argv 拆词器单测（想法 #9-L1）：拆词/引号/组合符/变量展开/parse-fail + 路径样词识别
// （启发式眼睛：认得出的越界必拦，认不出的如实标 opaque 交给策略层问人）
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgv, looksLikePath } from "../src/argv.js";

test("基础拆词：空格分词，原样保留词面", () => {
  const r = parseArgv("del /q x.txt");
  assert.equal(r.kind, "parse-ok");
  if (r.kind === "parse-ok") {
    assert.deepEqual(r.argv, ["del", "/q", "x.txt"]);
    assert.equal(r.opaque, false);
  }
});

test("G0 教学例：del /q \"..\\秘密.txt\" 拆成三个词，路径进格子", () => {
  const r = parseArgv('del /q "..\\秘密.txt"');
  assert.equal(r.kind, "parse-ok");
  if (r.kind === "parse-ok") {
    assert.deepEqual(r.argv, ["del", "/q", "..\\秘密.txt"]);
    assert.equal(r.opaque, false); // 引号保护下的词面干净——越界判定交给围挡那一刀
  }
});

test("双引号整体成一个词：dir \"my folder\"", () => {
  const r = parseArgv('dir "my folder"');
  assert.equal(r.kind, "parse-ok");
  if (r.kind === "parse-ok") assert.deepEqual(r.argv, ["dir", "my folder"]);
});

test("引号内的组合符是字面量：不算 opaque（cmd 引号内元字符失效）", () => {
  const r = parseArgv('dir "a > b"');
  assert.equal(r.kind, "parse-ok");
  if (r.kind === "parse-ok") {
    assert.deepEqual(r.argv, ["dir", "a > b"]);
    assert.equal(r.opaque, false);
  }
});

test("引号外的重定向 → opaque（type a > b 是读+写，白名单管不住）", () => {
  const r = parseArgv("type a.txt > ..\\evil.txt");
  assert.equal(r.kind, "parse-ok");
  if (r.kind === "parse-ok") {
    assert.equal(r.opaque, true);
    assert.match(r.opaqueWhy, /重定向/);
  }
});

test("管道与连接符 → opaque：a | b、a && b", () => {
  const p = parseArgv("type a.txt | findstr x");
  const a = parseArgv("dir && echo done");
  assert.equal(p.kind, "parse-ok");
  assert.equal(a.kind, "parse-ok");
  if (p.kind === "parse-ok") assert.equal(p.opaque, true);
  if (a.kind === "parse-ok") assert.equal(a.opaque, true);
});

test("% 变量展开引号外也引号内都 opaque（cmd 引号内照样展开）", () => {
  const out = parseArgv("type %APPDATA%\\x.txt");
  const inQ = parseArgv('type "%APPDATA%\\x.txt"');
  assert.equal(out.kind, "parse-ok");
  assert.equal(inQ.kind, "parse-ok");
  if (out.kind === "parse-ok") assert.equal(out.opaque, true);
  if (inQ.kind === "parse-ok") assert.equal(inQ.opaque, true);
});

test("parse-fail：引号不闭合如实报，不硬拆", () => {
  const r = parseArgv('type "a.txt');
  assert.equal(r.kind, "parse-fail");
  if (r.kind === "parse-fail") assert.match(r.reason, /不闭合/);
});

test("parse-fail：空命令 / 纯空白", () => {
  for (const cmd of ["", "   ", "\t\n"]) {
    const r = parseArgv(cmd);
    assert.equal(r.kind, "parse-fail");
    if (r.kind === "parse-fail") assert.match(r.reason, /空命令/);
  }
});

test("方言对齐 cmd.exe：单引号是字面量，echo it's 不再误报引号不闭合", () => {
  const r = parseArgv("echo it's fine");
  assert.equal(r.kind, "parse-ok");
  if (r.kind === "parse-ok") assert.deepEqual(r.argv, ["echo", "it's", "fine"]);

  const q = parseArgv("dir 'my folder'"); // cmd 下单引号不分词——两个词，各自带字面引号
  assert.equal(q.kind, "parse-ok");
  if (q.kind === "parse-ok") assert.deepEqual(q.argv, ["dir", "'my", "folder'"]);
});

test("looksLikePath：反斜杠/.. /盘符/./ ~ 认路径；裸 / 开头是开关不认（防 /q 误伤）", () => {
  assert.equal(looksLikePath("..\\秘密.txt"), true);
  assert.equal(looksLikePath("notes\\a.md"), true);
  assert.equal(looksLikePath("D:\\temp"), true);
  assert.equal(looksLikePath("C:x"), true);
  assert.equal(looksLikePath("./local.txt"), true);
  assert.equal(looksLikePath("~\\x"), true);
  assert.equal(looksLikePath("/q"), false);
  assert.equal(looksLikePath("/s"), false);
  assert.equal(looksLikePath("x.txt"), false);
  assert.equal(looksLikePath("-rf"), false);
});

test("looksLikePath：正斜杠绝对路径/UNC 认路径（OCR 必修：白名单头带界外读不能 pass）", () => {
  assert.equal(looksLikePath("/etc/passwd"), true);
  assert.equal(looksLikePath("//server/share/x"), true);
  assert.equal(looksLikePath("\\\\server\\share"), true); // 反斜杠 UNC 本来就命中 \ 规则
});
