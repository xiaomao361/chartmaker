"""Check the host boundary without a running user session or Streamlit installation."""

from importlib.util import module_from_spec, spec_from_file_location
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tests.test_reader import FakeStreamlit


HOST = Path(__file__).resolve().parents[1] / "examples/streamlit_host"


class HostTests(unittest.TestCase):
    def setUp(self):
        self.ui = FakeStreamlit()
        self.ui.user = SimpleNamespace(is_logged_in=True, sub="fictional")
        self.ui.title, self.ui.write = Mock(), Mock()
        spec = spec_from_file_location("sample_host", HOST / "app.py")
        self.app = module_from_spec(spec)
        with patch.dict("sys.modules", {"streamlit": self.ui}):
            spec.loader.exec_module(self.app)

    def test_closed_route_and_direct_resource_attempts_never_invoke_loader(self):
        # No public route, page directory, static resource, query or session toggle.
        for directory in ("pages", "static"):
            self.assertFalse((HOST / directory).exists())
        self.ui.query_params = {"page": "chartmaker", "enabled": "1", "file": "library.json"}
        self.app.load_library = Mock()
        auth = Mock(return_value=True)
        for value in (None, "", "0", "true", "2", "1 "):
            with patch.dict(os.environ, {}, clear=True):
                if value is not None:
                    os.environ["CHARTMAKER_ENABLED"] = value
                self.app.main(self.ui, authorize=auth)
        auth.assert_not_called()
        self.app.load_library.assert_not_called()
        self.assertFalse(self.ui.documents or self.ui.checkboxes or self.ui.errors)

    def test_authorization_must_succeed_before_loading(self):
        with patch.dict(os.environ, {"CHARTMAKER_ENABLED": "1",
                                     "CHARTMAKER_READER_SUBJECTS": "fictional"}, clear=True):
            with patch.object(self.app, "load_library") as loader:
                for user in (None, SimpleNamespace(is_logged_in=False, sub="fictional"),
                             SimpleNamespace(is_logged_in=True, sub="other")):
                    self.ui.user = user
                    self.app.main(self.ui)
                self.app.main(self.ui, authorize=Mock(side_effect=RuntimeError("not available")))
                self.app.main(self.ui, authorize=lambda _: "yes")
                loader.assert_not_called()
                self.assertFalse(self.ui.documents or self.ui.checkboxes or self.ui.errors)
            self.ui.user = SimpleNamespace(is_logged_in=True, sub="fictional")
            self.app.main(self.ui)
            self.assertFalse(self.ui.errors)
            self.assertEqual(self.ui.payload["bundle"]["versions"][-1]["project"]["name"], "街角图书馆")
            self.assertIs(self.ui.payload["developer"], False)
            self.assertNotIn("workspace", self.ui.payload)
