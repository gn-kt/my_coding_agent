# spec：Phase 3+ 想法#9-L1 + #10——调用策略（argv 拆解 + 逐调用策略表 + 侧枝只读工具箱）

> 上游：`docs/intent.md`（#9-L1 + #10）· 想法池 #9 L1 档 / #10 · 2026-11-29 用户确认（方案 A 合并交付）
> 红线对照：零框架自研 ✅；少做做成架构 ✅——拆词器只做启发式、白名单显式可审计、侧枝复用同一道门，明码标价见 intent「范围外」。

## 一、方案选型（3 处，已定）

| 决策点 | 方案 | 选定 |
|------|------|------|
| 拆词器深度 | ① 全量 shell 语法解析 ② 启发式拆词 + 看不清就问 ③ 不拆纯问人（现状） | **②**——①猜必有漏 = 静默放行温床；②认得出的越界必拦、认不出降 ask，与 fail-closed 同构（课眼：「拆是为了让围挡有得判」） |
| 策略表位置 | ① 散在各工具 execute 里 ② `decideGate` 按工具查表 ③ 另开 policy 模块 | **②**——门只有一个下手点（v3.1 原则），判定单与面单/围挡住同一处 |
| 侧枝工具判定 | ① 侧枝免审直放 ② 复用 `decideGate` 同一道门 ③ 侧枝另造轻量法官 | **②**——围挡随工具不随场景，两法官打架是站 5 亲手撞过的坑；侧枝只读三件在 safe 档只有 pass/block，天然不需要 ask 通道 |

## 二、核心模型

```ts
// argv.ts 🆕 —— 「拆」半句：命令字符串 → argv 词数组（纯函数，启发式眼睛）
parseArgv(command): ArgvParse
// ArgvParse =
//   { kind:"parse-ok", argv:string[], opaque:boolean, opaqueWhy:string }
//   | { kind:"parse-fail", reason }        // 引号不闭合 / 空命令
// opaque = 组合符（> >> | & ; ( ) ^，引号外）或 %VAR% 展开（引号内外都算——cmd 引号内也展开）
looksLikePath(word): boolean
// 含 \ 或 ..、盘符开头、./ 或 ~ 开头像路径；裸 / 开头不算（Windows 开关 /q /s 会误伤）

// approval.ts —— 判定单矩阵（每单内顺序：硬围挡两档不豁免 → 档位 → safe 的问/放）
read_file / list_dir / grep : 路径缺/空/非字符串 = 围挡无从核对 block；界外 block；其余 pass
write_file                  : 现状不变（围挡 → yolo 全放 → safe ask）
execute_command（safe）      : parse-fail → ask ｜ 越界路径词（任意首词）→ block ｜ opaque → ask
                              ｜ 首词 ∈ 只读白名单（dir/ls/cat/type/…，显式常量表）→ pass
                              ｜ 其余（写类/未知）→ ask
execute_command（yolo）      : 越界 block 不豁免；parse-fail / opaque / 非白名单 → pass（yolo 全放现状）

// explain.ts —— 侧枝有界只读小循环（替换单发 + 物理禁工具）
talk(...): 入账 user → ≤ BRANCH_MAX_STEPS 圈：投影 + 只读三件 schema 发车
           → 开单过 decideGate(safe)：block → blockResult ｜ ask → 拒（侧枝无问人通道）
           ｜ pass → executeReadonlyTool（只认场景子集登记簿，写类幻觉单进不来）

// tools.ts —— 只读二件 + 场景子集
list_dir { dir }           : readdirSync 列目录，[目录]/[文件] 标注
grep { pattern, dir? }     : 工作区（或子目录）大小写不敏感子串搜索；跳 node_modules/.git/sessions/dist；
                             上限 500 文件 / 40 命中（尽力而为，超限注明）
READONLY_TOOLS = ["read_file","list_dir","grep"]；getToolSchemas(names?) 按场景发子集
```

## 三、数据流

```
主线：模型开 execute_command 单 → decideGate → pass/ask/block（ask 走既有 y/n 通道不变）
侧枝：/explain → talk 只读循环：模型开 read_file/list_dir/grep 单 → 同一道 decideGate → 执行/拦截
```

- 拆词与策略全在哨兵前（approval.ts 门内），`tools.ts` 的 execute 不重复设防（门后即执行区）
- 侧枝只读三件在 safe 档永不 ask——零问人通道依赖；幻觉出的写单被「问不了 = 拒」兜住

## 四、接口变更

| 文件 | 变更 |
|------|------|
| `argv.ts` 🆕 | parseArgv + looksLikePath 纯函数 |
| `approval.ts` | decideGate 策略表化（judgeRead/judgeWrite/judgeExecute）；isInsideWorkspace/deny/blockResult/isYes/parseToolArgs 不变 |
| `tools.ts` | +list_dir +grep；READONLY_TOOLS；getToolSchemas(names?) 子集；executeReadonlyTool（runTool 内公共化） |
| `explain.ts` | talk 加 workspaceRoot 参数 + 只读小循环；BRANCH_SYSTEM_SUFFIX 改口（只读三件可查） |
| `repl.ts` | talk/closeBranch 调用点补 workspaceRoot（6 处，签名跟随） |
| `agent.ts`/`main.ts`/`watch.ts` | 零改动（decideGate 签名不变，读围挡自动生效） |

## 五、测试计划

1. **node:test 单测**（纯函数零 API）：argv 拆词矩阵（引号/组合符/%/parse-fail/looksLikePath）｜判定单矩阵（白名单 pass / 越界 block 两档 / opaque ask / parse-fail ask / 读围挡 block / 缺参 block）｜场景子集（READONLY_TOOLS 与登记簿一致；侧枝 schema 无写工具；executeReadonlyTool 拒写类）
2. **回归**：55+新 全绿；write_file 围挡与 y/n 语义不动（验收 5）
3. **真跑验收**（验收 1-4）：safe 档管道喂 REPL——`dir` 免卡直执行、`del` 弹卡；`/explain` 侧枝真查文件后作答
4. typecheck 门 + ocr scan
