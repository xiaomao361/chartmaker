# Chartmaker（海图师）中文使用指南

Chartmaker 将有序业务规则转换为决策表、流程图和版本影响说明，并提供源码关联、变更复查、项目历史与嵌入式阅读器。Python 工具使用 Python 3.10+ 标准库。[Node.js 核心包](node-vue.zh-CN.md#core) 可独立进行规则计算和阅读包读写。[Node CLI](node-vue.zh-CN.md#cli) 负责 JS / TS / TSX 和 Vue 单文件组件的源码关联、技术核对与版本维护。阅读器可由 Streamlit、FastAPI 或 Node.js 交付，也可[嵌入 Vue 3](node-vue.zh-CN.md#vue)。同仓库的 Vue 按钮和 Node 接口可按稳定规则 ID [联合复核](node-vue.zh-CN.md#joint)。

本指南面向业务规则的开发和维护人员，命令默认在仓库根目录运行。安装说明见[安装与嵌入](#installation)。

[返回项目首页](../README.md)

## 目录

- [快速体验](#quickstart)
- [使用自己的规则](#rule-analysis)
- [规则 JSON 约定](#rule-schema)
- [怎样理解影响范围](#comparison-coverage)
- [初始化与日常维护](#project-maintenance)
  - [借阅项目示例](#library-project)
  - [新项目](#new-project)
  - [复查与登记](#review-record)
- [改动校验](#verification)
  - [本地与构建入口](#verification-entry)
  - [核对本次改动](#review-binding)
  - [业务确认](#business-confirmation)
- [项目历史和只读阅读器](#project-history)
  - [开发与需求收口](#snapshots)
  - [安装与嵌入](#installation)
  - [复现安装包测试](#installed-test)
- [纸箱站合成演练](#warehouse-example)

<a id="quickstart"></a>

## 快速体验

### Node.js 20+ · 安装命令行工具

五个 `@xiaomao361/chartmaker-*` 包已发布到 npm。`next` 和 `latest` 目前都指向候选版 `0.11.0-rc.0`，稳定版尚未发布。在已有 npm 项目的根目录执行以下命令。如果从空目录开始，先运行 `npm init -y`。

```sh
npm install -D --save-exact @xiaomao361/chartmaker-cli@0.11.0-rc.0
./node_modules/.bin/cm --version
```

应输出 `0.11.0-rc.0`。安装和运行 CLI 无需 Python 或海图师源码。要试跑仓库里的图书馆示例或接入自己的项目，见 [Node CLI 指南](node-vue.zh-CN.md#cli)。

### Python 3.10+ · 运行借阅演示

在 macOS 或 Linux 的 Python 3.10+ 虚拟环境中，从 PyPI 安装已发布的 0.5.1。也可在源码根目录运行 `python -m pip install .` 试用当前源码。安装后在任意空目录即可体验。

```sh
python -m pip install 'chartmaker==0.5.1'
```

```sh
chartmaker --version
chartmaker demo
```

借阅演示自带三份虚构规则。后续使用 `examples/` 路径的命令和单元测试需要源码。也可在仓库根目录直接运行演示和测试。

```sh
python3 -m chartmaker demo
python3 -m unittest discover -v
```

[查看生成的借阅报告](../examples/library/report.md) · [查看跨语言验收向量](../examples/library/expected.json)

| 馆藏 | 会员 | [A 原版](../examples/library/A.json) | [B 改借期](../examples/library/B.json) | [C 调换顺序](../examples/library/C.json) |
| --- | --- | --- | --- | --- |
| 普通馆藏 | 普通 | 14 天 | 14 天 | 14 天 |
| 普通馆藏 | 高级 | 30 天 | **45 天** | 30 天 |
| 仅供阅览 | 普通 | 拒绝 | 拒绝 | 拒绝 |
| 仅供阅览 | 高级 | 拒绝 | 拒绝 | **30 天** |

A → B 只让高级会员多借普通馆藏 15 天。A → C 保留全部参数，高级会员先命中会员待遇并立即返回，阅览限制没有执行。两组比较分别从 A 出发。

<a id="rule-analysis"></a>

## 使用自己的规则

运行 `python3 -m chartmaker --help` 可查看命令列表，每条命令也支持 `--help`。

```sh
python3 -m chartmaker check examples/library/A.json
python3 -m chartmaker show examples/library/C.json
python3 -m chartmaker eval examples/library/A.json '{"collection":"reference","member":"premium"}'
python3 -m chartmaker compare examples/library/A.json examples/library/C.json
python3 -m chartmaker compare examples/library/A.json examples/library/B.json --limit 256 --json
```

- `check` 接受同一快照的多份规则，检查 ID 唯一性和相互引用。对同一条规则的不同版本使用 `compare`。其他命令用可重复的 `--related 文件` 补齐引用，比较的新版用 `--after-related 文件`。
- `show` 输出 Markdown，内含 Mermaid 源码。`eval` 输出 JSON，含结构化结果、分支 ID、依次访问的分支和问题列表。输入不合法时返回 `unknown` 和退出码 1。规则、文件或命令格式错误返回 2。
- `compare` 默认输出 Markdown。加 `--json` 可查看所有已检查输入及双方的完整求值记录。命令成功表示报告已生成，覆盖程度看 `coverage`。重新生成示例用 `python3 -m chartmaker demo > examples/library/report.md`。
- Python 宿主先用 `chartmaker.schema.load_rule(path)` 或 `load_catalog(paths)` 读取和校验。内存中修改过的规则须用 `validate(rule, known_ids=...)` 重新校验，再交给 `chartmaker.engine.evaluate`、`chartmaker.compare.compare` 或 `chartmaker.render.describe`。求值和渲染以已校验的规则为前提。

<a id="rule-schema"></a>

## 规则 JSON 约定（schema 1）

以 [A.json](../examples/library/A.json) 为完整样例，根对象的 `schema` 固定为整数 `1`。UTF-8 对象拒绝重复键和未声明字段。规则 `id` 跨版本稳定，`version` 是非空版本名，`name` 供阅读。文件位置和标题不参与结果比较。规则、分支及字段 ID 用英文字母开头，可含数字、点、下划线和连字符。`notes` 必须包含非空文本 `description`、例外数组 `exceptions`、非空来源数组 `sources` 和引用数组 `references`。来源与例外分别记录文本，引用使用其他规则 ID，仅供查阅。

| 字段 | 约定 |
| --- | --- |
| `inputs`、`outputs` | 按字段 ID 定义类型和 `label`，所有字段都要给出。 |
| `parameters` | 同样使用类型定义，另有实际值 `value` 和非空出处 `source`。不需要参数时写 `{}`。 |
| `branches` | 非空数组，每项包含唯一 `id`、`label`、`when`、`result`。按数组顺序首次命中即返回。 |
| `default` | 具有独立 ID、标签和完整结果，无条件。仅全部分支都未命中时执行。 |
| `result` | 与输出字段逐一对应，每项是字面量或 `{"param":"参数ID"}`，按声明检查类型、单位和取值。 |

枚举 `enum` 用 `values` 将字符串映射为标签。布尔 `boolean` 使用 JSON 布尔值，可在 `labels` 中同时定义 `true`、`false` 的标签。整数 `integer` 与非负整数时长 `duration` 支持可选的闭区间 `min`、`max`，绝对值最大为 2⁵³−1。时长须声明 `unit`，可选 `day`、`hour`、`minute`、`second`，不会自动换算。

从 0.2.0 起，只有 `inputs` 下的 `integer` 可以声明 `decimal_places`，取值为 1 到 15 的整数。例如下面的重量允许留空，输入 `1.025` 时，阅读器精确转换为 `1025`，零与空值分别处理。

```json
{"weight": {"type": "integer", "label": "重量（千克）", "decimal_places": 3, "min": 0, "nullable": true}}
```

`min`、`max`、条件、参数、命令行输入和引擎接口仍使用原始整数。试算接收普通十进制文本，不接受指数、超限值或超出精度的小数，不做舍入。条件、图、参数表和命中路径按引用的输入显示小数。一个参数若被多种精度引用，表中按字段分别列出。精度只改变显示与试算换算，行为摘要不变，规则文件变化仍须技术复核。跨版比较对齐原始整数，精度变化时列出各版本显示值。使用该字段前请同步升级校验和阅读环境，旧版会拒绝未知字段。

条件形如 `{"input":"age","op":"gte","value":{"param":"limit"}}`。所有类型支持 `eq`、`ne`，整数和时长还支持 `lt`、`lte`、`gt`、`gte`。比较值可用字面量或参数。用 `{"all":[...]}`、`{"any":[...]}` 或 `{"not":条件}` 嵌套，前两种组合的数组至少包含一项，组合中的并列条件在同一判定节点展示。最大条件嵌套深度为 32。仅 `nullable: true` 允许显式 `null`，可通过 `null_label` 指定含义。空值可以判等，空输入值与数字比较大小时为假，大小比较的目标值必须是非空数字。

进入任何分支前先校验整组输入。非对象输入返回 `invalid_inputs` 问题。缺字段、超出有效范围、额外字段分别返回 `missing`、`invalid`、`unexpected` 问题。合法默认路径会记录默认分支命中。路径只记录实际访问的分支。

<a id="comparison-coverage"></a>

## 怎样理解影响范围

| coverage | 可以得出的结论 |
| --- | --- |
| `complete` | 两版输入域一致，所有有效组合均已求值。 |
| `partial` | 输入范围变化、边界采样、截断或存在未知结果。只统计已列出的组合，不能据此推断其余组合无变化。 |
| `display_only` | 规则 ID、输入或输出字段、类型或单位不匹配。报告列出原因，分别用 `show` 阅读。 |

0.3.0 统一枚举采样顺序。按 JavaScript 对象键顺序，十进制数组索引键（`0` 到 `4294967294`，无多余前导零）先按数值升序排列，其他键保留登记顺序。纯数字键混排时，达到上限后的样本可能与旧版不同，单组求值不变。

小范围按笛卡尔积穷举，默认上限 256 组，`--limit` 接受 1 至 10000。超限时整数和时长取两版联合阈值、已声明端点、零点及其相邻整数，按各自有效域过滤。共同、新增、移除三类交替取样，避免组合出两版都不接受的输入。仅共同域内已知的结构化结果参与变化统计。域外一侧保留未知，新增和移除单列。

[expected.json](../examples/library/expected.json) 独立保存四组输入、每版结果与路径、两组比较的变化项。未列为变化的用例应保持结果相同。演示直接读取规则计算，不读取预期文件。样例版本只描述规则行为，无法证明任何环境的部署状况。

<a id="project-maintenance"></a>

## 初始化与日常维护

可以使用[开发辅助 Skill](../skills/chartmaker-maintain/SKILL.md)梳理项目。命令行负责校验、定位和展示，开发者或开发 AI 根据代码、配置、文档与测试判断业务含义。无需额外模型，宿主也无需导入 Chartmaker。

<a id="library-project"></a>

### 借阅项目示例

```sh
python3 -m chartmaker map examples/library
python3 -m chartmaker review examples/library lending.py test_lending.py
python3 -m unittest discover -s examples/library -v
```

[项目地图](../examples/library/map.md)从[项目清单](../examples/library/.chartmaker/project.json)生成。宿主通过 [lending.py](../examples/library/lending.py) 独立实现 A 版规则，[测试](../examples/library/test_lending.py)将两个入口与相同的四组预期逐一核对。B、C 用于比较，未加入当前清单。

| 模块 | 清单覆盖 | 尚需了解 |
| --- | --- | --- |
| 选书 | 范围未知 | 尚无问题清单 |
| 借阅 | 部分梳理 1/2 | 数量上限 |
| 服务台 | 约定范围已梳理 1/1 | 仅覆盖代查借期 |
| 归还 | 未梳理 0/1 | 逾期判断 |

分子是已关联有效规则的问题数，分母是该模块已识别的问题数。问题 ID 全项目唯一。一个模块内同一规则只登记一次，跨模块可复用。新增问题会扩充分母。模块缺少或具有空白问题清单时，JSON 的 `total` 为 `null`。清单覆盖与源码关联分开统计，业务确认另计。

<a id="new-project"></a>

### 新项目

从主流程和模块入口入手，复制[清单草稿](../skills/chartmaker-maintain/assets/project.json)并用宿主证据改写。可以先做全局地图，随后逐模块补充 questions、[规则](../skills/chartmaker-maintain/assets/rule.json)和关联。下面的 ROOT 代表已有宿主目录，DRAFT 代表准备好的 JSON 文件。草稿路径相对命令执行目录，清单内的文件名及复查、登记路径均相对 ROOT。

```sh
python3 -m chartmaker init ROOT DRAFT
python3 -m chartmaker instructions ROOT
python3 -m chartmaker map ROOT --json
```

- `init` 校验后新建 `.chartmaker/project.json`，已存在时拒绝覆盖。后续按项目约定编辑该文件并运行 `map`。
- `instructions` 只预览原指令与[接入片段](../skills/chartmaker-maintain/assets/AGENTS.fragment.md)的合并结果。已有相同片段时保留原文，检测到片段不完整或定制时提示手工合并。请保留项目的权限和测试约束，避免将预览直接重定向覆盖原文件。
- `rules` 指定当前版本的规则 JSON 文件。`sources` 只扫描列明的 Python 文件。独占行标记紧邻同缩进的函数、装饰器或命名赋值，可连续标记多个关联。默认角色为 `implementation`，另有 `parameter` 和 `test`。扫描使用语法树和注释，不执行宿主代码。
- 未加标记的旧入口可在 `external` 指定 rule、role、path、symbol，方法使用 `类名.方法名`。路径使用正斜杠，不支持父目录、绝对路径或符号链接。迁移成标记后移除对应外部引用，避免重复。

借阅样例中的参数和函数分别通过以下标记关联同一规则。详见 [lending.py](../examples/library/lending.py)。

```python
# @chartmaker: library.loan.duration role=parameter
STANDARD_DAYS = 14
# @chartmaker: library.loan.duration role=parameter
PREMIUM_DAYS = 30

# @chartmaker: library.loan.duration
def offer(collection, member):
    if collection == "reference":
        return {"allowed": False, "days": None}
    days = PREMIUM_DAYS if member == "premium" else STANDARD_DAYS
    return {"allowed": True, "days": days}
```

<a id="review-record"></a>

### 复查与登记

改前、改后分别将涉及的文件传给 `review ROOT 路径...`，保留改前关联，核对实际增加、移动和删除的路径。输出包含直接匹配、通过规则引用找到的间接关联、未匹配文件及关联的参数和测试。加 `--json` 可取得完整规则与路径。未登记的新判断、未列入清单的源文件和已消失的标记仍需人工复查。

完成实际检查后按规则逐条登记。以下参数代表本次工作的真实值，文件和检查项均可重复给出。

```sh
python3 -m chartmaker record ROOT RECORD_ID RULE_ID no_change \
  --reason "保持业务行为的依据" --revision "核对的提交或工作区内容摘要" \
  --file "src/loan.py" --check "实际执行的测试、结果和未覆盖项"
python3 -m chartmaker changes ROOT
```

| 类型 | 使用时机 |
| --- | --- |
| add | 新增业务判断 |
| modify | 已有业务判断改变 |
| delete | 移除业务判断并清理当前规则和引用后 |
| backfill | 既有逻辑首次补录，保留原有业务含义 |
| no_change | 纯重构或经核对业务行为未变 |

每条记录独占 `.chartmaker/changes/记录ID.json`，重复 ID 不会改写已有内容。按文件名读取历史，记录中的版本与核对结果由登记人提供。当前初始化和记录存储依赖 POSIX 目录文件描述符与硬链接。上面的命令只作登记。要将本次技术核对作为下次检查依据，按下文加 `--bind`。

<a id="verification"></a>

## 改动校验

```sh
python3 -B -m chartmaker verify examples/library
python3 -B -m chartmaker verify examples/library --mode strict --json
python3 -B -m unittest tests.test_gate_cli tests.test_review_chain -v
```

借阅样例没有预先登记核对记录。第一条命令报告借期规则、五个关联和清单缺口，第二条命令预期退出 1。第三条在临时副本建立核对基线，直接修改实现、参数、测试或移除标记，检查退出码、证据和文件内容。它还演练旧码重放、纯重构、业务分支调序和损坏的规则。所有确认均为临时虚构数据。

<a id="verification-entry"></a>

### 本地与构建入口

在能导入 Chartmaker 的环境中，对已经检出的宿主代码运行下方命令。ROOT 是宿主根目录。迁移初期使用 `--mode warn`，需要拦截时改用 `--mode strict`。在正式构建中将该命令放在打包前，保留报告并传递退出码。构建只调用 `verify`。未接入、未实际运行或缺少报告时，检查结果未知。

```sh
python3 -B -m chartmaker verify ROOT --mode strict --json
```

Python 宿主也可以调用 `chartmaker.gate.verify(root, mode="strict")` 读取同样的字典，按 `exit_code` 决定是否继续。无需 Git、网络或导入宿主代码。检查不会写入基线、登记或确认。

| status | 含义 | warn 默认 | strict |
| --- | --- | ---: | ---: |
| passed | 当前可检查的规则均有匹配的技术核对记录 | 0 | 0 |
| needs_review | 存在首次核对、内容变化或关联增删 | 0 | 1 |
| invalid | 规则、源码关联、技术记录等无法校验，不输出正常逐规则结果 | 0 | 2 |
| uncovered | 当前无可检查规则，覆盖范围见 gaps | 0 | 0 |

警告模式的 0 只表示允许继续，是否完成校验看 `status`。命令用法错误仍由命令行报错。清单缺口、未登记的新判断和业务确认不参与技术阻断。严格模式也无法判断没有留下任何关联或历史记录的全新代码。

<a id="review-binding"></a>

### 核对本次改动

1. 先看 `review` 与 `verify` 报告。开发者核对变动依据、业务例外、调用方、实际差异及宿主测试。指纹只提示需要复查。
2. 对每条已复核规则，将报告的 `rules[].review_key` 作为 `record` 的 `--bind` 参数。每个涉及的相对路径传一次 `--file`，至少覆盖 `changes[].path`。首次核对需要规则文件及全部关联文件。没有内容变化的补充说明可仅作登记。
3. 用 `changes ROOT` 读回记录，再执行 `verify`。检查与登记之间的内容变化、另一条新核对记录和过期核对码都会使旧码失效。重新核对后再登记，禁止在构建中自动刷新。

以下为借阅样例首次核对的命令格式。仅在完成实际检查后替换参数执行。

```sh
python3 -m chartmaker record ROOT review-001 library.loan.duration backfill \
  --revision "本次核对的代码版本" --reason "补录现有借阅规则" \
  --file A.json --file lending.py --file test_lending.py \
  --check "实际核对结果与未覆盖范围" --bind "本次技术核对码"
```

技术核对码绑定规则 ID、规则文件路径、规范化的完整规则、明确关联的 Python 定义和该规则上一条核对记录 ID。关联按文件、限定名、角色及来源识别。语法树包含函数体、装饰器和赋值，忽略行号、排版与注释。标记本身的删除由关联差异发现。未关联的辅助函数、环境实际取值、外部依赖与未标记文件需要另外核查。记录、确认和生成的阅读材料不参与源码指纹。按记录引用关系确定最新核对，断链、冲突或损坏会报告 invalid。登记依赖支持目录锁的 POSIX 文件系统。

<a id="business-confirmation"></a>

### 业务确认

`business.status` 取值为 `pending`（待确认）、`confirmed`（已确认）、`reconfirmation_required`（待重新确认）。存档损坏时单独提示 `unknown`，不会当作已确认，也不改变技术退出码。纯代码重构经复查后可保留确认。规则行为摘要保留规则与分支 ID、输入输出域、分支顺序、条件及解析参数后的结果，忽略标题、标签、版本和说明。它不会证明任意两种写法逻辑等价。

仅在负责人明确认可具体行为并授权登记后，在开发环境用下列命令登记。

```sh
python3 -m chartmaker confirm ROOT RULE_ID \
  --owner "负责人" --evidence "认可依据" --accept "行为摘要"
```

摘要取自该规则的 `business.behavior`，与技术核对码用途不同。每条规则在 `.chartmaker/confirmations/` 保存最近一次认可。命令核对内容并记录声明，身份与写入权限由宿主流程管理。构建和线上阅读流程都不应调用写入命令。

<a id="project-history"></a>

## 项目历史和只读阅读器

[图书馆阅读包](../examples/streamlit_host/library.json)保留 A、B、C 三版项目记录，使用虚构规则，没有代替负责人确认。以下命令无需启动服务。

```sh
python3 -m chartmaker history examples/streamlit_host/library.json
python3 -m chartmaker diff examples/streamlit_host/library.json
python3 -m chartmaker diff examples/streamlit_host/library.json --before A --after C
```

默认按记录顺序比较最后两份正式快照 B 和 C，共有两组输入改变。指定 A 和 C 只改变一组。支持逆向比较和 `--json`。项目记录顺序与版本名称的排序无关，实际部署需要单独核实。

<a id="snapshots"></a>

### 开发与需求收口

```sh
python3 -m chartmaker snapshot ROOT first
python3 -m chartmaker history ROOT --preview
python3 -m chartmaker diff ROOT --preview --before first --after working
python3 -m chartmaker snapshot ROOT second
python3 -m chartmaker history ROOT
python3 -m chartmaker export ROOT
```

ROOT 代表宿主根目录。第一条新建基线。修改并核对工作区的规则定义后，可以用中间两条命令预览，工作区变化不会写入历史。开发者或开发辅助 Skill 可在需求收口时执行 `snapshot ROOT second`。同一版本号不能覆盖原有行为。每份快照保存当时的问题清单、规则、例外、标签、参数、来源、引用及核对和确认状态。审批人与核对证据只留在开发记录里。

| snapshot 返回值 | 发生的变化 |
| --- | --- |
| created | 创建首份基线，或检测到规则的新增、移除、行为定义变化。 |
| coverage_updated | 仅更新当前可读范围、说明或状态，原有正式快照保持不变。 |
| unchanged | 内容相同，跳过写入。 |

- 重构实现不会单独新增业务版本。判断依据与[业务确认](#business-confirmation)的行为摘要相同，覆盖可执行的规则定义，无法证明任意两种写法逻辑等价。
- 对过去就存在、本次才记录的规则，使用 `snapshot ROOT VERSION --backfill RULE_ID`。多个 ID 可重复传参，预览时同样可标注。与当前内容绑定的最近一条技术核对为 backfill 时会自动识别。未绑定的旧登记需显式指定。补录只更新当前清单，旧版缺失的一侧保持未知。之后再修改补录规则的行为会新增版本。
- `.chartmaker/history.json` 采用临时文件和原子替换保存，随宿主项目维护。versions 是有序的正式快照，working 代表最近的补充清单，使用 `--preview` 时才替换成实时工作区。默认导出只读已收口文件，未收口的代码和草稿不会自动进入交付物。
- 在项目清单中可选填字符串数组 `concepts`、`structure`、`relationships`，分别说明易混淆概念、技术结构、数据关系。[合成清单](../examples/library/.chartmaker/project.json)提供范例。

<a id="installation"></a>

### 安装与嵌入

从 0.3.0 起，宿主交付同一套 HTML、CSS 和 JavaScript 阅读器。Streamlit、FastAPI 和 [Node.js 原生 HTTP / Express](node-vue.zh-CN.md#node-host) 使用[通用阅读器协议](reader-protocol.zh-CN.md)，文档也给出 [Vue 3 嵌入](node-vue.zh-CN.md#vue)和 Java 的复用方式。页面在本地计算试算、比较和模拟。以下先介绍 Streamlit。

在 Python 3.10+ 的虚拟环境中，按宿主选择一项安装。项目复查记录和快照写入依赖 POSIX 目录操作与文件锁，完整维护流程使用 macOS 或 Linux。

| 用途 | 从源码根目录安装 | 从 PyPI 安装 0.5.1 |
| --- | --- | --- |
| 规则分析和命令行 | `python -m pip install .` | `python -m pip install 'chartmaker==0.5.1'` |
| Streamlit | `python -m pip install '.[streamlit]'` | `python -m pip install 'chartmaker[streamlit]==0.5.1'` |
| FastAPI | `python -m pip install '.[fastapi]'` | `python -m pip install 'chartmaker[fastapi]==0.5.1'` |

Node.js 20+ 宿主可按 [后端适配器](node-vue.zh-CN.md#node-host) 安装 node 包，npm 会自动安装同版 core。Vue 3.3+ 前端可按 [Vue 接入步骤](node-vue.zh-CN.md#vue) 安装 reader 和 vue 包，通过宿主注册的业务规则路由访问阅读器。开发侧 CLI 按需另装。各包可直接从 npm 安装，建议使用相同版本。

FastAPI 由宿主提供 ASGI 服务器。Streamlit 宿主仅在启用后注册入口，进入时再核实当前用户权限。使用标准项目目录时，在授权通过的页面中调用一次即可。

```python
from chartmaker.reader import embed_project

embed_project(project_root, enabled=True)
```

默认只读项目目录内的 `.chartmaker/history.json`，也可只交付这个文件及其相对目录。调用返回布尔值，关闭、加载或 iframe 交付失败时返回 `False`，返回 `True` 仅证明宿主已交付文档。宿主无需自行绘制页面。首页可按模块进入业务问题，也可选择全部规则查看未关联问题的定义。范围统计按已识别问题计数，技术与业务状态按规则计数。条件试算使用当前阅读版本，展示命中前的判断、命中分支和后续跳过的路径。

### 从业务链路进入规则

0.5.0 允许在项目清单中用 `workflows` 描述模块里的完整业务链路。先跟踪一个对象如何进入模块、经历哪些判断、在哪一步汇合或复查、最终到哪里，再把需要单独核实的判断关联到规则。可从[借阅申请模板](../skills/chartmaker-maintain/assets/project.json)开始，字段和回边约束见[流程协议](reader-protocol.zh-CN.md#workflows)。

运行 `map ROOT` 查看带 Mermaid 图的地图。若只补录已有链路，在获准收口后以最新正式版本号执行 `snapshot ROOT 最新正式版本号`。第一次地图变化会返回 `coverage_updated`，重复运行返回 `unchanged`。确认正式版本数量不变，`export ROOT` 的当前清单含新图。若规则行为同时发生变化，沿用已有版本号将失败，须按正常业务版本流程核对。

首页默认显示首条链路。可切换链路、展开整体流程或从模块查看所属图。选择图中节点可以查看说明、进入规则或另一条链路。通过返回链接回到所选节点。宽图可切换为原始大小并横向滚动。无链路的旧清单仍从整体流程进入模块。

当前源码的 Vue 嵌入布局在宿主页面顶部提供阅读版本和功能导航。「全部规则」可以按模块筛选及搜索。适合紧凑布局的短链路会随容器宽度切换方向，选择节点可高亮相邻连线，并在图下浏览说明及下一步。详见[阅读组件说明](node-vue.zh-CN.md#vue)。

**规则图解**。图中从上往下判断，命中后向右返回，未命中顺着向下的箭头继续。默认返回仅适用于有效输入，缺失或无效直接走未知。长规则先按类别聚焦，序号对应原始判断顺序。可展开全部分支、完整决策表、说明与依据。单条短例外直接显示，其他例外可按数量展开。

输入条件后，图中高亮实际经过的路径与结果。复合条件的“未算”表示已短路。切回判断依据再试算时，保留本条规则的分类和输入文本。切换规则、版本或重新挂载时清空，不写入浏览器存储。数值区间按分界排列，宽度不表示数值跨度。空值单独显示，其他必要条件未确定时不推断区间去向。

正式版本由 `versions` 按登记顺序提供，默认比较最近两份。若仅有一版且有 `working`，可对照当前清单。没有行为变化的补录清单不增加正式版本，早期没收录的规则没有可推断的历史结果。自定义加载器若返回含行为变化的 `working`，页面标为工作版预览。

**开发预览** 由宿主另行授权，仅在本地开发环境传 `developer=True`。默认仍先读登记版本。在 Streamlit 勾选“加载工作区预览”才读取项目定义及关联源码，执行只读警告检查，并与最新登记清单（含补录）比较。选择“模拟改动”可在内存中替换某条路径的单项输出，比较覆盖范围并试算，不会改动原包、源码、核对记录或确认状态。请使用示例输入，不在页面中填写真实个人信息。请勿从查询参数或页面控件决定开发权限或项目根目录。

自定义私有包保留原有 `embed` 调用。下例的 `can_read` 由宿主提供，只有当前用户已有权限时才返回布尔真值。

```python
import os
from pathlib import Path

from chartmaker.bundle import load_bundle
from chartmaker.reader import embed


def render_rules(can_read):
    enabled = os.environ.get("CHARTMAKER_ENABLED") == "1" and can_read() is True
    return embed(enabled=enabled,
                 load=lambda: load_bundle(Path(__file__).with_name("library.json")))
```

自定义加载器返回已解析的阅读包。给 `embed` 增加 `developer=True` 可使用模拟，同时传 `workspace=project_root` 才提供工作区预览。开发模式需要保证私有包与项目根目录属于同一项目。

开关缺省关闭。启用时加载器只读取宿主私有包内文件。Streamlit 适配器不创建独立页面、路由或服务，没有确认、核对、快照写入入口。配置和访问控制由宿主掌握。不要把阅读包放在静态目录、自动发现的页面目录或下载接口。关闭入口并不能阻止有服务器文件读取权限的人检查安装包。

[示例宿主](../examples/streamlit_host/app.py)在开关打开后还会核实宿主已登录身份和授权范围。例中使用宿主身份的 sub 和 `CHARTMAKER_READER_SUBJECTS` 列表，身份或名单缺失时拒绝展示。接入真实宿主时复用原权限判断。阅读包对展示字段做结构校验，拦截常见路径与凭据模式。自由文本仍需交付前人工复核，不要填写内部实现、凭据或真实个人数据。

<a id="installed-test"></a>

### 复现安装包测试

在仓库根目录使用虚拟环境的 Python 安装并运行以下命令。安装包测试在独立的空工作目录执行，涵盖后端脚本与本机环回 HTTP 请求。

```sh
python3 -m pip install . ./examples/streamlit_host
python3 -m unittest discover -v
python3 -m examples.build_library | cmp - examples/streamlit_host/library.json
ROOT="$PWD"
mkdir -p build/no-git
(cd build/no-git && python3 -I -B "$ROOT/integration/installed_smoke.py" -v)
```

运行时只需要随宿主交付的 JSON 和已安装依赖。构建宿主包前，可用 `python3 -m chartmaker export ROOT` 生成待复核 JSON；检查通过后放入应用私有包资源。不要把打包命令连到自动生成快照或业务确认的动作上。

<a id="warehouse-example"></a>

## 纸箱站合成演练

两个箱子都在，两件包裹却都挂在同一个箱子上。队列初筛允许继续，逐箱检查发现缺项。入库后未满 72 小时继续等待，恰好满 72 小时转复核。没有可靠观测时始终等待。

```sh
python3 -B -m chartmaker map examples/warehouse
python3 -B -m examples.rehearse_warehouse
```

[演练报告与复现命令](../examples/warehouse/report.md) · [跨语言验收向量](../examples/warehouse/cases.json) · [实测结果](../examples/warehouse/results.json)

脚本在临时副本中演练跳过核对提醒、纯重构、仅补录、单独修改配置和两版回看。
