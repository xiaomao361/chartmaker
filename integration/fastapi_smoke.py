"""Test an installed reader and FastAPI host in-process, without a server or a browser."""

import argparse
import importlib.util
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from chartmaker.fastapi import mount_project
from chartmaker.history import HISTORY, read_history, snapshot
from chartmaker.universal import asset


RULE_ID = "example.delivery.eligibility"
PROJECT_NAME = "虚构配送项目"
PRIVATE = "fixture_private_source"
ASSETS = {"/rules/": "text/html", "/rules/engine.js": "text/javascript",
          "/rules/reader.js": "text/javascript", "/rules/reader.css": "text/css",
          "/rules/boot.js": "text/javascript"}
ENDPOINTS = ["/rules", *ASSETS, "/rules/data", "/rules/workspace"]
EXAMPLE_DIR = None


def make_project(root):
    """Generate two registered versions and an unregistered working change."""
    manifest = {
        "schema": 1, "name": PROJECT_NAME, "overview": "根据重量提供配送方案。",
        "flow": ["称重", "判断是否配送"], "concepts": [], "structure": [], "relationships": [],
        "modules": [{"id": "delivery", "name": "配送", "summary": "查看配送范围。",
                     "entrypoints": [f"{PRIVATE}.py"], "questions": [
                         {"id": "eligibility", "question": "符合配送条件吗？", "rule": RULE_ID}
                     ]}],
        "rules": ["definition.json"], "sources": [f"{PRIVATE}.py"], "external": [],
    }
    rule = {
        "schema": 1, "id": RULE_ID, "version": "1", "name": "可以配送吗？",
        "notes": {"description": "重量需要在配送范围内。", "exceptions": ["未称重不配送。"],
                  "sources": ["虚构配送说明"], "references": []},
        "inputs": {"weight": {"type": "integer", "label": "重量", "nullable": True,
                              "min": 0, "max": 500000, "decimal_places": 3}},
        "parameters": {"limit": {"type": "integer", "label": "重量上限", "value": 2500,
                                 "source": "虚构配送说明"}},
        "outputs": {"eligible": {"type": "boolean", "label": "是否配送"}},
        "branches": [
            {"id": "eligible", "label": "重量符合条件",
             "when": {"all": [{"input": "weight", "op": "ne", "value": None},
                              {"input": "weight", "op": "lte", "value": {"param": "limit"}}]},
             "result": {"eligible": True}},
        ],
        "default": {"id": "ineligible", "label": "暂不配送", "result": {"eligible": False}},
    }
    (root / ".chartmaker").mkdir()
    (root / ".chartmaker/project.json").write_text(json.dumps(manifest), encoding="utf-8")
    (root / f"{PRIVATE}.py").write_text(
        f"# @chartmaker: {RULE_ID}\ndef allowed():\n    return False\n"
        "# Private synthetic file used to test the reader boundary.\n", encoding="utf-8",
    )
    for version, limit in [("1", 2500), ("2", 3500), ("3", 4500)]:
        rule["version"] = version
        rule["parameters"]["limit"]["value"] = limit
        (root / "definition.json").write_text(json.dumps(rule), encoding="utf-8")
        if version != "3":
            snapshot(root, version)


class FastAPISmoke(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        make_project(self.root)
        self.history = self.root / HISTORY
        self.history_bytes = self.history.read_bytes()

    def client(self, *, authorize=lambda _: True, developer=False, root=None, prefix="/rules"):
        app = FastAPI()
        self.assertTrue(mount_project(app, self.root if root is None else root, enabled=True,
                                      authorize=authorize, developer=developer, prefix=prefix))
        return TestClient(app)

    def assert_private(self, response):
        self.assertIn("no-store", response.headers["cache-control"])
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        for value in (PRIVATE, str(self.root), "review_key", "entrypoints", "definition.json"):
            self.assertNotIn(value.encode(), response.content)

    def test_disabled_does_not_register_or_load(self):
        app = FastAPI()
        before = list(app.routes)
        auth = Mock(side_effect=AssertionError("disabled authorization callback"))
        with patch("chartmaker.fastapi.asset") as asset, patch("chartmaker.fastapi.project_payload") as data:
            for flag in (False, None, 0, 1, "true", {"enabled": True}):
                self.assertFalse(mount_project(app, self.root, enabled=flag, authorize=auth))
            self.assertEqual(list(app.routes), before)
            client = TestClient(app)
            for endpoint in ENDPOINTS:
                self.assertEqual(client.get(endpoint, follow_redirects=False).status_code, 404)
            asset.assert_not_called()
            data.assert_not_called()
        auth.assert_not_called()

    def test_denied_checks_all_registered_requests_without_reading(self):
        auth = Mock()
        client = self.client(authorize=auth, developer=True)
        with patch("chartmaker.fastapi.asset") as asset, patch("chartmaker.fastapi.project_payload") as data, \
                patch("chartmaker.fastapi.workspace_payload") as preview:
            for value in (False, None, 0, 1, "true", [True]):
                auth.return_value = value
                for endpoint in ENDPOINTS:
                    self.assertEqual(client.get(endpoint, follow_redirects=False).status_code, 404, endpoint)
            auth.side_effect = ValueError(PRIVATE)
            for endpoint in ENDPOINTS:
                response = client.get(endpoint, follow_redirects=False)
                self.assertEqual(response.status_code, 404, endpoint)
                self.assert_private(response)
            self.assertEqual(auth.call_count, 7 * len(ENDPOINTS))
            asset.assert_not_called()
            data.assert_not_called()
            preview.assert_not_called()

    def test_authorized_resources_and_history_without_workspace_sources(self):
        expected = read_history(self.root)
        with TemporaryDirectory() as directory:
            recorded_only = Path(directory)
            (recorded_only / ".chartmaker").mkdir()
            (recorded_only / HISTORY).write_bytes(self.history_bytes)
            auth = Mock(return_value=True)
            client = self.client(authorize=auth, root=recorded_only, developer=1)
            response = client.get("/rules", follow_redirects=False)
            self.assertEqual(response.status_code, 307)
            self.assertEqual(response.headers["location"], "rules/")
            self.assert_private(response)
            for endpoint, media in ASSETS.items():
                response = client.get(endpoint)
                self.assertEqual(response.status_code, 200, endpoint)
                self.assertTrue(response.headers["content-type"].startswith(media))
                self.assertTrue(response.content)
                self.assertEqual(response.content, asset(endpoint.rsplit("/", 1)[-1] or "index.html"))
                self.assert_private(response)
                self.assertNotIn(PROJECT_NAME.encode(), response.content)
                self.assertNotIn(RULE_ID.encode(), response.content)
            page = client.get("/rules/")
            csp = page.headers["content-security-policy"]
            for directive in ("default-src 'none'", "connect-src 'self'", "form-action 'none'",
                              "base-uri 'none'", "frame-ancestors 'self'"):
                self.assertIn(directive, csp)
            response = client.get("/rules/data?developer=true")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"protocol": 1, "bundle": expected, "developer": False})
            self.assert_private(response)
            self.assertEqual(client.get("/rules/workspace?developer=true").status_code, 404)
            self.assertEqual(auth.call_count, len(ENDPOINTS) + 1)
            developer_client = self.client(root=recorded_only, developer=True)
            self.assertIs(developer_client.get("/rules/data").json()["developer"], True)
            self.assertEqual(developer_client.get("/rules/workspace").status_code, 503)
            self.assertEqual((recorded_only / HISTORY).read_bytes(), self.history_bytes)

    def test_no_static_directory_or_openapi_registration(self):
        client = self.client(developer=True)
        for endpoint in ("/rules/.chartmaker/history.json", "/rules/history.json", "/rules/index.html",
                         f"/rules/{PRIVATE}.py", "/rules/reader.js.map", "/rules/definition.json",
                         "/rules/%2e%2e/.chartmaker/history.json", "/rules/data/", "/rules//"):
            response = client.get(endpoint, follow_redirects=False)
            self.assertEqual(response.status_code, 404, endpoint)
            self.assertNotIn(PROJECT_NAME.encode(), response.content)
            self.assert_private(response)
        self.assertFalse(any(path.startswith("/rules") for path in client.get("/openapi.json").json()["paths"]))

    def test_async_reader_and_separate_workspace_authorization(self):
        allow_reader, allow_developer = True, False
        calls = []

        async def reader(request):
            calls.append(("reader", request.url.path))
            return allow_reader

        async def developer(request):
            calls.append(("developer", request.url.path))
            return allow_developer

        client = self.client(authorize=reader, developer=developer)
        self.assertIs(client.get("/rules/data").json()["developer"], False)
        self.assertEqual(client.get("/rules/workspace").status_code, 404)
        allow_developer = True
        self.assertIs(client.get("/rules/data").json()["developer"], True)
        response = client.get("/rules/workspace")
        self.assertEqual(response.status_code, 200)
        self.assert_private(response)
        preview = response.json()
        self.assertEqual(preview["snapshot"]["id"], "working")
        self.assertEqual(preview["snapshot"]["rules"][RULE_ID]["parameters"]["limit"]["value"], 4500)
        self.assertEqual(preview["review"]["status"], "needs_review")
        self.assertEqual(preview["review"]["pending"][0]["rule"], RULE_ID)
        self.assertIs(type(preview["review"]["gaps"]), int)
        self.assertEqual(self.history.read_bytes(), self.history_bytes)
        allow_reader = False
        self.assertEqual(client.get("/rules/workspace").status_code, 404)
        self.assertEqual(calls[-1], ("reader", "/rules/workspace"))
        self.assertEqual(len(calls), 9)

    def test_failed_developer_check_and_redacted_data_errors(self):
        for check in (lambda _: 1, Mock(side_effect=RuntimeError(PRIVATE))):
            client = self.client(developer=check)
            self.assertIs(client.get("/rules/data").json()["developer"], False)
            self.assertEqual(client.get("/rules/workspace").status_code, 404)
        client = self.client(developer=True)
        self.assertTrue(client.get("/rules/data").json()["developer"])
        self.assertEqual(client.get("/rules/workspace").status_code, 200)
        self.history.write_text(f"invalid {PRIVATE}", encoding="utf-8")
        for endpoint in ("/rules/data", "/rules/workspace"):
            response = client.get(endpoint)
            self.assertEqual(response.status_code, 503)
            self.assert_private(response)
        with patch("chartmaker.fastapi.asset", side_effect=OSError(PRIVATE)):
            response = client.get("/rules/")
            self.assertEqual(response.status_code, 503)
            self.assert_private(response)

    def test_custom_prefix_and_core_independence(self):
        client = self.client(prefix="/internal/reader")
        self.assertEqual(client.get("/rules/data").status_code, 404)
        self.assertEqual(client.get("/internal/reader").status_code, 200)
        self.assertEqual(client.get("/internal/reader/data").json()["bundle"], read_history(self.root))
        self.assertFalse(any(module == "streamlit" or module.startswith("streamlit.") for module in sys.modules))

    def test_minimal_example_host(self):
        if EXAMPLE_DIR is None:
            self.skipTest("pass --example-dir to exercise the standalone example")
        spec = importlib.util.spec_from_file_location("cm_fastapi_example", EXAMPLE_DIR / "app.py")
        example = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = example
        self.addCleanup(sys.modules.pop, spec.name)
        spec.loader.exec_module(example)
        disabled = example.create_app(self.root)
        self.assertEqual(TestClient(disabled).get("/rules/data").status_code, 404)
        app = example.create_app(self.root, enabled=True, developer=True)
        principal = None

        @app.middleware("http")
        async def authenticated_session(request, call_next):
            # Model a trusted host session; no request header or query grants permission.
            request.state.principal = principal
            return await call_next(request)

        client = TestClient(app)
        self.assertEqual(client.get("/rules/data").status_code, 404)
        principal = example.Principal(read_rules=True)
        self.assertIs(client.get("/rules/data").json()["developer"], False)
        self.assertEqual(client.get("/rules/workspace").status_code, 404)
        principal = example.Principal(read_rules=True, develop_rules=True)
        self.assertIs(client.get("/rules/data").json()["developer"], True)
        self.assertEqual(client.get("/rules/workspace").status_code, 200)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--example-dir", type=Path)
    args, remaining = parser.parse_known_args()
    EXAMPLE_DIR = args.example_dir
    unittest.main(argv=[sys.argv[0], *remaining])
