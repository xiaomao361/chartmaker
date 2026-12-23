# Python 包发布到 PyPI

发布对象是 `chartmaker`。版本只在 [chartmaker/__init__.py](../chartmaker/__init__.py) 定义，构建元数据和命令行共用同一值。发布目录只收录一份源码包和一份 wheel。Streamlit 示例宿主仅用于测试，npm 包独立维护。

## 首次绑定账号

1. 在 GitHub 仓库 `xiaomao361/chartmaker` 中建立名为 `pypi` 的 Environment。建议只允许版本标签 `v*` 部署，并按仓库需要设置审核人。保护工作流的修改权限和发布标签的创建权限。
2. 登录将拥有项目的 PyPI 账号，在[账号发布设置](https://pypi.org/manage/account/publishing/)选择 GitHub 并添加待发布项目。按下表填写。
3. 如果项目已在自己的账号下，改用项目的 Publishing 设置绑定同一工作流。首次成功发布后沿用同一绑定。无需在仓库保存 PyPI 令牌。

| 字段 | 值 |
| --- | --- |
| PyPI Project Name | `chartmaker` |
| Owner | `xiaomao361` |
| Repository name | `chartmaker` |
| Workflow name | `publish-pypi.yml` |
| Environment name | `pypi` |

待发布设置不会预留包名。遇到命名冲突先停止发布并核实项目归属。参见 [PyPI 首次发布说明](https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/)。

## 本地复核

核对版本、[更新记录](../CHANGELOG.md)、[包主页](../PYPI.md)、示例宿主最低依赖和安装文档。使用干净的源码副本，在 macOS 或 Linux 的 Python 3.13 虚拟环境中运行以下命令。安装 Node.js 20+ 可同时验证浏览器计算引擎。

```sh
python -m pip install build twine
python -m unittest discover
python -m unittest discover -s examples/library
python -m unittest discover -s examples/warehouse
python -m build
python -m twine check --strict dist/*
python integration/check_release.py dist --ref refs/tags/v0.5.1
```

检查脚本会拒绝版本不匹配的标签和多余的发布文件，并在空目录的虚拟环境中离线安装 wheel、核对版本和示例输出。检查归档内容，确认只包含允许公开的源码、说明及虚构样例。保留 SHA-256 校验值用于和对应构建的产物核对。

## 手动发布

先将复核过的源码与[工作流](https://github.com/xiaomao361/chartmaker/blob/main/.github/workflows/publish-pypi.yml)同步到默认分支。使用 GitHub Actions 手动运行，保留 `publish=false` 做预检。预检会运行单元测试、从源码包构建 wheel、验证安装和两个宿主，并上传本次构建的归档到 GitHub Actions。核对源码提交、运行结果和产物后，再为已确认的提交创建并推送 `v0.5.1` 标签。推送代码或标签不会触发上传。

取得发布确认后，在仓库中用 [GitHub CLI](https://cli.github.com/manual/gh_workflow_run) 指定版本标签运行。以下命令会正式发布到 PyPI。

```sh
gh workflow run publish-pypi.yml --ref v0.5.1 -f publish=true
```

正式运行会从标签重新构建并执行全部检查。只有独立的发布任务能申请 OIDC 身份，上传同一次运行验证过的文件。检查 [PyPI 项目页](https://pypi.org/project/chartmaker/0.5.1/)，核对版本、说明和两个文件的 SHA-256。在仓库外的新虚拟环境中验证下载。

```sh
python -m pip install --no-cache-dir --index-url https://pypi.org/simple 'chartmaker==0.5.1'
chartmaker --version
chartmaker demo
```

若上传中断，先查明已接收的文件。已发布文件不能覆盖。若发布内容有误，评估是否撤回该版本并递增补丁号，重新执行检查和发布。
