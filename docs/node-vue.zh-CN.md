# 海图师第二阶段 · Node.js 与 Vue

**目标**　纯 Node.js 项目可独立维护规则，Vue 应用可直接嵌入通用阅读器。业务负责人可以从一个问题查到前后端共同遵守的规则，开发者改动其中一处后能看见其他待复核位置。

沿用规则 schema 1、阅读包 schema 1 和宿主协议 1。Python 与 Node 各自能独立运行，共用已有 JavaScript 引擎、阅读器和合成样例。保持宿主原有启动与构建方式，不增设服务、数据库或模型。以下 npm 名称暂定，打包和本地试装与发布分开记录。

## P6　JavaScript 核心与 npm 包

- [x] 提供零运行时依赖的 `@chartmaker/core`，支持 ESM、CommonJS、TypeScript 类型和无 Python 环境下的本地安装。分离浏览器入口和 Node 入口，共享引擎源码。
- [x] 支持规则校验、求值、路径、决策表、Mermaid 图、两版比较、模拟和阅读包读写。复用既有行为，保留未知、部分覆盖与无法比较状态。
- [x] 打包后在干净目录验证真实安装。对照图书馆 A/B/C、纸箱站、时间边界、无效数据、确认状态与历史版本。Python 与 Node 互读阅读包，核对结果、路径和影响范围。保留测试命令。
- [x] 为 P10 明确共用的规则身份、关联职责和检查范围，阅读包不携带内部源码位置。

<a id="core"></a>

### 使用与验收 P6

当前为本地开发包 `@chartmaker/core@0.6.0-dev.1`，尚未发布到 npm。运行要求 Node.js 20+。从仓库根目录执行以下命令即可打包，安装时指定实际生成的 tgz 文件。也可按 [README](../README.md#use-the-nodejs-core) 在临时项目中完整试跑。

```sh
mkdir -p build
npm pack ./packages/core --pack-destination build
```

`prepack` 从 `chartmaker/web/engine.js` 与仓库许可证刷新打包副本。只改共享源文件。使用 tarball 安装，应用运行时无需 Python、Git 或 TypeScript。完整 API 见 [类型定义](../packages/core/index.d.ts)。

| 任务 | 入口与约定 |
| --- | --- |
| 载入规则 | 首选 `parseRule(text, catalog?)`，从原文检查重复键和整数。已有对象用 `validateRule`。有引用时传同一版按规则 ID 索引的目录，目录中每条定义都要分别校验。 |
| 试算与解释 | 对已校验规则调用 `evaluate`、`traceCondition`、`intervals`。未知输入不走默认分支。展示小数用 `parseNumber` 转换为存储整数。 |
| 输出 | `decisionTable` 生成 Markdown 表格，`mermaid` 返回不带围栏的图源码。 |
| 影响分析 | `simulate` 返回副本。用 `sameBehavior` 比较行为定义，`compare` 查看结果差异，先检查 coverage 再看数量。 |
| 项目版本 | `parseBundle`、`validateBundle`、`validateSnapshot`、`stringifyBundle` 处理阅读包。用 `compareVersions` 对照已校验快照。序列化不创建业务版本或核对记录。 |

项目内的同一条业务判断沿用一个稳定的规则 ID。例如图书馆使用 `library.loan.duration`，调换分支顺序或修改借期都沿用这个 ID。P7 至 P10 的关联以该 ID、相对路径、具名定义和职责定位。多个实现可以共同指向同一规则，源码证据只留在开发清单。可交付快照仅保留业务定义、项目说明和状态，仍须由宿主审核自由文本并确定阅读权限。

[安装包测试命令](../CONTRIBUTING.md#check-the-installed-npm-packages) 覆盖离线试装、两种模块入口、严格类型编译与执行。附加 `--interop` 时，Python 生成 A/B/C，Node 读取并在 working 模拟普通借期调为 21 天，Python 读回对照。测试同时核对纸箱站和图书馆的计算、路径、表格和图源码。全部使用合成样例。

## P7　Node CLI 与源码关联

- [x] `@chartmaker/cli` 支持 init、map、review、verify、record、snapshot、history、diff、export 和基本求值比较。对齐现有 JSON 输出、状态、退出码、核对绑定、补录和历史语义。本机检查未发现同名命令，提供项目内 cm 简写，两个入口均做安装测试。
- [x] 用 TypeScript AST 静态读取 JS、MJS、CJS、TS、MTS、CTS。支持命名函数、箭头函数、类方法、参数和测试。允许注释标记及外部清单。遇到不支持或有歧义的关联须报告，不能执行项目代码或自动绑定核对码。
- [x] 用临时项目建立核对基线。格式化不触发，修改判断、参数、测试、移除标记会触发。跳过 Skill 仍可查出变化。覆盖 warn、strict、解析失败、历史重放和纯重构。不同语言的源码指纹需要可区分，旧记录保持可读。

<a id="cli"></a>

### 使用与验收 P7

当前为本地开发包 `@chartmaker/cli@0.10.0-dev.0`。使用配套的 `@chartmaker/core@0.6.0-dev.1` 和 TypeScript 5.9.3。两个海图师包均未发布到 npm。只做源码复核时，宿主代码无需导入海图师。

**从源码试用**　在仓库根目录运行下面的命令。首次安装需要获取 TypeScript。仓库使用 npm workspaces，准备脚本会同步引擎、许可证和指令片段。修改共享源码后运行 `npm run prepare` 再用本地命令。

```sh
npm ci
node --test examples/node_library/lending.test.mjs
./node_modules/.bin/cm map examples/node_library
./node_modules/.bin/cm review examples/node_library desk.ts --json
./node_modules/.bin/cm verify examples/node_library --mode warn --json
```

[图书馆示例](../examples/node_library) 有两处实现、两个参数和一个测试。查看 `desk.ts` 时会同时列出 `lending.mjs` 和 `lending.test.mjs`。样例无技术核对基线，首次检查应为 `needs_review`。单独运行 `verify` 不改动项目。

**安装到其他项目**　在海图师根目录打出两个包，然后在目标项目按需安装为开发依赖。将示例中的目录换成实际绝对路径。安装会解析 TypeScript 依赖，提前备好缓存或使用可用的 npm 源。

```sh
mkdir -p build
npm pack ./packages/core ./packages/cli --pack-destination build
# 在目标项目目录中执行
npm install -D /path/to/build/chartmaker-core-0.6.0-dev.1.tgz /path/to/build/chartmaker-cli-0.10.0-dev.0.tgz
./node_modules/.bin/cm --help
```

**关联源码**　在 `.chartmaker/project.json` 的 `sources` 中逐个列出文件。标记必须独占一行，位于同缩进声明或装饰器的正上方。多个标记可连续书写。默认角色为 implementation，另有 parameter 和 test。已有代码可用 `external` 显式关联，参见[样例清单](../examples/node_library/.chartmaker/project.json)。仅在 external 出现的文件不扫描注释标记。

```ts
// @chartmaker: library.loan.duration role=parameter
const PREMIUM_DAYS = 30;

// @chartmaker: library.loan.duration
export const getLoanDays = (premium: boolean) => premium ? PREMIUM_DAYS : 14;
```

- 支持具名函数、初始化变量、具名箭头函数、类方法、字段和带默认值的具名参数。类方法按 `Desk.offer` 定位。测试应关联具名测试函数，匿名回调、解构、同名重载等无法唯一定位时需调整关联。
- 只解析列明的源码，不执行项目代码，不加载宿主的 tsconfig，不做类型检查或全仓调用链推断。语法指纹区分扩展名、操作符、常量和执行顺序，忽略注释、普通空白等格式变化。间接影响沿已登记的规则引用向上查找，其他调用方仍需复查。
- 维护步骤、字段和退出码沿用[开发指南](guide.zh-CN.md#project-maintenance)。用项目内 `cm` 替换 `python3 -m chartmaker`。命令支持 `init`、`instructions`、`map`、`review`、`verify`、`record`、`changes`、`confirm`、`snapshot`、`history`、`diff`、`export`，单条分析使用 `check`、`show`、`eval`、`compare`。
- 构建只调用 `verify`。warn 下仍需读 status 和 gaps。strict 下待复核返回 1，无法校验返回 2，无可检查规则返回 0 并标记 uncovered。未绑定记录不更新核对基线。仅在实际核查变动及测试后逐条 `record --bind`，业务确认须另获负责人明确认可。
- 历史记录可跨工具回放，当前扫描器只处理对应语言。切换源码时先复核移除和新增的关联。两个工具分别使用自己的锁，在可信 POSIX 工作区串行写入。Node 写入异常中断时，核查是否仍有写入进程和未完成的记录，再处理遗留的空目录 `.chartmaker/.node-write.lock`。构建和线上环境不写核对、确认或历史数据。

**复测**　`npm test -w @chartmaker/cli` 离线试装核心包和 CLI，测试中使用已安装的 TypeScript。运行 `npm run test:interop` 额外对照 Python 返回的地图、范围、核对链、业务状态、预览、版本比较和阅读包。自动化只在临时合成项目中绑定记录。通过显式修改实现、参数和测试、移除标记、重放旧码、损坏历史及模拟写入冲突验证失败路径。

## P8　Node 宿主

- [x] `@chartmaker/node` 提供原生 HTTP 和 Express 可用的中间件。沿用协议 1，同源请求逐次鉴权，默认不挂载，生产只读，工作区预览单独鉴权。
- [x] 无 Python 和 Git 时验证正常交付、版本切换、试算与历史比较。检查关闭、越权、资源直访、错误配置和数据隔离。沿用宿主端口。

<a id="node-host"></a>

### 使用与验收 P8

**安装**　Node.js 20+。当前为未发布的本地开发包。在仓库根目录打包，在目标项目安装两个运行时依赖。若此前已将核心包作为开发依赖，请将它移到运行时依赖。

```sh
mkdir -p build/p8
npm pack ./packages/core ./packages/node --pack-destination build/p8
cd /path/to/host
npm install --save-prod /path/to/build/p8/chartmaker-core-0.6.0-dev.1.tgz /path/to/build/p8/chartmaker-node-0.8.0-dev.0.tgz
```

**挂载**　把至少有一份正式快照的 `.chartmaker/history.json` 放在宿主管理的私有目录下。试用时可将[合成图书馆阅读包](../examples/streamlit_host/library.json)复制为该文件。宿主初始化时选择下面的一种方式，沿用现有端口和会话。开关与项目目录来自服务端配置，身份由已完成认证的宿主提供。

```js
import {createChartmaker, mountChartmaker} from "@chartmaker/node";

const options = {
  enabled: config.rulesEnabled === true,
  root: config.projectRoot,
  path: "/rules",
  authorize: req => req.principal?.readRules === true,
};

// Express 4 / 5 在会话中间件之后、兜底路由之前注册
mountChartmaker(app, options);

// 原生 HTTP 在请求监听器外创建一次
const reader = createChartmaker(options);
async function onAuthenticatedRequest(req, res) {
  if (await reader(req, res)) return;
  return handleBusinessRequest(req, res);
}
```

**开发预览**　仅在开发入口安装和导入 P7 的 CLI。在挂载前给配置加上独立的权限检查和加载器。生产入口省略两项。见[完整示例](../examples/node_host/host.mjs)与[协议和权限边界](reader-protocol.zh-CN.md#node-host)。

```js
import {loadWorkspace} from "@chartmaker/cli/workspace.cjs";
const developmentOptions = {
  ...options,
  developer: req => req.principal?.previewRules === true,
  loadWorkspace,
};
```

**复测**　在仓库根目录运行 `npm ci` 后执行 `npm test -w @chartmaker/node`。先离线安装核心包和宿主包，验证本机 HTTP 请求、Express 两个版本及 jsdom 中的 A/B/C 切换、试算与比较。再加入 CLI 和 TypeScript，检查双重授权、源码损坏及重试。加上 `-- --interop` 可对照 Python 交付的历史及无语言关联样例的工作区响应。自动化使用合成数据，未做真实浏览器视觉验收。

## P9　Vue 3 嵌入与源码分析

- [x] `@chartmaker/reader` 分发通用页面资源，`@chartmaker/vue` 在 Vue 3 / Vite 中管理授权加载、挂载、身份切换、异常恢复与销毁。复用总览、流程图、试算、比较和模拟。
- [x] 在 P7 基础上解析 .vue 的 script、script setup、computed、methods、校验函数与显隐条件。优先关联具名判断，复杂模板表达式通过显式关联或覆盖缺口提示处理。
- [x] 修改已登记的按钮条件能触发复核。使用独有测试文本检查关闭时的静态产物、分块和源码映射，确保没有私有规则和快照。开启时按宿主授权范围交付。

<a id="vue"></a>

### 使用与验收 P9

**嵌入阅读器**　支持 Vue 3.3+ 的 ESM 项目。两个前端包使用同一份通用阅读器源码。Vue 组件管理请求和生命周期，宿主可用 P8 或其他实现协议 1 的后端。当前为本地开发包，未发布到 npm。

```sh
# 海图师仓库
mkdir -p build/p9
npm pack ./packages/reader ./packages/vue --pack-destination build/p9
# 已安装 Vue 的目标项目
cd /path/to/host
npm install /path/to/build/p9/chartmaker-reader-0.9.0-dev.0.tgz /path/to/build/p9/chartmaker-vue-0.9.0-dev.0.tgz
```

在宿主的受保护路由里使用[阅读页示例](../examples/vue_host/RulesPage.vue)。下面的两个属性由宿主会话提供。

```vue
<script setup>
import {ChartmakerReader} from "@chartmaker/vue";
import "@chartmaker/reader/style.css";
defineProps({canRead: Boolean, sessionRevision: [String, Number]});
</script>

<template>
  <ChartmakerReader :enabled="canRead" :identity-key="sessionRevision" endpoint="/rules/" />
</template>
```

- **构建开关**　按[路由示例](../examples/vue_host/rules.mjs)只在 `VITE_CHARTMAKER=true` 时异步导入页面。返回 null 时不注册路由。开关公开可见，只用于裁剪入口。私有清单、快照和规则文件不得进入前端 import、public 目录或环境变量。线上只提供构建产物，不公开工程目录和开发服务器。
- **会话变更**　默认关闭。`identityKey` 使用非空字符串或有限数值，登录、租户或权限变化时更新，退出及权限未明时关闭。该值不随请求发送。组件会中止旧请求并销毁旧内容，忽略迟到响应。卸载和 KeepAlive 停用执行同样的清理，重新激活时再取数据。读取失败可重试。
- **权限和数据**　`endpoint` 为同源绝对路径，默认 `/rules/`。初次请求 `data`，服务端须逐次鉴权并限定整份阅读包的可见范围。仅当 `developer` 为 true 时提供模拟与开发预览。点击预览后请求 `workspace`，服务端再次检查阅读与预览权限。详见[协议](reader-protocol.zh-CN.md#vue)。页面交付不依赖 CLI 或源码扫描器。

**复核 Vue 源码**　在目标项目按 P7 安装配套核心包与 CLI，另将 `@vue/compiler-sfc` 3.5.x 安装为开发依赖。仅扫描 Vue 文件时才加载该解析器。仓库内已包含演示依赖，在根目录运行以下命令。

```sh
npm ci
./node_modules/.bin/cm map examples/vue_library
./node_modules/.bin/cm review examples/vue_library BorrowPanel.vue --json
./node_modules/.bin/cm verify examples/vue_library --mode warn --json
```

[Vue 图书馆](../examples/vue_library)有 4 处显式关联，初始为 `needs_review`，未登记测试关联。以 [BorrowPanel.vue](../examples/vue_library/BorrowPanel.vue) 为例，源码标记绑定 `canBorrow`，模板使用 `:disabled="!canBorrow"`。建立技术基线后，只移除感叹号就会触发该处 `link_changed`，strict 返回 1。技术复核与业务确认仍分别记录。

| 范围 | 处理方式 |
| --- | --- |
| 普通 script、script setup | 支持内联 JS / TS，沿用 P7 标记与 external。setup 顶层具名判断可直接对应模板，行号按原始 .vue 文件计算 |
| Options API | 支持默认导出的对象或 defineComponent 内联对象中的 computed 和 methods。可按 `computed.canBorrow`、`methods.validateLoan` 定位 |
| 模板 | 检查 v-if、v-else-if、v-show 及 disabled、hidden、readonly、required、aria-disabled、aria-hidden、inert 绑定。记录元素位置、指令和条件语法。更换位置也可能触发保守复核 |
| 覆盖缺口 | 复杂表达式、动态绑定、局部作用域或未关联判断写入 map 的 `template_gaps` 和 verify 的 `gaps`。先检查缺口，必要时提取具名判断并登记。未登记的规则不会自动建立关联 |
| 限制 | 不执行项目代码，不解析外部 src、模板预处理器或 JSX，不跨文件推断调用关系。解析错误和歧义需先修复。静态检查无法证明组件行为或前后端语义一致 |

**复测**　`npm test -w @chartmaker/cli` 验证源码变更、歧义、覆盖缺口与预览边界。`npm test -w @chartmaker/vue` 用真实安装包编译 Vite 关闭版和启用版，扫描产物、分块及源码映射，在 jsdom 运行编译结果并接入本地 HTTP 宿主，另测三份 Vue 样例的显示和按钮行为。均为合成项目，不含真实浏览器视觉或业务验收。

## P10　同一仓库的前后端联合复核

- [x] 同一项目内以稳定规则 ID 关联多个相对路径和具名定义。沿用 implementation、parameter、test 职责，前端与后端由具体关联位置区分。项目清单和源码标记提供明确依据，开发者或开发 AI 登记，歧义由人复核。文件名、文案、表达式相似均不足以认定同一条规则。
- [x] 用“仅供阅览的图书不可借出”关联 Vue 按钮、Node 接口、参数及两侧测试。只改按钮时分列实际改动与其他待复核位置。用相同样例分别检查两侧行为，验证修复后复核、快照和历史对比。变更提醒不能证明语义一致或业务认可。
- [x] 保持关联清单和核对证据仅开发态可见。跨仓库联合检查、自动推断全部规则、React 和在线修改正式规则均留待后续。

<a id="joint"></a>

### 使用与验收 P10

同一仓库内使用一份 `.chartmaker/project.json`，路径从项目根目录起算。为同一个业务判断确定稳定规则 ID。前端、后端、参数与测试可以共用这个 ID。按实际职责登记每个路径和具名定义。文件名、相似的代码和按钮文字都不能单独证明两处实现同一判断。遇到歧义时，先核实业务含义与调用位置。

**改动前查范围**　运行 `cm review ROOT frontend/BorrowButton.vue`。输出按规则区分指定文件和其他关联位置。JSON 仍使用 `files`、`links` 和 `callers`。输入路径表示拟核查的范围，实际变动须与已绑定的技术基线比较。

**改动后查变更**　运行 `cm verify ROOT --mode strict --json`。每条规则分别计算，保留已有退出码。无基线时先展示首次核对范围。有基线时按下表阅读。

| 字段 | 含义 |
| --- | --- |
| `changes` | 规则定义、路径和显式关联相对基线的实际变化。当前仍存在的新增或变动关联附带定义行号，已移除的关联保留原路径和符号 |
| `review_links` | 仅在该规则发生变化且存在其他未变关联时返回。每项给出路径、符号、职责、登记来源和当前行号。与变更定义同文件的其他定义也单独列出 |
| `template_conditions` | Vue 关联的当前模板指令及行号，帮助定位按钮和显隐条件。显示的是当前使用处，不能据此判定每一行都改过 |
| `gaps` | 检查结果顶层的覆盖缺口。未注册判断、未关联调用方和真实业务语义仍需人工或开发 AI 核查 |

**核对与交付**　用同一组预期结果分别运行两侧测试。检查接口可否绕开按钮直接提交，核实参数和例外，修复分歧后重新检查。按 P7 使用最新核对码登记。用 `--file` 覆盖实际变化的文件，用 `--check` 说明已复核范围、检查结果与局限。指纹未变的关联不会增加变更计数，也不要求把这些文件登记为改动文件。技术记录不会自动赋予业务确认。正式快照与工作区预览均排除关联清单、行号和核对依据。

**复测**　在仓库根目录执行 `npm ci` 和 `npm run demo:joint`。查看[联合复核演练](../examples/joint_library/README.md)中的三组输入、五个位置与 A/B 结果。演练仅操作合成副本。Python 可回放含 .vue 的历史绑定，实时 Vue 源码复核使用 Node CLI。完整安装包与跨语言测试见[贡献指南](../CONTRIBUTING.md#check-the-installed-npm-packages)。

## P11　真实项目试点

- [ ] 在获授权的 Node + Vue 项目中以 warn 起步。由开发 AI 梳理范围、补录模块与规则、建立基线，跟踪一次真实需求从改前 review、遗漏演练、测试和核对到收口快照、页面回看。更新同一份维护 Skill、模板和接入文档。
- [ ] 分开记录构建是否调用检查、最终交付物是否正确、部署读回、界面验收和负责人业务确认。未经验证的项目继续标明待验。

## 后续 · Java

- [ ] Java 源码关联、Maven / Gradle 构建接入、Spring Boot 宿主。沿用统一协议与测试向量，快照随 JAR 交付，在无 Git 环境验证开关、版本、任意历史比较及检查结果。
