# 通用规则阅读器 · 协议 1

从 Chartmaker 0.3.0 起，Streamlit、FastAPI 和其他宿主交付同一套 HTML、CSS 和 JavaScript。Python 0.5.1 已正式发布，以下 Node.js 和 Vue 入口使用已发布到 npm 的 `@xiaomao361/chartmaker-*` 候选版 `0.11.0-rc.0`。安装方法见 [Node.js 与 Vue 指南](node-vue.zh-CN.md)。宿主控制入口、身份和阅读范围。前端在内存中生成项目目录、决策表、流程图、试算路径、版本差异和模拟结果。运行时无需独立服务、数据库、CDN 或前端构建工具。

## 选择宿主

| 已有环境 | 由宿主提供 | 使用的入口 |
| --- | --- | --- |
| Streamlit | 页面开关、当前请求鉴权、项目根目录或自定义加载器 | `embed_project` 或 `embed` |
| FastAPI | 已有 app、固定路径前缀、逐请求授权函数、项目根目录 | `mount_project` |
| Node.js 原生 HTTP 或 Express | 已认证请求、固定路径前缀、逐请求授权函数、项目根目录 | `createChartmaker` 或 `mountChartmaker` |
| Vue 3 | 受保护的同源接口、可读状态、会话变更标识 | `ChartmakerReader` |
| 其他前端 | 受保护的数据请求与组件生命周期 | ESM 的 `mount` 或经典脚本的 `Chartmaker.mount` |
| Java 或其他后端 | 受保护的资源路由、已校验的 JSON 响应 | 静态 ZIP 中的入口和相对 URL |

开关默认关闭。阅读范围由宿主在发送前确定，页面内隐藏按钮不能限制已收到的数据。每个获授权的客户端都能看到其收到的全部快照。只交付允许该用户完整阅读的内容。不要交付仓库、源码、项目索引、审计记录、内部路径、原始业务样本或凭据。协议字段校验无法代替对自由文本的人工审查。

## Streamlit

在宿主已有的受保护页面中使用。关闭时宿主不注册页面，直接访问也必须执行权限判断。以下代码中的 `feature_enabled` 和 `can_read` 由宿主提供。

```python
def show_rules(root, feature_enabled, can_read):
    if feature_enabled is not True or can_read() is not True:
        return False
    from chartmaker.reader import embed_project
    return embed_project(root, enabled=True)
```

- 安装 `python -m pip install '.[streamlit]'`。正常阅读只需要 `root/.chartmaker/history.json`，保留原始目录结构即可。
- `embed_project(root, *, enabled=False, developer=False, st=None)` 与 0.2.0 签名兼容。保留 `embed(*, enabled=False, load, st=None, developer=False, workspace=None)`，其中 `load()` 返回解析后的 schema 1 阅读包。自定义包与工作区应属于同一项目。
- 适配器把授权数据和静态资源内联进本次会话的 iframe，数据放在不可执行的 JSON 元素中。请勿缓存、导出或公开该文档。返回 `True` 表示完成宿主侧文档交付。页面不再使用原生 Streamlit 控件渲染规则，AppTest 应检查 iframe 交付，页面逻辑另用 DOM 测试。
- 仅本地开发时，先对开发权限独立鉴权，再传布尔值 `developer=True`。有工作区路径时，宿主提供“加载工作区预览”复选框。勾选后本次脚本运行才读工作区，随 iframe 携带预览对象。取消勾选即恢复登记内容。脚本重新运行会重新交付页面，未持久化的输入可能重置。

## FastAPI

安装 `python -m pip install '.[fastapi]'`。在创建 app 时注册一次。示例使用宿主可信会话中间件设置的权限，未建立身份时拒绝。完整示例见 [app.py](../examples/fastapi_host/app.py)。

```python
from chartmaker.fastapi import mount_project

mount_project(
    app, project_root,
    prefix="/rules",
    enabled=feature_enabled,
    authorize=lambda request: getattr(request.state, "can_read_rules", False) is True,
    developer=False,
)
```

`authorize(request)` 支持同步或异步回调，只有返回布尔真值才允许。鉴权失败和回调异常均返回 404。默认不注册路由，开启后在已有 app 内占用一个独立的 URL 前缀，避免和已有路由重叠。不要用客户端传入的查询参数、路径或未验证的标头决定权限及项目目录。

| GET 相对路径 | 响应 |
| --- | --- |
| `/rules` | 鉴权后重定向到 `/rules/` |
| `/rules/` | 仅通用 HTML 外壳 |
| `/rules/reader.css`、`engine.js`、`reader.js`、`boot.js` | 固定白名单文件，使用对应 MIME 类型 |
| `/rules/data` | 协议 1 JSON，不查询工作区 |
| `/rules/workspace` | 再查开发权限，返回工作区对象，缺权限返回 404 |

路径以 `prefix` 为准，前端按同源相对路径加载。路由不列入 OpenAPI。响应带 `Cache-Control: private, no-store`。页面使用同源脚本和样式，禁止内联脚本。已授权但文件缺失、无效或工作区核对失败时返回通用 503，响应不回传内部错误详情。

`developer` 可以是第二个授权函数。传入布尔真值会给所有已获阅读权限的用户开放开发能力，仅用于受控开发环境。点击页面中的“加载工作区预览”才发起工作区请求，失败可重试，已登记内容仍可读。刷新页面后重新获取登记内容。

<a id="node-host"></a>

## Node.js 原生 HTTP 和 Express

[`@xiaomao361/chartmaker-node` 接入步骤](node-vue.zh-CN.md#node-host)和[两种宿主示例](../examples/node_host/host.mjs)使用上表中的路径。Node 将前缀配置为 `path`，默认 `/rules`。只在 `enabled === true` 时启用。Express 通过 `mountChartmaker(app, options)` 注册一次，关闭时返回 false。原生 HTTP 使用 `await reader(req, res)`，返回 true 表示已处理，返回 false 时由宿主继续处理。如果传了 `next`，未处理时中间件自行调用一次。

- 保留独占前缀。GET 与 HEAD 均检查阅读权限，回调可异步，只有严格返回 true 时放行。未知子路径、其他请求方法和授权失败返回 404。中间件移除已有的跨域读取授权响应头并设置 `Cross-Origin-Resource-Policy: same-origin`。请勿在代理层为此前缀重新开放跨域读取或共享缓存。
- 生产只需两个 npm 包和经审阅的 `<root>/.chartmaker/history.json`。根目录由宿主固定，置于静态目录之外，禁止不可信进程更换路径或写入文件。根目录、`.chartmaker` 和历史文件均拒绝符号链接。每次请求数据重新读取并校验，损坏、无正式版本或读取失败时返回 503。
- 仅配置 `developer(req)` 和 `loadWorkspace(root)` 两者，且开发授权通过时，`/data` 才声明 `developer: true`。这里不接受布尔值 true 代替开发授权函数。`/workspace` 重新检查两项权限。配套 CLI 加载器在工作线程中解析源码，只有工作快照、核对状态、覆盖缺口数和各待复核规则的变化数会交付给前端。加载失败不影响已登记版本。

<a id="vue"></a>

## Vue 3 和浏览器 ESM

[Vue 3 接入步骤与 Vite 构建开关](node-vue.zh-CN.md#vue)使用 `@xiaomao361/chartmaker-vue` 和 `@xiaomao361/chartmaker-reader`。Vue 组件通过 `endpoint` 下的 `data` 获取包含 protocol、developer 和 bundle 的对象。开发预览只通过 `workspace` 按需加载，不接受内联工作区。凭据仅同源发送，请求禁用缓存和重定向。宿主更新 `identityKey` 或关闭组件后，已显示内容与待处理请求一起清理。宿主须通知组件权限变化，已发给客户端的数据无法追回。

Vue 组件自动采用顶部导航布局，适合已有应用侧栏的受保护路由。宿主菜单和直接访问应指向实际挂载组件的页面，例如 `/business-rules`，同源数据接口为 `/rules/data`。

自行管理组件时可从 `@xiaomao361/chartmaker-reader` 导入 `mount`，另导入 `@xiaomao361/chartmaker-reader/style.css`。ESM 入口不写入全局变量。默认采用独立页的侧栏导航，通过 `mount(container, payload, {navigation: "top"})` 启用嵌入布局。包内 `web/` 的五个文件也可用于下述整页交付。

## 独立前端与 Java 资源

在安装了核心包的环境中执行 `python -m chartmaker.universal chartmaker-web.zip`，输出文件须为新路径。也可调用 `chartmaker.universal.export_assets(path)`。ZIP 只包含 `index.html`、`reader.css`、`engine.js`、`reader.js` 和 `boot.js`。不含阅读包、源码或私有配置。宿主不需要 Python 运行环境即可交付这些文件。

**整页交付**。把 ZIP 原样解到宿主私有资源目录，例如 JAR 内一个非公开的 classpath 目录。为上述五个文件创建固定白名单，按同一前缀提供页面、资源和 `./data`。入口 URL 以斜杠结尾。只允许已认证的同源请求。所有资源都经宿主授权，JSON 响应禁用缓存。不要用任意文件名拼接本地路径。没有工作区能力时返回 `developer: false`。开发模式下使用默认 `boot.js` 时还应实现 `./workspace`。

**嵌入现有组件**。加载 `reader.css`，再按顺序加载 `engine.js` 和 `reader.js`。宿主自行挂载时无需加载 `boot.js`。示例假设宿主已取得授权响应，容器是交给阅读器独占的空元素。

```js
const reader = Chartmaker.mount(container, payload)
// 宿主组件卸载或身份切换时
reader.destroy()
```

Vue 可在 `onMounted` 取得已授权的 `payload` 与模板 ref 后调用 `mount`，在 `onBeforeUnmount` 调用 `destroy()`。同一容器重新挂载会先移除旧阅读器。样式限定在 `.cm-reader` 容器及整页入口自己的 `body.cm-page`。若宿主启用开发预览，可传第三个参数 `{loadWorkspace: async () => ...}`，回调返回下文的工作区对象。回调不接受用户输入的文件路径。无回调、无预载工作区时仍可在开发模式下做纯内存模拟。

Vue 包和 Java 等自定义宿主复用同一份资源与数据契约。Java 宿主需自行实现资源与数据路由。

## 数据契约

正常响应使用 UTF-8 JSON。下例用 Python 对象展示嵌套关系，`bundle` 的完整合成实例见 [library.json](../examples/streamlit_host/library.json)。

```python
from chartmaker.universal import project_payload, workspace_payload

data = project_payload(project_root)       # 只读已登记内容
# data == {"protocol": 1, "developer": False, "bundle": bundle}
# 仅在单独的开发权限检查通过且用户请求后调用
preview = workspace_payload(project_root)
```

| 字段 | 类型与约束 |
| --- | --- |
| `protocol` | 固定整数 1，独立于规则文件的 schema |
| `developer` | 必填布尔值。普通阅读为 false |
| `bundle` | 已验证的 `{schema: 1, versions: [...], working: null 或快照}` |
| `workspace` | 可选，仅开发态可随页面预载。结构与单独工作区响应相同 |

每份快照包含 `id`、`project`、按稳定规则 ID 索引的 `rules` 和同键的 `states`。每条状态有 `technical`、`business`、`backfill`。项目含 `name`、`overview`、`flow`、`concepts`、`structure`、`relationships`、`modules`。模块只含 `id`、`name`、`summary`、`questions`。每个问题提供 `id`、`question` 和可选的 `rule`。输入、输出、参数和分支见[规则格式](guide.zh-CN.md#rule-schema)。

工作区响应的 `snapshot` 是 ID 为 `working` 的当前快照，`review` 仅包含 `status`（`passed` 或 `needs_review`）、`pending`（每项只含 `rule` 字符串和 `changes` 数量）和 `gaps` 数量。不要返回核对码、源码差异、凭据、文件路径或原始核对日志。

- `versions` 按登记顺序排列。默认比较最后两个正式版本。只有一份正式版本时，可与当前清单比较。只有单个快照时不生成比较。
- 已登记的 `working` 可仅包含补录与覆盖更新。它不能覆盖旧快照。工作区预览另列，默认与含补录的最新登记清单比较。模拟以同一登记清单为基准，替换一个分支的单项输出，切换页面即丢弃。比较未覆盖的输入不能推断成无变化。
- `decimal_places` 仅用于整数输入的展示和文本换算。精确值始终是安全范围内的原始整数。小数超限时拒绝求值。空值、零、缺失及默认分支各有独立语义。试算、比较、模拟不向服务端发送输入。
- 创建阅读包时应在服务端校验原始 JSON 并拒绝重复键、越界数字和非法类型。普通 JSON 解码可能抹去重复键或 `1.0` 与整数的语法区别。保留输入字段次序，避免不同宿主在有上限的采样中选择不同组合。纯数字枚举键遵循 [0.3.0 排序约定](guide.zh-CN.md#comparison-coverage)。

独立脚本可访问 `ChartmakerEngine`，加载阅读器后也可通过 `Chartmaker.engine` 使用。Node 可直接 `require("./engine.js")`。先用 `validateBundle(bundle)` 校验，再用 `evaluate(rule, inputs)`、`compare(before, after, limit)` 或 `compareVersions(leftSnapshot, rightSnapshot)`。数值文本先交给 `parseNumber(spec, text)`，`simulate(rule, branchId, outputId, rawValue)` 接收已经解析的输出类型，返回独立的新规则。

<a id="workflows"></a>

## 0.5.0 模块链路

项目清单、已登记快照和工作区快照都可以在 `project` 对应的对象上提供可选数组 `workflows`。正式快照与当前清单各自解析自己的流程和规则。省略或提供空数组时，页面沿用整体流程和模块导航。升级到 0.5.0 阅读器后再交付含新字段的包，老版严格校验器会拒绝未知字段。

| 层级 | 必填 | 可选 |
| --- | --- | --- |
| 流程 | `id`、`title`、`module`、`start`、`nodes`、`edges` | 无 |
| 节点 | `id`、`kind`、`label` | `detail`、`rules`、`workflow`、`tone` |
| 连线 | `from`、`to` | `label`、`back` |

- ID 以英文字母开头，其余可用字母、数字、点、下划线和连字符。流程 ID 在项目内唯一，节点 ID 在所属图内唯一。`module` 引用当前模块清单，`start` 指向唯一的开始节点。各展示字段均为非空文本，建议节点名保持在十个汉字以内，补充信息放入 `detail`。示例见[可初始化的借阅流程](../skills/chartmaker-maintain/assets/project.json)。
- `start` 和 `step` 各有一条出边，`decision` 至少两条，每条带不同的标签，`end` 无出边。支持多入边汇合和多终点。首条正向边优先作为主线。相同起点与终点只允许一条边。
- 正向图无环，所有节点须从开始节点正向可达。回边须显式写 `"back": true`，带标签，从步骤或判断回到严格上游的步骤或判断。回边计入出边数，每个节点必须能到达某个终点。回边用橙色虚线，交叉线在交点处断开，汇合线共同指向节点。
- `tone` 取 `info`、`success`、`warning`、`danger`、`neutral`。节点 `rules` 可引用不同模块的已登记规则 ID，列表内去重。`workflow` 可指向另一条流程。跨图互链通过手动跳转打开，页面不会递归执行或推断业务结果。问题清单仍是覆盖率的计算依据。
- 仅补录地图会更新当前视图，旧正式快照原样保留。展示文本与规则同样受私有字段检查，禁止向通用静态资源写入项目数据。
- 自动化检查可通过 `.cm-workflow-tab[data-workflow]` 切换图（顶部导航且只有一条链路时省略切换按钮），查找 `.cm-workflow-chart .cm-node[data-node]` 与 `.cm-connector[data-from][data-to]`。判断为 SVG 菱形，回边有 `.cm-back`。节点支持点击、Enter 和空格，Esc 收起说明。使用 `.cm-rule-link[data-rule]`、`.cm-workflow-link` 进入下层，用 `.cm-return` 恢复选中节点、缩放和位置。版本切换重置图的位置。
- 当前嵌入布局将模块筛选和搜索放入规则目录，将业务链路放在总览前部。适合紧凑布局的短链路根据阅读器容器宽度切换图的方向，可检查 `.cm-drawing[data-orientation]`。选中节点后相邻连线具有 `.is-related`，图下提供说明和后续分支按钮。此高亮表示连接关系，试算结果仍由规则计算。布局选项不需要修改协议 1 或现有快照。

## 规则图解与试算

规则图 `.cm-rule-chart` 使用 `.cm-node[data-branch][data-state]` 表示每个可见判断，连续相同结果可共用出口。试算高亮实际连线 `.cm-connector.is-active`。选择节点可查看完整条件、结果及已经计算的子条件。原始顺序和细节可展开「逐项条件与完整结果」。

继续使用协议 1，五个静态文件和挂载 API 均不变。图中的分支序号包含默认项，所有聚焦与折叠只改变展示。图、区间、试算和模拟均以原规则求值。单一离散字段决定分流且有多条路径时，紧凑分流图按可达分支归组。并列输出按字段定义顺序展示值，完整字段见标题提示和决策表。

- `ChartmakerEngine.intervals(rule, values)` 对每个具有数值阈值的输入返回区间。每段 `lo`、`hi` 为原始整数的闭区间，`branch` 为分支 ID。空值单独记录在 `nullBranch`。当还需要其他参与判断的字段时，`contextual` 为真。其余字段未给齐或不合法时，相关区间的 `branch` 为 null，页面不显示推测结果。
- `ChartmakerEngine.traceCondition(rule, expr, inputs)` 返回 `{matched, children}`。布尔值分别表示成立和不成立，null 表示未求值。该方法只解释单个表达式，调用方应先用 `evaluate` 判断是否实际访问了分支。
- 宿主自动验收可查询 `.cm-diagram` 的 `data-state`（idle、known、unknown）及 `.cm-flow > li[data-branch]` 的 `data-state`（idle、hit、miss、skipped）。折叠项保留原始次序和状态，带 `hidden` 的行不生成内部节点。数值段使用 `.cm-interval[data-low][data-high]`，空值为 `.cm-null`，实际命中带 `.is-active`。无效试算高亮 `.cm-invalid`，不会选中默认分支。

## 离线复验

安装阶段准备好各自依赖后，运行检查不需要公网、真实账号或浏览器。Streamlit 安装检查见[中文指南](guide.zh-CN.md#installed-test)。FastAPI 使用独立环境，安装本地 wheel、FastAPI 和 httpx 后执行以下命令。

```sh
python3 -I -B integration/fastapi_smoke.py --example-dir examples/fastapi_host -v
python3 -m unittest tests.test_web_engine -v
```

DOM 测试使用 Node 和仅测试时需要的 jsdom 26。安装到测试目录后，也可指定解压后的发布资源目录。

```sh
npm install --prefix build/dom-test --ignore-scripts --no-audit --no-fund jsdom@26
NODE_PATH="$PWD/build/dom-test/node_modules" node --test tests/js/*.test.js
```

如需复验 ZIP，给最后一条命令增加环境变量 `CM_WEB` 指向解压目录。测试覆盖脚本入口、授权数据交付、目录、条件试算、比较、模拟、异步预览和卸载。DOM 测试不评价布局、字体或浏览器中的实际交互体验。
