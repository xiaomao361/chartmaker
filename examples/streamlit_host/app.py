"""Embed the read-only reader inside an existing Streamlit access boundary."""

import os
from pathlib import Path

import streamlit as st

from chartmaker.reader import embed
from chartmaker.schema import parse_json


def host_can_read(user):
    """Example authorization for a host with an established OIDC login."""
    allowed = {
        subject.strip()
        for subject in os.environ.get("CHARTMAKER_READER_SUBJECTS", "").split(",")
        if subject.strip()
    }
    try:
        if getattr(user, "is_logged_in", False) is not True:
            return False
        subject = getattr(user, "sub", None)
        return isinstance(subject, str) and subject in allowed
    except Exception:
        return False


def load_library():
    """Read the packaged resource only after the host grants access."""
    return parse_json(Path(__file__).with_name("library.json").read_text(encoding="utf-8"))


def main(ui=st, authorize=host_can_read):
    ui.title("借阅管理示例")
    ui.write("宿主应用 · 合成数据")
    available = False
    if os.environ.get("CHARTMAKER_ENABLED") == "1":
        try:
            available = authorize(ui.user) is True
        except Exception:
            # The example host denies access if its identity or authorization is unavailable.
            pass
    embed(enabled=available, load=load_library, st=ui)


if __name__ == "__main__":
    main()
