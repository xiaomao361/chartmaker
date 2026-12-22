"""Project-local paths in manifests use portable, canonical POSIX spelling."""

from pathlib import Path, PureWindowsPath

from .schema import RuleError, _text


def relative_path(value):
    _text(value, "path")
    if (PureWindowsPath(value).drive or "\\" in value or "\0" in value
            or any(part in ("", ".", "..") for part in value.split("/"))):
        raise RuleError(f"无效的项目相对路径 {value!r}")
    return Path(value)


def project_file(root, relative):
    path = Path(root)
    for part in relative_path(relative).parts:
        path /= part
        if path.is_symlink():
            raise RuleError(f"项目文件路径不允许符号链接 {relative}")
    if not path.is_file():
        raise RuleError(f"项目文件不存在或类型不符 {relative}")
    return path
