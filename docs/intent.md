# intent：my_coding_agent Phase 3+ 想法#9-L1 + #10——调用策略：argv 拆解 + 逐调用策略表 + 侧枝只读工具箱

- 问题：① `execute_command` 是瞎的——`write_file` 能精确判围挡，命令却一律弹卡问人，同一道门两种视力（11-27 用户亲手批 `mkdir D:\temp` 就是这个洞的现行）；② 侧枝模型只看活跃路径祖先链，没读过的文件盲区让追问答得 generic（11-20「投影=数据库竖切」彩蛋现行）。想法 #9-L1（DSH 款 argv 包装 + 逐调用策略）与 #10（explain 态只读检索工具箱）合并一站交付（2026-11-29 用户拍板方案 A）。
- 用户/场景：safe 档主线跑任务——只读命令免问、写类照旧问人、看得见的越界自动拦；`/explain` 侧枝追问——模型边查文件边讲解，不再空对空。
- 输入 → 输出：
  - 输入：模型工单（`execute_command` 的 command 字符串 / 侧枝追问的查证需求）
  - 输出：新 `argv.ts` 拆词；`approval.ts` 策略表化（每工具一张判定单，pass/ask/block 三面单不变）；`tools.ts` +`list_dir` +`grep` + 场景子集 schema；`explain.ts` 侧枝单发改有界只读小循环
- 该拦什么（反例）：
  1. 命令里看得见的越界路径词（与首词无关）：`dir D:\temp`、`del /q "..\秘密.txt"` → block，yolo 不豁免
  2. 组合符/变量展开（`> >> | & ; (` `)` `^`、`%VAR%`）→ 不吃白名单，降级 ask——组合效果看不清，宁问勿放
  3. 引号不闭合拆不开（parse-fail）→ safe ask（不比 v3.1 松）；缺 command 参数 → block（围挡算不出 = 宁拦不放）
  4. 读类工具（read_file/list_dir/grep）界外 → block（围挡随工具不随场景，两档不豁免）
  5. 侧枝 schema 物理不含 write/execute——写工单开不出来；侧枝工具也过同一道围挡，无问人通道（问不了 = 拒）
- 该放什么（正常场景）：safe 档 `dir`、`cat 界内.txt` 免弹卡直执行；写类维持弹卡；yolo 除硬围挡外全放（现状不变）；侧枝界内读 pass
- 验收标准（5 条，每条可验证）：
  1. safe 档 `dir` 免弹卡直执行；`del x.txt` 仍弹卡
  2. `dir D:\temp` 被 🚫 拦，yolo 档也拦
  3. `type a.txt > ..\evil.txt` 不凭白名单放行 → 弹卡；引号不闭合 → 弹卡
  4. `/explain` 侧枝真跑通一次「边查文件边回答」（盲区 1 治愈实测）；侧枝 schema 无写工具
  5. 全部旧单测绿 + typecheck 绿；write_file 围挡与 y/n 行为与 v3.3 一致
- 范围外（明码标价）：物理 runner 门禁 `--` 包装属 OS 沙箱层，留 L2-Win（没有沙箱可包时 runner 是空壳）；拆词器是启发式眼睛（认得出的越界必拦、认不出的形态一律问人），不追 shell 语法全覆盖；主线 read_file 行为变化 = 界外读由直放改 block（2026-11-29 用户确认口径：围挡随工具不随场景，防两法官打架）
- 状态：已确认（2026-11-29 用户确认 intent + 读围挡口径；上一份想法#8 intent 见 git 历史）
