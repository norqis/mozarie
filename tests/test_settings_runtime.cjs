const assert = require("node:assert/strict");
const nodeTest = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const settingsPath = path.join(__dirname, "..", "static", "js", "settings.js");
const source = fs.readFileSync(settingsPath, "utf8");
const elements = new Map();
function element(id) {
  if (!elements.has(id)) {
    const attributes = new Map();
    elements.set(id, {
      id, value: "", textContent: "", hidden: false, disabled: false, checked: false, tabIndex: -1,
      dataset: {}, options: [], parentElement: null,
      showPopover() { this.popoverOpen = true; }, hidePopover() { this.popoverOpen = false; },
      classList: { values: new Set(), add(value) { this.values.add(value); }, remove(value) { this.values.delete(value); }, toggle(value, enabled) { if (enabled) this.values.add(value); else this.values.delete(value); }, contains(value) { return this.values.has(value); } },
      append(option) { this.options.push(option); }, setAttribute(name, value) { attributes.set(name, value); }, removeAttribute(name) { attributes.delete(name); }, getAttribute(name) { return attributes.get(name) || null; },
      closest() { return null; }, matches() { return false; }, contains() { return false; }, addEventListener() {}, focus() { this.focused = true; },
    });
  }
  return elements.get(id);
}
const tabs = ["general", "models", "display", "shortcuts", "confirm", "info"].map((name, index) => {
  const tab = element(`tab-${name}`); tab.dataset.settingsTab = name; tab.tabIndex = index === 0 ? 0 : -1;
  return tab;
});
tabs[0].classList.add("active");
const panels = tabs.map((tab) => { const panel = element(`panel-${tab.dataset.settingsTab}`); panel.dataset.settingsPanel = tab.dataset.settingsTab; return panel; });
const samOutputs = ["missing", "type_mismatch", "invalid_format"].map((reason) => {
  const output = element(`sam-${reason}`); output.dataset.samStatus = reason;
  output.closest = () => ({ classList: { remove() {}, toggle() {} } });
  return output;
});
element("#settingsDialog").querySelectorAll = () => [...elements.values()].filter((node) => node.id !== "#settingsDialog");
const modelPickers = ["sam_checkpoint", "target_segmentation"].map((key) => {
  const button = element(`picker-${key}`); button.dataset.modelPicker = key; button.dataset.modelInput = key === "sam_checkpoint" ? "settingsSamModel" : "settingsTargetModel";
  return button;
});
const shortcutBindings = [];
const shortcutEnabled = [];
const state = { settings: null, settingsStatus: { models: {} } };
const errors = [];
const context = {
  state, Map, Set, Promise, Object, Array, Number, String, Boolean, JSON, Math, Error, RegExp,
  document: {
    activeElement: element("invoker"),
    querySelectorAll(selector) {
      if (selector === ".settings-tab") return tabs;
      if (selector === "[data-settings-panel]") return panels;
      if (selector === "[data-sam-status]") return samOutputs;
      if (selector === "[data-model-picker]") return modelPickers;
      if (selector === '#settingsSamVariants input, #settingsSamModel, [data-model-picker="sam_checkpoint"], [data-model-download="sam"]') return [modelPickers[0]];
      if (selector === "[data-shortcut-action]") return shortcutBindings;
      if (selector === "[data-shortcut-enabled]") return shortcutEnabled;
      return [];
    },
    querySelector(selector) {
      if (selector === '.settings-tab[data-settings-tab="models"]' && context.modelsTabQuery) return tabs[1];
      return null;
    },
    createElement() { return element(`generated-${elements.size}`); },
  },
  $: element,
  t: (key, params = {}) => params.field ? `${key}:${params.field}` : key,
  busy: false, modelsTabQuery: false,
  isBusy: () => context.busy,
  showModalFromInvoker(dialog, invoker) { context.modal = [dialog, invoker]; },
  showUserError(error, anchor) { errors.push([error, anchor]); },
  closeBoundaryModeMenu() {}, stage: { dataset: {} }, toolRail: {
    orientation: "horizontal",
    setAttribute(name, value) { if (name === "aria-orientation") this.orientation = value; },
    getAttribute(name) { return name === "aria-orientation" ? this.orientation : null; },
  },
  focusElement(item) { context.focused = item; },
  renderSamVariantStatuses() {}, renderSettingsStatus() {}, syncProviderSelection() {},
  setNavigationShortcutsEnabled() {}, setMosaicPreviewEnabled() {}, renderOutputDirectory() {}, applyToolPosition() {}, setDetectionConfidence() {}, setDetectionTargets() {}, syncDetectionActions() {}, loadTranslations: async () => {},
  validateDetectionTargets: () => true, detectionTargets: () => [], detectionConfidence: () => state.settings.detection.threshold, persistedDetectionTargets: () => state.settings?.detection?.targets || [], normaliseImportParallelism: Number, settingsPayload: () => ({ ok: true }),
  pickOutputDirectory: async () => "", api: async () => ({ settings: { general: { language: "ja", shortcuts_enabled: true }, display: { mosaic_preview: true } }, version: "v1" }), clearInterval() {}, setInterval() { return 1; },
  confirmAction: async () => true,
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "static", "js", "area-fill.js"), "utf8"), context, { filename: "area-fill.js" });
vm.runInNewContext(source, context, { filename: settingsPath });
vm.runInNewContext("globalThis.settingsTest={renderModelStatus,renderSamVariantStatuses,selectedSamType,selectSamVariant,selectSettingsTab,moveSettingsTab,setToolRailTabStop,renderSettingsStatus,setSettingsForm,settingsPayload,openSettings,saveSettings,resetSettings,chooseSettingsOutputDirectory,chooseSettingsModelFile,handleToolRailKeydown,modelDownloadInput,renderModelDownload,refreshModelDownload,refreshSettingsStatus,showUnsupportedModelDownload,modelDownloadConfirmation,startModelDownload,beginModelDownload,cancelModelDownload,checkForUpdate,startUpdate,samTypeFromPath,shortcutFromEvent,gpuMemoryLabel,modelCardEnabled,setHandSegmentationAvailable,setPrecisionDetectionEnabled,setFluidExclusionEnabled,setFillColorTolerance,saveFillColorTolerance,isWindowsAbsoluteSettingsPath,validateAbsoluteSettingsPaths};", context, { filename: "test-settings-exports.js" });

nodeTest("settings, model pickers, and download state", async () => {
  assert.equal(context.settingsTest.shortcutFromEvent({ ctrlKey: true, metaKey: false, shiftKey: true, altKey: true, key: "a" }), "Ctrl+Shift+Alt+A", "shortcut capture normalizes modifiers and single letters");
  assert.equal(context.settingsTest.shortcutFromEvent({ ctrlKey: false, metaKey: true, shiftKey: false, altKey: false, key: "ArrowLeft" }), "Ctrl+ArrowLeft", "shortcut capture accepts the platform modifier for named keys");
  assert.equal(context.settingsTest.gpuMemoryLabel(0), "", "missing GPU memory is not rendered as a capacity");
  assert.equal(context.settingsTest.gpuMemoryLabel(8 * 1024 ** 3), "8", "whole GPU GiB values avoid unnecessary decimals");
  assert.equal(context.settingsTest.gpuMemoryLabel(7.5 * 1024 ** 3), "7.5", "fractional GPU GiB values retain one useful decimal");
  for (const [value, allowEmpty, expected] of [
    ["", false, false], ["", true, true], ["G:\\\\output", false, true], ["Z:/models/model.onnx", false, true],
    ["\\\\server\\share\\model.onnx", false, true], ["//server/share/model.onnx", false, true], ["/not-a-windows-path", false, false], ["relative\\model.onnx", false, false],
  ]) assert.equal(context.settingsTest.isWindowsAbsoluteSettingsPath(value, allowEmpty), expected, `Windows absolute path validation handles ${JSON.stringify(value)}`);
  element("#settingsHandToggle").checked = true; element("#settingsHandSegmentationToggle").checked = true;
  assert.equal(context.settingsTest.modelCardEnabled("hand_segmentation"), true, "hand segmentation requires both public model switches");
  element("#settingsHandToggle").checked = false;
  assert.equal(context.settingsTest.modelCardEnabled("hand_segmentation"), false, "hand segmentation is unavailable without hand detection");
  context.settingsTest.setHandSegmentationAvailable(false);
  assert.equal(element("#settingsHandSegmentationToggle").disabled, true, "turning off hand detection disables its dependent switch");
  context.settingsTest.setHandSegmentationAvailable(true);
  assert.equal(element("#settingsHandSegmentationToggle").disabled, false, "turning hand detection on re-enables its dependent switch");
  context.settingsTest.setPrecisionDetectionEnabled(true); context.settingsTest.setFluidExclusionEnabled(true);
  assert.equal(element("#settingsPrecisionToggle").checked, true);
  assert.equal(element("#settingsFluidToggle").checked, true);
  element("#settingsSamType").value = "vit_b"; element("#settingsSamModel").value = "base.pth";
  context.settingsTest.selectSamVariant("missing");
  assert.equal(element("#settingsSamType").value, "vit_b", "unknown SAM variants leave the configured model untouched");
  state.settingsStatus = { models: { unknown: { required: true, reasonCode: "missing" }, ntd11: { enabled: true, reasonCode: "missing" } }, gpuDeviceReasonCode: "unsupported" };
  context.settingsTest.renderModelStatus();
  assert.match(element("#settingsModelStatus").textContent, /settings\.ntd11Model/, "a known invalid model identifies its setting in the status summary");
  assert.match(element("#settingsModelStatus").textContent, /settings\.gpu/, "an unsupported GPU is shown beside model errors");
  state.settingsStatus = { models: { ntd11: { enabled: true, valid: true } }, samVariants: { missing: { reasonCode: "missing" }, type_mismatch: { reasonCode: "type_mismatch" }, invalid_format: { reasonCode: "invalid_format" } } };
  context.settingsTest.renderModelStatus();
  assert.equal(element("#settingsModelStatus").textContent, "", "all valid active models clear the status summary");

  context.settingsTest.selectSettingsTab("missing");
  const moved = { currentTarget: tabs[0], key: "ArrowLeft", preventDefault() { this.prevented = true; } };
  context.settingsTest.moveSettingsTab(moved);
  assert.equal(tabs.at(-1).classList.contains("active"), true, "left arrow wraps settings tabs to the final tab");
  assert.equal(moved.prevented, true, "a handled tab key prevents browser scrolling");
  const ignored = { currentTarget: tabs[0], key: "x", preventDefault() { this.prevented = true; } };
  context.settingsTest.moveSettingsTab(ignored);
  assert.equal(ignored.prevented, undefined, "unhandled tab keys keep their native behavior");

  let formLoads = 0;
  context.setSettingsForm = () => { formLoads += 1; };
  context.refreshSettingsStatus = async () => {};
  state.settings = null;
  await context.settingsTest.openSettings();
  assert.equal(formLoads, 2, "opening settings fetches once and renders the fetched settings before showing the dialog");
  assert.equal(element("#settingsVersion").textContent, "v1", "opening settings displays the fetched version");
  context.api = async () => { throw new Error("offline"); };
  state.settings = null;
  await context.settingsTest.openSettings();
  assert.equal(errors.at(-1)[0].message, "offline", "an initial settings load failure is surfaced to the user");

  context.validateDetectionTargets = () => false;
  element("#settingsResult").textContent = "old";
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(element("#settingsResult").classList.contains("error"), true, "saving with no detection target leaves a visible inline validation error");

  state.settings = { general: {}, models: { gpu_device: 0 }, display: {}, detection: { threshold: 0.63, parallelism: 4, targets: ["penis"] }, editing: { fill_color_tolerance: 20 } };
  context.validateDetectionTargets = (targets) => {
    assert.deepEqual(targets, ["penis"], "general settings validate persisted targets even when the detection dialog draft is empty");
    return true;
  };
  element("#settingsDefaultOutputDirectory").value = "G:\\output";
  element("#settingsSamModel").value = "";
  shortcutBindings.push(
    { dataset: { shortcutAction: "previous" }, value: "Ctrl+P" },
    { dataset: { shortcutAction: "next" }, value: "Ctrl+P" },
  );
  const errorsBeforeDuplicate = errors.length;
  let duplicateSettingsPosts = 0;
  context.api = async () => { duplicateSettingsPosts += 1; throw new Error("duplicate shortcuts must not reach the API"); };
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(errors.length, errorsBeforeDuplicate + 1, "duplicate shortcuts produce a new validation error");
  assert.equal(errors.at(-1)[0].code, "input_invalid", "saving rejects duplicate shortcut bindings before sending settings");
  assert.equal(duplicateSettingsPosts, 0, "duplicate shortcut validation sends no settings request");

  shortcutBindings.length = 0;
  element("#detectConfidenceNumber").value = "0.99";
  element("#detectParallelism").value = "9";
  const savedDetectionPayload = context.settingsTest.settingsPayload().detection;
  assert.equal(savedDetectionPayload.threshold, 0.63, "general settings use the persisted detection threshold instead of a dialog draft");
  assert.equal(savedDetectionPayload.parallelism, 4, "general settings use persisted detection parallelism");
  assert.deepEqual(savedDetectionPayload.targets, ["penis"], "general settings preserve the persisted detection target selection");
  element("#settingsDefaultOutputDirectory").value = "G:\\output";
  for (const id of ["#settingsNtd11Model", "#settingsSensitiveModel", "#settingsSamModel", "#settingsHandModel", "#settingsHandSegmentationModel"]) element(id).value = "";
  element("#settingsTargetModel").value = "models\\target.onnx";
  let settingsPosts = 0;
  context.api = async () => { settingsPosts += 1; return { settings: { general: { language: "ja", shortcuts_enabled: true }, display: { mosaic_preview: true } }, version: "v1" }; };
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(settingsPosts, 0, "a relative model path is rejected before settings are posted");
  assert.equal(element("#settingsTargetModel").getAttribute("aria-invalid"), "true", "the relative model field is marked invalid");
  assert.equal(element("#settingsTargetModel").focused, true, "the relative model field receives focus");
  assert.equal(tabs[1].classList.contains("active"), true, "a model path error opens the Models settings tab");
  assert.equal(element("#settingsResult").textContent, "settings.absolutePathRequired:settings.targetModel", "the inline error tells the user that the named field needs an absolute path");
  element("#settingsTargetModel").value = "G:\\models\\target.onnx";
  for (const id of ["#settingsSaveButton", "#settingsResetButton", "#settingsLanguage", "#settingsCloseButton"]) element(id);
  let releaseSettingsReset;
  context.api = async () => new Promise((resolve) => { releaseSettingsReset = resolve; });
  const pendingSettingsReset = context.settingsTest.resetSettings();
  await Promise.resolve();
  const blockedSettingsSave = context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(element("#settingsSaveButton").disabled, true, "a pending settings save disables its submit action");
  assert.equal(element("#settingsResetButton").disabled, true, "a pending settings save also blocks reset from racing its response");
  assert.equal(element("#settingsLanguage").disabled, true, "a pending settings mutation locks the rest of the editable form");
  assert.equal(element("#settingsCloseButton").disabled, true, "a pending settings mutation prevents closing the form while its response can replace fields");
  context.api = async () => ({ settings: { general: { language: "ja", shortcuts_enabled: true }, display: { mosaic_preview: true } }, version: "v1", status: { models: {}, gpus: [] } });
  releaseSettingsReset({ settings: { general: { language: "ja", shortcuts_enabled: true }, display: { mosaic_preview: true } }, version: "v1" });
  await pendingSettingsReset; await blockedSettingsSave;
  assert.equal(element("#settingsSaveButton").disabled, false, "settings controls are restored after a successful save");
  assert.equal(element("#settingsResetButton").disabled, false, "reset becomes available after the pending save settles");
  assert.equal(element("#settingsLanguage").disabled, false, "successful settings completion restores editable fields");
  assert.equal(element("#settingsCloseButton").disabled, false, "successful settings completion restores the close action");
  element("#settingsDefaultOutputDirectory").value = "relative-output";
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(element("#settingsDefaultOutputDirectory").getAttribute("aria-invalid"), "true", "the relative output folder field is marked invalid");
  assert.equal(tabs[0].classList.contains("active"), true, "an output path error opens the General settings tab");
  element("#settingsDefaultOutputDirectory").value = "/not-a-windows-path";
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(element("#settingsDefaultOutputDirectory").getAttribute("aria-invalid"), "true", "a POSIX-looking path is not accepted as a Windows output directory");
  element("#settingsDefaultOutputDirectory").value = "";
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(element("#settingsDefaultOutputDirectory").getAttribute("aria-invalid"), "true", "an empty output directory is rejected before settings are posted");

  element("#settingsDefaultOutputDirectory").value = "";
  context.pickOutputDirectory = async () => { state.outputDirectoryHandle = { name: "output" }; return state.outputDirectoryHandle; };
  await context.settingsTest.chooseSettingsOutputDirectory();
  assert.equal(element("#settingsDefaultOutputDirectory").value, "", "choosing an output directory keeps the configured path separate from its browser-only handle");
  context.pickOutputDirectory = async () => { throw Object.assign(new Error("cancel"), { name: "AbortError" }); };
  const errorsBeforeCancel = errors.length;
  await context.settingsTest.chooseSettingsOutputDirectory();
  assert.equal(errors.length, errorsBeforeCancel, "cancelling the native picker is silent");
  context.pickOutputDirectory = async () => { throw new Error("unavailable"); };
  await context.settingsTest.chooseSettingsOutputDirectory();
  assert.equal(errors.at(-1)[0].message, "unavailable", "a real output picker failure reaches the shared localized error presenter");

  const railEvent = { target: element("#brushTool"), key: "ArrowRight", preventDefault() { this.prevented = true; } };
  context.settingsTest.handleToolRailKeydown(railEvent);
  assert.equal(context.focused, element("#bucketTool"), "right arrow follows the mosaic toolbar order");
  context.settingsTest.handleToolRailKeydown({ target: element("#bucketTool"), key: "ArrowRight", preventDefault() {} });
  assert.equal(context.focused, element("#mosaicAreaBucketTool"), "color fill precedes the enclosed-area bucket in the roving toolbar order");
  context.settingsTest.handleToolRailKeydown({ key: "ArrowRight", target: element("#mosaicAreaBucketTool"), preventDefault() {} });
  assert.equal(context.focused, element("#mosaicEncloseTool"));
  context.settingsTest.handleToolRailKeydown({ key: "ArrowRight", target: element("#mosaicEncloseTool"), preventDefault() {} });
  assert.equal(context.focused, element("#mosaicEraserTool"));
  context.settingsTest.handleToolRailKeydown({ target: element("#excludeBucketTool"), key: "ArrowRight", preventDefault() {} });
  assert.equal(context.focused, element("#excludeAreaBucketTool"), "exclusion color fill precedes its enclosed-area bucket");
  context.settingsTest.handleToolRailKeydown({ key: "ArrowRight", target: element("#excludeAreaBucketTool"), preventDefault() {} });
  assert.equal(context.focused, element("#excludeEncloseTool"));
  context.settingsTest.handleToolRailKeydown({ key: "ArrowRight", target: element("#excludeEncloseTool"), preventDefault() {} });
  assert.equal(context.focused, element("#excludeEraserTool"));
  context.settingsTest.handleToolRailKeydown({ target: element("#eraserTool"), key: "ArrowLeft", preventDefault() {} });
  context.settingsTest.handleToolRailKeydown({ target: element("#eraserTool"), key: "Home", preventDefault() {} });
  context.settingsTest.handleToolRailKeydown({ target: element("#eraserTool"), key: "End", preventDefault() {} });
  context.settingsTest.handleToolRailKeydown({ target: element("#eraserTool"), key: "x", preventDefault() { throw new Error("unhandled tool key must not prevent default"); } });
  context.settingsTest.handleToolRailKeydown({ target: element("not-a-tool"), key: "ArrowRight", preventDefault() { throw new Error("unknown toolbar items keep native behavior"); } });

  element("#settingsSamType").value = "vit_b";
  element("#settingsSamModel").value = "old.pth";
  context.api = async () => ({ path: "new_vit_h.pth" });
  await context.settingsTest.chooseSettingsModelFile(modelPickers[0]);
  assert.equal(element("#settingsSamModel").value, "new_vit_h.pth", "choosing a SAM model updates its detected variant path");
  context.api = async () => { throw new Error("picker failed"); };
  await context.settingsTest.chooseSettingsModelFile(modelPickers[1]);
  assert.equal(errors.at(-1)[0].message, "picker failed", "a model picker failure is surfaced with its invoking button");
  context.settingsTest.setPrecisionDetectionEnabled(false);
  await context.settingsTest.chooseSettingsModelFile(modelPickers[1]);
  assert.equal(modelPickers[0].disabled, true, "model picker cleanup preserves a disabled SAM control when precision detection is unavailable");
  context.settingsTest.setPrecisionDetectionEnabled(true);

  assert.equal(context.settingsTest.modelDownloadInput("hand_detection"), "#settingsHandModel", "downloaded hand models map to their settings input");
  assert.equal(context.settingsTest.modelDownloadInput("unknown"), undefined, "unknown downloaded model keys do not target an input");
  element("#settingsSamType").value = "vit_h";
  context.settingsTest.renderModelDownload({ expected: 10, received: 4, phase: "download", current: "sam_vit_h", completed: 2, total: 3, state: "complete", paths: { sam_vit_h: "downloaded.pth", hand_detection: "hand.onnx", ignored: "skip" } });
  assert.equal(element("#settingsSamModel").value, "downloaded.pth", "completed downloads populate the selected SAM path");
  assert.equal(element("#settingsHandModel").value, "hand.onnx", "completed downloads populate supported auxiliary models");
  context.api = async () => { throw new Error("download status failed"); };
  await context.settingsTest.refreshModelDownload();
  assert.equal(errors.at(-1)[0].message, "download status failed", "download polling failures remain actionable");

  context.api = async (url) => url.includes("/start") ? { state: "complete", paths: {} } : { state: "complete", paths: {} };
  context.settingsTest.startModelDownload("sam");
  await context.settingsTest.beginModelDownload();

  context.settingsPayload = () => ({ status: true });
  context.api = async () => { throw new Error("status failed"); };
  await context.settingsTest.refreshSettingsStatus();
  assert.equal(errors.at(-1)[0].message, "status failed", "the current settings status failure is reported");
  context.api = async () => { throw new Error("update failed"); };
  await context.settingsTest.checkForUpdate();
  assert.equal(element("#updateStatus").classList.contains("error"), true, "a visible update check failure is shown inline");
  element("#checkUpdateButton").dataset.available = "true";
  await context.settingsTest.startUpdate();
  assert.equal(errors.at(-1)[0].message, "update failed", "an update start failure remains anchored to the update action");

  assert.equal(context.settingsTest.samTypeFromPath("models/sam_vit-h.pth"), "vit_h", "SAM file names select their matching variant");
  assert.equal(context.settingsTest.samTypeFromPath("models/sam_vit_b.pth"), "vit_b", "SAM base file names select the base variant");
  assert.equal(context.settingsTest.samTypeFromPath("models/sam_vit_l.pth"), "vit_l", "SAM large file names select the large variant");
  assert.equal(context.settingsTest.samTypeFromPath("models/other.pth"), null, "unrecognised model names do not guess a SAM variant");

  element("#settingsSamType").value = "";
  assert.equal(context.settingsTest.selectedSamType(), "vit_b", "an empty SAM selector falls back to the base variant");
  element("#settingsSamType").value = "vit_l";
  context.settingsTest.setToolRailTabStop(element("#fitButton"));
  assert.equal(element("#fitButton").tabIndex, 0, "the requested tool becomes the roving tab stop");
  context.settingsTest.setToolRailTabStop(element("#unknownTool"));
  assert.equal(element("#fitButton").tabIndex, 0, "an unrelated item does not replace the current roving stop");
  const boundaryMenu = element("#boundaryModeMenu");
  boundaryMenu.contains = (target) => target === boundaryMenu;
  context.settingsTest.handleToolRailKeydown({ target: boundaryMenu, key: "ArrowRight", preventDefault() { throw new Error("boundary menu keeps its own navigation"); } });
  boundaryMenu.contains = () => false;
  for (const event of [
    { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: "1", expected: "1" },
    { ctrlKey: false, metaKey: false, shiftKey: true, altKey: false, key: "F2", expected: "Shift+F2" },
  ]) assert.equal(context.settingsTest.shortcutFromEvent(event), event.expected);
  context.settingsTest.renderSettingsStatus({ runtimeBackend: "other", gpus: [{ id: 4, name: "Small", totalMemory: 0, supported: false }], gpuDeviceReasonCode: "unsupported" }, 4);
  assert.equal(element("#settingsRuntimeBackend").textContent, "other", "unknown runtime labels are preserved");
  state.settingsStatus = { gpus: [{ id: 5, name: "Fallback", totalMemory: 8 * 1024 ** 3, supported: true }] };
  context.settingsTest.renderSettingsStatus(null, 5);
  state.settingsStatus = null;
  context.settingsTest.renderSettingsStatus(null);
  const defaultSettings = { general: { language: "ja", open_browser: false, port: 8766, shortcuts_enabled: true }, models: { provider: "gpu", gpu_device: 0, target_segmentation: "", ntd11: "", ntd11_enabled: false, sensitive: "", sensitive_enabled: false, hand_detection: "", hand_detection_enabled: false, hand_segmentation_enabled: false, sam_checkpoints: {}, sam_model_type: "vit_b" }, display: { apply_color: "", exclude_color: "", overlay_opacity: 0, mosaic_preview: false }, importing: {}, editing: { fill_color_tolerance: 20 }, saving: {}, detection: { mode: "standard", fluid_exclusion_enabled: false, exclude_forced_default: true, threshold: .5, parallelism: 2, targets: [] }, shortcuts: {}, confirmations: {} };
  context.settingsTest.setSettingsForm(defaultSettings, { models: {}, gpus: [] });
  assert.equal(element("#confirmRemoveImage").checked, true, "the source-delete confirmation defaults to enabled");
  defaultSettings.confirmations.removeImage = false; context.settingsTest.setSettingsForm(defaultSettings, { models: {}, gpus: [] });
  assert.equal(element("#confirmRemoveImage").checked, false, "a saved source-delete preference restores as disabled");
  assert.equal(context.settingsTest.settingsPayload().confirmations.removeImage, false, "saving settings preserves the explicit source-delete confirmation preference");
  assert.equal(element("#settingsImportParallelism").value, "3", "empty import settings use their public default");
  assert.equal(element("#detectParallelism").value, "2", "saved detection parallelism is shown in its control");
  assert.equal(element("#bucketTolerance").value, "20", "the fill tolerance reflects the persisted editing setting");
  let tolerancePayload = null;
  context.api = async (_path, options) => { tolerancePayload = JSON.parse(options.body); return { settings: { ...state.settings, editing: { fill_color_tolerance: 37 } } }; };
  element("#bucketTolerance").value = "37";
  await context.settingsTest.saveFillColorTolerance();
  assert.deepEqual(tolerancePayload, { editing: { fill_color_tolerance: 37 } }, "changing fill tolerance persists one editing-only settings update");
  assert.equal(element("#bucketToleranceValue").textContent, "37", "the current fill tolerance is shown beside the range");
  context.api = async () => { throw new Error("settings unavailable"); };
  element("#bucketTolerance").value = "91";
  await context.settingsTest.saveFillColorTolerance();
  assert.equal(state.settings.editing.fill_color_tolerance, 37, "a failed tolerance save restores the persisted value");
  assert.equal(element("#bucketTolerance").value, "37", "a failed tolerance save restores the range control");
  context.api = async () => ({ state: "failed", errorCode: "download_failed", expected: 0, received: 0, paths: null });
  await context.settingsTest.refreshModelDownload();
  context.api = async () => { throw new Error("cancel download failed"); };
  await context.settingsTest.cancelModelDownload();
  context.settingsTest.showUnsupportedModelDownload("target");
  context.settingsTest.modelDownloadConfirmation("all");
  context.settingsTest.modelDownloadConfirmation("sam");
  element("#checkUpdateButton").dataset.available = "false";
  let checked = false;
  context.api = async (url) => { checked = url === "/api/update/status"; return { available: false, current: "v1" }; };
  await context.settingsTest.startUpdate();
  assert.equal(checked, true, "starting without an available update refreshes the status instead");

  // Exercise the alternate settings controls as compact, table-driven runtime cases.
  for (const selected of ["general", "models", "display", "shortcuts", "confirm", "info"]) {
    context.settingsTest.selectSettingsTab(selected);
    for (const tab of tabs) {
      const active = tab.dataset.settingsTab === selected;
      assert.equal(tab.classList.contains("active"), active, `${selected} selects only its settings tab`);
      assert.equal(tab.getAttribute("aria-selected"), String(active), `${selected} exposes the selected tab`);
      assert.equal(tab.tabIndex, active ? 0 : -1, `${selected} owns the tab stop`);
    }
    for (const panel of panels) assert.equal(panel.hidden, panel.dataset.settingsPanel !== selected, `${selected} shows only its panel`);
  }
  for (const { key, expected } of [
    { key: "ArrowRight", expected: "models" },
    { key: "Home", expected: "general" },
    { key: "End", expected: "info" },
  ]) {
    context.settingsTest.moveSettingsTab({ currentTarget: tabs[0], key, preventDefault() {} });
    assert.equal(tabs.find((tab) => tab.classList.contains("active")).dataset.settingsTab, expected);
  }
  context.settingsTest.moveSettingsTab({ currentTarget: element("not-a-tab"), key: "ArrowRight", preventDefault() { throw new Error("non-tabs are ignored"); } });

  context.toolRail.orientation = "vertical";
  for (const { target, key, expected } of [
    { target: element("#brushTool"), key: "ArrowDown", expected: "#bucketTool" },
    { target: element("#bucketTool"), key: "ArrowUp", expected: "#brushTool" },
  ]) {
    context.settingsTest.handleToolRailKeydown({ target, key, preventDefault() {} });
    assert.equal(context.focused, element(expected));
  }
  context.toolRail.orientation = "horizontal";
  for (const item of ["#brushTool", "#bucketTool", "#mosaicEraserTool", "#boundaryTool", "#eraserTool", "#excludeBucketTool", "#excludeEraserTool", "#singleViewButton", "#compareViewButton", "#fitButton", "#undoButton", "#redoButton", "#mosaicPreviewButton"]) element(item).tabIndex = -1;
  context.settingsTest.setToolRailTabStop();
  assert.equal(element("#brushTool").tabIndex, 0, "a missing roving tab stop falls back to the first enabled tool");

  state.settingsStatus = { runtimeBackend: "cpu", gpus: [{ id: 7, name: "Fallback", totalMemory: 0, supported: true }] };
  element("#settingsGpuDevice").options.length = 0;
  context.settingsTest.renderSettingsStatus();
  assert.equal(element("#settingsGpuDevice").options[0].value, "7", "status rendering falls back to its saved GPU list");

  context.busy = true;
  const modalBeforeBusyOpen = context.modal;
  await context.settingsTest.openSettings();
  assert.equal(context.modal, modalBeforeBusyOpen, "busy work prevents opening settings");
  context.busy = false;

  let translations = 0;
  context.loadTranslations = async () => { translations += 1; };
  state.settings = { general: { language: "ja" }, models: { gpu_device: 0 }, display: {}, detection: { threshold: 0.5, parallelism: 2, targets: ["penis"] }, editing: { fill_color_tolerance: 20 } };
  context.validateDetectionTargets = () => true;
  element("#settingsDefaultOutputDirectory").value = "G:\\output";
  context.api = async (url) => {
    if (url === "/api/settings?status=0") return { settings: { general: { language: "en", shortcuts_enabled: true }, display: { mosaic_preview: false } }, version: "v2" };
    throw new Error(`unexpected ${url}`);
  };
  await context.settingsTest.saveSettings({ preventDefault() {} });
  assert.equal(translations, 1, "saving reloads translations when its language changes");
  context.api = async () => { throw new Error("reset failed"); };
  await context.settingsTest.resetSettings();
  assert.equal(errors.at(-1)[0].message, "reset failed", "reset failures stay anchored to their action");

  assert.equal(context.settingsTest.samTypeFromPath(""), null, "an empty model path has no SAM variant");
  element("#settingsSamType").value = "vit_l";
  context.api = async () => ({ path: "models/custom-checkpoint.pth" });
  await context.settingsTest.chooseSettingsModelFile(modelPickers[0]);
  assert.equal(element("#settingsSamModel").value, "models/custom-checkpoint.pth", "unlabelled SAM files retain the selected variant");
  context.api = async () => ({ path: "models/target.onnx" });
  await context.settingsTest.chooseSettingsModelFile(modelPickers[1]);
  assert.equal(element("#settingsTargetModel").value, "models/target.onnx", "non-SAM pickers update their own input");

  context.settingsTest.renderModelDownload({ expected: 0, received: 99, state: "failed", paths: {}, current: "custom", phase: "", completed: 0, total: 0 });
  assert.equal(errors.at(-1)[0].code, "internal_error", "failed downloads without a code use the generic failure message");
  context.settingsTest.renderModelDownload({ expected: 1, received: 1, state: "cancelled", paths: {} });
  context.settingsTest.renderModelDownload({ expected: 1, received: 1, state: "idle", paths: {} });
  context.settingsTest.modelDownloadConfirmation("hand_detection");
  context.api = async (url) => {
    if (url.endsWith("/start")) return { state: "running", expected: 1, received: 0, paths: {} };
    throw new Error("poll failed");
  };
  await context.settingsTest.beginModelDownload();
  await context.settingsTest.refreshModelDownload();
  context.settingsTest.showUnsupportedModelDownload("target");
  await context.settingsTest.beginModelDownload();
  context.settingsTest.modelDownloadConfirmation("sam");
  context.api = async () => { throw new Error("start failed"); };
  await context.settingsTest.beginModelDownload();
  assert.equal(errors.at(-1)[0].message, "start failed", "download start failures are actionable");
  assert.equal(element("#modelDownloadStart").hidden, false, "a failed download start restores its retry action");
  assert.equal(element("#modelDownloadSecurity").hidden, false, "a failed download start restores its confirmation details");

  element("#settingsDialog").open = true;
  context.modelsTabQuery = true;
  tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.settingsTab === "models"));
  let payloadCall = 0;
  context.settingsPayload = () => {
    payloadCall += 1;
    if (payloadCall === 2) throw new Error("settings changed while checking");
    return { revision: payloadCall };
  };
  context.api = async () => ({ status: { runtimeBackend: "cpu", gpus: [] } });
  await context.settingsTest.refreshSettingsStatus();
  payloadCall = 0;
  context.settingsPayload = () => ({ revision: ++payloadCall });
  await context.settingsTest.refreshSettingsStatus();

  context.api = async () => ({ available: true, current: "v3" });
  await context.settingsTest.checkForUpdate();
  assert.equal(element("#updateStatus").textContent, "update.available", "available updates use the available status message");
  await context.settingsTest.checkForUpdate({ silent: true });
  assert.equal(element("#updateNotification").popoverOpen, true);
  context.api = async () => ({ available: false, current: "v3" });
  await context.settingsTest.checkForUpdate({ silent: true });
  assert.equal(element("#updateNotification").popoverOpen, false);
  assert.equal(element("#updateToast").hidden, true);
  context.api = async () => ({ available: true, current: "v3", latest: "v4" });
  await context.settingsTest.checkForUpdate();
  context.confirmAction = async () => false;
  await context.settingsTest.startUpdate();
  let updateStarted = false;
  context.confirmAction = async () => true;
  context.api = async (url) => { updateStarted = url === "/api/update/start"; return {}; };
  await context.settingsTest.startUpdate();
  assert.equal(updateStarted, true, "confirmed updates start the update request");
});

nodeTest("SD-064 model preparation dialog preserves the selected model value", () => {
  element("#settingsNtd11Model").value = "G:\\models\\ntd11.onnx";
  context.settingsTest.showUnsupportedModelDownload("ntd11");
  assert.equal(element("#settingsNtd11Model").value, "G:\\models\\ntd11.onnx");
});

nodeTest("SD-066 model download confirmation identifies its target and start action", () => {
  element("#settingsSamType").value = "vit_b";
  context.settingsTest.modelDownloadConfirmation("sam");
  assert.equal(element("#modelDownloadStart").hidden, false);
  assert.equal(element("#modelDownloadActions").hidden, false);
});

nodeTest("SD-067 completed model download publishes the acquired path", () => {
  context.settingsTest.renderModelDownload({ state: "running", expected: 10, received: 4, completed: 0, total: 1, current: "hand_detection", phase: "download", paths: {} });
  assert.equal(element("#modelDownloadProgress").hidden, false);
  assert.equal(element("#modelDownloadProgress").value, 4);
  assert.equal(element("#modelDownloadProgress").max, 10);
  context.settingsTest.renderModelDownload({ state: "complete", expected: 1, received: 1, completed: 1, total: 1, paths: { hand_detection: "G:\\models\\hand.onnx" } });
  assert.equal(element("#settingsHandModel").value, "G:\\models\\hand.onnx");
  assert.equal(element("#modelDownloadCancel").hidden, true);
});

nodeTest("SD-068 cancelled model download never publishes an unfinished path", () => {
  element("#settingsHandModel").value = "";
  context.settingsTest.renderModelDownload({ state: "cancelled", expected: 10, received: 4, completed: 0, total: 1, paths: {} });
  assert.equal(element("#settingsHandModel").value, "");
  assert.equal(element("#modelDownloadCancel").hidden, true);
  assert.notEqual(element("#modelDownloadStatus").textContent, "");
});

nodeTest("SD-069 model download polling failure is visible and leaves no acquired path", async () => {
  element("#settingsHandModel").value = "";
  const before = errors.length;
  context.api = async () => { throw new Error("download status failed"); };
  await context.settingsTest.refreshModelDownload();
  assert.equal(errors.length, before + 1);
  assert.equal(element("#settingsHandModel").value, "");
});
