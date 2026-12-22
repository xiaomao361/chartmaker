"""Run with both wheels installed, from an empty directory, without a browser."""

import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener

from streamlit.testing.v1 import AppTest

from chartmaker.bundle import validate_bundle
from chartmaker.timeline import compare_versions, select_pair
from chartmaker_streamlit_host import app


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
        # Run backend scripts only. No widget interaction, live accounts or session state.
        with patch.dict(os.environ, {"CHARTMAKER_ENABLED": "0"}):
            page = AppTest.from_file(str(app.__file__)).run(timeout=30)
            self.assertFalse(page.exception)
            self.assertFalse(page.selectbox)
            self.assertFalse(page.dataframe)
        with patch.dict(os.environ, {"CHARTMAKER_ENABLED": "1", "CHARTMAKER_READER_SUBJECTS": ""}):
            denied = AppTest.from_file(str(app.__file__)).run(timeout=30)
            self.assertFalse(denied.exception)
            self.assertFalse(denied.selectbox or denied.dataframe)
            page = AppTest.from_string(
                "from chartmaker_streamlit_host.app import main\n"
                "main(authorize=lambda _: True)"
            ).run(timeout=30)
            self.assertFalse(page.exception)
            self.assertFalse(page.error)
            self.assertTrue(page.dataframe)
            self.assertIn("街角图书馆", [t.value for t in page.text])
        page = AppTest.from_string(
            "import streamlit as st\n"
            "from chartmaker.reader import _definition, _comparison\n"
            "from chartmaker_streamlit_host.app import load_library\n"
            "versions = load_library()['versions']\n"
            "rules = versions[0]['rules']\n"
            "_definition(st, rules['library.loan.duration'], rules)\n"
            "_comparison(st, versions, versions[-1])"
        ).run(timeout=30)
        self.assertFalse(page.exception)
        self.assertGreaterEqual(len(page.dataframe), 3)
        self.assertTrue(page.get("graphviz_chart"))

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
