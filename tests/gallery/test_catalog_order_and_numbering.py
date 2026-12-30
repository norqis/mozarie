from types import SimpleNamespace
from pathlib import Path
import os
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import uuid

from PIL import Image
from PIL.PngImagePlugin import PngInfo

from mozarie.core import ClientError
from mozarie.numbering import numbered_filenames
from tests import test_settings_import_regressions as import_fixture


class NumberedFilenameTests(unittest.TestCase):
    def test_all_supported_digit_boundaries(self):
        for digits in range(2, 6):
            limit = 10 ** digits
            records = [SimpleNamespace(image_id=str(i), relative_path="original.png", edited_filename=None) for i in range(limit - 1)]
            names = numbered_filenames(records, {"digits": digits, "placement": "only"})
            self.assertEqual(names["0"], f"{1:0{digits}d}.png")
            self.assertEqual(names[str(limit - 2)], f"{limit - 1}.png")
            with self.assertRaises(ClientError) as error:
                numbered_filenames(records + [records[0]], {"digits": digits, "placement": "only"})
            if digits < 5:
                self.assertEqual(error.exception.params["required"], digits + 1)
            self.assertEqual(error.exception.error_code, "numbering_limit" if digits == 5 else "numbering_overflow")

    def test_directory_numbering_limits_use_largest_windows_parent(self):
        records = [SimpleNamespace(image_id=str(i), relative_path=f"{parent}/a.png", edited_filename=None)
                   for i, parent in enumerate(["Sub", "Other", "SUB", "other"] * 49)]
        settings = {"digits": 2, "placement": "only", "perDirectory": True}
        names = numbered_filenames(records, settings, copy_to_default=True)
        self.assertEqual(list(names.values())[-4:], ["97.png", "97.png", "98.png", "98.png"])
        for preserve, expected in [(True, 100), (False, 200)]:
            with self.assertRaises(ClientError) as error:
                numbered_filenames(records + records[:4], settings, copy_to_default=True, preserve=preserve)
            self.assertEqual(error.exception.error_code, "numbering_overflow")
            self.assertEqual(error.exception.params, {"count": expected, "digits": 2, "required": 3})

    def test_directory_numbering_uses_browser_handles_and_native_paths_only_for_overwrite(self):
        records = [SimpleNamespace(image_id=str(i), relative_path="same/image.png", edited_filename=None,
                                   path=Path(parent) / "image.png", source_kind="session" if i < 3 else "filesystem")
                   for i, parent in enumerate(["tmp1", "tmp2", "tmp3", "Alpha", "Beta", "ALPHA"])]
        groups = {"0": 0, "1": 1, "2": 0, "3": 0, "4": 0, "5": 0}
        settings = {"digits": 2, "placement": "suffix", "perDirectory": True, "directoryGroups": groups}
        names = numbered_filenames(records, settings, "jpg")
        self.assertEqual(list(names.values()), [f"image_{n:02}.jpg" for n in [1, 1, 2, 1, 1, 2]])
        copies = numbered_filenames(records, settings, "jpg", copy_to_default=True)
        self.assertEqual(list(copies.values()), [f"image_{n:02}.jpg" for n in range(1, 7)])
        for invalid in [{"directoryGroups": {}}, {"directoryGroups": {"0": "path"}}, {"perDirectory": "true"}]:
            with self.assertRaises(ClientError) as error:
                numbered_filenames(records, {**settings, **invalid})
            self.assertEqual(error.exception.error_code, "input_invalid")

    def test_directory_numbering_matches_browser_and_native_parents_before_overwrite(self):
        with tempfile.TemporaryDirectory() as root:
            left, right = [Path(root) / side / "album" for side in ("left", "right")]
            marker = str(uuid.uuid4())
            for parent in (left, right):
                parent.mkdir(parents=True)
            (left / f".mozarie-{marker}").mkdir()
            other = right / f".mozarie-{marker}"
            other.touch()
            records = [SimpleNamespace(image_id=str(i), relative_path=f"album/{i}.png", edited_filename=None,
                                       path=(parent or Path(root)) / f"{i}.png",
                                       source_kind="filesystem" if parent else "session")
                       for i, parent in enumerate([None, right, left, None, None])]
            settings = {"digits": 2, "placement": "only", "perDirectory": True,
                        "directoryGroups": {"0": 0, "3": 1, "4": 0}}
            probe = {"name": "album", "id": marker}
            for extra in [
                {"directoryParents": {"0": left.as_posix().upper(), "1": str(Path(root) / "album")}},
                {"directoryProbes": {"0": probe}},
                {"directoryProbes": {"0": probe, "1": {"name": "album", "id": str(uuid.uuid4())}}},
            ]:
                with self.subTest(extra=extra):
                    names = numbered_filenames(records, {**settings, **extra})
                    self.assertEqual(list(names.values()), ["01.png", "01.png", "02.png", "01.png", "03.png"])
            other.unlink()
            other.mkdir()
            with self.assertRaises(ClientError) as error:
                numbered_filenames(records, {**settings, "directoryProbes": {"0": probe}})
            self.assertEqual(error.exception.error_code, "output_name_conflict")

    def test_mixed_numbering_rejects_duplicate_original_even_when_renamed(self):
        parent = Path.cwd()
        records = [SimpleNamespace(image_id="a", relative_path="album/original.png", edited_filename="edited.png",
                                   source_kind="session"),
                   SimpleNamespace(image_id="b", relative_path="original.png", edited_filename=None,
                                   source_kind="filesystem", path=parent / "original.png")]
        for separate in (True, False):
            settings = {"digits": 2, "placement": "prefix", "perDirectory": separate,
                        "directoryGroups": {"a": 0}, "directoryParents": {"0": str(parent)}}
            with self.assertRaises(ClientError) as error:
                numbered_filenames(records, settings)
            self.assertEqual(error.exception.error_code, "output_name_conflict")
            self.assertEqual(list(numbered_filenames(records, settings, copy_to_default=True).values()),
                             ["01_edited.png", "01_original.png" if separate else "02_original.png"])

    def test_positions_use_edited_basename_and_requested_format(self):
        records = [SimpleNamespace(image_id="b", relative_path="folder/original.png", edited_filename="edited.png"),
                   SimpleNamespace(image_id="a", relative_path="other/original.webp", edited_filename=None)]
        for placement, expected in [("only", ["01.jpg", "02.jpg"]), ("prefix", ["01_edited.jpg", "02_original.jpg"]),
                                    ("suffix", ["edited_01.jpg", "original_02.jpg"])]:
            self.assertEqual(list(numbered_filenames(records, {"digits": 2, "placement": placement}, "jpg").values()), expected)
        for invalid in [{"digits": 1, "placement": "only"}, {"digits": 6, "placement": "only"},
                        {"digits": True, "placement": "only"}, {"digits": 2, "placement": "other"}]:
            with self.assertRaises(ClientError):
                numbered_filenames(records, invalid)


class CatalogOrderAndSaveTests(unittest.TestCase):
    def setUp(self):
        self.fixture = import_fixture.SettingsImportRegressionTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.state = self.fixture.state
        for index, color in enumerate(["red", "green", "blue"]):
            with Image.new("RGB", (8, 8), color) as image:
                metadata = PngInfo(); metadata.add_text("prompt", f"fixture {index}")
                image.save(self.fixture.source / f"{index}.png", pnginfo=metadata)
        self.state.set_root(str(self.fixture.source))
        self.fixture.output.mkdir()

    def test_native_additions_append_and_added_sort_survives_reopen_and_removal(self):
        self.state.name_current_project("Append native folders")
        project_id = self.state.catalog_id
        first = list(self.state.order)
        earlier = self.fixture.root / "a-folder"
        earlier.mkdir()
        for name in ("!b.png", "!a.png"):
            with Image.new("RGB", (4, 4), "red") as image:
                image.save(earlier / name)
        images = self.state.set_root(str(earlier))
        self.assertEqual([item["id"] for item in images[:-2]], first)
        self.assertEqual([item["relativePath"] for item in images[-2:]], ["!a.png", "!b.png"])
        added = [item["id"] for item in images]
        manual = list(reversed(added))
        self.state.reorder_catalog(manual)
        self.state.close_project()
        self.state.open_project(project_id)
        self.assertEqual(self.state.order, manual)
        with Image.new("RGB", (4, 4), "blue") as image:
            image.save(self.fixture.source / "!0.png")
        refreshed = self.state.set_root(str(self.fixture.source))
        self.assertEqual([item["id"] for item in refreshed[:-1]], manual)
        self.assertEqual(refreshed[-1]["relativePath"], "!0.png")
        added.append(refreshed[-1]["id"])
        removed = added.pop(1)
        self.state.remove_images_from_catalog([removed])
        self.state.close_project()
        self.state.open_project(project_id)
        self.assertEqual(self.state.order, [item for item in manual if item != removed] + [added[-1]])
        status, response = self.fixture.request("/api/catalog/reorder", {"sortBy": "added"})
        self.assertEqual(status, 200, response)
        self.assertEqual([item["id"] for item in response["images"]], added)
        self.state.close_project()
        self.state.open_project(project_id)
        self.assertEqual(self.state.order, added)

    def test_uploaded_files_append_and_restore_added_order_for_numbering(self):
        added = list(self.state.order)
        for filename in ("z-last.png", "!first.png"):
            staged = self.fixture.root / filename
            with Image.new("RGB", (8, 8), "blue") as image:
                image.save(staged)
            images, imported = self.state.import_image_file_for_api(
                staged, name=filename, relative_path=filename, client_key=str(uuid.uuid4()), intent="add")
            added.append(imported[0]["imageId"])
            self.assertEqual([item["id"] for item in images], added)
        self.state.reorder_catalog(list(reversed(added)))
        status, response = self.fixture.request("/api/catalog/reorder", {"sortBy": "added"})
        self.assertEqual(status, 200, response)
        ordered = [item["id"] for item in response["images"]]
        self.assertEqual(ordered, added)
        status, plan = self.fixture.request("/api/save/prepare", {
            "imageIds": ordered, "divisor": 100, "suffix": "", "copyToDefault": True,
            "numbering": {"digits": 2, "placement": "only"}})
        self.assertEqual(status, 200, plan)
        self.assertEqual([(entry["imageId"], entry["outputFilename"]) for entry in plan["entries"]],
                         [(image_id, f"{index:02}.png") for index, image_id in enumerate(added, 1)])

    def test_reorder_persists_across_project_reopen_and_rejects_stale_membership(self):
        before = list(self.state.order)
        desired = list(reversed(before))
        generation = self.state.catalog_generation
        status, response = self.fixture.request("/api/catalog/reorder", {"imageIds": desired})
        self.assertEqual(status, 200, response)
        self.assertEqual([image["id"] for image in response["images"]], desired)
        self.assertEqual(response["catalogGeneration"], generation + 1)
        self.state.name_current_project("Ordered project")
        project_id = self.state.catalog_id
        self.state.close_project()
        self.state.open_project(project_id)
        self.assertEqual(self.state.order, desired)
        status, response = self.fixture.request("/api/catalog/reorder", {"imageIds": before, "expectedCatalogGeneration": generation})
        self.assertEqual((status, response["error_code"]), (409, "stale_catalog"))
        status, _ = self.fixture.request("/api/catalog/reorder", {"imageIds": desired[:-1]})
        self.assertEqual(status, 409)
        self.assertEqual(self.state.order, desired)
        with patch.object(self.state.workspace_store, "set_catalog_order", side_effect=sqlite3.OperationalError("test disk failure")):
            status, _ = self.fixture.request("/api/catalog/reorder", {"imageIds": before})
        self.assertEqual(status, 500)
        self.assertEqual(self.state.order, desired)
        self.assertEqual(self.state.workspace_store.catalog_order(project_id), desired)

    def test_numbered_copy_and_overwrite_keep_source_bytes_and_commit_output_names(self):
        ids = list(reversed(self.state.order))
        self.state.reorder_catalog(ids)
        originals = {image_id: self.state.images[image_id].path.read_bytes() for image_id in ids}
        for copy, placement in [(True, "only"), (True, "prefix"), (True, "suffix"), (False, "only")]:
            entries = self.state.prepare_browser_save(ids, 100, "", False, copy_to_default=copy,
                numbering={"digits": 2, "placement": placement})
            for entry in entries:
                image_id = entry["imageId"]
                token = str(uuid.uuid4())
                kwargs = dict(copy_to_default=copy, suffix="", output_format="original", keep_metadata=True,
                              output_filename=entry["outputFilename"])
                self.state.reserve_browser_save(image_id, entry["candidateRevision"], token, **kwargs)
                rendered = self.state.render_browser_save(image_id, entry["candidateRevision"], 100, None,
                    client_save_token=token, stream_image=False, **kwargs)
                self.assertEqual(rendered.no_effect, copy)
                self.state.commit_browser_save(image_id, entry["candidateRevision"], token, "keep" if copy else "overwrite")
                destination = self.fixture.output / entry["outputFilename"] if copy else self.fixture.source / entry["outputFilename"]
                self.assertEqual(destination.read_bytes(), originals[image_id])
                self.assertIsNone(self.state.images[image_id].edited_filename)
            self.assertEqual(self.state.order, ids)
        self.assertEqual([self.state.images[image_id].relative_path for image_id in ids], ["01.png", "02.png", "03.png", "04.png"])

    def test_directory_numbering_prepares_and_writes_in_selected_order(self):
        nested = self.fixture.source / "nested"
        nested.mkdir()
        for name, color in [("left.png", "yellow"), ("right.png", "purple")]:
            with Image.new("RGB", (4, 4), color) as image:
                image.save(nested / name)
        self.state.set_root(str(self.fixture.source))
        by_name = {record.path.name: record for record in self.state.images.values()}
        records = [by_name[name] for name in ["right.png", "2.png", "left.png", "1.png"]]
        ids = [record.image_id for record in records]
        originals = [record.path.read_bytes() for record in records]
        for copy, preserve in [(True, True), (True, False), (False, False)]:
            self.state.update_settings({"saving": {"preserve_directory_structure": preserve}})
            suffix = "_copy" if copy and preserve else ""
            status, response = self.fixture.request("/api/save/prepare", {
                "imageIds": ids, "divisor": 100, "suffix": suffix, "copyToDefault": copy,
                "numbering": {"digits": 2, "placement": "prefix", "perDirectory": True}})
            self.assertEqual(status, 200, response)
            entries = response["entries"]
            sequence = [1, 2, 3, 4] if copy and not preserve else [1, 1, 2, 2]
            self.assertEqual([entry["imageId"] for entry in entries], ids)
            for entry, record, content, index in zip(entries, records, originals, sequence):
                filename = f"{index:02}_{record.path.stem}{suffix}.png"
                self.assertEqual(entry["outputFilename"], filename)
                folder = self.fixture.output if copy else record.path.parent
                if copy and preserve:
                    folder /= Path(record.relative_path).parent
                options = dict(copy_to_default=copy, suffix=suffix, output_filename=filename,
                               output_format="original", keep_metadata=True)
                token = str(uuid.uuid4())
                self.state.reserve_browser_save(record.image_id, entry["candidateRevision"], token, **options)
                self.state.render_browser_save(record.image_id, entry["candidateRevision"], 100, None,
                                               client_save_token=token, stream_image=False, **options)
                self.state.commit_browser_save(record.image_id, entry["candidateRevision"], token, "keep" if copy else "overwrite")
                self.assertEqual((folder / filename).read_bytes(), content)

    def test_legacy_shared_browser_source_rejects_collisions_before_writes_and_allows_swaps(self):
        ids = []
        for name in ["01.png", "02.png", "other.png"]:
            staged = self.fixture.root / name
            with Image.new("RGB", (4, 4), "green") as image:
                image.save(staged)
            _, imported = self.state.import_image_file_for_api(
                staged, name=name, relative_path=name, client_key=name, source_identity="legacy", intent="add")
            ids.append(imported[0]["imageId"])
        originals = {image_id: self.state.images[image_id].path.read_bytes() for image_id in ids}

        def prepare(selected, groups):
            return self.fixture.request("/api/save/prepare", {
                "imageIds": selected, "divisor": 100, "suffix": "", "copyToDefault": False,
                "numbering": {"digits": 2, "placement": "only", "perDirectory": True,
                              "directoryGroups": dict(zip(selected, groups))}})

        # Two selected parents both need 01.png, or an unselected record already owns it.
        for selected, groups in [(ids[:2], [0, 1]), (ids[2:], [0])]:
            status, response = prepare(selected, groups)
            self.assertEqual(status, 400, response)
            self.assertEqual(response["error_code"], "browser_numbering_source_conflict")
            self.assertFalse(self.state.browser_save_tokens)
            self.assertEqual({image_id: self.state.images[image_id].path.read_bytes() for image_id in ids}, originals)

        status, response = prepare([ids[1], ids[0]], [0, 0])
        self.assertEqual(status, 200, response)
        self.assertEqual([row["outputFilename"] for row in response["entries"]], ["01.png", "02.png"])
        self.assertTrue(all(row["batchOverwrite"] for row in response["entries"]))

        # Only the selected image is restored. The project still owns the other names.
        stamp = self.state.images[ids[2]].mtime_ns
        self.state.name_current_project("Legacy browser source")
        project_id = self.state.catalog_id
        self.state.close_project()
        self.state.open_project(project_id)
        staged = self.fixture.root / "other.png"
        staged.write_bytes(originals[ids[2]])
        self.state.import_image_file_for_api(
            staged, name="other.png", relative_path="other.png", client_key="restored",
            source_identity="legacy", intent="restore", mtime_ns=stamp)
        self.assertNotIn(ids[0], self.state.images)
        status, response = prepare(ids[2:], [0])
        self.assertEqual(status, 400, response)
        self.assertEqual(response["error_code"], "browser_numbering_source_conflict")
        self.assertFalse(self.state.browser_save_tokens)

    def test_prepare_rejects_destination_conflicts_before_a_save_token_exists(self):
        ids = list(self.state.order)
        destination = self.fixture.source / "01.png"
        destination.write_bytes(b"existing unrelated output")
        with self.assertRaises(ClientError) as error:
            self.state.prepare_browser_save(ids, 100, "", False, numbering={"digits": 2, "placement": "only"})
        self.assertEqual(error.exception.error_code, "output_files_exist")
        self.assertEqual(destination.read_bytes(), b"existing unrelated output")
        self.assertFalse(self.state.browser_save_tokens)
        self.assertEqual(self.state.order, ids)

    def test_numbered_copy_keeps_exact_names_and_rejects_existing_and_racing_outputs(self):
        ids = list(self.state.order)
        self.assertTrue(self.state.settings["saving"]["preserve_directory_structure"])
        destination = self.fixture.output / "01.png"
        destination.write_bytes(b"existing output")
        with self.assertRaises(ClientError) as error:
            self.state.prepare_browser_save(ids, 100, "", False, copy_to_default=True,
                numbering={"digits": 2, "placement": "only"})
        self.assertEqual(error.exception.error_code, "output_files_exist")
        self.assertFalse(self.state.browser_save_tokens)
        destination.unlink()
        image_id = ids[0]
        kwargs = dict(copy_to_default=True, suffix="", output_format="original", keep_metadata=True, output_filename="01.png")
        token = str(uuid.uuid4())
        self.state.reserve_browser_save(image_id, 0, token, **kwargs)
        with self.assertRaises(ClientError):
            self.state.reserve_browser_save(ids[1], 0, str(uuid.uuid4()), **kwargs)
        self.state.render_browser_save(image_id, 0, 100, None, client_save_token=token, **kwargs)
        destination.write_bytes(b"output created during rendering")
        with self.assertRaises(ClientError) as error:
            self.state.commit_browser_save(image_id, 0, token, "keep")
        self.assertEqual(error.exception.error_code, "output_name_conflict")
        self.assertEqual(destination.read_bytes(), b"output created during rendering")
        self.assertEqual(list(self.fixture.output.glob("*.png")), [destination])

    def test_numbered_output_extension_matches_the_selected_format(self):
        image_id = self.state.order[0]
        for output_format, invalid_name in [("original", "01.txt"), ("jpg", "01.png"), ("png", "01.jpg")]:
            kwargs = dict(copy_to_default=True, suffix="", output_format=output_format,
                          keep_metadata=output_format != "jpg")
            with self.assertRaises(ClientError):
                self.state.reserve_browser_save(image_id, 0, str(uuid.uuid4()), output_filename=invalid_name, **kwargs)
            token = str(uuid.uuid4())
            valid_name = "01.jpg" if output_format == "jpg" else "01.png"
            self.state.reserve_browser_save(image_id, 0, token, output_filename=valid_name, **kwargs)
            with self.assertRaises(ClientError):
                self.state.render_browser_save(image_id, 0, 100, None, client_save_token=token,
                    output_filename=invalid_name, **kwargs)
            self.state.cancel_browser_save(image_id, 0, token)
        self.assertFalse(list(self.fixture.output.glob("*.png")))

    def test_removed_images_preserve_remaining_order_and_new_imports_append_in_arrival_order(self):
        ids = list(reversed(self.state.order))
        self.state.reorder_catalog(ids)
        self.state.remove_images_from_catalog([ids[1]])
        remaining = [ids[0], *ids[2:]]
        self.assertEqual(self.state.order, remaining)
        self.state.name_current_project("Ordered imports")
        project_id = self.state.catalog_id
        self.state.close_project()
        self.state.open_project(project_id)
        self.assertEqual(self.state.order, remaining)
        for filename in ["z-last.png", "a-newest.png"]:
            staged = self.fixture.root / filename
            with Image.new("RGB", (8, 8), "red") as image:
                image.save(staged)
            before = set(self.state.order)
            self.state.import_image_file_for_api(staged, name=filename, relative_path=filename,
                client_key=str(uuid.uuid4()), intent="add")
            new_id = (set(self.state.order) - before).pop()
            remaining.append(new_id)
            self.assertEqual(self.state.order, remaining)

    def test_output_name_is_bound_to_reserved_token(self):
        image_id = self.state.order[0]
        token = str(uuid.uuid4())
        self.state.reserve_browser_save(image_id, 0, token, copy_to_default=True, suffix="",
            output_format="original", keep_metadata=True, output_filename="01.png")
        with self.assertRaises(ClientError):
            self.state.reserve_browser_save(image_id, 0, token, copy_to_default=True, suffix="",
                output_format="original", keep_metadata=True, output_filename="02.png")
        with self.assertRaises(ClientError):
            self.state.render_browser_save(image_id, 0, 100, None, copy_to_default=True,
                client_save_token=token, output_filename="02.png")
        self.assertFalse(list(self.fixture.output.glob("*.png")))

    def run_numbering_browser(self, *args):
        result = subprocess.run(
            ["node", str(Path(__file__).with_name("catalog_numbered_save_live_browser.cjs")), self.fixture.origin, *args],
            cwd=Path(__file__).resolve().parents[2], env={**os.environ, "PYTHONUTF8": "1"},
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
        )
        self.assertEqual(result.returncode, 0, f"{result.stdout}\n{result.stderr}")

    def test_browser_overwrite_restarts_numbering_per_actual_parent(self):
        self.run_numbering_browser("browser-directories")

    def check_mixed_overwrite(self, folder, mode):
        originals = [self.state.images[key].path.read_bytes() for key in self.state.order]
        dropped = folder / "new.png"
        with Image.new("RGB", (8, 8), "purple") as image:
            image.save(dropped)
        self.run_numbering_browser(mode, str(dropped))
        for index, data in enumerate(originals, 1):
            self.assertEqual((self.fixture.source / f"{index:02d}.png").read_bytes(), data)

    def test_mixed_directory_numbering_continues_after_file_drop(self):
        self.check_mixed_overwrite(self.fixture.source, "mixed-webview")

    def test_mixed_directory_numbering_cleans_up_browser_probes(self):
        other = self.fixture.root / "other" / self.fixture.source.name
        other.mkdir(parents=True)
        self.check_mixed_overwrite(other, "mixed-browser")

    def test_live_reorder_and_numbering_copy_and_overwrite_use_the_applied_order(self):
        self.state.name_current_project("Numbered browser project")
        project_id = self.state.catalog_id
        before = [(self.state.images[image_id].relative_path, self.state.images[image_id].path.read_bytes())
                  for image_id in self.state.order]
        for image_id in [self.state.order[1], self.state.order[3]]:
            self.state.set_image_flags(image_id, {"reviewed": True})
        self.run_numbering_browser()
        ordered = before[1:] + before[:1]
        for index, (name, data) in enumerate(ordered, 1):
            number = str(index).zfill(2)
            for output in [f"{number}_custom.png", f"{number}_{Path(name).stem}_custom.png", f"{Path(name).stem}_{number}_custom.png"]:
                self.assertEqual((self.fixture.output / output).read_bytes(), data)
            self.assertEqual((self.fixture.source / f"{number}.png").read_bytes(), data)
        expected_names = []
        for index, (name, _data) in enumerate(ordered, 1):
            expected_names.extend([f"{index:02d}_custom.png", f"{index:02d}_{Path(name).stem}_custom.png", f"{Path(name).stem}_{index:02d}_custom.png"])
        for index, (name, data) in enumerate([ordered[0], ordered[2]], 1):
            filename = f"{index:03d}_{Path(name).stem}_custom.png"
            expected_names.append(filename)
            self.assertEqual((self.fixture.output / filename).read_bytes(), data)
        self.assertEqual(sorted(path.name for path in self.fixture.output.glob("*.png")), sorted(expected_names))
        order = list(self.state.order)
        self.state.close_project()
        self.state.open_project(project_id)
        self.assertEqual(self.state.order, order)

    def test_numbered_copy_respects_format_and_metadata_settings(self):
        image_id = self.state.order[0]
        original = self.state.images[image_id].path.read_bytes()
        for output_format, keep_metadata in [("original", True), ("png", False), ("jpg", False)]:
            output = self.fixture.root / f"metadata-{output_format}"
            output.mkdir()
            self.state.update_settings({"saving": {"default_output_directory": str(output)}})
            entry = self.state.prepare_browser_save([image_id], 100, "", False, copy_to_default=True,
                output_format=output_format, keep_metadata=keep_metadata, numbering={"digits": 3, "placement": "only"})[0]
            token = str(uuid.uuid4())
            kwargs = dict(copy_to_default=True, suffix="", output_format=output_format, keep_metadata=keep_metadata,
                          output_filename=entry["outputFilename"])
            self.state.reserve_browser_save(image_id, 0, token, **kwargs)
            self.state.render_browser_save(image_id, 0, 100, None, client_save_token=token, **kwargs)
            self.state.commit_browser_save(image_id, 0, token, "keep")
            destination = output / ("001.jpg" if output_format == "jpg" else "001.png")
            with Image.open(destination) as saved:
                self.assertEqual(saved.format, "JPEG" if output_format == "jpg" else "PNG")
                self.assertEqual("prompt" in saved.info, keep_metadata)
            self.assertEqual(self.state.images[image_id].path.read_bytes(), original)
