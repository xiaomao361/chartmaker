# 同一条借阅规则的前后端复核

图书馆要求仅供阅览的图书不能借出。前端按钮的禁用状态、后端接口的响应和规则文件中的结果必须逐项检查。此处的图书馆、政策和数据均为虚构。

## 运行

在海图师仓库根目录使用 Node.js 20+。先安装开发依赖，再运行演练。

```sh
npm ci
npm run demo:joint
```

[演练脚本](../rehearse_joint.mjs)在 `build/` 的临时副本里调用 CLI、编译 Vue、请求本机临时 HTTP 端口，并检验结果。它不会修改这里的样例，也不会登记业务确认。

单独查看原始项目时可以运行以下命令。样例未绑定核对记录，初次检查会列出全部关联。

```sh
./node_modules/.bin/cm review examples/joint_library frontend/BorrowButton.vue
./node_modules/.bin/cm verify examples/joint_library --mode warn --json
node --test examples/joint_library/frontend/button.test.mjs examples/joint_library/backend/loan.test.mjs
```

## 一个规则 ID，五个位置

[项目清单](.chartmaker/project.json)把这些位置都关联到 [`library.loan.eligibility`](rule.json)。接口使用清单的 external 引用，其余四处使用源码标记。

| 职责 | 位置 | 需要复核的内容 |
| --- | --- | --- |
| 实现 | [Vue 按钮](frontend/BorrowButton.vue) · canBorrow | 按钮能否点击，模板是否取反 |
| 实现 | [Node 接口](backend/loan.mjs) · loanHandler | 直接请求接口时是否拒绝 |
| 参数 | [共享配置](shared/policy.mjs) · allowArchive | 归档馆藏能否外借 |
| 测试 | [前端](frontend/button.test.mjs) · checkButton | Vite 编译后的真实按钮在 jsdom 中的 disabled 属性 |
| 测试 | [后端](backend/loan.test.mjs) · checkLoan | 本机 HTTP 接口返回的 allowed 值 |

## 演练会检查什么

[共同样例](cases.json)预先列出每个版本的期望结果。前后端独立读取，演练还用核心引擎核对规则文件。修改样例数据时要重跑两侧测试，源码指纹只跟踪已关联的定义。

| 馆藏 | A 版 | 只改按钮后的界面 | 只改按钮后的接口 | 修复后 | B 版 |
| --- | --- | --- | --- | --- | --- |
| 普通 | 允许 | 允许 | 允许 | 允许 | 允许 |
| 仅供阅览 | 拒绝 | **错误允许** | 拒绝 | 拒绝 | 拒绝 |
| 归档 | 允许 | 允许 | 允许 | 允许 | 拒绝 |

1. 先跑通三个样例，绑定技术基线并建立 A 版。
2. 只修改模板的 `:disabled`。严格检查返回 1，实际变更指向 canBorrow 及当前模板使用处。其余四处列为待复核。前端测试在仅供阅览场景失败，接口测试通过。正式阅读包仍为 A 版。
3. 恢复模板，在具名判断中明确拒绝阅览专用馆藏。两侧通过测试，再用最新核对码登记 `no_change`。该修复没有改变登记的业务规则，不新增正式版本。
4. 在 B 版同时调整规则文件与共享参数，禁止归档馆藏外借。重跑相同样例并绑定技术核对后收口。历史比较完整覆盖三种输入，只有归档馆藏发生变化。

演练还检查正式阅读包和工作区预览不携带源码位置、技术核对码与登记依据。发布前仍须人工审阅项目说明和规则中的自由文本。
