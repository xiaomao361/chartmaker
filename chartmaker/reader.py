"""Thin Streamlit adapter. The host owns page registration and authorization."""

from .universal import _srcdoc, payload, workspace_payload


def embed_project(root, *, enabled=False, developer=False, st=None) -> bool:
    """Use the private recorded history without loading a live project by default."""
    def load():
        from .history import read_history

        return read_history(root)

    return embed(enabled=enabled, load=load, st=st, developer=developer, workspace=root)


def embed(*, enabled=False, load, st=None, developer=False, workspace=None) -> bool:
    """Deliver the same client as other hosts without opening routes or ports."""
    if enabled is not True or not callable(load):
        return False
    if st is None:
        try:
            import streamlit as st
        except ImportError:
            return False
    try:
        data = payload(load(), developer=developer)
        if data["developer"] and workspace is not None:
            if st.checkbox("加载工作区预览", value=False, key="chartmaker-workspace") is True:
                data["workspace"] = workspace_payload(workspace)
        document = _srcdoc(data)
        iframe = getattr(st, "iframe", None)
        if callable(iframe):
            iframe(document, height=920)
        else:
            st.components.v1.html(document, height=920, scrolling=True)
    except Exception:
        # Host exceptions may include source paths, credentials or private contents.
        st.error("无法显示项目规则。请检查阅读包，或关闭工作区预览后重试。")
        return False
    return True
