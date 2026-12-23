"""Serve the portable reader under the host's existing FastAPI authorization."""

from inspect import isawaitable
import re

from fastapi import Request
from fastapi.responses import JSONResponse, RedirectResponse, Response
from starlette.concurrency import run_in_threadpool

from .universal import asset, project_payload, workspace_payload


_ASSETS = {
    "engine.js": "text/javascript",
    "reader.js": "text/javascript",
    "reader.css": "text/css",
    "boot.js": "text/javascript",
}
_HEADERS = {"Cache-Control": "private, no-store", "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff"}
_PAGE_HEADERS = {
    **_HEADERS,
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
        "img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; "
        "object-src 'none'; frame-ancestors 'self'"
    ),
    "Referrer-Policy": "no-referrer",
}


def _denied():
    return JSONResponse({"detail": "Not Found"}, status_code=404, headers=_HEADERS)


def _unavailable():
    return JSONResponse({"detail": "Chartmaker unavailable"}, status_code=503, headers=_HEADERS)


async def _allowed(check, request):
    try:
        result = await run_in_threadpool(check, request)
        if isawaitable(result):
            result = await result
        return result is True
    except Exception:
        return False


def mount_project(app, root, *, enabled=False, authorize, developer=False, prefix="/rules") -> bool:
    """Register private read-only routes on an existing app at an unused prefix.

    The host supplies a trusted request authorization function. Only literal True
    enables the reader and grants access. Developer access can independently be
    enabled for authorized readers or gated by another request authorization function.
    """
    if enabled is not True:
        return False
    if not callable(authorize):
        raise TypeError("authorize must be a request authorization function")
    prefix = prefix.rstrip("/") if isinstance(prefix, str) else ""
    if not re.fullmatch(r"/[A-Za-z0-9._~-]+(?:/[A-Za-z0-9._~-]+)*", prefix) or any(
        part in (".", "..") for part in prefix.split("/")
    ):
        raise ValueError("prefix must be a fixed, non-root URL path")

    async def developer_allowed(request):
        return developer is True or (callable(developer) and await _allowed(developer, request))

    def register(path, endpoint):
        app.add_api_route(path, endpoint, methods=["GET"], response_class=Response,
                          include_in_schema=False)

    def register_asset(path, filename, media_type, headers=_HEADERS):
        async def endpoint(request: Request):
            if not await _allowed(authorize, request):
                return _denied()
            try:
                content = await run_in_threadpool(asset, filename)
                return Response(content, media_type=media_type, headers=headers)
            except Exception:
                return _unavailable()

        register(path, endpoint)

    async def canonical(request: Request):
        if not await _allowed(authorize, request):
            return _denied()
        return RedirectResponse(prefix.rsplit("/", 1)[1] + "/", headers=_HEADERS)

    async def data(request: Request):
        if not await _allowed(authorize, request):
            return _denied()
        try:
            payload = await run_in_threadpool(project_payload, root,
                                             developer=await developer_allowed(request))
            return JSONResponse(payload, headers=_HEADERS)
        except Exception:
            return _unavailable()

    async def workspace(request: Request):
        if not await _allowed(authorize, request) or not await developer_allowed(request):
            return _denied()
        try:
            payload = await run_in_threadpool(workspace_payload, root)
            return JSONResponse(payload, headers=_HEADERS)
        except Exception:
            return _unavailable()

    async def missing():
        # Keep alternate paths, including extra slashes, from triggering the
        # router's automatic slash redirect before authorization.
        return _denied()

    register(prefix, canonical)
    register_asset(prefix + "/", "index.html", "text/html", _PAGE_HEADERS)
    for filename, media_type in _ASSETS.items():
        register_asset(prefix + "/" + filename, filename, media_type)
    register(prefix + "/data", data)
    register(prefix + "/workspace", workspace)
    register(prefix + "/{unused:path}", missing)
    return True
