"""Project details read stored metadata without opening or scanning sources."""
import unittest
from unittest.mock import patch

from tests import test_settings_import_regressions as import_fixture


class ProjectDetailsTests(unittest.TestCase):
    def setUp(self):
        self.fixture = import_fixture.SettingsImportRegressionTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.state = self.fixture.state
        self.state.set_root(str(self.fixture.source))

    def test_unnamed_workspace_and_missing_project_are_not_exposed(self):
        for project_id in [self.state.workspace_id, "missing"]:
            status, response = self.fixture.request(f"/api/project/detail?projectId={project_id}")
            self.assertEqual(status, 400, response)
            self.assertEqual(response["error_code"], "project_not_found")

    def test_details_keep_browser_directory_identity_until_last_image_is_removed(self):
        project_id = self.state.name_current_project("Mixed sources")["id"]
        uploaded = []
        for name in ("a.png", "b.png"):
            staged = self.fixture.root / name
            staged.write_bytes((self.fixture.source / "source.png").read_bytes())
            _, imported = self.state.import_image_file_for_api(
                staged, name=name, relative_path=name, client_key=name, source_identity="picked-folder",
                source_kind="browser-directory", intent="add")
            uploaded.append(imported[0]["imageId"])
        source_id = self.state.images[uploaded[0]].source_id
        url = f"/api/project/detail?projectId={project_id}"
        self.state.remove_image_from_catalog(uploaded[0])
        status, details = self.fixture.request(url)
        self.assertEqual(status, 200, details)
        native, browser = details["sources"]
        self.assertEqual(set(native), {"kind", "displayName", "nativePath"})
        self.assertEqual((browser["kind"], browser["id"], browser["identity"]),
                         ("browser-directory", source_id, "browser:picked-folder"))
        self.state.remove_image_from_catalog(uploaded[1])
        status, details = self.fixture.request(url)
        self.assertEqual(status, 200, details)
        self.assertEqual(details["sources"], [native])
        self.assertEqual([item["kind"] for item in self.state.catalog_snapshot()["sources"]], ["native-folder"])

    def test_details_include_full_unavailable_paths_without_opening_or_scanning(self):
        project = self.state.name_current_project("詳細")
        native_path = "G:\\存在しない保存元\\" + "長いフォルダー\\" * 15
        with self.state.workspace_store._connect() as db:
            db.execute("UPDATE project_sources SET native_path=? WHERE catalog_id=?", (native_path, project["id"]))
        before = (self.state.images, self.state.catalog_generation, self.state.catalog_id)
        with patch.object(self.state, "open_project", side_effect=AssertionError("details must not open the project")), \
             patch.object(self.state, "source_mismatch_snapshot", side_effect=AssertionError("details must not inspect images")):
            status, response = self.fixture.request(f"/api/project/detail?projectId={project['id']}")
        self.assertEqual(status, 200, response)
        self.assertEqual(response["project"]["name"], "詳細")
        self.assertEqual(response["sources"][0]["nativePath"], native_path)
        self.assertEqual(set(response["sources"][0]), {"kind", "displayName", "nativePath"})
        self.assertIs(self.state.images, before[0])
        self.assertEqual((self.state.catalog_generation, self.state.catalog_id), before[1:])
