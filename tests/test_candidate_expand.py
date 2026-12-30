import io
import tempfile
import time
import unittest
from unittest import mock
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, PngImagePlugin

from mozarie.catalog import CatalogMixin
from mozarie.detection import _save_binary_mask
from mozarie.domain import Candidate, CandidateRole
from mozarie.masks import compose_masks, expand_mask
from mozarie.workspace import WorkspaceStore


class CandidateExpandTests(unittest.TestCase):
    @staticmethod
    def _workspace_image(store: WorkspaceStore, root: Path) -> str:
        record = type("Record", (), {
            "relative_path": "one.png", "size_bytes": 1, "mtime_ns": 1,
            "width": 5, "height": 5,
        })()
        _catalog_id, _source_id, images = store.create_projectless_native_workspace(root, [record])
        return str(images["one.png"]["image_id"])

    @staticmethod
    def _png(expand_px: int | None = None) -> bytes:
        image = Image.new("L", (5, 5))
        image.putpixel((2, 2), 255)
        output = io.BytesIO()
        metadata = PngImagePlugin.PngInfo()
        if expand_px is not None:
            metadata.add_text("mozarie_expand_px", str(expand_px))
        image.save(output, format="PNG", pnginfo=metadata)
        return output.getvalue()

    def test_expand_mask_uses_an_ellipse_and_keeps_zero_unchanged(self):
        source = np.zeros((7, 7), dtype=np.uint8)
        source[3, 3] = 255
        self.assertTrue(np.array_equal(expand_mask(source, 0), source))
        expanded = expand_mask(source, 1)
        self.assertEqual(int(np.count_nonzero(expanded)), 5)
        self.assertEqual(int(expanded[2, 2]), 0)
        self.assertEqual(int(expanded[2, 3]), 255)
        with self.assertRaises(ValueError):
            expand_mask(source, -1)
        with self.assertRaises(ValueError):
            expand_mask(source, 10)

    def test_sparse_expansion_matches_full_frame_at_edges_and_large_radii(self):
        for radius, (y, x) in [(3, (0, 0)), (8, (301, 372)), (128, (149, 176)), (129, (0, 372)), (160, (187, 179))]:
            with self.subTest(radius=radius, y=y, x=x):
                source = np.zeros((302, 373), dtype=np.uint8)
                source[y, x] = 1
                binary = (source > 0).astype(np.uint8) * 255
                if radius <= 128:
                    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1,) * 2)
                    expected = cv2.dilate(binary, kernel)
                else:
                    rows, columns = np.ogrid[:302, :373]
                    expected = ((rows - y) ** 2 + (columns - x) ** 2 <= radius ** 2) * 255
                np.testing.assert_array_equal(expand_mask(source, radius), expected)

    def test_large_padding_uses_image_space_and_saturates_without_a_large_kernel(self):
        source = np.zeros((17, 31), dtype=np.uint8)
        source[8, 15] = 255
        diagonal = int(np.ceil(np.hypot(source.shape[0] - 1, source.shape[1] - 1)))
        self.assertEqual(diagonal, 34)
        with mock.patch("mozarie.masks.cv2.getStructuringElement") as kernel, \
             mock.patch("mozarie.masks.cv2.distanceTransform") as distance:
            self.assertTrue(np.all(expand_mask(source, diagonal) == 255))
            self.assertFalse(np.any(expand_mask(np.zeros_like(source), diagonal)))
        kernel.assert_not_called()
        distance.assert_not_called()

    def test_4k_large_padding_uses_a_bounded_image_space_operation(self):
        source = np.zeros((2160, 3840), dtype=np.uint8)
        source[1080, 1920] = 255
        started = time.perf_counter()
        expanded = expand_mask(source, 129)
        self.assertLess(time.perf_counter() - started, 3.0)
        self.assertEqual(expanded.shape, source.shape)
        self.assertEqual(int(expanded[1080, 1920]), 255)

    def test_new_candidate_png_records_zero_padding_without_changing_pixels(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "candidate.png"
            source = np.array([[0, 3], [255, 0]], dtype=np.uint8)
            _save_binary_mask(source, path)
            with Image.open(path) as image:
                self.assertEqual(image.text.get("mozarie_expand_px"), "0")
                self.assertTrue(np.array_equal(np.asarray(image.convert("L")), np.array([[0, 255], [255, 0]], dtype=np.uint8)))

    def test_expand_is_applied_before_apply_exclude_and_forced_composition(self):
        source = np.zeros((7, 7), dtype=np.uint8)
        source[3, 3] = 255
        expanded = expand_mask(source, 1)
        result = compose_masks(source.shape, [expanded], [expanded], forced_exclude_masks=[expanded])
        self.assertFalse(np.any(result))

    def test_workspace_hydrates_png_padding_without_a_schema_change(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = WorkspaceStore(root)
            image_id = self._workspace_image(store, root)
            mask_path = root / "candidate.png"
            raw = self._png(3)
            mask_path.write_bytes(raw)
            candidate = Candidate("candidate", "penis", .9, mask_path, role=CandidateRole.EXCLUDE, forced=True, expand_px=3)
            store.commit_candidate_state(image_id, 1, [candidate], True, replace=True)
            reopened = WorkspaceStore(root)
            revision, hydrated = reopened.hydrate_candidates(image_id, root / "cache", CatalogMixin._candidate_from_workspace)
            self.assertEqual(revision, 1)
            self.assertEqual(hydrated[0].expand_px, 3)
            self.assertEqual(hydrated[0].role, CandidateRole.EXCLUDE)
            self.assertTrue(hydrated[0].forced)
            self.assertEqual(reopened.candidate_png(image_id, "candidate"), raw)

    def test_workspace_defaults_existing_pngs_to_zero_without_modifying_them(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = WorkspaceStore(root)
            image_id = self._workspace_image(store, root)
            mask_path = root / "candidate.png"
            raw = self._png()
            mask_path.write_bytes(raw)
            store.commit_candidate_state(image_id, 1, [Candidate("candidate", "penis", .9, mask_path)], True, replace=True)
            revision, hydrated = WorkspaceStore(root).hydrate_candidates(image_id, root / "cache", CatalogMixin._candidate_from_workspace)
            self.assertEqual(revision, 1)
            self.assertEqual(hydrated[0].expand_px, 0)
            self.assertEqual(WorkspaceStore(root).candidate_png(image_id, "candidate"), raw)

    def test_png_padding_metadata_rejects_non_integer_or_noncanonical_values(self):
        for value in ("bad", "-1", "01"):
            with self.subTest(value=value):
                raw = self._png()
                with Image.open(io.BytesIO(raw)) as source:
                    output = io.BytesIO(); metadata = PngImagePlugin.PngInfo()
                    metadata.add_text("mozarie_expand_px", value)
                    source.save(output, format="PNG", pnginfo=metadata)
                with self.assertRaises(ValueError):
                    WorkspaceStore._candidate_row({"expand_px": value})
        with self.assertRaises(ValueError):
            WorkspaceStore._candidate_row({"expand_px": "not-bytes"})

    def test_candidate_rejects_non_integer_padding(self):
        for value in (True, 1.5, -1):
            with self.subTest(value=value), self.assertRaises(ValueError):
                Candidate("candidate", "penis", .9, Path("mask.png"), expand_px=value)
