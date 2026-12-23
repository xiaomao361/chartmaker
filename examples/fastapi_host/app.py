"""Register Chartmaker in an existing FastAPI host with its own authentication."""

from dataclasses import dataclass

from fastapi import FastAPI, Request

from chartmaker.fastapi import mount_project


@dataclass(frozen=True)
class Principal:
    read_rules: bool = False
    develop_rules: bool = False


def create_app(root, *, enabled=False, developer=False):
    app = FastAPI()

    # The host's authenticated session middleware sets request.state.principal.
    # A missing identity is denied, including when the reader is enabled.
    def can_read(request: Request):
        principal = getattr(request.state, "principal", None)
        return isinstance(principal, Principal) and principal.read_rules is True

    def can_develop(request: Request):
        principal = getattr(request.state, "principal", None)
        return isinstance(principal, Principal) and principal.develop_rules is True

    mount_project(app, root, enabled=enabled, authorize=can_read,
                  developer=can_develop if developer is True else False)
    return app
