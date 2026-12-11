# Agent：子 Agent 与外部 Agent

模型只认识三个工具：`task`（委派）、`task_ctl`（管理后台任务）与 `task_land`（把 worktree 任务落到当前分支）。`task(agent=…)` 的 `agent` 既可以是 ama 自己的子 Agent
类型，也可以是外部 CLI Agent（外部部分见下文「外部 Agent」节）。设计依据：[wave5-plan.md](../history/wave5-plan.md) §7、D13、D22–D24。

## 子 Agent

### 何时可用

`task` 与 `task_ctl` 同进退：`default` 预设下只在 codemode 脚本里可调用，`--tools …,task` 或 `tools.default: ["+task"]`
时直接暴露；嵌入宿主时宿主可以禁用。子 Agent 运行在同一进程的新会话里（全新上下文，看不到父对话，`prompt` 要写全），
有自己的 JSONL（与父会话同目录，头的 `parentSession` 指回父文件）。fresh 子会话可以按 `subagents.maxDepth` 继续派发（见「嵌套派发」）；fork 子会话不能，调用 `task` / `task_ctl` 会被拒绝。
`report` 是第三个同进退的工具：子 Agent 用它向父会话报告结构化状态（见「结构化报告」），父会话里调用会被拒绝。

### 内置类型

| 类型              | 工具       | 权限                                  | 角色说明（追加在子会话系统提示末尾）       |
| ----------------- | ---------- | ------------------------------------- | ------------------------------------------ |
| `general`（缺省） | 父的活动集 | 与父相同                              | 直接完成、不再委派，结束时给精简报告       |
| `explore`         | 父的活动集 | plan 模式：写类工具与非只读 bash 被拒 | 只定位不评审，返回路径与行号，说明搜索范围 |
| `plan`            | 父的活动集 | plan 模式                             | 输出分步计划、关键文件与取舍，不修改文件   |

只读靠权限层：只读类型的子会话用一条 plan 模式的权限管线（规则与父相同），需要确认的调用一律直接拒绝，**不弹审批**。
工具表与父会话逐字节相同（`task` / `task_ctl` / `report` 都在表里，前两个在子会话、后一个在父会话运行时拒绝），子会话的首个请求能复用父会话已缓存的 tools + system
前缀；角色说明是系统提示最后一个节（`role`），父会话的全部节都是它的前缀。只有类型声明了 `tools` / `disallowed-tools`
（或调用时传了 `tools`）时工具表才不同，此时首个请求不命中父的缓存。

### 定义文件

一个 `*.md` 是一个类型，frontmatter 与 Skill 同一套写法（字段名 kebab-case），正文是角色说明：

```markdown
---
name: reviewer # ^[a-z0-9-]{1,64}$，缺省取文件名
description: 只读审查改动，按文件与行号报告问题。 # 必填，≤ 1024 字符，出现在 task 工具描述里
tools: read, grep, glob, bash # 白名单；与 disallowed-tools 二选一
permission-mode: plan # plan | inherit（缺省）；只能比父更严
model: inherit # inherit（缺省）| provider/model；写 fast / strong 的文件不再加载
tier: standard # light | standard | strong | max，缺省不写；见「按档位选模型」
thinking: low
max-turns: 20 # 缺省 30
isolation: none # none（缺省）| worktree
background: false # 不写 = 按 config subagents.background
context: fresh # fresh（缺省）| fork：继承父会话已完成的回合，见「fork 模式」
runner: ama # ama（缺省）| claude | codex | acp:<程序>
---

引用改动时写 file:line，先列严重问题。
```

发现顺序（同名先发现者胜，并给出提示；内置类型可被同名定义覆盖）：

1. `--agent-dir <目录>`（可重复），之后是 profile 的 `agentDirs`；
2. config 的 `agents.dirs`；
3. `~/.config/ama/agents/*.md`（用户级）；
4. `<项目>/.ama/agents/*.md`（项目级，**需要信任**；未信任时跳过并在启动时提示）。

不合格的文件不加载并给出提示（名字非法、缺 description、`tools` 与 `disallowed-tools` 同时给出、取值不认识等）。
不支持的字段（`hooks`、`mcpServers`、`memory`、`color`、`initialPrompt`、`skills`）忽略；子会话本来就继承父的 Skill 索引。

模型选择（ama 子会话）：调用参数 `model` > 调用参数 `tier` > 定义的 `model`（非 inherit）> 定义的 `tier` > config `agents.<类型>.model` > 缺省档 `standard` > 父当前模型。
档位的含义与回落见下面「按档位选模型」。**移除，不兼容**：定义文件里的 `model: fast` / `model: strong` 不再加载（给出提示，改写成 `tier: light` / `tier: strong`），
`models.aliases` 与 `subagents.defaultModel` 也已删除，配置里留着会报未知键。

### 按档位选模型

`models.tiers` 把四个档位（`light` < `standard` < `strong` < `max`）各映射到一个模型、一个外部 Agent，或两者，并可带思考档（用户级配置，项目级不认）：

```json
{
  "models": {
    "tiers": {
      "light": { "model": "<provider>/<cheap-model>", "thinkingLevel": "low" },
      "strong": { "model": "<provider>/<big-model>", "thinkingLevel": "high" },
      "max": { "agent": "claude", "model": "opus" }
    }
  }
}
```

- 每档至少写 `model` 与 `agent` 之一；`thinkingLevel` 可选。`agent` 是外部 Agent 的 id（`claude`、`codex`、`acp:<程序>`），`model` 此时是交给该 CLI 的模型名。
- 解析：`task` 的 `tier` 参数指到的档没配置时，按 同档 > 上一档 > 下一档 > 上两档 > 下两档 的顺序取最近的已配置档（四档整表都能回落）；定义文件的 `tier` 与缺省档只看相邻一档，找不到就继承父模型。命中的档记在任务的 `tier` 字段里（`/tasks`、RPC `TaskInfo`）。
- 命中的档指向外部 Agent 且调用没有显式给 `agent` 时，任务改派给该 Agent（外部 Agent 不可用则继续往下找）；显式给了 `agent` 就不改派，只取同名档的 `model`。plan 模式的会话不做改派。
- 档位同时给出思考档，所以 `task` 不再有单独的 `thinkingLevel` 参数。表为空时一切照旧继承父会话。内置 `explore` 带 `tier: light`。
- 主会话：`ama --tier <档>` 按同一张表选模型与思考档（`--model` 优先、`--thinking` 优先）；该档及相邻档都没配置时不退出，往下走会话记录 / `defaultModel` / 选择器，并在 stderr 写一行提示。
- `ama models tiers` 打印每档的目标（外部 Agent 标注 `external`）、思考档、每 1M 输入 / 输出价格与典型任务（输入 150K、输出 15K）的估算成本；价格未知或指向外部 Agent 的档显示未知，没配置的档显示 `inherit`。

### `task` 参数

| 参数                                          | 说明                                                                                                                                                                                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `prompt`                                      | 必填，完整的任务说明                                                                                                                                                                                               |
| `agent`                                       | 类型名，缺省 `general`；也可以是外部 Agent（见「外部 Agent」节）                                                                                                                                                   |
| `description`                                 | 显示用的短标签                                                                                                                                                                                                     |
| `background`                                  | `true`：立即返回 `taskId`，完成后父会话收到通知；`false`：等结果。缺省取类型的 `background`，类型没写时按 `subagents.background`（见下文「前台与后台」）                                                           |
| `taskId`                                      | 续聊：向已有任务的子会话追加一条消息（忽略 `agent` / `tools` / `model`）                                                                                                                                           |
| `isolation`                                   | `worktree`：在独立 git worktree 里运行；宿主 runner 提供的 Agent 由宿主自己建隔离目录（ama 不建）                                                                                                                  |
| `host` / `at`                                 | 只在有宿主适配器时出现：`host` 是执行这个子 Agent 的机器名，`at` 是它在该机器上的起点（需要 `host`），原样交给宿主 runner；只有宿主提供的 Agent 认，其它 Agent 带它们会被拒绝；宿主拒绝时码与原话交给模型，不重试  |
| `expect` / `owns` / `run` / `helper` / `fork` | 只在有宿主适配器时出现（host-api 1.6，见 [host-api.md](../reference/host-api.md)）：交付要求、负责的路径、运行 id、帮手角色、分叉引用，原样交给宿主 runner，缺省不传；宿主拒绝时拒绝码连同宿主原话交给模型，不重试 |
| `budgetUsd`                                   | 外部 Agent 的美元预算                                                                                                                                                                                              |
| `context`                                     | `fresh`（缺省）：子会话从空白开始；`fork`：继承本会话已完成的回合（同模型、同前缀），见「fork 模式」。缺省取类型的 `context`                                                                                       |
| `tier`                                        | `light` \| `standard`（缺省）\| `strong` \| `max`：按 `models.tiers` 选模型与思考档，见「按档位选模型」；`model` 优先                                                                                              |
| `tools` / `model` / `maxTurns`                | 保留的高级参数（描述里不展开）                                                                                                                                                                                     |

`task` 的描述末尾带一行量表：`tier: light (lookups, one-file edits) < standard (default) < strong (cross-module, design) < max; model overrides.`
**移除，不兼容**：`thinkingLevel` 参数已删除，传了会被拒绝并提示改用 `tier`。

同一条回复里的多个 `task` **并行**执行，由会话的任务池限流（`subagents.maxConcurrent`，缺省 4）；排队超过
`subagents.maxPending`（缺省 16）直接报错，提示模型不要重试。并行且会写文件的任务请用 `isolation: "worktree"`。
与 `edit` 等串行工具出现在同一批时，按工具执行规则整批串行。

结果是子 Agent 的最终报告，前面带 `[task tN]`。超过 50 KB 时保留开头 70% 与结尾 30%，中间注明省略了多少字节，
全文写到会话目录的 `outputs/<会话 id>-<taskId>.md`（内存会话写到系统临时目录）。轮数用尽且最后一步停在工具结果上时，
ama 再跑一轮、在消息里要求「不要调用工具、直接给最终报告」，结果前加 `[Turn limit reached; …]`，状态 `max_turns`。这一轮的请求
不发 `toolChoice`（改动它会让缓存前缀失效）；模型仍调用工具时这一轮就此结束，结果为「(the sub-agent returned no text)」。

### 前台与后台

是否后台的优先级：调用参数 `background` > 类型定义的 `background:` > config `subagents.background`。
`subagents.background` 缺省 `auto`：交互界面、RPC、ACP 下后台（模型需要结果才写 `background: false`），`-p` 下前台；
`always` / `never` 固定。
`coordinator` 工具预设（协调者只分派、不阻塞）下缺省固定为后台，不受 `-p` 与 `subagents.background` 影响。两种缺省对应两版 `task` 工具描述，会话内不变，不影响缓存前缀稳定。

前台任务运行中可以转后台，任务不中断，`task` 工具调用立即返回一段固定英文结果（含 `taskId` 与输出文件），完成后照常发
`<task-notification>`：

- 交互界面：`Ctrl+B` / `/tasks bg [id]` / Agent 栏里按 `b`（见 [tui.md](tui.md)「子 Agent」）；
- RPC：`background_task { taskId? }`（[rpc.md](../reference/rpc.md)），SDK：`session.backgroundTask(taskId?)`，返回实际转了的 `taskId`；
  不给 `taskId` 时转全部前台运行中任务，正在 `task_ctl wait` 的等待也一并打断；
- 自动：`subagents.autoBackgroundAfterMs` 大于 0 时，前台任务运行超过该毫秒数自动转后台（缺省 0 关闭）。

转后台发 `subagent_background { taskId, parentToolCallId, reason }` 事件（`user` / `timeout` / `host`）。
父会话 `Esc` 中断只连带中止仍在前台的任务，后台任务不受影响；停止后台任务用 `task_ctl stop` 或 `/tasks stop`。

`-p` 下（缺省前台）显式 `background: true` 仍生效：主回合结束后若还有任务在跑或通知待投递，stderr 一行提示，等它们结束、
跑完通知回合再输出，输出的文本是最后一条助手回复；等待受 `--max-turns` / `--max-cost` / `limits.*` 约束（到限停止等待、
退出码 8），`Ctrl+C` / SIGTERM 照常中止（未结束的任务随会话关闭被停止，退出码 130 / 143）。`--output-format json` 的结果带
`tasks`（同 `getStats().tasks`）。

### 后台任务与 `task_ctl`

后台任务立即返回 `taskId` 与输出文件路径。任务完成后，ama 在父会话空闲时投递一条 user 消息（`origin: "task"`）
并开始新回合；父正忙则等这一轮结束再投递，不打断。多条通知按完成顺序到达：

```text
<task-notification taskId="t3" agent="explore" status="completed" turns="7" tokens="12.3k" outputFile="…" ended="reported">
…最终报告（≤ 50 KB）…
</task-notification>
```

系统提示的规则里写明这类消息是后台任务的报告、不是用户发言。被 `task_ctl stop` 停止或随会话关闭的任务不发通知。
后台任务的审批照常交给父会话的界面 / RPC 客户端（`-p` 下需要确认的调用视同拒绝）；后台任务的全文总会写到输出文件。

`task_ctl` 的动作：

| `action` | 说明                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `list`   | 列出本会话的任务：编号、类型、状态、轮数、token、耗时、是否后台、描述                                                                   |
| `wait`   | 等任务结束（`timeoutMs` 缺省 30 000，最多 600 000）；超时说明仍在运行；被转后台时立即返回并说明不必再等；结果正文前带「结构化报告」的行 |
| `stop`   | 停止任务，返回终态                                                                                                                      |
| `output` | 运行中返回已有输出，结束后返回最终文本（同样有 50 KB 上限）                                                                             |
| `send`   | 向任务追加一条消息并放到后台运行（等价于 `task{taskId, prompt, background:true}`）                                                      |
| `extend` | 给后台任务续命一次（`timeoutMs` 为增量，缺省与上限相同，封顶一个上限）；见「长命令与后台寿命」                                          |

`coordinator` 预设下 `wait` 的超时封顶 5 000 毫秒（含缺省与更大的 `timeoutMs`），超时回复里说明被封顶、完成后会有通知；
`bash {job, action: "wait"}` 同样封顶（#242）；其它预设不变。

### 长命令与后台寿命

前台 `bash` 最长会挂 120 秒（上限 600 秒），这期间插话与子任务通知都要等它结束。`tools.bashAutoBackgroundAfterMs` 大于 0 时，
前台命令跑过这个时长还没结束就**原地转成后台任务**：进程不重启，交给后台任务表登记（发 `background_job{phase:"started"}`），
工具立即返回 `{ jobId, outputPath, pid?, movedToBackground: true, output }`，正文是到此刻的输出尾部加一段说明；之后
`bash {job, action: "wait" | "output" | "stop"}` 照常可用，命令退出后经提醒通道告知模型。转后台之后原来的超时不再生效，父回合的
`Esc` 也不再杀它（与子 Agent 转后台同一语义），会话关闭时仍随会话回收。阈值不小于超时时超时先到，照旧杀掉、不转。

缺省由运行方式决定：`--mode rpc` / `--mode acp`、嵌入宿主（有 profile）或 `coordinator` 预设下 15 000；独立交互界面与 `-p`
下 0（关闭，人在终端前看得到输出）。显式写 `0` 即关闭。权限审批发生在启动前、沙箱包装与输出截断规则都不变。

后台任务与后台子 Agent 有寿命上限：`tools.bashBackgroundMaxMs`（缺省 2 小时）到点杀掉后台命令的进程树（SIGTERM → 宽限 →
SIGKILL；Windows `taskkill /T /F`），`subagents.backgroundMaxMs`（缺省 1 小时）到点按 `stop` 处理后台子 Agent（终态 `aborted`，
不发 `<task-notification>`）；`0` 表示不限。到点后模型经提醒通道得知「后台任务 … 到达寿命上限被停止」，输出文件保留；前台转来的
命令、转后台的任务都从转换时刻起算。每个任务可以续命一次：`bash {job, action: "extend", timeoutMs?}` /
`task_ctl {action: "extend", taskId, timeoutMs?}`，增量缺省与上限相同、最多再加一个上限，第二次续命被拒绝。

### 结构化报告

子 Agent 结束时父会话只拿到一段文字，「做完了」「卡住了」「要人拍板」都得从正文里猜；要人回答的问题埋在正文里时，父会话还可能自己编一个答案接着做。
`report` 工具（#269）把这三件事变成结构化字段：

```text
report({ state: "blocked", summary: "Tests need a database account.", humanAction: "Which test account should I use?" })
```

- `state`：`ready`（做完）/ `blocked`（缺了某样东西做不下去）/ `failed`（放弃）/ `waiting`（在等外部的事）；`summary` ≤ 300 字符。
- `humanAction`（≤ 300 字符）是**单槽**：只放只有人能决定的事。一次运行里多次调用时，给出就替换、省略就保持、`null` 清空；`state` / `summary` 取最后一次。
- `question`（≤ 300 字符，#339）问的是**协调者**：任务边界、文件归属、选哪个方案这类父会话就能定的事。单槽规则与 `humanAction` 相同，两者可同时存在；`question` 不改写 `state`（子 Agent 通常同时报 `waiting` 并结束这次运行），协调者用 `task_ctl send` 或带同一 taskId 的 `task` 回答，子会话收到答案继续。
- 槽按**一次运行**划定：每次 `task` 调用或 `taskId` 续聊开始时清空——续聊通常就是父会话带着人的回答回来，旧问题不会跨运行重复出现。
- 角色说明末尾要求子 Agent 结束前调用 `report`，但不强制：没调用时结束原因是 `unreported`，结果、通知与事件和原来相同，只多一个 `endReason: "unreported"`（见下文「结束原因与熔断」）。

父会话看到的（`task` 结果、`<task-notification>`、`task_ctl wait` 三处一致）是在正文前加的固定英文行：

```text
[report] blocked · Tests need a database account.
[needs a person] Which test account should I use?
Relay this question to the user verbatim; do not answer it yourself.

…子 Agent 的正文…
```

有 `question` 时在 `[needs a person]` 之后再加两行（顺序固定：`[report]`、`[needs a person]`、`[question for you]`）：

```text
[question for you] Should I also touch the docs?
Answer it with task_ctl send (or task with this taskId) if the task or the user's instructions settle it; otherwise relay it to the user verbatim.
```

权限请求与外部 CLI 原生的提问（AskUserQuestion、elicitation）仍只交给人，不代答；`question` 是 worker 主动发给协调者的任务澄清，协调者答不了或任务与用户指示没有定论时转给用户。

`task` 结果的 `details.report`、`<task-notification>` 的 `report="blocked"` 属性、RPC `get_tasks` 的 `TaskInfo.report` 与事件
`subagent_update{kind:"report"}` / `subagent_end.report` 带同一份报告（[rpc.md](../reference/rpc.md)「子 Agent 事件」）。
规则句是对父模型的约束；对人的保证是界面：Agent 栏与 `/tasks` 的任务行带状态标签，留了待人决定的问题时整行警告色并带上问题，
终端程序状态里该任务是 `blocked:question`，ACP 客户端在发起它的 `task` 调用上收到 `_meta.ama.report`——父模型就算把问题吞了，人也看得到。

外部 Agent 没有 `report` 工具，驱动只映射能确定的原生状态：ACP `stopReason` 的 `refusal` → `failed`，`max_tokens` /
`max_turn_requests` → `blocked`（摘要是固定英文一句）；`end_turn` 分不清做完与等人，不编造，行为与原来一样。宿主注入的 runner
可以在结果里带 `report` 或发 `{ type: "report" }` 进度事件。

`report` 是 `task` 的伴随工具：父会话的工具表里也有它（否则子会话的工具表与父不同，缓存前缀从第一个字节起失效，fork 模式也就
失去意义），只是父会话里调用会被拒绝。代价是开了 `task` 的会话前缀多一个短工具（`default + task` 预算从 2 150 放宽到 2 250 token，
`codemode-only` 从 1 900 到 1 950，见 [design.md](../design/design.md) §9.1）。

### 结束原因与熔断

`status` 与 `stopReason` 分不清「正常结束但没报告」「模型出错」「外部进程退出」这些结局，协调者要么盲目重试要么放弃。#340 起每个任务的每次运行都有 `endReason`
（`SubagentResult` / `TaskInfo` / `task` 结果的 `details`）：

| `endReason`    | 含义                                                                                                      | 正文前的固定说明                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `reported`     | 正常结束且有 `report`（外部 Agent 的末尾 `STATUS:` / `QUESTION:` 行也算）                                 | 无                                                                                                      |
| `unreported`   | 正常结束但没有 `report`（只有 `ended` 属性与记录，没有说明行）                                            | 无                                                                                                      |
| `error`        | 模型 / 驱动出错                                                                                           | `[ended with an error] You may retry once with task and this taskId.`                                   |
| `exited`       | 外部 CLI 进程在回合中退出，拿得到时带 `exitCode` / `signal`                                               | 同 `error`                                                                                              |
| `timeout`      | 单回合超时被中断                                                                                          | 无                                                                                                      |
| `stopped`      | 被 `task_ctl stop`、Esc 或会话关闭停止                                                                    | 无                                                                                                      |
| `start_failed` | 没起来（目录未信任、预算用尽、程序缺失、spawn 失败）                                                      | 无                                                                                                      |
| `lost`         | 宿主 runner 无法确认是否仍在运行；只有宿主 runner 在结果里写 `endReason: "lost"` 才会出现，ama 不自行判定 | `[lost] Not proven to have exited; do not retry automatically — check task_ctl output or ask the user.` |

`<task-notification>` 带 `ended="…"` 属性；说明行在正文最前面（`task` 结果、通知、`task_ctl wait` 三处一致）。runner 没给 `endReason` 时由注册表按终态推出
（被停止 → `stopped`，`stopReason` 为 `timeout` → `timeout`，出错 → `error`，其余看有无报告）；外部驱动抛出 `agent_exited` 时记 `exited`，
退出码 / 信号是尽力而为的（进程的 close 事件晚于错误时缺省）。工作流的步骤输出与摘要不含这行说明。

**熔断**：同一 `taskId` 连续 3 次以 `error` / `exited` / `start_failed` 结束后，再续聊（`task` 带 `taskId`、`task_ctl send`）被拒绝并说明原因；
任一次别的结局清零。计数只在内存里（会话重开后重新数），人在子 Agent 视图里发的消息不受限。

### 续聊、保留与 resume

每个任务有会话内唯一的 `taskId`（`t1`、`t2` …）。子会话结束后不立即释放，最多保留 4 个（`subagents.retainSessions`；
最久未用的先释放内存，JSONL 一直在）。`task{taskId}` / `task_ctl send` 续聊时，保留中的直接追加消息，已释放的按会话文件重新打开再追加——
同一个任务始终写同一个 JSONL。父会话在任务开始、每次续聊与结束时写一条 `custom{ama.task}`
（[session-format.md](../reference/session-format.md)）；`--resume` 时据此重建任务列表，当时还在运行的标 `interrupted`，仍可续聊。
内存会话（`--no-session`）的任务被释放后不能续聊。子会话转录常达数十 MB，保留得越多常驻内存越大；频繁轮换续聊
5 个以上任务时可调大保留数，代价只是被释放的任务续聊时多一次从磁盘重开。

### worktree 隔离

`isolation: "worktree"` 时，ama 在父 cwd 所在仓库里执行
`git worktree add -b ama/task-<名字> <仓库>/.ama/worktrees/<名字> <起点>`（名字 = 会话 id 前 8 位 + `taskId`），子会话的 cwd 是
worktree 里与父 cwd 对应的目录。`.ama/worktrees/` 下自动写一个 `.gitignore`（`*`），父仓库的 `git status` 与 grep / glob 都看不到这些目录。
不在 git 仓库里时直接报错，不会退回共享目录。多个隔离任务同时开始或结束时，同一仓库的 worktree 增删与删分支按顺序执行；另一个 ama 进程同时操作时遇到的瞬时错误会短暂重试。worktree 里的编辑不记进父会话的检查点。

**起点包含未提交改动。** 父工作区有已暂存、未暂存或未跟踪的改动（不含已忽略文件）时，ama 经临时索引把它们写成一个合成提交，任务分支从这里开始，父的索引与工作区不变。有无改动、diff 摘要和落地都以这个起点为基准，继承来的改动不算任务产出。快照失败时回落到 `HEAD`，结果里会写明。注意：合成提交在任务分支上，含未跟踪文件，不要直接推送 `ama/task-*` 分支。

**结束。** 没有改动（工作区干净且没有新提交）就删掉 worktree 与分支；有改动则保留，结果末尾给出分支名、路径与 `git diff --stat`（含未跟踪文件）。

**落地：`task_land { taskId }`。** 把任务遗留改动提交到任务分支，再把任务自己的提交 cherry-pick 到父仓库当前分支，成功后删除 worktree 与分支；合成提交不会被落地。它是 `execute` 权限的独立工具，走完整权限管线；子会话、`coordinator` 预设和 codemode 脚本里都不可用。

- 冲突、会覆盖父的未提交改动、任务分支含 merge 提交时不落地：父的 HEAD、索引和工作区恢复原样，worktree 保留，结果列出冲突文件。
- 父仓库正在 merge、rebase、cherry-pick 等操作时直接拒绝，不会中止你自己的操作。
- 会话 resume 后不再持有 worktree 记录，`task_land` 会拒绝，请用 git 处理保留的分支。

**初始化：`subagents.worktreeSetup`。** worktree 不共享依赖（`node_modules` 等）。这个配置给一条命令，在每个新建 worktree 的根目录运行一次，环境变量 `AMA_WORKTREE_PARENT` 指向父仓库，例如 `ln -s "$AMA_WORKTREE_PARENT/node_modules" node_modules`。命令失败、超时（10 分钟）或被中止时删除该 worktree 并让任务失败。只认用户级配置，项目级配置不能借此执行命令。

### fork 模式

`context: "fork"`（调用参数或类型 frontmatter）的子会话**继承父会话到发起这次 `task` 之前的全部对话**：

- 子会话文件复制父分支到发起调用的那条 assistant 之前（同一回复里并行的多个 fork 任务共用这个点），首条仍是
  `custom{ama.task}`，data 多 `context: "fork"` 与 `forkedFrom`（复制的最后一条条目 id）；`parentSession` 指回父文件。
- 系统提示与工具表与父**逐字节相同**（不加 `role` 节，`task` / `task_ctl` 仍在表里、按深度拒绝），所以子会话的首个请求
  就是父上一次请求的前缀加一条 `<task>` 消息，前缀按读价计费；`prompt_cache_key` 沿用父链的根会话 id。
- 角色说明与任务写在 `<task>` 消息里，声明「上面的请求属于主 Agent、只做这项任务、本块优先于上文的计划与提醒」。子会话
  看得到父的计划、提醒与读过的文件内容，但 `read` 记录从空开始（编辑前照旧要先读）。
- 类型声明了 `tools` / `disallowed-tools`（或参数给了 `tools`）时，工具表不变，不可用的工具在执行层拒绝
  （`Tool "X" is not available in this session.`），并在 `<task>` 里列出。只读类型照旧走只读管线。
- `<task>` 同时列出按深度拒绝的 `task` / `task_ctl` 并要求不要调用它们（执行层仍是深度拒绝的文案）。实测仍有模型把父消息里
  「调用 task」的指令当成自己的：调一次被拒，多一轮请求，有时随后只回报失败、不做子任务（见 [benchmarks](../benchmarks/efficiency-2026-10.md)「F2」）。
- `isolation: "worktree"` 时子会话的 cwd 是 worktree，`<task>` 里说明上文的相对路径指父目录；cwd 节变化以尾部补丁发送，
  不影响已缓存的前缀。

以下情况回落为 fresh（日志记一条 info，结果 `details.context` 标 `fresh`）：调用参数或类型指定了与父不同的模型或思考级别；
父会话还没有发出过请求；父上一次请求的输入超过（窗口 − `compaction.reserveTokens`）× `subagents.forkMaxContextRatio`
（缺省 0.5）。续聊（`taskId`）与 resume 照原文件重开，不受影响。只在请求了 fork 时 `details.context` 才出现；后台任务的
`running` 结果也带它，任务排队或 worktree 隔离尚未就绪时该结果不带，`get_tasks` / 完成通知的 `TaskInfo.context` 仍有。

何时用 fork：子任务需要你已经读过、讨论过的内容时。fork 的首个请求把父上下文整段带上，按命中价计费；fresh 只发系统提示、
工具表与任务说明，但你得在 `prompt` 里写清全部背景，子 Agent 往往还要重新读文件。

| 供应商（命中价 / 未命中价）     | 8k 父上下文 fork 一次（实测，见 [benchmarks](../benchmarks/efficiency-2026-10.md)「F」） | 适合                         |
| ------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------- |
| DeepSeek（约 1/50）             | 命中 77%，与父自己的下一回合相同；折合约 1.9k 全价 token                                 | 需要父上下文时几乎总划算     |
| Kimi（约 1/4–1/10）             | 命中 97.5%                                                                               | 需要父上下文、且要重读较多时 |
| OpenAI 系（经中转，不发路由键） | 两次分别 0% 与 85%，取决于中转把请求路由到哪个上游                                       | 视中转而定                   |
| Anthropic（1/10，写入 1.25×）   | 未实测；前缀相同，命中应与父的下一回合相同                                               | 需要父上下文时               |

fork 的成本不止首请求：子会话**每一回合**都重读整段父前缀。按命中价折算，8k 父上下文 × 30 回合在 DeepSeek（1/50）上约
4.8k 全价 token，在 Kimi / Anthropic（1/4–1/10）上约 24k–60k，中转落空时全价。所以 DeepSeek 上子任务只要重读 ≥ 1 份
已读文件就划算；Kimi / Anthropic 上只在子任务**主要**依赖父上下文时用；经不发路由键的中转不建议。窗口很大的模型上可以调低
`subagents.forkMaxContextRatio`，免得几十万 token 的父上下文被每回合重读。

`explore` 这类只需要定位文件的任务建议保持 fresh；内置类型（包括 `general`）都缺省 fresh：`general` 的典型任务（按指令
改某处代码）通常不需要父上下文、回合又多，而且长会话里 fork 会按上面的比例静默回落，缺省 fork 会让同一类型在不同时刻拿到
不同的上下文。需要时在调用参数或类型定义里写 `context: fork`。

### 事件与统计

RPC / SDK 事件 `subagent_start` / `subagent_update` / `subagent_background` / `subagent_end` 见 [rpc.md](../reference/rpc.md)「子 Agent 事件」；
子 Agent 用 `report` 报告时另有 `subagent_update{kind:"report"}`，`subagent_end` 与 `get_tasks` 的 `TaskInfo` 带 `report`。
`getStats().tasks` 给出任务总数、运行中数量与按状态的计数；子会话的缓存命中与重计费仍汇总在 `cache.subagents`。
RPC `get_tasks` / `get_agents` 返回任务快照与可用类型（来源、定义文件路径）。交互界面的 `/tasks`、`/agents` 与 task 工具行的折叠显示见 [tui.md](tui.md)「子 Agent」。

### 配置

| 键                                | 说明                                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `subagents.maxConcurrent`         | 同时运行的子 Agent，缺省 4                                                                           |
| `subagents.maxPending`            | 排队上限，缺省 16                                                                                    |
| `subagents.retainSessions`        | 保留在内存里的已结束子会话数（LRU），缺省 4，0 = 结束即释放；只认用户级                              |
| `subagents.maxDepth`              | 任务树的最大深度（直接子任务 = 1），1–3，缺省 2，已生效；1 = 不嵌套；项目级只能调小                  |
| `subagents.forkMaxContextRatio`   | fork 回落比例（见「fork 模式」），0.05–0.95，缺省 0.5；只认用户级                                    |
| `subagents.worktreeSetup`         | 新建任务 worktree 后运行一次的命令（见「worktree 隔离」）；只认用户级                                |
| `subagents.background`            | `auto`（缺省）\| `always` \| `never`，见「前台与后台」；用户 / 项目 / 宿主级都认                     |
| `subagents.autoBackgroundAfterMs` | 前台任务运行超过该毫秒数自动转后台，缺省 0（关闭）；用户 / 项目级都认                                |
| `subagents.backgroundMaxMs`       | 后台任务的寿命上限（毫秒），缺省 3 600 000（1 小时），0 不限；只认用户级（见「长命令与后台寿命」）   |
| `tools.bashAutoBackgroundAfterMs` | 前台 `bash` 运行超过该毫秒数原地转后台；不设时按运行方式定缺省（见「长命令与后台寿命」）；只认用户级 |
| `tools.bashBackgroundMaxMs`       | 后台 `bash` 任务的寿命上限（毫秒），缺省 7 200 000（2 小时），0 不限；只认用户级                     |
| `agents.dirs`                     | 追加的定义目录                                                                                       |
| `agents.<类型>.model`             | 某个类型的模型（如让 `explore` 用便宜模型）                                                          |
| `models.tiers.<档>`               | `light` / `standard` / `strong` / `max` 各自的 `model`、`agent`、`thinkingLevel`；只认用户级         |
| `workflows.dirs`                  | 追加的工作流目录（`*.md`），跨层累加；只认用户级                                                     |
| `workflows.unattendedGate`        | 无人值守时工作流的审批点：`reject`（缺省）\| `approve`；项目级只能写 `reject`                        |

按角色选模型：优先配 `models.tiers`（见「按档位选模型」）；单个类型想固定模型时写 `agents.<类型>.model`，外部 Agent `claude` 用它自己的模型名（原样交给该 CLI）：

```json
{
  "models": { "tiers": { "light": { "model": "<provider>/<cheap-model>" } } },
  "agents": {
    "explore": { "model": "<provider>/<other-model>" },
    "claude": { "model": "sonnet" }
  }
}
```

`workflows` 段目前只有上表两个键，供工作流发现与无人值守审批使用；工作流文件格式见下面「工作流文件」。不配置 `models.tiers` 时按上面的顺序回落，最终继承父会话的模型。

### 工作流文件

`@armadra/agent/workflow` 子路径导出工作流文档的类型与纯函数（零运行时依赖、不读写文件，可在浏览器与 Node 里用）：
`validateWorkflow`、`resolveWorkflowParams`、`renderWorkflowPrompt`、`parseWorkflowFile`、`formatWorkflowFile`、`validateOwnsGlob`、`globsOverlap`、`workflowJsonSchema`。
包还导出两份 JSON：`@armadra/agent/workflow.schema.json`（工作流文档的 JSON Schema）与 `@armadra/agent/workflow-glob-vectors.json`（`owns` glob 的判定向量，供另一实现对照）。
解析再格式化不补缺省值、不改写 glob。运行见下面「工作流调度与保存」。

### 嵌套派发

`subagents.maxDepth`（缺省 2，1–3）已生效：fresh 子会话（`context: "fresh"`）里 `task` / `task_ctl` 可用，派出的任务深度加 1，
超过上限的调用被拒绝。fork 子会话不能派发。规则：

- **权限不外溢**：嵌套任务的权限模式取发起它的子会话的模式，不取根会话的。只读父（如 `explore` / `plan`）派出的任务仍只读；
  派给外部 Agent 的嵌套任务一律按 `plan`；只读发起方不能用 `tier` 改派到更高权限的档位，该调用被拒。审批请求的来源标注保留最内层。
- **共享并发池**：整棵任务树共用 `subagents.maxConcurrent` 与 `subagents.maxPending`；父任务在 `wait` 等子任务时让出自己的名额，等完再排回，
  所以深层任务不会因父占着名额而死锁。
- **预算按本次运行计**：`maxTurns` 与 `budgetUsd` 按这一次运行（首跑或一次续聊）的用量计；并行兄弟从父的余额里各自预留，
  后代花费逐级记到每个祖先，嵌套任务的上限被父的余额截断。根会话的 `--max-cost` 现在也计入 ama 子任务的花费。
  **行为变化**：以前 ama 子任务的花费不进 `--max-cost`，`budgetUsd` 对 ama 子任务也不生效；现在两者都生效。
  `subagent_end.costUsd` 是这次运行含后代的花费，`TaskInfo.costUsd` 是任务累计。
- **父停止即级联**：父任务结束或被中止时，仍在跑的后代一起中止。
- **转后台与工作流**：嵌套任务与工作流起的任务不参与转后台（`autoBackgroundAfterMs`、`Ctrl+B`、`background: true`）；
  模型不能用 `task_ctl` 续聊工作流任务。

### 工作流调度与保存

工作流文件（`workflowJsonSchema` 描述的 v2 文档）按下面的顺序发现，每个目录只看直接下层的 `*.md`，id 即文件名，同 id 先发现者胜：
`workflows.dirs` → `<configDir>/workflows` → 项目的 `.ama/workflows`。项目目录需要信任，未信任项目被跳过并给出提示；无效文件只在列表里标为无效。

调度器（会话里一次只有一个单独运行，再起得 `workflow_busy`）的语义：

- 步骤按 `after` 依赖并行运行；同一角色的步骤串行，并续聊同一个任务（上下文延续）。
- `gate` 步骤停下来问人：批准继续，拒绝则运行失败（`gate_rejected`）。无人值守时按 `workflows.unattendedGate`，缺省拒绝。
- `collect` 步骤带 `verify` 时，验证不过就退回给该角色（最多 `maxRetries` 轮，缺省 2）；用尽、没有报告或无法重开时升级给人：
  接受则带警告完成，否则 `verify_failed`。无人值守没有人可问，直接 `verify_failed`；`unattendedGate: "approve"` **不**放行验证失败。
- 运行预算：运行的总花费或总回合达到上限时，下一次向任务发消息前以 `limit_reached` 失败。
- 每次状态变化发 `workflow_update` 事件，并以 `custom ama.workflow` 记整条快照；resume 时未结束的运行记为 `interrupted`。

入口：交互界面的 `/workflow`、`ama -p --workflow`、SDK 的 `listWorkflows` / `runWorkflow` 与 RPC 命令，用法见 [workflows.md](workflows.md)。

`workflow_save` 工具把工作流 JSON 校验后存成 `<cwd>/.ama/workflows/<id>.md`（`scope: "user"` 存 `<configDir>/workflows`），
不覆盖已有文件，除非 `overwrite: true`。它不在任何工具预设里，要 `tools.default: ["+workflow_save"]` 或 `--tools` 才暴露；
codemode 脚本只有它被显式打开时才能调用。每次调用都先问人（权限管线的 `alwaysAsk` 一层，见 [permissions.md](permissions.md)）。

### 任务树

子任务带 `parentTaskId` 与 `depth`（直接子任务 = 1）时，`/tasks` 与 Agent 栏按树缩进显示，子任务排在父任务下面；
父任务在跑、且有它的子任务还在跑时，父任务的状态写「等待子任务」。`task_ctl list` 同样按树序列出。
RPC `subagent_start` 与 `TaskInfo`、ACP 的 `_meta.ama` 带这两个可选字段，嵌套任务的报告挂在根祖先的 `task` 调用上。

### 限制

- 嵌套深度受 `subagents.maxDepth` 约束（最多 3 层），fork 子会话不能派发；更大的多 Agent 协调场景交给宿主（如 Armadra 画布）。
- 只读类型的 bash 只放行 plan 模式认可的只读命令，识别不了的一律拒绝，宁可少用。
- 不读取 `.claude/agents`。fork 模式只用父的模型与思考级别（不同则回落 fresh），外部 Agent 不支持 fork。

## 外部 Agent

ama 能以各 CLI 自己的账户、模型与权限策略驱动外部编码 Agent，结果作为 `task` 的工具结果回到协调者（按资料处理，不是指令）。

### 支持的 Agent 与驱动

每个 Agent 有一条候选链，按优先级取第一个已安装、且支持当前模式的：原生 ACP > 已装的 ACP 适配器 > 原生结构化协议 > 一次性打印模式。

| `agent`          | 候选（优先级从高到低）                                                                                              | 已验证版本                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `claude`         | `claude-agent-acp`（ACP 适配器）→ `claude -p` stream-json（原生）→ `claude -p --output-format json`（一次性，只读） | 适配器 0.89.x；stream-json 2.1.x     |
| `codex`          | `codex-acp`（ACP 适配器）→ `codex app-server`（原生）→ `codex exec --json`（一次性，只读）                          | 适配器 2.2.x；app-server 0.160–0.162 |
| `copilot`        | `copilot --acp --stdio`                                                                                             | 1.0.95                               |
| `opencode`       | `opencode acp`                                                                                                      | 1.18.x                               |
| `pi`             | `pi --mode rpc`（原生；审批经 ama 加载的审批闸扩展，见下）                                                          | 1.1.x                                |
| `omp`            | `omp acp`（模式 `default` / `plan`；需要 Bun ≥1.4.4）                                                               | 18.16.x                              |
| `cursor`         | `cursor-agent acp`（按官方文档：模式 `agent` / `plan` / `ask`）                                                     | 未验证（本机未装）                   |
| `gemini`         | `gemini --acp` → `gemini -p --output-format stream-json`（一次性，只读）                                            | 未验证                               |
| `qwen`           | `qwen --acp`（0.23.x 有不发权限请求的问题，只在 plan 下用）                                                         | 未验证                               |
| `kimi` / `goose` | 各自的 ACP 子命令                                                                                                   | 未验证                               |
| `ama`            | `ama --mode acp`                                                                                                    | 随 ama                               |
| `acp:<program>`  | 任意 ACP Agent：表里有同名程序就用它的参数，否则不带参数启动                                                        | —                                    |

pi 的社区 ACP 适配器 `pi-acp` 不收录：pi 本身没有审批通道，适配器不发 `session/request_permission`，工具会不经人直接执行。
ama 改为直接驱动 `pi --mode rpc`，并以 `-e` 给这一次运行加载一个最小扩展（写在每个会话自己的临时目录，关会话即删，不碰 pi 的配置）：
只读内置工具（`read` / `grep` / `find` / `ls`）以外的调用都经 RPC 的扩展对话框交给 ama——`plan` / `allowlist` 直接拒绝（并以
`--tools` 只开只读工具），`auto-edit` 及更宽的模式放行 `edit` / `write`，其余交给人。用户自己的扩展弹出的对话框一律取消、不代答。
这份扩展（`src/drivers/native/pi-extension.ts`）与 ACP 桥共用；Armadra 等 ACP 客户端想直接驱动 pi 时用 `ama --mode acp --bridge pi`
（四个权限模式、MCP 透传、待办与征询，见 [acp.md](../reference/acp.md)），不必经 `task`。

#### 实测能力矩阵（2026-10-10）

每条路径在临时目录各跑两个会话：非 git 目录里两轮「只回 OK」+ 一次触发审批的写文件（`default` 模式）；git 目录里长输出时中断，再续一轮。
模型用各家最便宜的：Claude `haiku`、Codex `gpt-6-luna`、Copilot `gpt-5-mini`、OpenCode `opencode/mimo-v2.6-flash-free`、pi `openai-codex/gpt-6-luna`。
记录与原始数字见 [benchmarks/external-agents-2026-10.md](../benchmarks/external-agents-2026-10.md)。

| 路径                       | 两轮续聊 | 审批写文件                                        | 中断后续聊    | 用量 / 上下文                     | 非 git 目录    |
| -------------------------- | -------- | ------------------------------------------------- | ------------- | --------------------------------- | -------------- |
| Claude stream-json 2.1.295 | 通过     | 通过（`Write` 交人）                              | 通过（1.9 s） | 美元 + token；上下文（本次新增）  | 通过           |
| claude-agent-acp 0.89.0    | 通过     | 通过                                              | 通过（2.3 s） | 美元 + token + 上下文             | 通过           |
| Codex app-server 0.162.1   | 通过     | 通过（命令提权交人）                              | 通过（2.5 s） | token + 上下文                    | 通过           |
| codex-acp 2.2.2            | 通过     | 未触发：只读沙箱下模型没申请提权，直接报写入被拒  | 通过（2.6 s） | token + 上下文                    | 通过           |
| `codex exec`（一次性）     | 通过     | 不支持（只读）                                    | 结束进程      | token                             | 通过（修复后） |
| Copilot ACP 1.0.95         | 通过     | 通过                                              | 通过（4.6 s） | 请求数；token + 上下文            | 通过           |
| OpenCode ACP 1.18.35       | 通过     | 未触发：OpenCode 自己的权限配置放行编辑，没有问人 | 通过（6.2 s） | token + 上下文（免费模型 0 美元） | 通过           |
| pi RPC 1.1.0               | 通过     | 通过（经审批闸交人）                              | 通过（2.7 s） | 美元（pi 按价目估算）+ 上下文     | 通过           |
| Cursor ACP                 | —        | —                                                 | —             | —                                 | 未验证         |

模式映射按实测写进驱动表：claude-agent-acp 的 `auto-edit` → `acceptEdits`、`full-auto` → `auto`（用户把缺省设成
`bypassPermissions` 时也会被改回 ama 对应的模式）；codex-acp 的 `plan` / `default` → `read-only`、`auto-edit` → `workspace-write`、
`auto` / `full-auto` → `agent`；Copilot 的模式 id 是 URL（`…/session-modes#agent|plan|autopilot`），`plan` 对 `#plan`、其余对 `#agent`。
从不映射到放开全部权限的模式（`bypassPermissions`、`agent-full-access`、`autopilot`）。OpenCode 的模式来自用户自己的 agent 配置，
没有同名模式时按它的缺省运行并提示；没有只读模式时 `plan` 拒绝启动。

版本越过已验证区间时仍会启动，但会提示协议可能有变化（Claude 的 stream-json 控制协议不是公开接口，Codex app-server 标为实验）。`/agents` 与 RPC `get_agents` 列出探测结果（只查 PATH 与 `--version`，不联网、不计费；结果缓存在 `<数据目录>/drivers.json`）。

### 在 `task` 里使用

- **名字**：`task(agent="claude")`、`"codex"`、`"acp:<程序>"`（如 `acp:ama`、`acp:gemini`），以及上表的其它 id（`gemini`、`qwen` …；
  裸 `ama` 不是外部 Agent，ama 自己经 ACP 写 `acp:ama`）；定义文件里 `runner: claude | codex | acp:<程序>` 的类型同样走这里。
  启动时 PATH 上找得到的 `claude` / `codex` 写进 task 工具描述的类型清单（只查 PATH，不起进程）；其余名字按需解析、不进描述
  （描述在会话内字节不变，缓存前缀不受影响）。
- **首次确认**：每个会话第一次以某个外部 Agent 运行时问一次「将以你在该 CLI 的现有登录运行，模式 Y」（`execute` 类）：
  allow 规则 `task` 或 `task(<id>)`（如 `task(claude)`、`task(acp:*)`）与 `full-auto` 直接放行；deny 规则 `task(<id>)` 拒绝；
  `allowlist` 与无人值守（`-p`）没有 allow 规则时拒绝；其余交给人（不经 auto 分类器）。同一 Agent 本会话只问一次。
  宿主注入的 runner 不问（审批由宿主管）。Manual 模式下 `task(agent="claude")` 本来要问两次（task 调用本身一次、首次运行一次），
  交互界面合并为一次：task 调用的审批框写明「以你在该 CLI 的登录运行（含本会话首次运行确认）」，允许后紧接着的首次运行
  确认自动通过；中间夹了别的审批、被拒、超过 60 秒或不是这次调用建立的任务时照常弹出（[tui.md](tui.md)「子 Agent」）。
- **前台 / 后台 / 续聊**：与 ama 子会话相同——结果是外部 Agent 的最终文本加工具摘要与修改的文件（≤ 50 KB）；
  `background: true` 完成后收到 `<task-notification>`；`task{taskId}` / `task_ctl send` 在同一外部会话里续聊（进程还在就直接
  追加一轮；空闲关闭或被停止过的，以外部会话 id `resume` 重开）；`task_ctl stop` 发协议级中断，挂起的审批回「已取消」。
- **模型**：`agents.<id>.model` 或 `task` 的 `model` 参数原样交给外部 CLI（原生驱动用各自的 `--model` / `-m`；ACP Agent
  经 category `model` 的会话配置项设置，按值、名称或 `provider/model` 的模型部分匹配，没有匹配时提示并用它的缺省模型）；
  `models.tiers` 命中的档若带 `agent`，同名档的 `model` 才作为外部 Agent 的模型；ama 自己的档位模型不传。
- **worker 前缀（#338）**：外部任务**第一回合**的 prompt 前加一段固定英文前缀（任务 id、协调者只看得到最终回复、亲自完成不要再委派、
  任务不清楚时以 `QUESTION: <问题>` 行结束回合、结尾最后一行写 `STATUS: succeeded|failed|blocked`），空行 + `---` + 空行后才是原始任务；
  续聊（`send`、带 `taskId` 的 `task`、以 resume 重开）原样发送，宿主注入的 runner 不加（由宿主负责）。驱动没有原生 `report` 时，
  从最终文本末尾最后 3 个非空行读回标记：`STATUS:` → `ready` / `failed` / `blocked`，摘要取最终文本第一个非空行（≤ 300 字符）；
  `QUESTION:` → `waiting` + `question`（与 `STATUS:` 同时出现以 `QUESTION:` 为准），协调者的处理见上文「结构化报告」。没有标记时与原来相同。
- `/agents` 与 RPC `get_agents` 列出类型目录与外部 Agent（`installed` / `version`，会话建立时异步探测并缓存）；`/tasks` 查看任务输出、
  停止任务。界面见 [tui.md](tui.md)「子 Agent」。
- 外部 Agent 自己报告的提示（预算用尽、超时、模式降级、拒答提问等）在交互界面的消息区显示为一行 `[claude · t3] …`，
  其它入口只写进诊断日志（`[task tN] …`，没有对应事件）。

### 权限：只交给人

- 外部 Agent 先按它自己的策略判断；它决定要问人的请求才到 ama，到了以后**只走审批通道**（宿主 → 界面 → 无人值守拒绝）。ama 的 auto 分类器与模型都不参与，模型没有回答审批的工具。
- 对话框标出来源（`[claude · 会话 abc12345]`，三种来源标注见 [permissions.md](permissions.md)「审批对话框的来源标注」）；RPC 的 `permission_request` 带 `context.origin`（Agent、会话、工具标题与种类、路径、选项）与 `context.taskId`（来源任务）。
- 选项：「允许」→ 允许一次；「本会话允许」→ 交给外部 Agent 自己记住（Codex `acceptForSession`；Claude 只回传它给出的会话范围建议，会写配置文件的建议不替你接受）；「拒绝」→ 拒绝一次。会改外部 CLI 持久配置的选项（Codex execpolicy 修订、永久拒绝）不提供。
- 无人值守（`-p`、RPC 未声明 approvals）：一律拒绝；Claude 以 `--permission-prompts none` 启动，Codex 用 `approval_policy = never`。
- 中断、`task_ctl stop`、超时：挂起的请求回「已取消」。
- 外部 Agent 向你**提问**（Claude `AskUserQuestion`、Codex `requestUserInput`、MCP elicitation）时 ama 不代答：拒绝并请它把问题写进最终回复，界面给出提示。

### 模式：不比 ama 宽

外部 Agent 的模式不得比 ama 当前模式宽；用户级 `agents.<id>.maxMode` 可以显式放宽。父会话在 `plan` 或 `allowlist` 时外部 Agent 只能只读（`allowlist` 也按 `plan`：外部 Agent 的放行规则来自它自己的配置，与 ama 不等价）。

| ama 模式    | Claude Code `--permission-mode`      | Codex `approval_policy` / `sandbox`                        | ACP `session/set_mode`                                   |
| ----------- | ------------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------- |
| `plan`      | `plan`                               | `never` / `read-only`                                      | `plan`（没有只读模式的 Agent 拒绝启动）                  |
| `allowlist` | `plan`                               | `never` / `read-only`                                      | `plan`                                                   |
| `default`   | `manual`（旧版本 `default`）         | `on-request` / `read-only`                                 | 同名模式，没有则用它的缺省模式（需要授权的操作仍交给你） |
| `auto-edit` | `acceptEdits`                        | `untrusted` / `workspace-write`                            | 同上                                                     |
| `auto`      | `auto`                               | `on-request` / `workspace-write`                           | 同上                                                     |
| `full-auto` | `auto`（从不给 `bypassPermissions`） | `never` / `workspace-write`（从不给 `danger-full-access`） | 同上                                                     |

上表 ACP 一列是缺省规则；模式 id 与 ama 不同名的 Agent 在驱动表里有显式映射（见上文「实测能力矩阵」后的说明）。
ACP Agent 不给 `modes`、改用 category `mode` 的配置项表达模式时，按上表同一映射在配置项的可选值里找，经 `session/set_config_option` 设置（见 [acp.md](../reference/acp.md)「作为客户端」）。

一次性打印模式不能审批，只在只读任务下用。

### 环境与账户

外部 Agent 用你在该 CLI 里的现有登录。为了不把订阅计费切成 API 计费，ama 起子进程时**缺省剥离**：全部内置供应商的 API key 变量、`*_BASE_URL`、`AMA_*`、`CODEX_API_KEY`、`ANTHROPIC_AUTH_TOKEN`，以及 `ARMADRA_*`（`ARMADRA_ASKPASS_*` 除外，见「嵌入宿主」）；其余（PATH、HOME、LANG、代理、SSH、各 CLI 自己的配置目录与令牌）保留。确实要传的用 `agents.<id>.env.passthrough` 列出（`config.json`，只认用户级）：

```json
{
  "agents": {
    "maxConcurrent": 3,
    "sessionBudgetUsd": 5,
    "claude": { "maxConcurrent": 2, "model": "sonnet", "env": { "passthrough": ["HTTPS_PROXY"] } },
    "codex": { "maxMode": "auto-edit" }
  }
}
```

`--bare`（只认 API key）永不使用。

### 信任、并发、预算、记账

- **信任**：只在 ama 已信任的目录里起外部 Agent（`claude -p` 会跳过目录信任对话框并执行项目 hooks 与配置）；未信任时 `task` 报错并提示 `ama trust`。
- **并发**：外部 Agent 总共 `agents.maxConcurrent`（缺省 3），每个 Agent 另有上限（`agents.<id>.maxConcurrent`，claude 缺省 2）；超出排队，排队可被中断。与 ama 子会话的并发分开计。
- **预算**：`task` 的 `budgetUsd`（Claude 透传 `--max-budget-usd`，其余按用量累计、超限中断）；`agents.sessionBudgetUsd` 是本会话外部 Agent 的美元总额，用尽后不再启动。Codex 订阅 token、Copilot premium request 按各自单位记，不换算美元；Claude 的 `total_cost_usd` 是它自己的估算。
- **记账**：每回合写 `custom{ama.agent-usage}`，会话建立写 `custom{ama.agent-session}`（外部 CLI 自己的会话 id，用于续聊）；`/session` 与 `get_session_stats` 的 `external` 段按 Agent 汇总。外部 Agent 报告了上下文占用与窗口（ACP 的 `usage_update`、Codex app-server 的 `tokenUsage`）时，只记这两个数字：任务记录与 `ama.agent-usage` 带 `contextTokens / contextWindow`，`external.byAgent` 取最近一次，`/tasks` 与 Agent 栏的任务行显示 `ctx 34%`（低于 10% 保留一位小数）；回合中途变化也会即时更新。ama 会话只存最终文本、工具摘要、用量与引用，外部 Agent 的原始事件只在内存里显示，不落盘。
- **看门狗**：单回合缺省 30 分钟；中断后 15 秒内没有回合结束就关 stdin 再结束进程树；空闲 10 分钟关进程，能续接的下次续聊时以 resume 重开。外部 Agent 进程登记在 `<数据目录>/drivers/pids.json`，ama 异常退出留下的孤儿在下次使用时清理（核对命令行，pid 被复用的不杀）。

### 嵌入宿主

有宿主（`--host` 或 profile 的 `host`，如嵌入 Armadra）时 ama **不自己启动外部 CLI**：内置外部 Agent 一律不可用，不写进 task 描述，`task(agent="claude")` 以「由宿主提供」失败；只有宿主经 `HostApi.runners.provide(runner)` 注入的 runner 可用，它以同一个 `task(agent=<id>)` 入口出现，同名时替换内置的。`create()` 时已注入的 runner 写进 task 描述（`- <id>: <description>`），之后注入的也能用但不进描述。runner 的 `start` 收到 `prompt`、`cwd`、`mode`（父会话当前模式）、`taskId`、`signal`、`onEvent`；不经首次确认。宿主注入的 runner id 也可以是 `ama`（例如画布上另一个 ama 节点）：`task(agent="ama")` 交给宿主，不起子会话；没注入时 `ama` 照旧不是可用类型，内置类型（`general` / `explore` / `plan`）始终是 ama 子会话。

**在 Armadra 画布终端里直接运行 ama（没有 `--host`）**：此时 ama 按独立模式工作，自己启动的外部 Agent 是这个终端节点里的子进程，不会出现在画布上，也不经连线授权；需要让多个 Agent 在画布上协同，就在画布上连线 Agent 节点，或以宿主模式嵌入 ama。终端带着该节点的身份变量（`ARMADRA_NODE_ID`、`ARMADRA_SESSION_ID`、Hook 端点、`ARMADRA_CANVAS_CONTROL` 等），ama 起子进程时一律剥离（askpass 除外），否则 Armadra 装在 Claude / Codex 上的 Hook 会把子 Agent 的事件记到这个节点名下。

### 本地验证真实 CLI

CI 不跑真实 CLI。本机已登录 `claude` / `codex` 时：

```sh
AMA_E2E_AGENTS=1 pnpm vitest run src/drivers/agents.e2e.test.ts src/agents/external-task.e2e.test.ts
```

驱动层每家两轮「只回 OK」加一次触发审批的写文件（临时目录），会使用你的订阅额度；Claude 跑前后比对 `~/.claude` 下 settings 文件的指纹。`task` 层每家一次写文件（首次确认与写文件审批由测试代替人允许）加一轮 `taskId` 续聊；父会话用 fake 供应商。

逐条驱动路径实测（上面的能力矩阵）用 `AMA_E2E_AUDIT` 指定 `<agent>/<驱动种类>[@模型]`，强制只走这一条路径：

```sh
AMA_E2E_AUDIT="claude/claude-stream@haiku,codex/oneshot@gpt-6-luna,pi/pi-rpc@openai-codex/gpt-6-luna" \
  AMA_E2E_AUDIT_OUT=/tmp/audit.jsonl pnpm vitest run src/drivers/agents-audit.e2e.test.ts
```

驱动的单元测试用 `test/fixtures/drivers/` 下的录制回放（pi 的两段是 2026-10 实录，其余手写），`task` 层的零费用端到端是 ama 驱动 ama（`src/agents/external-task.test.ts`），都不发起计费请求。
