# intent：my_coding_agent Phase 3+ 想法#14——会话回滚 `/rollback`（opencode 同款 revert）

- 问题：REPL 里从某轮开始跑偏（模型写歪/答歪/用户输错），目前只能 `/exit` 重开——缺一个「悔棋」动作把活跃线挪回早前珠子。树只进不改是对的（口诀：查证=读树不是回滚——**回滚不回树，回的是「脚下这条线」**）；opencode `revert.ts` 实锤该能力是会话系统标配且「打标记不删数据」，pi 原地分叉同原语。自家 v3.3 侧枝 fork 已建同款机制，本条 = 用途从「提问」换「悔棋」——树尾=叶子指针，白送一半。
- 用户/场景：REPL 对话中发现第 N 轮开始不对 → `/rollback N`（或 `id`）→ 从那个干净点重新输入。
- 输入 → 输出：
  - 输入：REPL 命令 `/rollback <id|N>`；`/unrevert`（无参）
  - 输出：回滚后用户下一句入树时 parent=目标珠（活跃路径重定向）；`/tree` 被弃老线原样可见；`/unrevert` 回老线
- 该拦什么（反例）：
  1. 回滚落点劈开 tool_calls/工具结果对 → fail-loud 拒绝该落点 + 人话提示最近合法落点（**不自动滑**——滑 = 替用户做决定；12-06 spec 审查钉：原「滑到最近合法珠」作废。与 compaction 同一条铁律：调用与结果不可分）
  2. 回滚到不存在/线外的 id、N 超出活跃路径长度 → fail-loud 人话报错
  3. 任何删除/改写旧行的操作 → 不存在这条代码路径（append-only 红线，只换叶子不删珠）
- 该放什么（正常场景）：
  1. 回滚到主线 user 珠 → 下一句挂它身上；投影/resume/观测者/detectBranch 零改动自动看到回滚视图
  2. 暗号语义自动正确：目标之后线上若带【侧枝提问】→ detectBranch 判 explain（还原侧枝中）= 正确语义，不特判
  3. `/unrevert`（同会话内存记 oldTailId）→ 下一句挂回老树尾
- 验收标准（5 条，每条可验证）：
  1. 回滚后 jsonl 字节**只增不改**（append-only 实证）
  2. 回滚后投影 = 新树尾摸线重算，被弃珠全部线外；`/tree` 仍显示全树含弃线
  3. tool_calls 配平：任何回滚落点不在 调用/结果 对中间；线外 id / N 越界 fail-loud
  4. 回滚后的树上 resume 三动作 + detectBranch 判态正确（干净线 idle / 带暗号线 explain）
  5. `/unrevert` 一次成功回到老线（同会话内）
- 范围外（明码标价）：opencode 的文件层回滚（快照/patch 反向 `snap.revert`）不做——MVP 只回对话视图不动工作区文件；`/rollback` 后直接 `/exit` 不输入 = 回滚丢失（redirect 只在 REPL 内存，resume 沿老线）——将来可升级为落盘标记珠；`/unrevert` 只在同 REPL 会话有效；跨 compaction 珠回滚 = 原文重进上下文（原文永不毁的赠送，非 bug）
- 状态：已确认（2026-12-06 用户确认 intent；上一份想法#9-L1+#10 intent 见 git 历史）
