# npm 发布手册

五包使用个人作用域 `@xiaomao361` 和统一的 `chartmaker-` 前缀。已将提交 `027154c` 构建的候选版 `0.11.0-rc.0` 从本机发布到 npm，并从 npm 官方源回装、核对校验和、验证旧快照迁移。`next` 和 `latest` 目前都指向该候选版。稳定版尚未发布。安装使用见 [Node.js 与 Vue 指南](node-vue.zh-CN.md#cli)。

本地预检不会上传。后续发布和切换到稳定版分别确认。Python 独立发版，参见 [PyPI 手册](release-pypi.zh-CN.md)。

## 版本和依赖

五包共用一个版本。每次升级同步更新五个 `package.json` 的版本、三处内部依赖、安装示例、根目录和 `packages/core` 的锁文件。用 `npm install --package-lock-only --ignore-scripts` 更新锁文件后核对差异。根工作区保持 private。

| 顺序 | 包 | 依赖 |
| --- | --- | --- |
| 1 | @xiaomao361/chartmaker-core | 无 |
| 2 | @xiaomao361/chartmaker-reader | 无 |
| 3 | @xiaomao361/chartmaker-cli | 同版 core、TypeScript 5.9.3。扫描 Vue 时由宿主提供与 Vue 匹配的 @vue/compiler-sfc ^3.4.0 |
| 4 | @xiaomao361/chartmaker-node | 同版 core。需要源码工作区功能时另装同版 CLI |
| 5 | @xiaomao361/chartmaker-vue | 同版 reader。宿主提供 Vue ^3.3.0 |

## 本地预检

在干净的检出目录中使用 Node.js 20 或 22、npm、Python 3 和 tar。临时项目应位于检出目录外，避免意外解析工作区依赖。只在命令内指定官方源，无需改全局配置。

```sh
npm ci --registry=https://registry.npmjs.org/
npm run test:interop
npm run test:reader
npm run demo:joint
npm run release:check
```

最后一条命令按上表顺序执行 `npm pack`，核对包内文件白名单、许可证、依赖和锁文件，用同一批压缩包离线执行 `npm publish --dry-run`、校验 SHA-512 并在临时项目安装。第三方依赖取自已锁定的本地安装。成功后输出 `Verified archives` 目录，包含五个 tgz 和 `SHA256SUMS`。保留该目录，发布时不要重新打包。

有上一版的五个可信 tgz 时，把它们单独放在一个目录。以下命令还会核对标签，使用旧版 CLI 创建 A/B 快照，原地升级后比较历史、差异及 Node 读取结果，再追加 C。仅使用合成项目。

```sh
npm run release:check -- --channel next --ref refs/tags/npm-v0.11.0-rc.0 \
  --upgrade-from /absolute/path/to/previous-archives
```

### 从早期本地开发包迁移

移除项目中旧的五包依赖，按上表将实际使用的依赖、源码导入、样式路径和构建配置一起换成新名称。例如 Vue 组件来自 `@xiaomao361/chartmaker-vue`，样式来自 `@xiaomao361/chartmaker-reader/style.css`。用宿主的包管理器更新锁文件。保留 `.chartmaker/`、`@chartmaker:` 源码标记及 `cm` 命令。迁移检查仅从显式提供的本地压缩包读取旧依赖。

## 首次发布（已完成）

以下保留首发步骤供核查。五个包均已创建，无需重传 `0.11.0-rc.0`。后续版本见[后续手动发布](#后续手动发布)。

1. 在官方源核对当前登录账号为 `xiaomao361`，确认能完成 npm 双因素验证。遇到 403 先核实账号和发布权限。不要共享验证码或令牌。
2. 复核要发布的源码、版本和标签，记录 Git 提交、产物目录与校验和。获得该版本上传授权后，才执行下方上传命令。
3. 根据 [npm trust 的前提条件](https://docs.npmjs.com/cli/v11/commands/npm-trust/)，每个包首次创建后才能为该包配置可信发布。首发用有创建权限的账号逐包发布。

```sh
registry=https://registry.npmjs.org/
account=$(npm whoami --registry="$registry")
echo "$account"
test "$account" = xiaomao361
```

**以下操作会公开上传。** 在已验证的产物目录中核对校验和。每次从上表取一个包名，先用 `core`，成功并读回核对后再进行下一个。地址与标签都要明确指定，避免误发到默认源或 `latest`。

```sh
shasum -a 256 -c SHA256SUMS && (
  set -e
  name=core
  version=0.11.0-rc.0
  file="./xiaomao361-chartmaker-$name-$version.tgz"
  registry=https://registry.npmjs.org/
  test "$(npm whoami --registry="$registry")" = xiaomao361
  npm publish "$file" --registry="$registry" --access public --tag next --ignore-scripts
  hash="sha512-$(openssl dgst -sha512 -binary "$file" | openssl base64 -A)"
  test "$(npm view "@xiaomao361/chartmaker-$name@next" version --prefer-online --registry="$registry")" = "$version"
  test "$(npm view "@xiaomao361/chartmaker-$name@$version" dist.integrity --prefer-online --registry="$registry")" = "$hash"
)
```

若失败，暂停后续包，先排查权限或等待索引同步，再单独读回版本、标签和摘要。已存在且三项相符的包跳过，内容不符时停下核查并为修订版分配新版本号。不要覆盖、撤包或直接移动标签。

## 后续手动发布

在 GitHub 为 `npm` 环境设置审批和 `npm-v*` 标签限制，保护相应标签。为五个包分别按 [npm Trusted Publishers](https://docs.npmjs.com/trusted-publishers/) 配置 GitHub Actions，仓库为 `xiaomao361/chartmaker`，文件名为 `publish-npm.yml`，环境为 `npm`，允许 `npm publish`。工作流使用 GitHub 托管运行器和短期身份，无需保存 npm 令牌。

[工作流](../.github/workflows/publish-npm.yml) 仅手动触发。确认其已进入默认分支，先选择 `check` 验证，再按发布授权选择对应标签和通道。

| 选择 | Git 引用 | 结果 |
| --- | --- | --- |
| check（默认） | 分支或标签 | 两个 Node 版本检查，提供 Node 22 构建的 npm-dist，不上传 npm |
| next | npm-vX.Y.Z-rc.N | 仅允许同版本候选包 |
| latest | npm-vX.Y.Z | 仅允许同版本稳定包 |

发布任务仅接收已检查的产物，运行 Node 24 和 npm 11.5.1 以上版本。上传前核对五包的公开元数据。已发布的同版本必须与本地摘要和所选标签一致。每次上传都读回确认。中断后先复核 npm 状态与原产物，再决定是否重跑。不要重跑会让标签倒退的旧版本。

## 发布后验收

从空目录用独立缓存安装。稳定版将下面的 `@next` 改为 `@latest`。每个包的版本及锁文件中的 integrity 都应与本轮产物对应，另外核对五个下载包的 SHA-256。

```sh
npm init -y
npm install --save-exact --registry=https://registry.npmjs.org/ --cache="$PWD/.npm-cache" \
  @xiaomao361/chartmaker-core@next @xiaomao361/chartmaker-reader@next @xiaomao361/chartmaker-cli@next \
  @xiaomao361/chartmaker-node@next @xiaomao361/chartmaker-vue@next vue@3.5.22 @vue/compiler-sfc@3.5.22
npm ls --depth=0
./node_modules/.bin/cm --version
```

从官方源用 `npm pack @xiaomao361/chartmaker-core@next --registry=https://registry.npmjs.org/` 等命令将五个包下载到另一个空目录。复制原始 `SHA256SUMS` 到该目录运行 `shasum -a 256 -c SHA256SUMS`，再回到仓库运行 `node integration/npm-consumer.mjs /absolute/path/to/downloads`。可在后面追加上一版的五包目录做升级回放。在[阶段清单](node-vue.zh-CN.md)记录结果、发布版本、通道和对应的提交或运行链接。
