"""Live contract coverage for project HTTP endpoints.

The project API has a few paths that do more than return JSON: it persists a
project lifecycle, renders lossless mask downloads, and has a recovery page
when the local workspace schema must be recreated.  Keep these browser-facing
contracts on a real loopback server so route wiring and response headers stay
covered together.
"""

from __future__ import annotations

import http.client
import io
import json
import base64
import contextlib
import shutil
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import unquote

import numpy as np
from PIL import Image
from tests import prepare_test_app_config

import mozarie.http as http_module
import mozarie.state as state_module
from mozarie.core import Candidate
from mozarie.domain import CandidateRole
from mozarie.http import MosaicHandler
from mozarie.state import StudioState


class ProjectHttpCoverageTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self._temporary_directory.name)
        self.app_dir = self.root / "app"
        prepare_test_app_config(self.app_dir)
        self.source_dir = self.root / "images"
        self.source_dir.mkdir()
        Image.new("RGB", (12, 8), "white").save(self.source_dir / "source.png")

        self._previous_app_dir = state_module.APP_DIR
        self._previous_state = http_module.STATE
        state_module.APP_DIR = self.app_dir
        self.state = StudioState(self.root / "cache", self.root / "sessions")
        http_module.STATE = self.state
        self.server = http_module.ThreadingHTTPServer(("127.0.0.1", 0), MosaicHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)
        http_module.STATE = self._previous_state
        self.state.shutdown()
        state_module.APP_DIR = self._previous_app_dir
        self._temporary_directory.cleanup()

    def request(self, method: str, path: str, payload: object | None = None, *, authorized: bool = False) -> tuple[int, dict[str, str], bytes]:
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        headers: dict[str, str] = {}
        if payload is not None:
            headers["Content-Type"] = "application/json"
        if authorized:
            headers.update({"Origin": self.origin, "X-Mozarie-Token": self.state.session_token})
            if method != "GET":
                headers.update({
                    "X-Mozarie-Expected-Project-Id": self.state.catalog_id or "",
                    "X-Mozarie-Expected-Catalog-Generation": str(self.state.catalog_generation),
                })
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request(method, path, body, headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def create_and_load(self, name: str = "Project") -> tuple[str, str]:
        status, _headers, body = self.request("POST", "/api/projects", {"name": name}, authorized=True)
        self.assertEqual(status, 200)
        project_id = json.loads(body)["project"]["id"]
        status, _headers, body = self.request("POST", "/api/folder", {"path": str(self.source_dir)}, authorized=True)
        self.assertEqual(status, 200)
        return project_id, json.loads(body)["images"][0]["id"]

    def delete_images(self, action: str, project: str, status: int = 200, **fields: object) -> dict:
        code, _, body = self.request("POST", "/api/project/delete-images/" + action,
                                     {"projectId": project, "deleteToken": "deletion", **fields}, authorized=True)
        self.assertEqual(code, status, body)
        return json.loads(body)

    def test_delete_project_images_only_registered_sources_and_retry_commit(self) -> None:
        project, image = self.create_and_load()
        self.state.complete_project()
        other = self.state.create_project("Other")["id"]
        unrelated = self.source_dir / "unrelated.png"
        unrelated.write_bytes((self.source_dir / "source.png").read_bytes())
        plan = self.delete_images("prepare", project)
        self.assertEqual([row["id"] for row in plan["images"]], [image])
        self.assertEqual(plan, self.delete_images("prepare", project))
        for route in ("/api/project/close", "/api/import/start", "/api/catalog/clear"):
            status, _, body = self.request("POST", route, {"sessionId": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}, authorized=True)
            self.assertEqual(status, 400, body)
            self.assertEqual(json.loads(body)["error_code"], "operation_in_progress", route)
        result = self.delete_images("commit", project)
        self.assertEqual(result, self.delete_images("commit", project))
        self.assertTrue(result["deleted"])
        self.assertIsNone(self.state.workspace_store.project(project))
        self.assertEqual(self.state.catalog_id, other)
        self.assertFalse((self.source_dir / "source.png").exists())
        self.assertTrue(unrelated.exists())

    def test_delete_project_images_rejects_busy_stale_and_replaced_sources(self) -> None:
        project, _ = self.create_and_load()
        self.state.job.state = "running"
        self.assertEqual(self.delete_images("prepare", project, 400)["error_code"], "operation_in_progress")
        self.state.job.state = "complete"
        self.assertEqual(self.delete_images("prepare", project, 409, expectedCatalogGeneration=0)["error_code"], "stale_catalog")
        self.delete_images("prepare", project)
        self.delete_images("cancel", project)
        self.delete_images("cancel", project)
        self.delete_images("commit", project, 409)
        self.delete_images("prepare", project)
        source = self.source_dir / "source.png"
        replacement = self.root / "new.png"
        shutil.copy2(source, replacement)
        replacement.replace(source)
        self.assertEqual(self.delete_images("commit", project, 409)["error_code"], "stale_catalog")
        self.assertTrue(source.exists())
        self.assertIsNotNone(self.state.workspace_store.project(project))

    def test_delete_project_images_partial_failure_preserves_project_for_retry(self) -> None:
        Image.new("RGB", (2, 3), "red").save(self.source_dir / "second.png")
        project, _ = self.create_and_load()
        plan = self.delete_images("prepare", project)
        first, second = [self.source_dir / item["relativePath"] for item in plan["images"]]
        second.chmod(0o444)
        try:
            self.assertEqual(self.delete_images("commit", project, 400)["error_code"], "source_delete_failed")
            self.assertFalse(first.exists())
            self.assertTrue(second.exists())
            self.assertIsNotNone(self.state.workspace_store.project(project))
        finally:
            second.chmod(0o666)
        self.delete_images("prepare", project)
        self.delete_images("commit", project)
        self.assertFalse(second.exists())
        self.assertIsNone(self.state.catalog_id)
        self.assertIsNone(self.state.workspace_store.project(project))

    def test_delete_project_images_requires_browser_acknowledgement_before_native_removal(self) -> None:
        project, _ = self.create_and_load()
        staged = self.root / "staged.png"
        Image.new("RGB", (2, 3), "red").save(staged)
        self.state.import_image_file_for_api(staged, name="browser.png", relative_path="browser.png",
                                             client_key="client", source_identity="browser-source", intent="add")
        plan = self.delete_images("prepare", project)
        browser, = [item for item in plan["images"] if item["sourceKind"] == "browser-files"]
        self.assertEqual(browser["relativePath"], "browser.png")
        self.assertEqual(self.delete_images("commit", project, 400)["error_code"], "source_delete_failed")
        self.assertTrue((self.source_dir / "source.png").exists())
        self.delete_images("prepare", project)
        self.delete_images("commit", project, deletedImageIds=[browser["id"]])
        self.assertFalse((self.source_dir / "source.png").exists())
        self.assertIsNone(self.state.workspace_store.project(project))

    def test_same_folder_import_keeps_the_matching_project_intact(self) -> None:
        def post(route, **payload):
            status, _, body = self.request("POST", route, payload, authorized=True)
            self.assertEqual(status, 200, body)
            return json.loads(body)

        original, image = self.create_and_load("Original")
        post(f"/api/workspace/image/{image}", reviewed=True)
        post("/api/project/close")
        folder = str(self.source_dir)
        matches = post("/api/project/source-check", path=folder)["projects"]
        self.assertEqual([item["id"] for item in matches], [original])
        temporary = post("/api/folder", path=folder, expectedProjectId=None)
        self.assertIsNone(temporary["project"])
        self.assertNotEqual(temporary["workspaceId"], original)
        self.assertFalse(temporary["images"][0]["reviewed"])
        post("/api/project/close")
        current = post("/api/projects", name="Current")["project"]["id"]
        added = post("/api/folder", path=folder, expectedProjectId=current)
        self.assertEqual(added["project"]["id"], current)
        self.assertEqual([item["relativePath"] for item in added["images"]], ["source.png"])
        reopened = post("/api/project/open", projectId=original)
        self.assertEqual([(item["id"], item["reviewed"]) for item in reopened["images"]], [(image, True)])

    def test_new_named_folder_project_is_independent_and_reopens_after_failures(self) -> None:
        def post(route, **payload):
            status, _, body = self.request("POST", route, payload, authorized=True)
            self.assertEqual(status, 200, body)
            return json.loads(body)

        def projects():
            status, _, body = self.request("GET", "/api/projects")
            self.assertEqual(status, 200, body)
            return {p["name"]: p["id"] for p in json.loads(body)["projects"]}

        original, image = self.create_and_load("Original")
        post(f"/api/workspace/image/{image}", reviewed=True)
        other = self.root / "other"
        other.mkdir()
        with Image.new("RGB", (3, 4), "blue") as extra:
            extra.save(other / "extra.png")
        current = post("/api/folder", path=str(other))
        folder = str(self.source_dir)
        empty = self.root / "empty"
        empty.mkdir()
        # Simulate a corrupt saved order encountered during the live switch,
        # after the new project's creation transaction has already committed.
        with self.state.workspace_store._connect() as db:
            db.execute("""CREATE TRIGGER break_new_order AFTER INSERT ON catalogs WHEN NEW.name='Broken'
                BEGIN INSERT INTO meta(key,value) VALUES('catalog_order:' || NEW.catalog_id, 'invalid'); END""")
        status, _, body = self.request("POST", "/api/folder", {"path": folder, "newProjectName": "Broken"}, authorized=True)
        self.assertEqual(status, 500, body)
        self.assertEqual(projects(), {"Original": original})
        for path, name, error in [(folder, "Original", "project_name_duplicate"),
                                  (folder, " ", "project_name_invalid"), (folder, None, "project_name_invalid"),
                                  (str(empty), "Separate", "image_read_failed")]:
            status, _, body = self.request("POST", "/api/folder", {"path": path, "newProjectName": name}, authorized=True)
            self.assertEqual((status, json.loads(body).get("error_code")), (400, error), body)
            status, _, body = self.request("GET", "/api/images")
            self.assertEqual(status, 200, body)
            live = json.loads(body)
            for field in ("catalogGeneration", "workspaceId", "images"):
                self.assertEqual(live[field], current[field])
            self.assertEqual(projects(), {"Original": original})

        created = post("/api/folder", path=folder, newProjectName=" Separate ")
        new_id = created["project"]["id"]
        self.assertNotEqual(new_id, original)
        self.assertEqual(created["workspaceId"], new_id)
        self.assertEqual(created["catalogGeneration"], current["catalogGeneration"] + 1)
        self.assertEqual(projects(), {"Original": original, "Separate": new_id})
        fresh, = created["images"]
        self.assertEqual((fresh["relativePath"], fresh["reviewed"]), ("source.png", False))
        self.assertNotEqual(fresh["id"], image)
        reopened = post("/api/project/open", projectId=original)
        self.assertEqual({r["id"]: r["reviewed"] for r in reopened["images"]},
                         {r["id"]: r["reviewed"] for r in current["images"]})
        self.assertTrue(next(r for r in reopened["images"] if r["id"] == image)["reviewed"])
        reopened = post("/api/project/open", projectId=new_id)
        self.assertEqual([(r["id"], r["reviewed"]) for r in reopened["images"]], [(fresh["id"], False)])

    def test_project_lifecycle_and_source_lookup_routes(self) -> None:
        first_id, image_id = self.create_and_load("First")

        status, _headers, body = self.request("GET", "/api/projects?sort=name_asc")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["projects"][0]["name"], "First")
        status, _headers, body = self.request("GET", f"/api/project/history/{image_id}")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"canUndo": False, "canRedo": False})
        status, _headers, body = self.request("GET", "/api/project/mismatches")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"images": []})

        status, _headers, body = self.request("POST", "/api/project/name", {"name": "Renamed"}, authorized=True)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["project"]["name"], "Renamed")
        status, _headers, body = self.request("POST", "/api/project/close", {}, authorized=True)
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["ok"])
        self.assertIsInstance(json.loads(body)["catalogGeneration"], int)

        status, _headers, body = self.request("POST", "/api/projects", {"name": "Second"}, authorized=True)
        self.assertEqual(status, 200)
        status, _headers, body = self.request("GET", f"/api/project/source-check?path={self.source_dir}")
        self.assertEqual(status, 200)
        self.assertEqual([project["id"] for project in json.loads(body)["projects"]], [first_id])

        status, _headers, body = self.request("POST", "/api/project/open", {"projectId": first_id}, authorized=True)
        opened = json.loads(body)
        self.assertEqual(status, 200)
        self.assertFalse(opened["needsSource"])
        self.assertEqual([image["id"] for image in opened["images"]], [image_id])
        status, _headers, body = self.request("POST", "/api/project/complete", {}, authorized=True)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["project"]["status"], "completed")
        status, _headers, body = self.request("POST", "/api/project/open", {"projectId": first_id}, authorized=True)
        self.assertEqual(status, 200)
        status, _headers, body = self.request("GET", "/api/images")
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["readOnly"])
        status, _headers, body = self.request("POST", "/api/project/resume", {"projectId": first_id}, authorized=True)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["project"]["status"], "working")
        status, _headers, body = self.request("GET", "/i18n/ja.json")
        self.assertEqual(status, 200)
        translations = json.loads(body)
        self.assertEqual(translations["project.resume"], "作業を再開")
        self.assertIn("workspaceRecovery.confirm", translations)

    def test_project_mask_png_zip_and_cleanup(self) -> None:
        Image.new("RGB", (12, 8), "black").save(self.source_dir / "hidden.png")
        project_id, image_id = self.create_and_load()
        image_id = next(image["id"] for image in self.state.list_images() if image["relativePath"] == "source.png")
        hidden_id = next(image["id"] for image in self.state.list_images() if image["relativePath"] == "hidden.png")
        status, _headers, body = self.request("POST", f"/api/workspace/image/{hidden_id}", {"hidden": True}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8"))
        for kind in ("mosaic", "exclude"):
            status, _headers, body = self.request("GET", f"/api/project/mask/{hidden_id}/{kind}")
            self.assertEqual(status, 400)
            self.assertEqual(json.loads(body)["error_code"], "image_hidden")
        for kind in ("mosaic", "exclude"):
            status, headers, body = self.request("GET", f"/api/project/mask/{image_id}/{kind}")
            self.assertEqual(status, 200)
            self.assertEqual(headers["Content-Type"], "image/png")
            self.assertIn(f"source.png.{kind}.png", headers["Content-Disposition"])
            with Image.open(io.BytesIO(body)) as mask:
                self.assertEqual(mask.mode, "L")
                self.assertEqual(mask.size, (12, 8))
                self.assertEqual(mask.getextrema(), (0, 0))

        native_temp = tempfile.NamedTemporaryFile
        archive_paths: list[Path] = []

        def archive_file(*args, **kwargs):
            self.assertEqual(Path(kwargs["dir"]), self.state.cache_dir)
            output = native_temp(*args, **kwargs)
            archive_paths.append(Path(output.name))
            return output

        with patch.object(http_module.tempfile, "NamedTemporaryFile", side_effect=archive_file):
            for kind in ("mosaic", "exclude"):
                status, headers, body = self.request("GET", f"/api/project/masks/{project_id}/{kind}")
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], "application/zip")
                self.assertEqual(headers["Content-Disposition"], f'attachment; filename="{kind}-masks.zip"')
                with zipfile.ZipFile(io.BytesIO(body)) as archive:
                    names = archive.namelist()
                    self.assertEqual(len(names), 1)
                    self.assertTrue(names[0].endswith(f"/source.png.{kind}.png"))
                    self.assertFalse(any("hidden.png" in name for name in names))
                    with Image.open(io.BytesIO(archive.read(names[0]))) as mask:
                        self.assertEqual(mask.size, (12, 8))
        # The final response byte reaches the client just before the handler's
        # ``finally`` block unlinks the archive.  Wait only for that server
        # cleanup boundary rather than accepting a leaked temporary ZIP.
        self.assertTrue(archive_paths)
        self.assertTrue(all(path.parent == self.state.cache_dir for path in archive_paths))
        for _ in range(50):
            if not list(self.state.cache_dir.glob("mozarie-masks-*.zip")):
                break
            time.sleep(.01)
        self.assertEqual(list(self.state.cache_dir.glob("mozarie-masks-*.zip")), [])

        status, _headers, body = self.request("GET", f"/api/project/mask/{image_id}/invalid")
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "input_invalid")
        status, _headers, body = self.request("GET", f"/api/project/masks/{project_id}/invalid")
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "input_invalid")
        status, _headers, body = self.request("GET", "/api/project/mask/missing/mosaic")
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "image_not_found")

    def test_single_mosaic_mask_export_is_original_size_l_png_with_exclusion_subtracted(self) -> None:
        _project_id, image_id = self.create_and_load()
        cache = self.state.cache_dir / image_id
        cache.mkdir(parents=True, exist_ok=True)
        apply = np.zeros((8, 12), dtype=np.uint8); apply[1:7, 2:10] = 255
        exclude = np.zeros((8, 12), dtype=np.uint8); exclude[3:5, 5:7] = 255
        apply_path, exclude_path = cache / "apply.png", cache / "exclude.png"
        Image.fromarray(apply).save(apply_path); Image.fromarray(exclude).save(exclude_path)
        self.state.candidates[image_id] = [
            Candidate("apply", "penis", .9, apply_path),
            Candidate("exclude", "hand", None, exclude_path, source="hand_exclusion", role=CandidateRole.EXCLUDE),
        ]
        with self.state.image_io_lock(image_id):
            with self.state.lock:
                self.state._commit_candidate_snapshot(image_id, self.state.candidates[image_id], replace=True)

        status, headers, body = self.request("GET", f"/api/project/mask/{image_id}/mosaic")
        self.assertEqual(status, 200, body.decode("utf-8") if status != 200 else "")
        self.assertEqual(headers["Content-Type"], "image/png")
        with Image.open(io.BytesIO(body)) as exported:
            self.assertEqual((exported.format, exported.mode, exported.size), ("PNG", "L", (12, 8)))
            actual = np.asarray(exported)
        expected = apply.copy(); expected[exclude > 0] = 0
        self.assertTrue(np.array_equal(actual, expected), "single mosaic export subtracts the exclusion mask pixel-for-pixel")

    def test_mask_download_encodes_unicode_filename_and_keeps_connection_reusable(self) -> None:
        names = ("source.png", "日本語.png", "space % name.png", "🎨.png")
        for name in names[1:]:
            with Image.new("RGB", (12, 8), "white") as image:
                image.save(self.source_dir / name)
        project_id, _image_id = self.create_and_load()
        images = self.state.list_images()
        before_project = self.state.workspace_store.project(project_id)
        image_ids = {image["relativePath"]: image["id"] for image in images}
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            for name in names:
                for kind in ("mosaic", "exclude"):
                    with self.subTest(name=name, kind=kind):
                        connection.request("GET", f"/api/project/mask/{image_ids[name]}/{kind}")
                        socket = connection.sock
                        response = connection.getresponse()
                        body = response.read()
                        self.assertEqual(response.status, 200)
                        self.assertEqual(response.getheader("Content-Type"), "image/png")
                        disposition = response.getheader("Content-Disposition")
                        fallback, encoded = disposition.split("; filename*=UTF-8''", 1)
                        self.assertEqual(fallback, f'attachment; filename="{kind}-mask.png"')
                        self.assertTrue(disposition.isascii())
                        self.assertNotIn(" ", encoded)
                        self.assertEqual(unquote(encoded), f"{name}.{kind}.png")
                        with Image.open(io.BytesIO(body)) as mask:
                            self.assertEqual((mask.format, mask.mode, mask.size), ("PNG", "L", (12, 8)))
                            self.assertEqual(mask.getextrema(), (0, 0))
                        connection.request("GET", "/api/images")
                        reused = connection.getresponse()
                        self.assertEqual(reused.status, 200)
                        self.assertEqual(json.loads(reused.read())["images"], images)
                        self.assertIs(connection.sock, socket, "the next response uses the same HTTP connection")
            self.assertEqual(self.state.workspace_store.project(project_id), before_project)
        finally:
            connection.close()

    def test_project_mask_zip_keeps_same_named_images_from_distinct_sources_identifiable(self) -> None:
        first = self.root / "first-source"
        second = self.root / "second-source"
        first.mkdir(); second.mkdir()
        Image.new("RGB", (12, 8), "red").save(first / "same.png")
        Image.new("RGB", (12, 8), "blue").save(second / "same.png")
        project = self.state.create_project("same-name masks")
        first_id = self.state.set_root(str(first))[0]["id"]
        self.state.set_root(str(second))
        self.assertEqual(self.state.catalog_id, project["id"])
        self.state.open_project(project["id"])
        ids = {self.state.image_for_id(item["id"]).path.parent.name: item["id"] for item in self.state.list_images()}
        self.assertEqual(set(ids), {"first-source", "second-source"})
        for source_name, pixel in (("first-source", (1, 1)), ("second-source", (9, 5))):
            image_id = ids[source_name]
            mask_path = self.state.cache_dir / image_id / "same-mask.png"
            mask_path.parent.mkdir(parents=True, exist_ok=True)
            mask = Image.new("L", (12, 8), 0); mask.putpixel(pixel, 255); mask.save(mask_path)
            with self.state.image_io_lock(image_id):
                with self.state.lock:
                    self.state._commit_candidate_snapshot(image_id, [Candidate("same-mask", "penis", .9, mask_path)], replace=True)

        status, _headers, body = self.request("GET", f"/api/project/masks/{project['id']}/mosaic")
        self.assertEqual(status, 200)
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            names = archive.namelist()
            self.assertEqual(len(names), 2)
            self.assertEqual(len(set(names)), 2)
            self.assertTrue(all(name.endswith("/same.png.mosaic.png") for name in names))
            self.assertTrue(any(name.startswith("first-source-") for name in names))
            self.assertTrue(any(name.startswith("second-source-") for name in names))
            boxes = {}
            for name in names:
                with Image.open(io.BytesIO(archive.read(name))) as mask:
                    boxes[name.split("-", 1)[0]] = mask.convert("L").getbbox()
            self.assertEqual(boxes, {"first": (1, 1, 2, 2), "second": (9, 5, 10, 6)})

    def test_project_switch_restores_only_its_durable_candidate_manual_history_and_flags(self) -> None:
        project_a, image_a = self.create_and_load("A")
        mask_path = self.state.cache_dir / image_a / "candidate.png"
        mask_path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("L", (12, 8), 255).save(mask_path)
        self.state.candidates[image_a] = [Candidate("a-candidate", "penis", 0.9, mask_path)]
        with self.state.image_io_lock(image_a):
            with self.state.lock:
                self.state._commit_candidate_snapshot(image_a, self.state.candidates[image_a], replace=True)
        raw_mask = io.BytesIO(); Image.new("L", (12, 8), 255).save(raw_mask, format="PNG")
        self.state.save_manual_workspace(image_a, {
            "add": "data:image/png;base64," + base64.b64encode(raw_mask.getvalue()).decode("ascii"),
            "exclusion": "", "exclusionErase": "", "removedCandidateIds": [],
            "candidateRevision": self.state._candidate_revision(image_a), "hasEffectiveMask": True,
        })
        status, _headers, body = self.request("POST", f"/api/workspace/image/{image_a}", {"hidden": True, "reviewed": True}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8"))

        source_b = self.root / "images-b"; source_b.mkdir()
        Image.new("RGB", (12, 8), "blue").save(source_b / "b.png")
        status, _headers, body = self.request("POST", "/api/projects", {"name": "B"}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8")); project_b = json.loads(body)["project"]["id"]
        status, _headers, body = self.request("POST", "/api/folder", {"path": str(source_b)}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8")); image_b = json.loads(body)["images"][0]["id"]
        self.assertNotEqual(image_a, image_b)
        status, _headers, body = self.request("GET", f"/api/candidates/{image_b}")
        self.assertEqual(status, 200); self.assertEqual(json.loads(body)["candidates"], [])
        status, _headers, body = self.request("GET", f"/api/workspace/manual/{image_b}")
        self.assertEqual(status, 200); self.assertIsNone(json.loads(body)["draft"])
        status, _headers, body = self.request("GET", f"/api/project/history/{image_b}")
        self.assertEqual(status, 200); self.assertEqual(json.loads(body), {"canUndo": False, "canRedo": False})

        status, _headers, body = self.request("POST", "/api/project/open", {"projectId": project_a}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8")); self.assertEqual([image["id"] for image in json.loads(body)["images"]], [image_a])
        status, _headers, body = self.request("GET", f"/api/candidates/{image_a}")
        self.assertEqual(status, 200); self.assertEqual([candidate["id"] for candidate in json.loads(body)["candidates"]], ["a-candidate"])
        status, _headers, body = self.request("GET", f"/api/workspace/manual/{image_a}")
        self.assertEqual(status, 200); self.assertTrue(json.loads(body)["draft"]["add"].startswith("data:image/png;base64,"))
        status, _headers, body = self.request("GET", f"/api/project/history/{image_a}")
        self.assertEqual(status, 200); self.assertTrue(json.loads(body)["canUndo"])
        status, _headers, body = self.request("GET", "/api/images")
        self.assertEqual(status, 200); self.assertEqual([(image["id"], image["hidden"], image["reviewed"]) for image in json.loads(body)["images"]], [(image_a, True, True)])
        self.assertNotEqual(project_a, project_b)

    def test_hidden_history_undo_redo_restores_processing_eligibility(self) -> None:
        _project_id, image_id = self.create_and_load()
        status, _headers, body = self.request("POST", f"/api/workspace/image/{image_id}", {"hidden": True}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8"))
        status, _headers, body = self.request("GET", "/api/images")
        self.assertEqual(status, 200); self.assertTrue(json.loads(body)["images"][0]["hidden"])
        status, _headers, body = self.request("POST", f"/api/workspace/manual/{image_id}/begin", {"sessionId": "00000000-0000-4000-8000-000000000301", "dirtyLayers": ["add"]}, authorized=True)
        self.assertEqual(status, 400); self.assertEqual(json.loads(body)["error_code"], "image_hidden")
        status, _headers, body = self.request("POST", f"/api/project/history/{image_id}/undo", {}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8")); self.assertEqual(json.loads(body)["changedImageIds"], [image_id])
        status, _headers, body = self.request("GET", "/api/images")
        self.assertEqual(status, 200); self.assertFalse(json.loads(body)["images"][0]["hidden"])
        session_id = "00000000-0000-4000-8000-000000000302"
        status, _headers, body = self.request("POST", f"/api/workspace/manual/{image_id}/begin", {"sessionId": session_id, "dirtyLayers": ["add"]}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8"))
        status, _headers, body = self.request("POST", f"/api/workspace/manual/{image_id}/cancel", {"sessionId": session_id}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8"))
        status, _headers, body = self.request("POST", f"/api/project/history/{image_id}/redo", {}, authorized=True)
        self.assertEqual(status, 200, body.decode("utf-8")); self.assertEqual(json.loads(body)["changedImageIds"], [image_id])
        status, _headers, body = self.request("GET", "/api/images")
        self.assertEqual(status, 200); self.assertTrue(json.loads(body)["images"][0]["hidden"])
        status, _headers, body = self.request("POST", f"/api/workspace/manual/{image_id}/begin", {"sessionId": "00000000-0000-4000-8000-000000000303", "dirtyLayers": ["add"]}, authorized=True)
        self.assertEqual(status, 400); self.assertEqual(json.loads(body)["error_code"], "image_hidden")

    def test_startup_removes_a_stale_mask_zip_from_a_process_cache(self) -> None:
        stale_cache = self.root / "process-stale"
        stale_cache.mkdir()
        stale_zip = stale_cache / "mozarie-masks-stale.zip"; stale_zip.write_bytes(b"stale")
        old = time.time() - 61
        __import__("os").utime(stale_cache, (old, old))
        with patch.object(state_module, "CACHE_BASE_DIR", self.root):
            StudioState._cleanup_stale_process_caches()
        self.assertFalse(stale_cache.exists())

    def test_project_history_mismatch_and_malformed_routes(self) -> None:
        project_id, image_id = self.create_and_load()
        status, _headers, body = self.request("POST", f"/api/workspace/image/{image_id}", {"hidden": True}, authorized=True)
        self.assertEqual(status, 200)
        status, _headers, body = self.request("GET", f"/api/project/history/{image_id}")
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["canUndo"])
        status, _headers, body = self.request("POST", f"/api/project/history/{image_id}/undo", {}, authorized=True)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["changedImageIds"], [image_id])
        status, _headers, body = self.request("POST", f"/api/project/history/{image_id}/redo", {}, authorized=True)
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["canUndo"])
        status, _headers, body = self.request("POST", f"/api/project/history/{image_id}/bad", {}, authorized=True)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "input_invalid")
        status, _headers, body = self.request("POST", "/api/project/mismatches", {"imageIds": "bad"}, authorized=True)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "input_invalid")
        status, _headers, body = self.request("POST", "/api/project/open", {"projectId": "missing"}, authorized=True)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "project_not_found")
        status, _headers, body = self.request("POST", "/api/project/source-check", {"path": "missing"}, authorized=True)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error_code"], "folder_not_found")

        # A changed source is reported first.  Confirming without clearMasks
        # accepts same-size metadata and keeps the project masks/history.
        Image.new("RGB", (12, 8), "black").save(self.source_dir / "source.png")
        status, _headers, body = self.request("POST", "/api/project/close", {}, authorized=True)
        self.assertEqual(status, 200)
        status, _headers, body = self.request("POST", "/api/project/open", {"projectId": project_id}, authorized=True)
        self.assertEqual(status, 200)
        status, _headers, body = self.request("GET", "/api/project/mismatches")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["images"][0]["id"], image_id)
        status, _headers, body = self.request("POST", "/api/project/mismatches", {"imageIds": [image_id], "clearMasks": False}, authorized=True)
        self.assertEqual(status, 200)
        self.assertFalse(json.loads(body)["images"][0]["sourceMismatch"])

    def test_workspace_recovery_page_api_and_recreate_route(self) -> None:
        request = MosaicHandler.__new__(MosaicHandler)
        request.headers = {"Host": "127.0.0.1:9876"}
        request.rfile = io.BytesIO()
        request.wfile = io.BytesIO()
        request.close_connection = False
        request.server = SimpleNamespace(server_port=9876)
        request.path = "/api/workspace/recovery"
        request._json = Mock()
        with patch.object(http_module, "STATE", None):
            request.do_GET()
        request._json.assert_called_once_with({"required": True, "errorCode": "workspace_recreate_required"})

        request = MosaicHandler.__new__(MosaicHandler)
        request.headers = {"Host": "127.0.0.1:9876"}
        request.rfile = io.BytesIO()
        request.wfile = io.BytesIO()
        request.close_connection = False
        request.server = SimpleNamespace(server_port=9876)
        request.path = "/"
        request._binary = Mock()
        with patch.object(http_module, "STATE", None):
            request.do_GET()
        page = request._binary.call_args.args[0].decode("utf-8")
        self.assertIn('data-key="workspaceRecovery.title"', page)
        self.assertIn("/api/workspace/recreate", page)
        self.assertIn("/i18n/", page)

        request = MosaicHandler.__new__(MosaicHandler)
        request.headers = {"Host": "127.0.0.1:9876", "Origin": "http://127.0.0.1:9876", "Content-Type": "application/json", "Content-Length": "2"}
        request.rfile = io.BytesIO(b"{}")
        request.wfile = io.BytesIO()
        request.close_connection = False
        request.server = SimpleNamespace(server_port=9876)
        request.path = "/api/workspace/recreate"
        request._json = Mock()
        recreated = Mock()
        with patch.object(http_module, "STATE", None), patch.object(state_module, "recreate_workspace", return_value=recreated):
            request.do_POST()
        request._json.assert_called_once_with({"ok": True})

        # Recovery is intentionally narrower than normal mutations: it has no
        # session token, but still requires the local origin and JSON request.
        for headers in (
            {"Host": "127.0.0.1:9876", "Origin": "http://other", "Content-Type": "application/json", "Content-Length": "2"},
            {"Host": "127.0.0.1:9876", "Origin": "http://127.0.0.1:9876", "Content-Type": "text/plain", "Content-Length": "2"},
        ):
            request = MosaicHandler.__new__(MosaicHandler)
            request.headers = headers
            request.rfile = io.BytesIO(b"{}")
            request.wfile = io.BytesIO()
            request.close_connection = False
            request.server = SimpleNamespace(server_port=9876)
            request.path = "/api/workspace/recreate"
            request._client_error = Mock()
            with patch.object(http_module, "STATE", None):
                request.do_POST()
            self.assertEqual(request._client_error.call_args.args[0].error_code, "session_expired")

        request = MosaicHandler.__new__(MosaicHandler)
        request.headers = {"Host": "127.0.0.1:9876"}
        request.rfile = io.BytesIO()
        request.wfile = io.BytesIO()
        request.close_connection = False
        request.server = SimpleNamespace(server_port=9876)
        request.path = "/api/projects"
        request._client_error = Mock()
        with patch.object(http_module, "STATE", None):
            request.do_POST()
        self.assertEqual(request._client_error.call_args.args[0].error_code, "workspace_recreate_required")

    def test_live_unavailable_workspace_routes_are_strict_and_recover_once(self) -> None:
        """A missing workspace must not leak the regular app or its static aliases."""
        previous = http_module.STATE
        http_module.STATE = None
        try:
            for path in ("/", "/index.html"):
                status, headers, body = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], "text/html; charset=utf-8")
                self.assertIn(b"fetch(`/i18n/${lang}.json`", body)
                self.assertIn(b"button.disabled = true", body)
                self.assertIn(b"if (response.ok)", body)

            for path in ("/i18n/ja.json", "/i18n/en.json"):
                status, headers, body = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
                self.assertIn("workspaceRecovery.title", json.loads(body))

            for path in ("/index", "/favicon.ico", "/i18n/ja", "/i18n/ja.json/extra"):
                status, _headers, body = self.request("GET", path)
                self.assertEqual(status, 404)
                self.assertEqual(json.loads(body)["error_code"], "api_not_found")

            for method, path in (("GET", "/api"), ("GET", "/api/images"), ("POST", "/api/images"), ("DELETE", "/api/images")):
                status, _headers, body = self.request(method, path, {} if method == "POST" else None)
                self.assertEqual(status, 409)
                self.assertEqual(json.loads(body)["error_code"], "workspace_recreate_required")

            for method in ("POST", "DELETE"):
                status, _headers, body = self.request(method, "/not-api", {} if method == "POST" else None)
                self.assertEqual(status, 404)
                self.assertEqual(json.loads(body)["error_code"], "api_not_found")

            with patch.object(state_module, "recreate_workspace", return_value=self.state) as recreate:
                status, _headers, body = self.request("POST", "/api/workspace/recreate", {}, authorized=True)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {"ok": True})
            recreate.assert_called_once_with()
            self.assertIs(http_module.STATE, self.state)

            # This forces the outer recovery boundary while STATE is still
            # absent.  It must return one structured 500, not throw again when
            # checking the normal GPU-recovery hook.
            http_module.STATE = None
            with patch.object(MosaicHandler, "_send_workspace_recovery_page", side_effect=RuntimeError("render failed")):
                status, _headers, body = self.request("GET", "/")
            self.assertEqual(status, 500)
            self.assertEqual(json.loads(body)["error_code"], "internal_error")
        finally:
            http_module.STATE = previous

    def test_project_adjacent_batch_and_stream_error_paths(self) -> None:
        # Project batch edits are routed through the shared candidates API;
        # exercise the many-image form so its response stays plural.
        request = MosaicHandler.__new__(MosaicHandler)
        request.path = "/api/candidates/batch"
        request.headers = {
            "X-Mozarie-Expected-Project-Id": "",
            "X-Mozarie-Expected-Catalog-Generation": "0",
        }
        request._require_json_request = Mock()
        request._read_json_body = Mock(return_value={"imageIds": ["one", "two"], "enabled": False})
        request._json = Mock()
        state = Mock()
        state.assert_catalog_expectation = Mock()
        state.catalog_request.return_value = contextlib.nullcontext()
        state.batch_update_candidates_many.return_value = {"one": 2, "two": 3}
        with patch.object(http_module, "STATE", state):
            request.do_POST()
        state.batch_update_candidates_many.assert_called_once_with(["one", "two"], {"imageIds": ["one", "two"], "enabled": False})
        request._json.assert_called_once_with({"ok": True, "candidateRevisions": {"one": 2, "two": 3}})

        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "archive.zip"
            archive.write_bytes(b"archive")
            request = MosaicHandler.__new__(MosaicHandler)
            request.close_connection = False
            request.send_response = Mock(side_effect=BrokenPipeError)
            request.send_header = Mock()
            request.end_headers = Mock()
            request.wfile = io.BytesIO()
            request._stream_path(archive, "application/zip", {})
        self.assertTrue(request.close_connection)


if __name__ == "__main__":
    unittest.main()
