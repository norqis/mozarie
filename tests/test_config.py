import copy
import json
import tempfile
import unittest
from unittest import mock
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mozarie.config import SettingsError, SettingsStore, validate_output_directory_ready, validate_settings


DEFAULTS_PATH = Path(__file__).resolve().parents[1] / "config" / "defaults.json"


def default_settings() -> dict:
    return json.loads(DEFAULTS_PATH.read_text(encoding="utf-8"))


class SettingsTests(unittest.TestCase):
    def test_exit_confirmation_defaults_on_and_persists_opt_out(self):
        defaults = default_settings()
        self.assertIs(defaults["confirmations"]["exitApp"], True)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "config").mkdir()
            (root / "config/defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            del defaults["confirmations"]["exitApp"]
            self.assertIs(validate_settings(defaults)["confirmations"]["exitApp"], True)
            store = SettingsStore(root)
            store.save({"confirmations": {"exitApp": False}})
            self.assertIs(SettingsStore(root).load()["confirmations"]["exitApp"], False)

    def test_image_filters_default_round_trip_and_validate_tokens(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(default_settings()), encoding="utf-8")
            store = SettingsStore(root)
            self.assertEqual(store.load()["detection"]["image_filters"], ["unreviewed"])
            saved = store.save({"detection": {"image_filters": ["reviewed", "masked", "reviewed"]}})
            self.assertEqual(saved["detection"]["image_filters"], ["masked", "reviewed"])
            self.assertEqual(SettingsStore(root).load()["detection"]["image_filters"], ["masked", "reviewed"])
            self.assertEqual(store.validate_update({"detection": {"image_filters": []}})["detection"]["image_filters"], [])
            self.assertEqual(store.load()["saving"]["image_filters"], [])
            saved = store.save({"saving": {"image_filters": ["unreviewed", "unmasked", "unreviewed"]}})
            self.assertEqual(saved["saving"]["image_filters"], ["unmasked", "unreviewed"])
            self.assertEqual(SettingsStore(root).load()["saving"]["image_filters"], ["unmasked", "unreviewed"])
            for value in ("unreviewed", ["hidden"], [1]):
                with self.subTest(value=value), self.assertRaises(SettingsError):
                    store.validate_update({"detection": {"image_filters": value}})
                with self.subTest(saving=value), self.assertRaises(SettingsError):
                    store.validate_update({"saving": {"image_filters": value}})

    def test_sd_132_133_legacy_candidate_padding_migrates_and_distinct_values_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(default_settings()), encoding="utf-8")
            (config / "local.json").write_text(json.dumps({"detection": {"default_candidate_padding_px": 9}}), encoding="utf-8")
            store = SettingsStore(root)
            migrated = store.load()
            self.assertEqual(migrated["detection"]["default_candidate_padding_px"], 9)
            self.assertEqual(migrated["detection"]["default_exclude_candidate_padding_px"], 9)
            store.save(migrated)
            persisted = json.loads((config / "local.json").read_text(encoding="utf-8"))
            self.assertEqual(persisted["detection"]["default_candidate_padding_px"], 9)
            self.assertEqual(persisted["detection"]["default_exclude_candidate_padding_px"], 9)
            saved = store.save({"detection": {"default_candidate_padding_px": 3, "default_exclude_candidate_padding_px": 11}})
            self.assertEqual((saved["detection"]["default_candidate_padding_px"], saved["detection"]["default_exclude_candidate_padding_px"]), (3, 11))
            reloaded = SettingsStore(root).load()
            self.assertEqual((reloaded["detection"]["default_candidate_padding_px"], reloaded["detection"]["default_exclude_candidate_padding_px"]), (3, 11))
            for value in (True, 1.5, "12", -1):
                for key in ("default_candidate_padding_px", "default_exclude_candidate_padding_px"):
                    with self.subTest(key=key, value=value), self.assertRaises(SettingsError):
                        store.validate_update({"detection": {key: value}})
            saved = store.validate_update({"detection": {"default_candidate_padding_px": 16385}})
            self.assertEqual(saved["detection"]["default_candidate_padding_px"], 16385)

    def test_missing_builtin_output_directory_is_created_for_load_save_and_reset(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "config"
            config.mkdir()
            defaults = default_settings()
            defaults["saving"].pop("default_output_directory")
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            store = SettingsStore(root)
            output = root / "output"

            loaded = store.load()
            self.assertEqual(loaded["saving"]["default_output_directory"], str(output.resolve()))
            self.assertTrue(output.is_dir())
            self.assertEqual(validate_output_directory_ready(output), output.resolve())

            store.save({"general": {"language": "en"}})
            self.assertTrue((config / "local.json").is_file())
            output.rmdir()
            self.assertFalse(output.exists())
            self.assertEqual(store.load()["saving"]["default_output_directory"], str(output.resolve()))
            self.assertTrue(output.is_dir())
            reset = store.reset()
            self.assertEqual(reset["saving"]["default_output_directory"], str(output.resolve()))
            self.assertTrue(output.is_dir())
            self.assertFalse((config / "local.json").exists())

    def test_blank_legacy_output_directory_falls_back_to_the_builtin_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "config"
            config.mkdir()
            defaults = default_settings()
            defaults["saving"]["default_output_directory"] = str(root / "configured-output")
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            (config / "local.json").write_text(json.dumps({"saving": {"default_output_directory": "   "}}), encoding="utf-8")

            settings = SettingsStore(root).load()
            output = root / "output"
            self.assertEqual(settings["saving"]["default_output_directory"], str(output.resolve()))
            self.assertTrue(output.is_dir())
            self.assertEqual(validate_output_directory_ready(output), output.resolve())

    def test_missing_custom_output_directory_is_not_created_by_load(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "config"
            config.mkdir()
            defaults = default_settings()
            custom_output = root / "custom-output"
            defaults["saving"]["default_output_directory"] = str(custom_output)
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")

            settings = SettingsStore(root).load()
            self.assertEqual(settings["saving"]["default_output_directory"], str(custom_output.resolve()))
            self.assertFalse(custom_output.exists())
            with self.assertRaises(SettingsError):
                validate_output_directory_ready(custom_output)

    def test_output_directory_ready_requires_an_existing_writable_directory_without_creating_it(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / "保存先"
            with self.assertRaises(SettingsError):
                validate_output_directory_ready(target)
            self.assertFalse(target.exists())
            target.mkdir()
            self.assertEqual(validate_output_directory_ready(target), target.resolve())
            self.assertEqual(list(target.iterdir()), [])
            with self.assertRaises(SettingsError):
                validate_output_directory_ready(str(target) + "\x00bad")

    def test_output_directory_probe_writes_and_removes_its_temporary_file(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            self.assertEqual(validate_output_directory_ready(target), target.resolve())
            self.assertEqual(list(target.iterdir()), [])

    def test_output_directory_probe_propagates_a_create_failure_without_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch("mozarie.config.tempfile.NamedTemporaryFile", side_effect=OSError("read-only")):
                with self.assertRaisesRegex(OSError, "read-only"):
                    validate_output_directory_ready(Path(directory))

    def test_valid_settings_are_persisted_only_to_local_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "config").mkdir()
            defaults = default_settings()
            (root / "config" / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            store = SettingsStore(root)
            saved = store.save({"general": {"language": "en"}, "display": {"tool_position": "bottom"}, "importing": {"parallelism": 10}, "detection": {"mode": "high_precision", "parallelism": 4}})
            self.assertEqual(saved["general"]["language"], "en")
            self.assertEqual(saved["display"]["tool_position"], "bottom")
            self.assertEqual(saved["detection"]["mode"], "high_precision")
            self.assertTrue(saved["detection"]["fluid_exclusion_enabled"])
            self.assertEqual(saved["importing"]["parallelism"], 10)
            self.assertTrue((root / "config" / "local.json").is_file())
            self.assertEqual(json.loads((root / "config" / "defaults.json").read_text(encoding="utf-8")), defaults)

    def test_area_replace_existing_defaults_persist_and_reject_non_booleans(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(default_settings()), encoding="utf-8")
            (config / "local.json").write_text(json.dumps({"editing": {"fill_color_tolerance": 37}}), encoding="utf-8")
            store = SettingsStore(root)
            self.assertFalse(store.load()["editing"]["area_replace_existing"])
            store.save({"editing": {"area_replace_existing": True}})
            self.assertTrue(SettingsStore(root).load()["editing"]["area_replace_existing"])
            self.assertEqual(store.load()["editing"]["fill_color_tolerance"], 37)
            for value in (1, None, "true", []):
                with self.subTest(value=value), self.assertRaises(SettingsError):
                    store.validate_update({"editing": {"area_replace_existing": value}})

    def test_local_settings_gain_fill_tolerance_default(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            defaults = default_settings()
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            (config / "local.json").write_text(json.dumps({"general": {"language": "en"}}), encoding="utf-8")

            loaded = SettingsStore(root).load()

            self.assertEqual(loaded["editing"]["fill_color_tolerance"], 20)

    def test_fill_tolerance_survives_settings_store_reinitialization(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(default_settings()), encoding="utf-8")

            SettingsStore(root).save({"editing": {"fill_color_tolerance": 37}})

            restarted_store = SettingsStore(root)
            self.assertEqual(restarted_store.load()["editing"]["fill_color_tolerance"], 37)

    def test_reset_removes_only_machine_override(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); (root / "config").mkdir()
            defaults = default_settings()
            (root / "config" / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            store = SettingsStore(root); store.save({"general": {"language": "en"}})
            self.assertTrue((root / "config" / "local.json").is_file())
            reset = store.reset()
            self.assertEqual(reset["general"], defaults["general"])
            self.assertEqual(reset["saving"]["default_output_directory"], str((root / "output").resolve()))
            self.assertFalse((root / "config" / "local.json").exists())

    def test_sam_checkpoint_variants_are_persisted_as_a_map(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            defaults = default_settings()
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            checkpoint = r"C:\models\sam_vit_l_0b3195.pth"
            (config / "local.json").write_text(json.dumps({"models": {"sam_checkpoints": {"vit_l": checkpoint}, "sam_model_type": "vit_l"}}), encoding="utf-8")
            store = SettingsStore(root)

            loaded = store.load()
            self.assertEqual(loaded["models"]["sam_model_type"], "vit_l")
            self.assertEqual(loaded["models"]["sam_checkpoints"]["vit_l"], checkpoint)

            loaded["models"]["sam_checkpoints"]["vit_h"] = r"D:\models\sam_vit_h_4b8939.pth"
            loaded["models"]["sam_model_type"] = "vit_h"
            saved = store.save(loaded)
            persisted = json.loads((config / "local.json").read_text(encoding="utf-8"))
            self.assertEqual(persisted["models"]["sam_checkpoints"]["vit_h"], r"D:\models\sam_vit_h_4b8939.pth")
            self.assertEqual(saved["models"]["sam_checkpoints"]["vit_h"], r"D:\models\sam_vit_h_4b8939.pth")

    def test_invalid_provider_and_threshold_are_rejected(self):
        valid = default_settings()
        invalid_provider = json.loads(json.dumps(valid)); invalid_provider["models"]["provider"] = "metal"
        invalid_threshold = json.loads(json.dumps(valid)); invalid_threshold["detection"]["threshold"] = 1.1
        invalid_tool_position = json.loads(json.dumps(valid)); invalid_tool_position["display"]["tool_position"] = "center"
        invalid_fluid_exclusion = json.loads(json.dumps(valid)); invalid_fluid_exclusion["detection"]["fluid_exclusion_enabled"] = "yes"
        invalid_import_parallelism = json.loads(json.dumps(valid)); invalid_import_parallelism["importing"]["parallelism"] = 0
        invalid_fill_float = json.loads(json.dumps(valid)); invalid_fill_float["editing"]["fill_color_tolerance"] = 1.5
        invalid_fill_bool = json.loads(json.dumps(valid)); invalid_fill_bool["editing"]["fill_color_tolerance"] = True
        with self.assertRaises(SettingsError): validate_settings(invalid_provider)
        with self.assertRaises(SettingsError): validate_settings(invalid_threshold)
        with self.assertRaises(SettingsError): validate_settings(invalid_tool_position)
        with self.assertRaises(SettingsError): validate_settings(invalid_fluid_exclusion)
        with self.assertRaises(SettingsError): validate_settings(invalid_import_parallelism)
        with self.assertRaises(SettingsError): validate_settings(invalid_fill_float)
        with self.assertRaises(SettingsError): validate_settings(invalid_fill_bool)

    def test_invalid_hex_color_is_rejected(self):
        invalid = default_settings()
        invalid["display"]["apply_color"] = "#GGGGGG"
        with self.assertRaises(SettingsError):
            validate_settings(invalid)

    def test_hand_segmentation_settings_have_safe_defaults(self):
        settings = validate_settings(default_settings())
        self.assertEqual(settings["models"]["hand_segmentation"], "")
        self.assertFalse(settings["models"]["hand_segmentation_enabled"])
        self.assertTrue(settings["detection"]["exclude_forced_default"])
        self.assertTrue(Path(settings["saving"]["default_output_directory"]).is_absolute())

    def test_hand_segmentation_requires_hand_detection(self):
        defaults = default_settings()
        invalid = json.loads(json.dumps(defaults))
        invalid["models"]["hand_segmentation_enabled"] = True
        with self.assertRaises(SettingsError):
            validate_settings(invalid)

    def test_output_directory_must_be_an_absolute_path(self):
        legacy = default_settings()
        legacy["saving"] = {"parallelism": 2, "default_output_directory": "relative-output"}
        with self.assertRaises(SettingsError):
            validate_settings(legacy)
        legacy["saving"]["default_output_directory"] = "C:\\output\x00bad"
        with self.assertRaises(SettingsError):
            validate_settings(legacy)

    def test_legacy_shortcuts_gain_per_action_defaults(self):
        legacy = default_settings()
        settings = validate_settings(legacy)
        self.assertTrue(settings["shortcuts"]["actions"]["previousVisible"])
        self.assertEqual(settings["shortcuts"]["bindings"]["nextVisible"], "ArrowDown")
        self.assertEqual(settings["shortcuts"]["bindings"]["removeImage"], "Delete")
        self.assertTrue(settings["shortcuts"]["actions"]["removeImage"])
        self.assertTrue(settings["confirmations"]["candidateDelete"])

    def test_legacy_delete_binding_migration_avoids_an_existing_delete_key(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            defaults = default_settings(); (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            legacy = {"shortcuts": {"bindings": {
                key: value for key, value in defaults["shortcuts"]["bindings"].items() if key != "removeImage"
            }, "actions": {
                key: value for key, value in defaults["shortcuts"]["actions"].items() if key != "removeImage"
            }}}
            legacy["shortcuts"]["bindings"]["previous"] = " Delete "
            (config / "local.json").write_text(json.dumps(legacy), encoding="utf-8")
            store = SettingsStore(root)
            settings = store.load()
            self.assertEqual(settings["shortcuts"]["bindings"]["previous"], "Delete")
            self.assertEqual(settings["shortcuts"]["bindings"]["removeImage"], "Ctrl+Delete")
            self.assertFalse(settings["shortcuts"]["actions"]["removeImage"])
            store.save(settings)
            reloaded = SettingsStore(root).load()
            self.assertEqual(reloaded["shortcuts"]["bindings"]["previous"], "Delete")
            self.assertEqual(reloaded["shortcuts"]["bindings"]["removeImage"], "Ctrl+Delete")
            self.assertFalse(reloaded["shortcuts"]["actions"]["removeImage"])

    def test_failed_atomic_replace_keeps_the_previous_local_json(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            defaults = default_settings()
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            local = config / "local.json"; local.write_text('{"keep": true}', encoding="utf-8")
            store = SettingsStore(root)
            with mock.patch("mozarie.config.os.replace", side_effect=OSError("replace failed")):
                with self.assertRaises(OSError):
                    store.save({"general": {"language": "en"}})
            self.assertEqual(local.read_text(encoding="utf-8"), '{"keep": true}')
            self.assertEqual(list(config.glob(".local.json.*.tmp")), [])

    def test_toolbar_shortcuts_defaults_are_complete_unique_and_round_trip(self):
        defaults = default_settings()
        expected = {
            "cycleMosaicTool": "Q", "cycleExclusionTool": "W",
            "mosaicBrush": "B", "mosaicFill": "K",
            "boundaryMenu": "T", "boundaryRectangle": "R", "boundaryPolygon": "P", "boundaryBrush": "C",
            "exclusionBrush": "Shift+B", "exclusionFill": "Shift+K", "exclusionEraser": "Shift+E",
            "singleView": "1", "compareView": "2", "fitView": "F",
            "flipHorizontal": "H", "flipVertical": "V", "mosaicPreview": "M",
            "mosaicDetectionRanges": "Shift+A", "mosaicAppliedRanges": "Shift+S",
            "exclusionDetectionRanges": "Shift+D", "exclusionAppliedRanges": "Shift+F",
        }
        for action, binding in expected.items():
            self.assertEqual(defaults["shortcuts"]["bindings"][action], binding)
            self.assertTrue(defaults["shortcuts"]["actions"][action])
        self.assertEqual(len(set(defaults["shortcuts"]["bindings"].values())), 37)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            legacy = copy.deepcopy(defaults)
            legacy["shortcuts"]["bindings"].update({"mosaicEraser": "E", "mosaicBrush": "Shift+G"})
            legacy["shortcuts"]["actions"].update({"mosaicEraser": True, "flipVertical": False})
            (config / "local.json").write_text(json.dumps(legacy), encoding="utf-8")
            store = SettingsStore(root)
            self.assertEqual(store.load()["shortcuts"]["bindings"]["mosaicBrush"], "Shift+G")
            saved = store.save({"shortcuts": {"bindings": {"cycleMosaicTool": "Shift+Q"}}})
            self.assertEqual(saved["shortcuts"]["bindings"]["mosaicBrush"], "Shift+G")
            self.assertEqual(SettingsStore(root).load()["shortcuts"], saved["shortcuts"])
            self.assertEqual(saved["shortcuts"]["bindings"]["cycleMosaicTool"], "Shift+Q")
            self.assertFalse(saved["shortcuts"]["actions"]["flipVertical"])
            with self.assertRaises(SettingsError):
                store.save({"shortcuts": {"bindings": {"cycleExclusionTool": "Shift+Q"}}})
            self.assertEqual(SettingsStore(root).load()["shortcuts"], saved["shortcuts"])

    def test_range_shortcuts_migrate_without_claiming_any_existing_custom_key(self):
        defaults = default_settings()
        additions = {
            "mosaicDetectionRanges": "Shift+A", "mosaicAppliedRanges": "Shift+S",
            "exclusionDetectionRanges": "Shift+D", "exclusionAppliedRanges": "Shift+F",
        }
        legacy = copy.deepcopy(defaults)
        for action in additions:
            del legacy["shortcuts"]["bindings"][action]
            del legacy["shortcuts"]["actions"][action]
        owners = dict(zip(("previous", "next", "first", "last"), additions.values()))
        legacy["shortcuts"]["bindings"].update(owners)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            (config / "local.json").write_text(json.dumps(legacy), encoding="utf-8")
            store = SettingsStore(root)
            migrated = store.load()["shortcuts"]
            for owner, binding in owners.items():
                self.assertEqual(migrated["bindings"][owner], binding)
            for action, preferred in additions.items():
                self.assertNotEqual(migrated["bindings"][action], preferred)
                self.assertFalse(migrated["actions"][action])
            self.assertEqual(len(set(migrated["bindings"].values())), 37)
            store.save({"shortcuts": migrated})
            self.assertEqual(SettingsStore(root).load()["shortcuts"], migrated)

    def test_toolbar_shortcuts_migrate_without_claiming_custom_keys(self):
        legacy_actions = ["previous", "next", "previousVisible", "nextVisible", "first", "last", "reviewAndNext", "removeImage", "toggleOverview", "undo", "redo", "renameImage"]
        defaults = default_settings()
        legacy = {"shortcuts": {
            "enabled": False,
            "bindings": {action: defaults["shortcuts"]["bindings"][action] for action in legacy_actions},
            "actions": {action: action != "next" for action in legacy_actions},
        }}
        legacy["shortcuts"]["bindings"].update({"previous": "Q", "next": "W", "first": "1", "last": "F", "reviewAndNext": "Shift+B"})
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); config = root / "config"; config.mkdir()
            (config / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
            (config / "local.json").write_text(json.dumps(legacy), encoding="utf-8")
            store = SettingsStore(root)
            shortcuts = store.load()["shortcuts"]
            self.assertFalse(shortcuts["enabled"])
            for action in legacy_actions:
                self.assertEqual(shortcuts["bindings"][action], legacy["shortcuts"]["bindings"][action])
                self.assertEqual(shortcuts["actions"][action], legacy["shortcuts"]["actions"][action])
            for action in ("cycleMosaicTool", "cycleExclusionTool", "singleView", "fitView", "exclusionBrush"):
                self.assertFalse(shortcuts["actions"][action])
                self.assertNotEqual(shortcuts["bindings"][action], defaults["shortcuts"]["bindings"][action])
                self.assertNotIn("legacy disabled", shortcuts["bindings"][action])
            self.assertEqual(shortcuts["bindings"]["mosaicBrush"], "B")
            self.assertEqual(len(set(shortcuts["bindings"].values())), 37)
            store.save({"shortcuts": shortcuts})
            self.assertEqual(SettingsStore(root).load()["shortcuts"], shortcuts)
