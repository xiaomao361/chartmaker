---
name: chartmaker-maintain
description: 在采用 Chartmaker 的 Python、JavaScript、TypeScript 或 Vue 项目中初始化全局业务地图、维护模块链路、问题清单与源码关联，并在实现、参数或测试变化时复查链路和规则、登记影响。适用于明确要求接入海图师或已有 .chartmaker/project.json 的项目。
---

# 维护业务链路与判断

在原项目授权范围内工作，沿用项目的开发、测试与发布约束。使用现有开发 AI 理解业务，不需要额外模型。下文以 `python3 -m chartmaker` 表示可用的本地命令，`ROOT` 表示宿主根目录。源码、规则和登记用的路径一律相对 ROOT。给定独立工具仓库时可从工具仓库执行，宿主测试仍按宿主约定运行。

### Node.js 项目

JS / TS / Vue 宿主优先使用项目内 `@xiaomao361/chartmaker-cli` 提供的 `./node_modules/.bin/cm` 或 `chartmaker`，替换下文命令前缀 `python3 -m chartmaker`。先核实工具和宿主目录。无需给业务运行时代码加依赖。命令、核对码和快照语义沿用下文。用 Node CLI 的 `instructions ROOT` 预览对应技术栈的片段。

- sources 支持 .js、.mjs、.cjs、.ts、.mts、.cts、.tsx。使用独占一行的 `// @chartmaker: library.loan.duration`，紧贴同缩进的目标，按需追加 ` role=parameter` 或 ` role=test`。具名函数、初始化变量、箭头函数、类方法可用。external 使用相对路径与限定名，例如 `Desk.offer`。
- Vue 项目使用 Node CLI 和与项目 Vue 匹配的开发依赖 `@vue/compiler-sfc`（`^3.4.0`）。把 .vue 文件列入 sources 或 external。优先关联 script setup 的具名判断、`computed.canBorrow` 或 `methods.validateLoan` 等成员。检查 map 的 template_gaps 和 verify 的 gaps，复核显隐、按钮禁用和校验条件，包括只改了模板的情况。遇到复杂表达式先记录缺口，必要时提取具名判断并测试。
- 检查权限与配置。默认跟踪 v-auth、v-permission，在项目清单的 vue_directives 数组中补充其他权限指令。权限引用导入常量时，显式关联同一元素的具名操作函数。查看 map 和 review 的 configuration_gaps，核实配置来源，仅将实际决定业务的导出项按 parameter 登记。升级后新增的指令证据须复查，不能批量重绑消除提示。
- 同一仓库内，核实前端、后端、配置和测试是否共同实现一项业务判断，再按稳定规则 ID 分别登记具名位置。不要用文件名、文案或相似表达式推断同一规则。修改前运行 `review`，修改后用 `verify --json` 分列实际变更 `changes` 和其他待复核位置 `review_links`。按相同输入和独立预期分别检查两侧，核实界面限制和直接请求的结果。记录检查证据和缺口，禁止把关联清单和核对依据打进交付阅读包。
- 匿名回调、计算属性名和不明确的重载不能直接关联。优先绑定真实具名判断或测试，保留未覆盖说明。校验不运行代码，也不替代类型检查和宿主测试。一个工作清单只能使用当前扫描器支持的文件。不要同时用 Python 与 Node 写同一项目。

## 首次接入

1. 先读项目指令、文档和关键测试。沿使用者的主流程追踪模块入口、调用方、持久化关系、配置来源与例外分支。把代码、配置、文档和测试之间的分歧列为疑点，保留证据与未核实范围。避开敏感值和真实业务数据。
2. 先交付全局地图。参照[清单草稿](assets/project.json)，用项目自己的背景、主流程和模块链路替换示例。逐模块写职责与入口，尚未列出问题就省略 questions。将草稿存为临时 JSON，运行 `python3 -m chartmaker init ROOT 草稿路径`。命令在校验后新建 `.chartmaker/project.json` 并输出地图。已有清单时直接维护原文件，用 `map ROOT` 复核。
3. 对照[接入片段](assets/AGENTS.fragment.md)和 `instructions ROOT` 的只读预览，逐条核对原项目指令。仅在授权内合并兼容且未重复的部分。保留原约束和本地定制，遇到冲突说明差异。不要把输出直接重定向到原 AGENTS.md。
4. 按业务价值逐模块深入，先追踪典型业务对象从入口、处理、关键判断到输出的完整链路，登记到 workflows。核对异常去向、分支汇合、跨模块调用以及必要的复查回边。再按具体业务问题维护规则和 questions，将链路节点的 rules 绑定到实际登记的规则 ID。一个问题应让负责人看懂输入、例外和结果。若条件能独立变化或被其他判断复用，拆成独立规则并用稳定 ID 引用。不要逐个 if 建规则。明确哪些问题仍无规则，不能为了维持比例丢掉新问题。范围仅限已识别清单。

## 三层业务地图

- 全局地图（flow）概括端到端业务。按实际模块和入口组织，由全局图进入主要业务链路。
- 模块链路（workflows）描述实际的业务步骤、判断顺序、分支去向及最终结果，涵盖重要的跨模块调用。让读者先从图上理解一次业务处理如何完成。
- 具体判断（rules）描述可独立核实的输入、条件、参数、优先级、结果及例外。规则尚未登记时可以先绘制已核实的流程节点，登记后再建立引用。

workflows 是 `.chartmaker/project.json` 的可选数组。每项的 id 使用稳定标识，title 为业务名称，module 引用现有模块 ID，start 指向唯一的 start 节点。首项是首页默认流程，按希望阅读的顺序排列。

- 节点用 id、label 和 kind，kind 可取 start、step、decision、end。标签尽量简短，需解释的条件和例外放入 detail。tone 可选 info、success、warning、danger、neutral，对应蓝、绿、橙、红、灰。仅在具有实际语义时使用状态色。
- 正向连线用 from、to 引用图内节点。start 和 step 各有一条出边，decision 至少有两条出边且拥有互异的非空 label，end 没有出边。判断的首条正向边放主路径，后续边放分支，允许不同分支汇入同一节点或到达不同结果。边标签要表达真实判断条件。
- 同一图中的所有节点都须由 start 沿正向连线可达，正向图为有向无环图且无重复起终点边。确有复查或重试时，用带短 label 及 `"back": true` 的边，从 step 或 decision 回到严格上游的 step 或 decision；每个节点仍须有途径结束。普通边省略 back。回边也计入节点的出边数。
- 节点可引用 rules（已登记的唯一规则 ID 列表，可跨模块）和 workflow（另一个已登记的流程 ID）。不允许跳回当前流程，流程之间可以互相链接。实际源代码的调用次序与异常出口仍要通过代码、测试逐条核实。

清单草稿给出了合成借阅链路、判断分支、复查回边和结果状态色的完整例子。登记示例规则后，可以在 eligible 节点添加 `"rules": ["library.loan.duration"]`。不要把尚无定义的规则 ID 写入引用。

## 维护一次改动

- **改前** 按任务列出可能变化的实现、配置、调用方和测试，运行 `python3 -m chartmaker review ROOT 路径...`。保存命中的规则 ID、旧规则与例外、未关联路径，追查引用的其他规则。核对这些规则所在的模块链路、上游与下游步骤、分支和出口，也检查未关联规则的编排步骤与跨模块路径。移动或删除前保留原位置和核对依据。缺少关联仍要检查是否存在新判断或新链路。
- **改动** 把独立 JSON 规则列入 rules，将问题的 rule 指向稳定 ID。参考同一项目现有规则或[最小规则范例](assets/rule.json)，用 `show` 核对格式。sources 逐项列 Python 文件。把 `# @chartmaker: library.loan.duration` 放在同缩进的函数、装饰器或赋值紧前方，按需追加 ` role=parameter` 或 ` role=test`。迁移期可在 external 列出 rule、role、path、symbol，分别填写规则 ID、implementation/parameter/test、文件和限定名。避免双登记，不给宿主加入运行时依赖。
- **改后** 核对实际变化清单（含新增文件）与改前范围，同步全局地图、模块链路和实际变化的具体判断，重新运行 `map ROOT`、`review ROOT 路径...`，检查关联丢失、未匹配路径、配置单改及其他调用方。复核每条受影响链路的入口、判断次序、成功与异常出口、分支汇合、复查回边和跨模块引用。运行宿主测试及适用的 `compare 旧规则 新规则`，用 `--json` 复核各组路径。运行 `verify ROOT --mode warn --json` 获取变动依据与缺口。遇到 invalid 先修复再核对，不能只看退出码。版本比较只覆盖规则定义，仍须以宿主测试确认代码行为。逐项解释变动、例外和未知。
- **登记** 逐条检查待复核的定义及关联，核实当前代码和测试后，使用对应的 review_key 执行下方命令。不要把校验输出自动回填成已核对记录。add 表示新业务，modify 表示业务修改，delete 用于移除业务并清理当前引用后，backfill 表示补录既有逻辑，no_change 表示已复核且业务未变。补录和纯重构要写明依据。revision 标识本次实际核对的代码，可用提交号加工作区差异标识或所核对文件的内容摘要。不能用旧 HEAD 代替未提交代码。检查项写实际执行结果与局限。
- **读回** 用 `changes ROOT` 核实记录，再运行 `verify ROOT --mode strict` 并说明仍需复查的规则。向负责人汇报业务影响、已识别范围与缺口。登记只表明开发核对，不自动形成业务确认、发布记录或强制构建检查。

```sh
python3 -m chartmaker record ROOT 记录ID 规则ID 类型 \
  --reason "业务变化或保持不变的理由" --revision "核对版本" \
  --file "相对路径" --check "检查和结果" --bind "本次技术核对码"
```

文件与检查项均可重复传入，文件需覆盖全部变动依据，首次核对包含规则文件和全部关联文件。核对码过期时重新检查差异。没有指纹变化时可省略 --bind 只作登记。每次使用唯一记录 ID，记录存于 `.chartmaker/changes/`。未授权写入时仅说明拟登记内容。

## 业务确认

技术核对与负责人认可分别记录。只在负责人明确认可具体规则及当前行为、并授权登记后使用 `confirm ROOT 规则ID --owner 负责人 --evidence 认可依据 --accept 行为摘要`。使用对应规则的 business.behavior，保留最少必要依据。不得从测试通过、无回复、发布或技术核对推断认可，也不要在构建或线上阅读器中写入。待确认、待重新确认均不阻断发布。

## 项目历史与交付

- 首次接入在梳理出可读范围后记录第一份基线。开发中使用 `history ROOT --preview` 预览；以 `diff ROOT --preview --before 项目版本号 --after working` 核查当前影响。不要在普通检查、构建或每次改动时写快照。
- 需求收口时在授权范围内调用 `python3 -m chartmaker snapshot ROOT 项目版本号`，也支持应要求手动触发。按项目既有版本约定命名，保留 working 给预览。在前一版未收录的既有规则上，逐条加 `--backfill 规则ID`，或核对本次已有的绑定补录记录。不要把新判断登记为补录。
- 单纯补录或修正模块链路、规则引用等地图时，执行 `snapshot ROOT 最新正式项目版本号`，核对补录返回 coverage_updated、重跑 unchanged，核对正式版本数量与原快照内容。默认阅读入口展示已登记的最新地图，若有 working 则读其 project.workflows。旧版只展示当时记录的地图，缺少历史覆盖时保留未知。若实际业务行为变化，需同步相应规则并按宿主版本约定登记。
- 用 `history ROOT` 核实顺序，有两版时用 `diff ROOT` 复查相邻版本。确认重复运行、纯重构或单纯补录没有新增业务版本。旧版无覆盖的补录结果保留未知。
- `.chartmaker/history.json` 随项目维护。打包时从 `export ROOT` 取得已收口阅读包，逐项检查地图节点、连线、跳转、规则展示文本、标签、参数及来源。排除源码、内部路径、凭据和真实数据。放入宿主私有包资源，禁止放入 static 或独立公开路由。保留缺省关闭及宿主访问控制，仅在线只读。项目版本、代码提交、部署和业务确认分别说明。
