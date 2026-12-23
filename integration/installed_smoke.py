"""Run with both wheels installed, from an empty directory, without a browser."""

import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener

from streamlit.testing.v1 import AppTest

from chartmaker.bundle import validate_bundle
from chartmaker.timeline import compare_versions, select_pair
from chartmaker_streamlit_host import app


def embedded_payload(page):
    frames = page.get("iframe")
    if len(frames) != 1:
        raise AssertionError("Expected exactly one embedded reader")
    document = frames[0].proto.srcdoc
    matches = re.findall(r'<script id="cm-payload" type="application/json">(.*?)</script>',
                         document, flags=re.DOTALL)
    if len(matches) != 1:
        raise AssertionError("Expected exactly one private reader payload")
    return json.loads(matches[0]), document


class InstalledTests(unittest.TestCase):
    def test_offline_snapshots(self):
        self.assertFalse(Path(".git").exists())
        self.assertIsNone(shutil.which("git"))
        data = validate_bundle(app.load_library())
        self.assertEqual([s["id"] for s in data["versions"]], ["A", "B", "C"])
        for left, right, n in [("A", "B", 1), ("B", "C", 2), ("A", "C", 1)]:
            result = compare_versions(*select_pair(data, left, right))
            self.assertEqual(result["rules"][0]["report"]["counts"]["changed"], n)

    def test_script_execution_without_browser(self):
        # Execute the actual Streamlit adapter and inspect its embedded document.
        with patch.dict(os.environ, {"CHARTMAKER_ENABLED": "0"}):
            page = AppTest.from_file(str(app.__file__)).run(timeout=30)
            self.assertFalse(page.exception or page.error)
            self.assertFalse(page.get("iframe") or page.checkbox)
        with patch.dict(os.environ, {"CHARTMAKER_ENABLED": "1", "CHARTMAKER_READER_SUBJECTS": ""}):
            denied = AppTest.from_file(str(app.__file__)).run(timeout=30)
            self.assertFalse(denied.exception or denied.error)
            self.assertFalse(denied.get("iframe") or denied.checkbox)
            page = AppTest.from_string(
                "from chartmaker_streamlit_host.app import main\n"
                "main(authorize=lambda _: True)"
            ).run(timeout=30)
            self.assertFalse(page.exception or page.error)
            payload, document = embedded_payload(page)
            self.assertEqual(payload, {"protocol": 1, "bundle": app.load_library(), "developer": False})
            self.assertIn("街角图书馆", payload["bundle"]["versions"][-1]["project"]["name"])
            self.assertIn("<style", document)
            self.assertNotRegex(document, r"<script[^>]*\ssrc=")
            self.assertFalse(page.checkbox)

    def test_embedded_project_without_sources(self):
        # The installed reader only needs the recorded private history by default.
        with TemporaryDirectory() as directory:
            history = Path(directory) / ".chartmaker" / "history.json"
            history.parent.mkdir()
            original = json.dumps(app.load_library()).encode()
            history.write_bytes(original)
            source = ("from chartmaker.reader import embed_project\n"
                      f"embed_project({directory!r}, enabled=True, developer=True)")
            page = AppTest.from_string(source, default_timeout=30).run()
            self.assertFalse(page.exception or page.error)
            payload, _ = embedded_payload(page)
            self.assertEqual(payload, {"protocol": 1, "bundle": app.load_library(), "developer": True})
            self.assertEqual(len(page.checkbox), 1)
            self.assertEqual(page.checkbox[0].label, "加载工作区预览")
            self.assertFalse(page.checkbox[0].value)
            page.checkbox[0].check().run()
            self.assertFalse(page.exception)
            self.assertTrue(page.error)
            self.assertFalse(page.get("iframe"))
            self.assertNotIn(directory, str(page.error[0].value))
            self.assertEqual(history.read_bytes(), original)

    def test_direct_resource_requests(self):
        # Loopback-only HTTP checks against the real host's default routes.
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        client = build_opener(ProxyHandler({}))
        env = dict(os.environ, CHARTMAKER_ENABLED="0", STREAMLIT_BROWSER_GATHER_USAGE_STATS="false")
        with subprocess.Popen(
            [sys.executable, "-B", "-m", "streamlit", "run", app.__file__,
             "--server.headless=true", "--server.address=127.0.0.1", f"--server.port={port}",
             "--server.fileWatcherType=none", "--server.enableStaticServing=false"],
            env=env, stdout=subprocess.DEVNULL,
        ) as server:
            try:
                for _ in range(150):
                    self.assertIsNone(server.poll())
                    try:
                        with client.open(base + "/_stcore/health", timeout=1) as response:
                            if response.status == 200:
                                break
                    except URLError:
                        pass
                    time.sleep(0.1)
                else:
                    self.fail("host did not start")
                for url in ("/library.json", "/chartmaker", "/app/static/library.json",
                            "/static/library.json", "/.chartmaker/history.json",
                            "/chartmaker_streamlit_host/library.json", "/?page=chartmaker&enabled=1"):
                    try:
                        with client.open(base + url, timeout=5) as response:
                            # A client-side fallback shell is not an exposed reader resource.
                            self.assertEqual(response.headers.get_content_type(), "text/html", url)
                            body = response.read()
                    except HTTPError as exc:
                        self.assertIn(exc.code, (403, 404), url)
                        body = exc.read()
                    self.assertNotIn(b"library.loan.duration", body, url)
                    self.assertNotIn("街角图书馆".encode(), body, url)
            finally:
                server.terminate()
                try:
                    server.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    server.kill()


if __name__ == "__main__":
    # Exercise the installed package with no command-line tools on PATH.
    os.environ["PATH"] = str(Path(sys.executable).parent)
    unittest.main()
