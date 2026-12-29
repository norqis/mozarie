"use strict";

// Browser-shaped coverage for the application startup, shared state helpers,
// and detection save paths.  These tests deliberately drive public behaviour
// through the same functions that the page uses rather than duplicating their
// decisions in test-only helpers.
const assert = require("node:assert/strict");
const nodeTest = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const jsRoot = path.join(__dirname, "..", "..", "static", "js");

class Element {
  constructor(id = "") {
    this.id = id;
    this.value = "";
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.checked = false;
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.listenerLists = new Map();
    this.attributes = new Map();
    this.className = "";
    this.isConnected = true;
    this.offsetParent = {};
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  addEventListener(name, callback) {
    const callbacks = this.listenerLists.get(name) || [];
    callbacks.push(callback); this.listenerLists.set(name, callbacks); this.listeners.set(name, callback);
  }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
  focus() { this.focused = true; }
  close() { this.open = false; }
  showModal() { this.open = true; }
  showPopover() { this.open = true; }
  hidePopover() { this.open = false; }
  matches(selector) { return selector === ":popover-open" ? this.open : false; }
  contains(node) { return node === this; }
  closest() { return this; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; }
  getContext() { return { clearRect() {}, drawImage() {}, getImageData() { return { data: new Uint8ClampedArray(4) }; } }; }
  setPointerCapture(pointerId) { this.pointerId = pointerId; }
  hasPointerCapture(pointerId) { return this.pointerId === pointerId; }
  releasePointerCapture(pointerId) { if (this.pointerId === pointerId) this.pointerId = null; }
}

function browserFixture() {
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id);
  };
  const document = {
    activeElement: null,
    body: new Element("body"),
    documentElement: new Element("html"),
    visibilityState: "hidden",
    querySelector(selector) {
      if (selector === 'meta[name="mozarie-token"]') return null;
      return element(selector);
    },
    querySelectorAll() { return []; },
    listeners: new Map(),
    addEventListener(name, callback) { this.listeners.set(name, callback); },
    createElement() { return new Element("created"); },
  };
  return { document, element, elements };
}

async function testBoundApplicationEvents() {
  const { document, element } = browserFixture();
  const calls = [];
  const state = {
    settings: { general: { language: "ja" } }, settingsStatus: {}, images: [{ id: "one", hidden: false }],
    currentId: "one", currentImage: { id: "one" }, view: { scale: 1, x: 0, y: 0 },
    displayMode: "compare", compareSplit: .5, tool: "brush", polygonPoints: [], boundaryDrafts: [],
    polygonDragIndex: -1, drawing: false, panning: false, importing: false, galleryCollapsed: false,
    inspectorCollapsed: false, pendingDetectionTargetIds: [], processing: null, browserSave: null,
  };
  const groups = new Map();
  const group = (selector, ids) => {
    const items = ids.map((id) => element(id)); groups.set(selector, items); return items;
  };
  group("dialog", ["#settingsDialog", "#detectDialog", "#applyDialog", "#singleSaveDialog", "#confirmDialog", "#processingDialog", "#modelHelpDialog", "#mosaicHelpDialog"]);
  group("[data-model-picker]", ["picker"]); group("[data-model-download]", ["downloader"]); element("downloader").dataset.modelDownload = "hand";
  group('[data-settings-panel="models"] input, [data-settings-panel="models"] select', ["modelControl"]);
  group('input[name="settingsSamVariant"]', ["samVariant"]); element("samVariant").checked = true; element("samVariant").value = "vit_h";
  group("[data-model-help]", ["help-target", "help-fluid"]); element("help-target").dataset.modelHelp = "target"; element("help-fluid").dataset.modelHelp = "fluid";
  group(".settings-tab", ["settings-tab"]); element("settings-tab").dataset.settingsTab = "models";
  group("[data-model-toggle]", ["toggle-hand"]); element("toggle-hand").dataset.modelToggle = "hand_detection"; element("toggle-hand").checked = true;
  group("#dialogTargetPenis, #dialogTargetPussy", ["dialogTargetPussy", "targetPenis"]); element("dialogTargetPussy").checked = true; element("targetPenis").checked = true;
  group("[data-detection-image-filter]", ["detectionFilter"]); element("detectionFilter").dataset.detectionImageFilter = "unreviewed"; element("detectionFilter").checked = true;
  group("[data-apply-image-filter]", ["applyFilter"]); element("applyFilter").dataset.applyImageFilter = "masked"; element("applyFilter").checked = true;
  group('input[name="batchSaveMode"]', ["batchMode"]); group('input[name="singleSaveMode"]', ["singleMode"]);
  group("[data-selection-action]", ["selectionAction"]); element("selectionAction").dataset.selectionAction = "review";
  group("[data-candidate-batch]", ["candidateBatch"]); element("candidateBatch").dataset.candidateBatch = "apply:toggle";
  group("[data-candidate-display-toggle]", ["candidateDisplay"]); element("candidateDisplay").dataset.candidateDisplayToggle = "apply";
  group("[data-candidate-effective-toggle]", ["candidateEffective"]); element("candidateEffective").dataset.candidateEffectiveToggle = "apply";
  group("[data-shortcut-action]", ["shortcutAction"]); element("shortcutAction").dataset.shortcutAction = "next"; element("shortcutAction").value = "N";
  group("[data-shortcut-enabled]", ["shortcutEnabled"]); element("shortcutEnabled").dataset.shortcutEnabled = "next"; element("shortcutEnabled").checked = true;
  group("[data-gallery-filter]", ["galleryFilter"]); element("galleryFilter").dataset.galleryFilter = "masked"; element("galleryFilter").checked = true;
  group("[data-gallery-filter]:checked", ["galleryFilter"]);
  group("[data-overview-filter]", ["overviewFilter"]); element("overviewFilter").dataset.overviewFilter = "masked"; element("overviewFilter").checked = true;
  group("[data-overview-filter]:checked", ["overviewFilter"]);
  const originalAll = document.querySelectorAll;
  document.querySelectorAll = (selector) => groups.get(selector) || originalAll.call(document, selector);
  const window = { listeners: new Map(), innerWidth: 1440, addEventListener(name, callback) { this.listeners.set(name, callback); } };
  const note = (name) => (...args) => { calls.push([name, ...args]); };
  const context = {
    console, Promise, Map, Set, WeakMap, Array, Object, Number, String, Boolean, Math, JSON, Error,
    document, window, navigator: { clipboard: { writeText: async () => {} } }, state, canvas: element("#editorCanvas"),
    stage: element("#canvasStage"), toolRail: element("#canvasToolRail"), $: (selector) => element(selector),
    requestAnimationFrame(callback) { callback(); }, setTimeout(callback) { callback(); return 1; }, clearTimeout() {},
    isBusy: () => Boolean(context.busy), activeDetection: () => Boolean(context.detecting), t: (key) => key,
    setTimeout(callback) { callback(); return 1; }, api: async () => ({ kind: "detect", state: "running" }), currentRecord: () => state.currentImage,
    isHidden: (image) => Boolean(image?.hidden), isReviewed: () => false, currentImageActionPending: () => false, hasDurableHistory: () => false, isProcessableImage: (image) => Boolean(image && !image.hidden), processableImages: (images = state.images) => images.filter((image) => !image.hidden), allImageDetectionTargets: (images = state.images) => images.filter((image) => !image.hidden), pointFromEvent: (event) => ({ x: event.clientX || 1, y: event.clientY || 1 }),
    clampPoint: (point) => point, compareEventSide: () => "right", compareEventOffset: () => 0, normaliseDivisor: () => 32,
    compareSplitLimits: () => ({ fixed: false, minimum: .2, maximum: .8 }), clampCompareSplit: (value) => Math.max(.2, Math.min(.8, value)), persistCompareSplit: note("persistCompareSplit"),
    detectionTargets: () => ["penis"], persistedDetectionTargets: () => ["penis"], detectionConfidence: () => .5,
    persistedFluidColorFill: () => ({ enabled: true, tolerance: 26 }), canDetectBoundary: () => Boolean(context.canBoundary),
    hasBoundaryDraft: () => Boolean(context.hasDraft), polygonVertexAt: () => -1, completedPolygonVertexAt: () => null,
    polygonIsValid: () => true, polygonRoi: () => ({ left: 1 }), roiFromPoints: () => ({ left: 1 }), pointForRoi: () => ({ x: 1, y: 1 }),
    rectangleDraftAt: () => null, boundaryDragStarted: () => true, imageHasMask: () => true,
  };
  const submitRenameImage = note("submitRenameImage");
  context.submitRenameImage = submitRenameImage;
  for (const name of [
    "openSettings", "selectSettingsTab", "moveSettingsTab", "saveSettings", "resetSettings", "chooseSettingsOutputDirectory", "chooseSettingsModelFile", "startModelDownload", "cancelModelDownload", "beginModelDownload", "syncProviderSelection", "markModelStatusDirty", "selectSamVariant", "startUpdate", "handleToolRailKeydown", "setToolRailTabStop", "setModelCardEnabled", "setHandSegmentationAvailable", "setPrecisionDetectionEnabled", "refreshSettingsStatus", "setFluidExclusionEnabled", "pickImageFiles", "pickImageDirectory", "importDroppedFiles", "loadFolder", "openDetectionDialog", "validateDetectionTargets", "syncDetectionDialog", "resetDetectionDialogState", "runDetection", "saveAll", "saveCurrent", "setDisplayMode", "fitImage", "updateCompareSplitter", "render", "updateBrushCursor", "updateBrushSize", "setHidden", "clearMasks", "closeBatchMoreMenus", "closeFilterPopovers", "syncResourceOwnership", "clearCatalog", "renderGallery", "setViewMode", "runNavigationAction", "moveCurrentBy", "reviewAndMoveNext", "removeImageFromCatalog", "removeImagesFromList", "removeContextImagesFromList", "hideAndMoveNext", "runSelectionAction", "clearBatchSelection", "renderOverview", "updateSelectionActionBar", "batchCandidateOperation", "toggleCandidateDisplay", "toggleCandidateEffective", "renderShortcutBindings", "setTool", "setBoundaryModeMenuOpen", "addBoundaryCandidate", "cancelBoundary", "undoBoundaryDraft", "setMosaicPreviewEnabled", "requestMosaicPreview", "updateBlockSizeDisplay", "setDetectionConfidence", "syncDetectionTargetSwitch", "syncDetectionFluidColorFill", "validateDetectionFluidColorFill", "startDetectionFromDialog", "restoreSnapshot", "resizeRenderCanvas", "refreshApplyTargets", "chooseOutputDirectory", "syncApplyMode", "controlApply", "startApplyFromDialog", "chooseSingleOutputDirectory", "syncSingleSaveMode", "startSingleSave", "showProcessing", "updateProgress", "scheduleJobPoll", "showUserError", "cancelDetection", "setReviewed", "closeCatalogContextMenu", "copyContextMenuImagePath", "setGalleryDropOverlay", "beginBoundaryBrushStroke", "appendBoundaryBrushPoint", "beginManualStroke", "appendManualStrokePoint", "fillAt", "completeManualStroke", "cancelManualStroke", "completeBoundaryBrushStroke", "flushRender", "focusElement", "closeBoundaryModeMenu", "cancelFillWork", "handleWindowKeydown", "addBoundaryDraft", "loadTranslations", "updateBoundaryActions", "setSettingsForm", "initCandidatePaddingPopover", "initCatalogReorder"
  ]) context[name] = note(name);
  context.openAllDetectionDialog = note("openAllDetectionDialog");
  context.openSettings = async () => { calls.push(["openSettings"]); };
  context.reconcileOverviewSelection = note("reconcileOverviewSelection");
  context.manualCanvasInputLocked = () => false;
  context.catalogStagingEditsActive = () => false;
  context.queueImageMutation = async (_imageId, mutation) => mutation();
  context.saveWorkspaceFlagNow = async () => true;
  context.recordHistoryOperation = note("recordHistoryOperation");
  context.toolRailItems = () => [element("toolRailItem")]; context.modelDownloadPoll = null;
  const coreSource = fs.readFileSync(path.join(jsRoot, "core.js"), "utf8");
  const keyboardTargetHelpers = coreSource.match(/function hasOpenDialog\(\)[\s\S]*?(?=function isTextEditableTarget\()/)?.[0];
  assert.ok(keyboardTargetHelpers, "the event fixture loads the product dialog and editable-target helpers");
  vm.runInNewContext(keyboardTargetHelpers, context, { filename: path.join(jsRoot, "core.js") });
  const source = fs.readFileSync(path.join(jsRoot, "app.js"), "utf8");
  vm.runInNewContext(fs.readFileSync(path.join(jsRoot, "area-fill.js"), "utf8"), context, { filename: "area-fill.js" });
  vm.runInNewContext(source, context, { filename: path.join(jsRoot, "app.js") });
  vm.runInNewContext("globalThis.appEvents={ bindEvents };", context, { filename: "test-app-events-exports.js" });
  context.appEvents.bindEvents();
  assert.equal(element("#renameImageForm").listeners.get("submit"), submitRenameImage, "renameImageForm binds the supplied rename submit collaborator");
  const event = (extra = {}) => ({ button: 0, pointerId: 1, clientX: 5, clientY: 5, buttons: 1, isPrimary: true, target: null, currentTarget: null, preventDefault() { this.prevented = true; }, ...extra });
  const beforeUnload = event();
  window.listeners.get("beforeunload")(beforeUnload);
  assert.equal(beforeUnload.prevented, true, "browser leave requests a native confirmation");
  assert.equal(beforeUnload.returnValue, true, "browser leave also sets the compatibility confirmation flag");
  const fire = async (id, name, extra) => { const callback = element(id).listeners.get(name); assert.ok(callback, `${id} ${name} is bound`); await callback(event(extra)); };

  for (const id of ["#settingsButton", "#updateToast", "#settingsCloseButton", "picker", "downloader", "#modelDownloadCancel", "#modelDownloadStart", "#modelDownloadCopy", "#modelDownloadClose", "#checkUpdateButton", "help-target", "help-fluid", "#modelHelpCopy", "#modelHelpCloseButton", "#pickImages", "#pickFolderFiles", "#loadFolderButton", "#detectAllButton", "#detectCurrentButton", "#detectionSettingsButton", "#saveAllButton", "#saveButton", "#singleViewButton", "#compareViewButton", "#fitButton", "#removeCurrentImageButton", "#clearCurrentMasksButton", "#clearAllMasksButton", "#clearCatalogButton", "#overviewButton", "#closeOverviewButton", "#previousImageButton", "#nextImageButton", "#reviewAndNextButton", "#removeAndNextButton", "#removeFromListButton", "#hideAndNextButton", "selectionAction", "#selectionClearButton", "#batchModeButton", "candidateBatch", "candidateDisplay", "candidateEffective", "#brushTool", "#mosaicEraserTool", "#eraserTool", "#excludeEraserTool", "#boundaryTool", "#bucketTool", "#excludeBucketTool", "#rectangleTool", "#polygonTool", "#boundaryBrushTool", "#boundaryCancelButton", "#mosaicPreviewButton", "#undoButton", "#redoButton", "#collapseGalleryButton", "#collapseInspectorButton", "#chooseOutputDirectoryButton", "#mosaicHelpButton", "#mosaicHelpCloseButton", "#applyCloseButton", "#applyCancelButton", "#singleSaveChooseOutputDirectoryButton", "#singleSaveCloseButton", "#toggleReviewMenuItem", "#copyImagePathMenuItem", "#removeImageMenuItem", "#removeFromListMenuItem"]) await fire(id, "click");
  const detectionSettingsCall = calls.find(([name, , options]) => name === "openDetectionDialog" && options?.settingsOnly);
  assert.equal(detectionSettingsCall?.[1].length, 0, "detection settings opens without selecting images to process");
  assert.equal(calls.find(([name]) => name === "removeImagesFromList")?.[1][0], state.currentImage, "the footer list removal uses the current record");
  assert.ok(calls.some(([name]) => name === "removeContextImagesFromList"), "context list removal uses its selection-aware action");
  context.canBoundary = false; await fire("#boundaryDetectButton", "click"); context.canBoundary = true; await fire("#boundaryDetectButton", "click");
  await fire("#settingsProvider", "change"); await fire("modelControl", "input"); await fire("modelControl", "change"); await fire("samVariant", "change"); await fire("toggle-hand", "change"); await fire("#settingsPrecisionToggle", "change"); await fire("#settingsFluidToggle", "change");
  await fire("#folderPath", "keydown", { key: "Enter" }); await fire("galleryFilter", "change"); await fire("overviewFilter", "change"); await fire("#overviewQuery", "input", { target: { value: "cowgirl" } }); await fire("#overviewFolder", "change", { target: { value: "folder" } });
  await fire("#brushSize", "input"); await fire("#divisor", "input"); await fire("#applyDivisor", "input"); await fire("#detectConfidenceRange", "input"); await fire("#detectConfidenceNumber", "input"); await fire("dialogTargetPussy", "change"); await fire("targetPenis", "change"); await fire("detectionFilter", "change");
  await fire("#detectForm", "submit"); await fire("#detectCancelButton", "click"); await fire("#applyForm", "submit"); await fire("batchMode", "change"); await fire("applyFilter", "change"); await fire("#singleSaveForm", "submit"); await fire("singleMode", "change"); await fire("#settingsLanguage", "change", { target: { value: "en" } });
  state.processing = { kind: "import", state: "running" }; state.importSession = {}; await fire("#processingPauseButton", "click"); await fire("#processingCancelButton", "click"); state.processing = { kind: "detect", state: "paused" }; element("#processingCancelButton").disabled = false; await fire("#processingPauseButton", "click"); await fire("#processingCancelButton", "click");
  await fire("#gallery", "dragenter", { dataTransfer: { types: ["Files"] } }); await fire("#gallery", "dragover", { dataTransfer: { types: ["Files"] } }); await fire("#gallery", "dragleave", { relatedTarget: null }); await fire("#gallery", "drop", { dataTransfer: { files: [{}] } });
  const canvas = context.canvas; await canvas.listeners.get("contextmenu")(event()); state.tool = "brush"; await canvas.listeners.get("pointerdown")(event()); await canvas.listeners.get("pointermove")(event({ getCoalescedEvents: () => [event()] })); await canvas.listeners.get("pointerup")(event()); await canvas.listeners.get("pointerdown")(event({ button: 1 })); await canvas.listeners.get("pointermove")(event()); await canvas.listeners.get("pointercancel")(event());
  state.tool = "boundary"; await canvas.listeners.get("pointerdown")(event()); await canvas.listeners.get("pointermove")(event()); await canvas.listeners.get("pointerup")(event()); state.tool = "boundary_brush"; await canvas.listeners.get("pointerdown")(event()); await canvas.listeners.get("pointerup")(event()); state.tool = "bucket"; await canvas.listeners.get("pointerdown")(event()); await canvas.listeners.get("wheel")(event({ shiftKey: true, deltaY: -1 })); await canvas.listeners.get("wheel")(event({ shiftKey: false, deltaY: 1 })); await canvas.listeners.get("pointerleave")(event());
  const keydown = window.listeners.get("keydown"); state.fillWorker = {}; await keydown(event({ key: "Escape" })); state.fillWorker = null; element("#boundaryModeMenu").hidden = false; await keydown(event({ key: "Escape" })); element("#boundaryModeMenu").hidden = true; context.hasDraft = true; await keydown(event({ key: "Enter" })); element("#catalogContextMenu").open = true; const menuItems = [element("menu1"), element("menu2")]; element("#catalogContextMenu").querySelectorAll = () => menuItems; document.activeElement = menuItems[0]; for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "Tab", "Escape"]) await keydown(event({ key }));
  await document.listeners.get("dragover")(event({ dataTransfer: { types: ["Files"] } })); await document.listeners.get("drop")(event({ dataTransfer: { files: [{}] } })); await window.listeners.get("dragend")(); await document.listeners.get("pointerdown")(event({ target: null }));
  const settingsDialog = element("#settingsDialog"); const modalFirst = element("modalFirst"); const modalLast = element("modalLast"); modalFirst.closest = modalLast.closest = () => null; settingsDialog.querySelectorAll = () => [modalFirst, modalLast];
  settingsDialog.contains = (node) => node === modalFirst || node === modalLast; document.activeElement = modalLast; await fire("#settingsDialog", "keydown", { key: "Tab", currentTarget: settingsDialog }); document.activeElement = modalFirst; await fire("#settingsDialog", "keydown", { key: "Tab", shiftKey: true, currentTarget: settingsDialog }); await fire("#settingsDialog", "keydown", { key: "Tab", currentTarget: settingsDialog }); settingsDialog.querySelectorAll = () => []; await fire("#settingsDialog", "keydown", { key: "Tab", currentTarget: settingsDialog });
  document.activeElement = element("invoker"); await fire("help-target", "click"); element("#modelHelpDialog").open = false; await element("#modelHelpDialog").listenerLists.get("close")[0](event()); element("#modelHelpDialog").open = true; await element("#modelHelpDialog").listenerLists.get("close")[0](event()); element("#modelHelpDialog").open = false; state.settings = { models: {}, display: {}, detection: {}, general: { language: "ja" } }; await element("#settingsDialog").listenerLists.get("close")[0](event()); await fire("#settingsDialog", "close");
  await fire("#settingsDialog", "cancel"); await fire("#modelHelpDialog", "cancel"); await fire("#detectDialog", "cancel"); await fire("#applyDialog", "cancel"); state.applyRunning = true; await fire("#applyDialog", "cancel"); state.applyRunning = false; await fire("#singleSaveDialog", "cancel"); state.saving = true; await fire("#singleSaveDialog", "cancel"); state.saving = false; await fire("#confirmDialog", "cancel"); await fire("#processingDialog", "cancel"); context.modelDownloadPoll = {}; await fire("#modelDownloadDialog", "cancel"); context.modelDownloadPoll = null; await fire("#modelDownloadDialog", "cancel");
  for (const dialogId of ["#settingsDialog", "#modelHelpDialog", "#detectDialog", "#mosaicHelpDialog", "#applyDialog", "#singleSaveDialog", "#confirmDialog"]) { const dialog = element(dialogId); await fire(dialogId, "pointerdown", { target: dialog, clientX: -1, clientY: -1 }); await fire(dialogId, "pointerup", { target: dialog, clientX: -1, clientY: -1 }); await fire(dialogId, "pointerdown", { target: dialog, clientX: -1, clientY: -1, pointerId: 2 }); await fire(dialogId, "pointercancel", { target: dialog, pointerId: 2 }); }
  await element("#compareSplitter").listeners.get("keydown")(event({ key: "x" })); state.browserSave = { paused: true }; await fire("#applyPauseButton", "click"); state.browserSave = null; state.job = { state: "paused" }; await fire("#applyPauseButton", "click"); state.job = null;
  state.processing = null; await fire("#processingPauseButton", "click"); await fire("#processingCancelButton", "click"); state.processing = { kind: "import", state: "running" }; state.importSession = null; await fire("#processingPauseButton", "click"); state.processing = { kind: "detect", state: "running" }; context.api = async () => { throw new Error("offline"); }; await fire("#processingPauseButton", "click"); context.api = async () => ({ kind: "detect", state: "running" });
  state.processing = { kind: "detect", state: "running", total: 3, processed: 3 };
  element("#processingPauseButton").disabled = true;
  let publicationPauseRequests = 0;
  context.api = async () => { publicationPauseRequests += 1; return { kind: "detect", state: "running" }; };
  await fire("#processingPauseButton", "click");
  assert.equal(publicationPauseRequests, 0, "a disabled publication-wait pause control cannot send a rejected pause request");
  context.busy = true; await fire("galleryFilter", "change"); await fire("overviewFilter", "change"); await fire("#divisor", "input"); await fire("#fitButton", "click"); await element("#editorCanvas").listeners.get("pointerdown")(event()); context.busy = false;
  context.polygonVertexAt = () => 0; state.tool = "polygon"; state.polygonPoints = [{ x: 1, y: 1 }]; await canvas.listeners.get("pointerdown")(event()); await canvas.listeners.get("pointermove")(event()); await canvas.listeners.get("pointerup")(event()); context.polygonVertexAt = () => -1; state.boundaryDrafts = [{ id: "draft", points: [{ x: 1, y: 1 }], roi: {} }]; context.completedPolygonVertexAt = () => ({ draft: state.boundaryDrafts[0], index: 0 }); await canvas.listeners.get("pointerdown")(event()); state.drawing = true; await canvas.listeners.get("pointermove")(event()); await canvas.listeners.get("pointerup")(event()); context.completedPolygonVertexAt = () => null; state.polygonPoints = [{}, {}, {}]; await canvas.listeners.get("pointerdown")(event()); state.polygonPoints = [{}, {}, {}, {}]; state.drawing = true; await canvas.listeners.get("pointerup")(event());
  state.tool = "brush"; await canvas.listeners.get("pointerdown")(event()); state.activeStroke = {}; await canvas.listeners.get("pointercancel")(event()); await canvas.listeners.get("pointerdown")(event()); state.activeStroke = {}; await canvas.listeners.get("pointerup")(event()); state.tool = "boundary_brush"; await canvas.listeners.get("pointerdown")(event()); state.drawing = true; await canvas.listeners.get("pointermove")(event()); await canvas.listeners.get("pointerup")(event()); await canvas.listeners.get("pointerdown")(event()); state.drawing = true; await canvas.listeners.get("pointercancel")(event()); state.tool = "boundary"; const draft = { id: "rectangle" }; context.rectangleDraftAt = () => draft; await canvas.listeners.get("pointerdown")(event()); await canvas.listeners.get("pointerup")(event()); context.rectangleDraftAt = () => null;
  context.hasDraft = false; element("#catalogContextMenu").open = false; await keydown(event({ key: "q" })); element("#boundaryModeMenu").hidden = false; await document.listeners.get("pointerdown")(event({ target: element("other") })); element("#boundaryModeMenu").hidden = true; element("#catalogContextMenu").open = true; await document.listeners.get("pointerdown")(event({ target: element("other") }));
  await fire("#settingsDialog", "keydown", { key: "Enter", currentTarget: settingsDialog }); document.activeElement = null; await fire("#settingsDialog", "keydown", { key: "Tab", currentTarget: settingsDialog }); context.navigator.clipboard.writeText = async () => { throw new Error("clipboard"); }; await fire("#modelHelpCopy", "click"); context.navigator.clipboard.writeText = async () => {};
  await element("#modelHelpDialog").listenerLists.get("close")[0](event()); state.settings = null; await fire("#settingsDialog", "close");
  const backdrop = element("#settingsDialog"); await fire("#settingsDialog", "pointerdown", { target: element("inside"), clientX: 0, clientY: 0 }); await fire("#settingsDialog", "pointerdown", { target: backdrop, clientX: 0, clientY: 0 }); await fire("#settingsDialog", "pointerdown", { target: backdrop, clientX: 101, clientY: 101, isPrimary: false }); await fire("#settingsDialog", "pointerup", { target: backdrop, clientX: 0, clientY: 0 });
  state.displayMode = "single"; await element("#compareSplitter").listeners.get("pointerdown")(event()); state.displayMode = "compare"; await element("#compareSplitter").listeners.get("pointerdown")(event({ button: 2 })); state.browserSave = { paused: false }; await fire("#applyPauseButton", "click");
  state.processing = { kind: "import", state: "running" }; state.importSession = {}; await fire("#processingPauseButton", "click"); await fire("#processingPauseButton", "click");
  state.contextMenuImageId = "one"; await fire("#toggleReviewMenuItem", "click"); await fire("#removeImageMenuItem", "click"); state.contextMenuImageId = "missing"; await fire("#toggleReviewMenuItem", "click"); await fire("#removeImageMenuItem", "click"); await fire("#gallery", "dragenter", { dataTransfer: { types: [] } }); await fire("#gallery", "dragover", { dataTransfer: { types: [] } }); await canvas.listeners.get("pointerdown")(event({ button: 2 })); context.busy = true; await canvas.listeners.get("pointermove")(event()); context.busy = false; state.gestureDisplaySide = null; state.drawing = false; await canvas.listeners.get("pointermove")(event()); state.currentImage = null; await canvas.listeners.get("wheel")(event({ deltaY: 1 })); state.currentImage = { id: "one" }; await canvas.listeners.get("wheel")(event({ shiftKey: true, deltaY: 1 })); await canvas.listeners.get("wheel")(event({ shiftKey: false, deltaY: -1 }));
  state.tool = "brush"; await canvas.listeners.get("pointerdown")(event()); canvas.releasePointerCapture = () => { throw new Error("released"); }; await canvas.listeners.get("pointerup")(event()); canvas.releasePointerCapture = Element.prototype.releasePointerCapture;
  state.currentImage = { id: "one", width: 10, height: 10 }; state.currentId = "one"; state.drawing = false; state.panning = false; state.activeStroke = null;
  const brushes = ["brush", "mosaic_eraser", "eraser", "exclude_eraser"];
  const seeds = ["bucket", "exclude_bucket", "area_bucket", "exclude_area_bucket", "polygon"];
  element("#brushSize").value = "6";
  context.clampPoint = (point) => ({ x: Math.max(0, Math.min(10, point.x)), y: Math.max(0, Math.min(10, point.y)) });
  context.beginManualStroke = (point) => { state.activeStroke = { points: [point] }; };
  context.appendManualStrokePoint = (point) => { state.activeStroke.points.push(point); };
  for (const tool of seeds) {
    state.tool = tool; state.drawing = false; state.activeStroke = null; state.boundaryStart = null; state.polygonPoints = []; canvas.pointerId = null;
    await canvas.listeners.get("pointerdown")(event({ clientX: -1, clientY: 5 }));
    assert.equal(canvas.pointerId, null, `${tool} does not capture a non-paintable gesture`);
    assert.equal(state.drawing, false);
    assert.equal(state.polygonPoints.length, 0);
  }
  for (const tool of [...brushes, "boundary", "boundary_brush", "area_enclose", "exclude_area_enclose"]) {
    state.tool = tool;
    await canvas.listeners.get("pointerdown")(event({ clientX: -2, clientY: -2 }));
    assert.equal(canvas.pointerId, 1, `${tool} captures a drag starting in the margin`);
    assert.equal(state.activeStroke, null, "no manual stroke until a pixel is reached");
    await canvas.listeners.get("pointercancel")(event());
    assert.equal(canvas.pointerId, null);
    assert.equal(state.drawing, false);
  }
  for (const tool of brushes) {
    state.tool = tool;
    await canvas.listeners.get("pointerdown")(event({ clientX: -10, clientY: 5 }));
    await canvas.listeners.get("pointermove")(event({ clientX: 20, clientY: 5, buttons: 1 }));
    assert.deepEqual(state.activeStroke.points, [{ x: -10, y: 5 }, { x: 20, y: 5 }], `${tool} crosses the whole image between samples`);
    await canvas.listeners.get("pointerup")(event({ clientX: 20, clientY: 5 }));
    state.activeStroke = null;
  }
  element("#brushSize").value = "1";
  await canvas.listeners.get("pointerdown")(event({ clientX: -0.1, clientY: 5.5 }));
  assert.equal(state.activeStroke, null, "a tiny outside click covering no pixel center does not create history");
  await canvas.listeners.get("pointerup")(event({ clientX: -0.1, clientY: 5.5 }));
  element("#catalogContextMenu").open = true; document.activeElement = menuItems[0]; await keydown(event({ key: "Escape" }));
  assert.ok(calls.length > 40, "the listener matrix drives the page actions through DOM events");
}

async function testApplicationStartupPaths() {
  const { document, element } = browserFixture();
  const state = { settings: null, images: [], catalogEpoch: 0, view: { scale: 1, x: 0, y: 0 }, displayMode: "single", compareSplit: .5 };
  const apiResults = [];
  let animationFrame = null;
  let animationFrameRequests = 0;
  const context = {
    console, Promise, Map, Set, Array, Object, Number, String, Boolean, Math, Error,
    document,
    window: { addEventListener() {} },
    state,
    $: (selector) => element(selector),
    canvas: element("#editorCanvas"),
    stage: element("#canvasStage"),
    ResizeObserver: class { observe() {} },
    loadTranslations: async () => true,
    api: async () => {
      const next = apiResults.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    setSettingsForm(settings) { state.settings = settings; },
    showUserError(error) { state.lastError = error; },
    bindEvents: undefined,
    setNavigationShortcutsEnabled() {}, scheduleJobPoll() {}, updateBrushSize() {}, resizeRenderCanvas() {},
    updateHistoryButtons() {}, updateNavigationControls() {}, updateActionButtons() {}, resetCatalog(images) { state.images = images; },
    setStatusKey() {}, checkForUpdate() {}, updateBrushSize() {}, updateBrushCursor() {}, updateCompareSplitter() {}, render() {},
    t: (key) => key, catalogResponse: (data) => data, applyProjectSnapshot() {}, missingNativeSources: () => [], retryProjectSourceCleanup() {}, requestAnimationFrame(callback) { animationFrame = callback; animationFrameRequests += 1; return animationFrameRequests; }, cancelAnimationFrame() { animationFrame = null; }, setTimeout(callback) { callback(); return 1; },
    isBusy: () => false,
    compareEventOffset: () => 0,
    compareSplitLimits: () => ({ fixed: false, minimum: .2, maximum: .8 }), clampCompareSplit: (value) => Math.max(.2, Math.min(.8, value)), persistCompareSplit() {},
    cancelAnimationFrame() {},
    toolRail: element("#canvasToolRail"),
  };
  const submitRenameImage = () => {};
  context.submitRenameImage = submitRenameImage;
  for (const name of [
    "saveSettings", "syncProviderSelection", "handleToolRailKeydown", "loadFolder", "saveAll", "saveCurrent",
    "startDetectionFromDialog", "startApplyFromDialog", "startSingleSave", "chooseSingleOutputDirectory", "syncSingleSaveMode", "rememberedOutputDirectoryHandle", "renderOutputDirectory", "chooseOutputDirectory", "importDroppedFiles", "cancelBoundary",
    "restoreSnapshot", "copyContextMenuImagePath", "modelDownloadPoll", "fitImage", "refreshApplyTargets",
    "restoreCompareSplit", "initCandidatePaddingPopover", "initCatalogReorder", "syncDetectionFluidColorFill", "validateDetectionFluidColorFill", "syncApplyMode",
  ]) context[name] = () => {};
  context.toolRailItems = () => [];
  context.setToolRailTabStop = () => {};
  const coreSource = fs.readFileSync(path.join(jsRoot, "core.js"), "utf8");
  const epochHelper = coreSource.match(/function isCurrentCatalogEpoch\([\s\S]*?(?=function catalogStagingEditsActive\()/)?.[0];
  assert.ok(epochHelper);
  vm.runInNewContext(epochHelper, context, { filename: path.join(jsRoot, "core.js") });
  const source = fs.readFileSync(path.join(jsRoot, "app.js"), "utf8");
  vm.runInNewContext(fs.readFileSync(path.join(jsRoot, "area-fill.js"), "utf8"), context, { filename: "area-fill.js" });
  vm.runInNewContext(source, context, { filename: path.join(jsRoot, "app.js") });
  vm.runInNewContext("globalThis.appCoverage={ initialise, bindEvents };", context, { filename: "test-app-exports.js" });

  // Initial load without the File System Access API uses the browser guidance.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(document.body.textContent, "error.browserUnsupported");

  context.window.showOpenFilePicker = async () => [];
  context.window.showDirectoryPicker = async () => ({});
  apiResults.push(new Error("settings unavailable"));
  await context.appCoverage.initialise();
  assert.equal(state.lastError.message, "settings unavailable");

  apiResults.push({ settings: { general: { shortcuts_enabled: false } }, status: {}, version: "1" }, { images: [{ id: "one" }], root: "" });
  await context.appCoverage.initialise();
  assert.equal(element("#renameImageForm").listeners.get("submit"), submitRenameImage, "startup binds renameImageForm through the supplied collaborator");
  assert.equal(element("#folderPath").value, "");
  assert.equal(state.images.length, 1);
  apiResults.push({ settings: { general: {} }, status: {}, version: "1" }, new Error("image list unavailable"));
  await context.appCoverage.initialise();
  assert.equal(state.lastError.message, "image list unavailable");
  document.visibilityState = "visible";
  apiResults.push({ settings: { general: {} }, status: {}, version: "1" }, { images: [], root: "" });
  await context.appCoverage.initialise();

  // The wheel listener is a real editor interaction and covers both zoom modes.
  state.currentImage = { id: "one" };
  const wheel = context.canvas.listeners.get("wheel");
  wheel({ shiftKey: true, deltaY: -1, preventDefault() {}, clientX: 10, clientY: 10 });
  wheel({ shiftKey: false, deltaY: 1, preventDefault() {}, clientX: 10, clientY: 10 });

  state.displayMode = "compare";
  const splitter = element("#compareSplitter");
  const pointer = (clientX, pointerId = 7) => ({ button: 0, clientX, pointerId, preventDefault() {} });
  const animationFramesBeforeDrag = animationFrameRequests;
  splitter.listeners.get("pointerdown")(pointer(30));
  for (let index = 0; index < 1000; index += 1) splitter.listeners.get("pointermove")(pointer(index === 999 ? 70 : 30 + index % 40));
  assert.equal(animationFrameRequests - animationFramesBeforeDrag, 1, "one thousand pointer moves schedule one animation frame");
  assert.equal(state.compareSplit, .5, "drag movement waits for the next paint frame");
  animationFrame();
  assert.equal(state.compareSplit, .8, "the animation frame applies the latest pointer position through the current splitter bounds");
  splitter.listeners.get("pointerup")(pointer(70));
  assert.equal(splitter.hasPointerCapture(7), false, "splitter pointerup releases capture");
  splitter.listeners.get("pointerdown")(pointer(70));
  splitter.listeners.get("pointermove")(pointer(40)); animationFrame();
  splitter.listeners.get("pointercancel")(pointer(70));
  assert.equal(splitter.hasPointerCapture(7), false, "splitter pointercancel releases capture");
  assert.equal(state.compareSplit, .8, "pointer cancellation restores the ratio from before the drag");
  splitter.listeners.get("pointerdown")(pointer(60)); splitter.listeners.get("lostpointercapture")(pointer(60));
  assert.equal(state.compareSplit, .8, "lost pointer capture also rolls back the unfinished drag");
  splitter.listeners.get("dblclick")({}); assert.equal(state.compareSplit, .5, "double-click restores a 50/50 split");
  for (const event of [
    { key: "ArrowLeft", shiftKey: false, expected: .49 }, { key: "ArrowRight", shiftKey: true, expected: .54 },
    { key: "Home", shiftKey: false, expected: .2 }, { key: "End", shiftKey: false, expected: .8 },
  ]) {
    splitter.listeners.get("keydown")({ ...event, preventDefault() {} });
    assert.equal(state.compareSplit, event.expected, `splitter ${event.key} applies its accessible compare ratio`);
  }
}

async function testCoreBoundaryAndWorkspaceBehaviour() {
  const { document, element } = browserFixture();
  const state = {
    translations: {}, settings: null, status: null, images: [{ id: "one", relativePath: "one.png", hidden: false, reviewed: true }],
    currentId: null, currentImage: null, reviewedImageIds: new Set(["one"]), hiddenImageIds: new Set(),
    maskStatus: new Map(), catalogLoadControllers: new Set([{ abort() {} }]), imageInflight: new Map(), candidateInflight: new Map(),
    prefetchQueue: [], prefetchTimer: null, workspaceFlagPending: new Map(), candidateUpdateChains: new Map(), candidateBatchPending: new Set(),
    selectedImageIds: new Set(), viewMode: "edit", applyTargetIds: [], candidates: [], manualMaskPresent: false,
    saving: false, saveStarting: false, detectionStarting: false, masksClearing: false, catalogMutation: false, boundaryPending: false,
    importing: false, drawing: false, panning: false, boundaryDragging: false,
  };
  const canvas = element("#editorCanvas");
  const context = {
    console, Promise, Map, Set, Array, Object, Number, String, Boolean, Math, Error, Uint8ClampedArray,
    document, window: { addEventListener() {} }, state, canvas, stage: element("#canvasStage"), $: (selector) => element(selector),
    clearTimeout() {}, setTimeout() {}, fetch: async () => ({ ok: false, json: async () => ({}) }),
    uiRefreshes: [], renderModelStatus() {}, renderCatalogViews() {}, renderCandidates() { context.uiRefreshes.push("candidates"); }, render() {}, renderGallery() {}, renderOverview() {},
    renderStatus() {}, updateBoundaryActions() {}, updateNavigationControls() {}, updateHistoryButtons() {}, updateSelectionActionBar() {},
    updateCandidateStatus() {}, syncApplyMode() {}, updateProgress() {}, syncDetectionActions() {}, updateCandidateBatchButtons() {},
    refreshMaskStatus: () => false, selectImage() {}, imageAssetVersion: () => 0, canvasHasPixels: () => false,
    applyRestrictionMessage: () => "", candidateDisplayIdsForRole: () => [], queueWorkspaceFlags: () => Promise.reject(new Error("write failed")),
    showModalFromInvoker() {}, showConnectionFailure() {}, releaseMosaicPreview() {}, requestMosaicPreview() {},
    closeBoundaryModeMenu() {}, closeCatalogContextMenu() {}, releaseImageCaches() {}, clearCandidateBlink() {}, clearEditor() {}, resetCatalogWindows() {}, flushAllWorkspaceMutations: async () => {},
    isBusy: () => false, catalogStagingEditsActive: () => false, currentImageActionPending: () => false, currentRecord: () => state.images.find((image) => image.id === state.currentId) || null,
    isProcessableImage: (image) => Boolean(image && !image.hidden), candidateControlLocked: () => false, manualLayerPresence: () => ({ hasManualExclude: false, hasManualExclusionErase: false }),
    processableImages: (images = state.images) => images.filter((image) => !image.hidden), imageHasMask: () => false, closeFilterPopovers() {}, selectedSaveMode: () => "copy",
    galleryFilteredImages: () => state.images, canRemoveCurrentImage: () => false, updateSelectionProcessActions() {}, hasDurableHistory: () => false, syncFlipControls() {}, projectNameMode: "", sourceIncompatible: false,
    forgetThumbnail() {},
  };
  const source = fs.readFileSync(path.join(jsRoot, "core.js"), "utf8");
  vm.runInNewContext(source, context, { filename: path.join(jsRoot, "core.js") });
  vm.runInNewContext("globalThis.coreCoverage={ state, t, validCandidateTokens, showUserError, responseError, loadTranslations, api, setStatus, setStatusKey, showProcessing, progressText, processingCurrentPath, catalogRecordMatches, cancelFillWork, abortCatalogLoads, publishWorkspaceFlags, saveWorkspaceFlag, saveTargets, setHidden, selectCatalogImage, refreshReviewViews, setReviewed, refreshCurrentReviewAndMask, clearBoundaryConstruction, updateActionButtons, updateCandidateBatchButtons, setMosaicPreviewEnabled, loadFolder, formatDuration, normaliseDetectionConfidence, normaliseDivisor, calculatedBlockSize, isBusy, resetCatalog };", context, { filename: "test-core-exports.js" });
  const test = context.coreCoverage;
  const coreState = test.state;
  Object.assign(coreState, state);
  coreState.workspaceFlagPending = new Map();
  coreState.transformPending = true;
  assert.equal(test.isBusy(), true, "an image transform participates in the shared busy lock used by save, detection, and candidate controls");
  coreState.transformPending = false;
  assert.equal(test.isBusy(), false, "transform completion releases the shared busy lock");
  coreState.outputDirectoryCommitPending = true;
  assert.equal(test.isBusy(), true, "committing a manual output directory locks save and edit actions until its settings write settles");
  coreState.outputDirectoryCommitPending = false;
  coreState.outputDirectoryPicking = true;
  assert.equal(test.isBusy(), true, "the output-directory picker shares the same lock while its request is pending");
  coreState.outputDirectoryPicking = false;
  assert.equal(test.isBusy(), false, "output-directory controls release only after their pending request finishes");
  coreState.galleryFilter = new Set(["masked"]); coreState.overviewFilter = new Set(["reviewed"]); coreState.overviewQuery = "old project query";
  const catalogFilterControls = [element("galleryFilter"), element("overviewFilter")];
  catalogFilterControls.forEach((control) => { control.checked = true; }); element("#overviewQuery").value = "old project query";
  const catalogQuerySelectorAll = document.querySelectorAll;
  document.querySelectorAll = (selector) => selector === "[data-gallery-filter], [data-overview-filter]" ? catalogFilterControls : catalogQuerySelectorAll.call(document, selector);
  test.resetCatalog([{ id: "other", relativePath: "other.png" }], "C:/other");
  document.querySelectorAll = catalogQuerySelectorAll;
  assert.deepEqual([...coreState.galleryFilter], [], "a catalog replacement clears the prior gallery filter");
  assert.deepEqual([...coreState.overviewFilter], [], "a catalog replacement clears the prior overview filter");
  assert.equal(coreState.overviewQuery, "", "a catalog replacement clears the prior overview query state");
  assert.equal(element("galleryFilter").checked, false, "a catalog replacement clears checked gallery-filter controls");
  assert.equal(element("overviewFilter").checked, false, "a catalog replacement clears checked overview-filter controls");
  assert.equal(element("#overviewQuery").value, "", "a catalog replacement clears the visible overview query field");
  coreState.mosaicPreviewFailureReported = true;
  test.setMosaicPreviewEnabled(true);
  assert.equal(coreState.mosaicPreviewFailureReported, false, "explicitly re-enabling mosaic preview starts a fresh failure-reporting attempt");
  test.setMosaicPreviewEnabled(false);
  assert.equal(coreState.mosaicPreviewEnabled, false, "disabling the preview does not start a new failure-reporting attempt");

  assert.equal(test.t("unknown"), "");
  assert.equal(test.validCandidateTokens({ labelToken: "penis", source: "target", refinement: null }), true, "known candidate metadata is accepted");
  assert.equal(test.validCandidateTokens({ labelToken: "penis", source: "target", refinement: "unknown" }), false, "unknown candidate refinement is rejected");
  await test.loadTranslations();
  context.fetch = async () => ({ ok: true, json: async () => null });
  await test.loadTranslations();
  const pendingTranslations = [];
  context.fetch = () => new Promise((resolve) => pendingTranslations.push(resolve));
  const staleTranslation = test.loadTranslations();
  const currentTranslation = test.loadTranslations();
  pendingTranslations.shift()({ ok: true, json: async () => ({ value: "old" }) });
  assert.equal(await staleTranslation, false);
  pendingTranslations.shift()({ ok: true, json: async () => ({ value: "new" }) });
  assert.equal(await currentTranslation, true);
  context.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  coreState.translations = { stale: "old locale" };
  await test.loadTranslations("en");
  assert.equal(Object.keys(coreState.translations).length, 0, "a failed locale request does not retain another locale");
  await assert.rejects(test.api("/api/failure"), (error) => error.code === "internal_error");
  test.setStatusKey("error.other", {}, "error");
  test.abortCatalogLoads();
  assert.equal(test.saveTargets("current").length, 0);
  assert.equal(await test.setHidden(coreState.images[0], true), false);
  context.queueWorkspaceFlags = async () => ({ reviewed: true });

  const reviewCalls = [];
  let reviewRefreshes = 0;
  context.queueWorkspaceFlags = async (imageId, flags) => {
    reviewCalls.push([imageId, flags.reviewed]);
    if (imageId === "failed-review") throw new Error("review save failed");
    return flags;
  };
  const reviewed = { id: "reviewed", relativePath: "reviewed.png", reviewed: true };
  const failedReview = { id: "failed-review", relativePath: "failed.png", reviewed: true };
  const unreviewed = { id: "unreviewed", relativePath: "unreviewed.png", reviewed: false };
  coreState.images.push(reviewed, failedReview, unreviewed);
  coreState.reviewedImageIds.add("reviewed");
  coreState.reviewedImageIds.add("failed-review");
  const originalRefreshReviewViews = context.refreshReviewViews;
  context.refreshReviewViews = (...args) => { reviewRefreshes += 1; return originalRefreshReviewViews(...args); };
  for (const image of [reviewed, unreviewed]) {
    coreState.currentId = image.id;
    for (const maskChanged of [false, true]) {
      context.refreshMaskStatus = (renderAfter) => {
        assert.equal(renderAfter, true, "mask refresh requests its normal view update");
        return maskChanged;
      };
      assert.equal(test.refreshCurrentReviewAndMask(), maskChanged, "edit refresh reports only the mask change");
      assert.equal(image.reviewed, image === reviewed, "edit refresh preserves the record review choice");
      assert.equal(coreState.reviewedImageIds.has(image.id), image === reviewed, "edit refresh preserves the published review choice");
    }
  }
  assert.deepEqual(reviewCalls, [], "edit refresh never sends an automatic review flag request");
  assert.equal(reviewRefreshes, 0, "edit refresh does not schedule a separate review change render");
  assert.equal(await test.setReviewed(reviewed, false), true, "explicit unreview saves successfully");
  assert.equal(reviewed.reviewed, false);
  assert.equal(coreState.reviewedImageIds.has(reviewed.id), false);
  assert.equal(await test.setReviewed(reviewed, true), true, "explicit review saves successfully");
  assert.equal(reviewed.reviewed, true);
  assert.equal(coreState.reviewedImageIds.has(reviewed.id), true);
  assert.equal(await test.setReviewed(failedReview, false), false, "failed explicit review saves restore the prior choice");
  assert.equal(failedReview.reviewed, true);
  assert.equal(coreState.reviewedImageIds.has(failedReview.id), true);
  assert.deepEqual(reviewCalls, [["reviewed", false], ["reviewed", true], ["failed-review", false]]);
  assert.equal(reviewRefreshes, 2, "only successful explicit review changes refresh the review views");
  coreState.currentId = null;
  context.refreshMaskStatus = () => false;
  test.clearBoundaryConstruction();
  coreState.translations = {
    "duration.hour": "duration hour", "duration.minute": "duration minute", "duration.second": "duration second",
    "status.progressCount": "status {completed}/{total}", "status.eta": "status {duration}",
  };
  assert.match(test.formatDuration(3661), /duration/);
  assert.match(test.formatDuration(61), /duration/);
  assert.match(test.formatDuration(1), /duration/);
  assert.equal(test.formatDuration(-1), "duration second", "negative elapsed values clamp to zero");
  assert.equal(test.normaliseDetectionConfidence(""), .5, "blank detection confidence uses the documented midpoint");
  assert.equal(test.normaliseDetectionConfidence(-4), .1, "detection confidence clamps to its minimum");
  assert.equal(test.normaliseDetectionConfidence(8), 1, "detection confidence clamps to its maximum");
  assert.equal(test.normaliseDivisor(""), 100, "blank mosaic divisor uses the documented default");
  assert.equal(test.normaliseDivisor(-1), 1, "mosaic divisor clamps to its minimum");
  assert.equal(test.normaliseDivisor(10001), 10001, "mosaic divisor preserves values above the former artificial maximum");
  const blockImage = { width: 100, height: 50 };
  assert.equal(test.calculatedBlockSize(blockImage, 25), 4, "block size keeps the four-pixel minimum");
  assert.equal(test.calculatedBlockSize(blockImage, 10), 10, "block size follows the larger image edge");
  assert.equal(test.calculatedBlockSize(null, 10), 0, "block size is zero without a loaded image");
  assert.match(test.progressText({ kind: "detect", state: "running", completed: 1, total: 3, startedAt: "job", activeElapsed: 3 }), /status/);
  assert.match(test.progressText({ kind: "detect", state: "running", completed: 0, processed: 1, total: 3, startedAt: "staged-job", activeElapsed: 3 }), /status/, "staged detection progress drives the visible count and ETA before candidate publication");
  coreState.images = [{ id: "one", relativePath: "one.png" }, { id: "two", relativePath: "two.png" }];
  const preparing = { kind: "detect", state: "running", phase: "preparing_models", completed: 0, total: 2, imageIds: ["one", "two"], completedImageIds: [] };
  assert.match(test.progressText(preparing), /0/, "model preparation keeps the stable progress count");
  coreState.translations["processing.preparingModels"] = "Preparing models";
  assert.equal(test.processingCurrentPath(preparing), "Preparing models", "model preparation hides unfinished filenames");
  assert.equal(test.processingCurrentPath({ ...preparing, phase: "detecting", completedImageIds: ["one"] }), "two.png", "phase changes do not clear the next filename");
  assert.equal(test.processingCurrentPath({ ...preparing, processed: 1, phase: "detecting" }), "", "parallel staged counts never guess a next filename out of completion order");
  assert.equal(test.processingCurrentPath({ kind: "apply", current: "saving.png" }), "saving.png", "non-detection jobs keep their reported path");
  assert.equal(test.processingCurrentPath({ kind: "detect", current: "fallback.png", imageIds: [], completedImageIds: [] }), "fallback.png", "detection with no targets keeps its reported path");
  assert.equal(test.processingCurrentPath({ kind: "detect", current: "ignored.png", imageIds: ["one"], completedImageIds: ["one"] }), "", "completed detection targets clear the current-path label");
  test.updateActionButtons();
  // A completed project is read-only for editing, but its destructive
  // lifecycle action must remain reachable so it can be permanently removed.
  const projectDelete = element("projectDeleteConfirm"); const projectName = element("projectName");
  coreState.project = { id: "completed", status: "completed" }; coreState.projectReadOnly = true;
  context.document.querySelectorAll = (selector) => selector === "button, input, select, textarea" ? [projectDelete, projectName] : [];
  test.updateActionButtons();
  assert.equal(projectDelete.disabled, false, "completed projects keep Delete project available");
  assert.equal(projectName.disabled, true, "completed projects still block editing controls");
  coreState.projectReadOnly = false; context.document.querySelectorAll = () => [];
  // The save dialog has a separate restriction and retains its live pause
  // control while the rest of the UI is locked.
  coreState.applyTargetIds = ["one"];
  context.applyRestrictionMessage = () => "restricted";
  context.document.querySelectorAll = (selector) => selector === "button, input, select, textarea" ? [element("applyPauseButton")] : [];
  coreState.applyRunning = true; coreState.saving = true;
  test.updateActionButtons();
  coreState.applyRunning = false; coreState.saving = false;
  context.applyRestrictionMessage = () => "";
  context.document.querySelectorAll = () => [];
  coreState.currentId = "one"; coreState.currentImage = coreState.images[0]; coreState.hiddenImageIds.add("one");
  test.updateActionButtons();
  const batchButton = new Element("batch"); batchButton.dataset.candidateBatch = "exclude:toggle";
  const displayButton = new Element("display"); displayButton.dataset.candidateDisplayToggle = "exclude";
  const effectiveButton = new Element("effective"); effectiveButton.dataset.candidateEffectiveToggle = "exclude";
  const originalQuerySelectorAll = document.querySelectorAll;
  document.querySelectorAll = (selector) => {
    if (selector === "[data-candidate-batch]") return [batchButton];
    if (selector === "[data-candidate-display-toggle], [data-candidate-effective-toggle]") return [displayButton, effectiveButton];
    return originalQuerySelectorAll(selector);
  };
  let candidateReads = 0;
  Object.defineProperty(coreState, "candidates", { configurable: true, get: () => { candidateReads += 1; return []; } });
  coreState.manualExclusionEnabled = true; coreState.manualExclusionEraseEnabled = true;
  let reads = 0;
  context.canvasHasPixels = () => { reads += 1; return true; };
  let displayReads = 0;
  context.candidateDisplayIdsForRole = (role, presence) => {
    displayReads += 1;
    return role === "exclude" && (presence.hasManualExclude || presence.hasManualExclusionErase) ? ["manual"] : [];
  };
  batchButton.setAttribute("aria-pressed", "unchanged");
  test.updateCandidateBatchButtons(true, true);
  assert.equal(batchButton.disabled, true, "a locked update disables candidate batch controls");
  assert.equal(displayButton.disabled, true, "a locked update disables candidate display controls");
  assert.equal(effectiveButton.disabled, true, "a locked update disables candidate effective-mask controls");
  assert.equal(batchButton.getAttribute("aria-pressed"), "unchanged", "a locked update preserves candidate toggle state");
  assert.equal(candidateReads, 0, "a locked update does not read candidate presence");
  assert.equal(reads, 0, "a locked update does not read manual mask presence");
  assert.equal(displayReads, 0, "a locked update does not read candidate display presence");
  const presentManualLayers = { hasManualExclude: true, hasManualExclusionErase: true };
  test.updateCandidateBatchButtons(true, false, presentManualLayers);
  assert.equal(batchButton.disabled, false, "explicit manual exclusion layers enable the matching batch control");
  assert.equal(displayButton.disabled, false, "explicit manual exclusion layers enable the matching display control");
  assert.equal(effectiveButton.disabled, false, "explicit manual exclusion layers enable the matching effective-mask control");
  const absentManualLayers = { hasManualExclude: false, hasManualExclusionErase: false };
  test.updateCandidateBatchButtons(true, false, absentManualLayers);
  assert.equal(batchButton.disabled, true, "false manual-layer presence disables the empty exclusion batch control");
  assert.equal(displayButton.disabled, true, "false manual-layer presence disables the empty exclusion display control");
  assert.equal(effectiveButton.disabled, true, "false manual-layer presence disables the empty exclusion effective-mask control");
  Object.defineProperty(coreState, "candidates", { configurable: true, get: () => [{ id: "removed", role: "exclude", enabled: true }] });
  coreState.removedCandidateIds = new Set(["removed"]);
  test.updateCandidateBatchButtons(true, false, absentManualLayers);
  assert.equal(batchButton.disabled, true, "a role containing only removed candidates keeps its batch control disabled");

  const dialog = element("#errorDialog");
  const originalQuery = document.querySelector;
  document.querySelector = (selector) => selector === "#errorDialog" ? null : originalQuery.call(document, selector);
  test.showUserError("internal_error");
  document.querySelector = originalQuery;
  dialog.open = true;
  test.showUserError("internal_error");
  dialog.open = false;
  test.showUserError("internal_error");
  for (const [payload, expected] of [
    [{ error_code: "gpu_unavailable", params: ["ignored"] }, "gpu_unavailable"],
    [{ params: { device: "gpu" } }, "api_not_found"],
    [{ error_code: 3 }, "internal_error"],
  ]) assert.equal(test.responseError({ status: expected === "api_not_found" ? 404 : 500 }, payload).code, expected);
  test.setStatus("offline", "error");
  for (const job of [
    { kind: "detect", state: "paused", total: 2, completed: 1, current: "one.png", cancelRequested: false },
    { kind: "import", state: "pausing", total: 0, completed: 0, current: "", cancelRequested: true },
  ]) test.showProcessing(job);
  test.showProcessing({ kind: "detect", state: "running", total: 3, processed: 3, completed: 0, cancelRequested: false });
  assert.equal(element("#processingPauseButton").disabled, true, "detection publication waits without offering a pause the backend rejects");
  assert.equal(element("#processingCancelButton").disabled, false, "detection publication still allows cancellation before durable publication begins");
  assert.match(test.formatDuration(undefined), /duration/);
  coreState.detectionEta = { key: "detect:", completed: 1, remaining: 1 };
  assert.match(test.progressText({ kind: "detect", state: "running", completed: 1, total: 3 }), /status/);
  assert.equal(test.processingCurrentPath({ kind: "detect" }), "");
  coreState.images = [];
  assert.equal(test.processingCurrentPath({ kind: "detect", imageIds: ["plain"], completedImageIds: [], current: "fallback.png" }), "fallback.png");
  coreState.images = [{ id: "plain" }];
  assert.equal(test.processingCurrentPath({ kind: "detect", imageIds: ["plain"], completedImageIds: [], current: "fallback.png" }), "");
  coreState.images = [];
  assert.equal(test.processingCurrentPath({ kind: "detect", imageIds: ["plain"], completedImageIds: [], current: "" }), "");
  const matchingRecord = { id: "one", candidateRevision: 4, assetVersion: "v" };
  coreState.images = [matchingRecord];
  assert.equal(test.catalogRecordMatches(matchingRecord, undefined, { version: 0, revision: 4 }), false);
  coreState.catalogEpoch = 2;
  assert.equal(test.catalogRecordMatches(matchingRecord, 2, { version: 0, revision: 4 }), true);
  assert.equal(test.catalogRecordMatches(matchingRecord, 2, { version: 0, revision: 5 }), false);
  delete matchingRecord.candidateRevision;
  assert.equal(test.catalogRecordMatches(matchingRecord, 2, { version: 0, revision: 0 }), true);
  let terminated = false;
  coreState.fillWorker = { terminate() { terminated = true; } };
  context.uiRefreshes.length = 0;
  test.cancelFillWork();
  assert.equal(terminated, true, "fill cancellation terminates a live worker");
  assert.deepEqual(context.uiRefreshes, ["candidates"], "fill cancellation redraws candidate controls after releasing their pending lock");
  assert.equal(await test.setHidden(null, true), false);
  test.selectCatalogImage("missing");
  coreState.viewMode = "overview";
  test.refreshReviewViews(null);
  assert.equal(test.publishWorkspaceFlags("missing", { hidden: true }), false);
  assert.equal(await test.saveWorkspaceFlag(null, "hidden", true), false);
  const removedBeforeSave = { id: "removed", relativePath: "removed.png", hidden: false };
  coreState.images = [removedBeforeSave];
  context.queueWorkspaceFlags = async () => ({ hidden: true });
  const removedSave = test.setHidden(removedBeforeSave, true);
  coreState.images = [];
  assert.equal(await removedSave, false, "a removed record is not updated after its queued flag write");
  const savedBeforeRemoval = { id: "saved", relativePath: "saved.png", hidden: false };
  coreState.images = [savedBeforeRemoval];
  coreState.images.some = () => false;
  assert.equal(await test.setHidden(savedBeforeRemoval, true), false, "a flag response for a removed catalog record is not published");
  const refreshed = { id: "new", relativePath: "new.png", reviewed: true };
  coreState.images = [refreshed]; coreState.currentId = "new"; coreState.reviewedImageIds = new Set(["new"]);
  context.refreshMaskStatus = () => false;
  const reviewRequestCount = reviewCalls.length;
  assert.equal(test.refreshCurrentReviewAndMask(), false, "an unchanged mask does not report a review-only change");
  assert.equal(refreshed.reviewed, true);
  assert.equal(coreState.reviewedImageIds.has("new"), true);
  assert.equal(reviewCalls.length, reviewRequestCount, "refreshing a reviewed image sends no review flag request");
  coreState.saving = true;
  test.setMosaicPreviewEnabled(true);
  coreState.saving = false;
  element("#folderPath").value = "G:/fixture";
  coreState.saving = true;
  await test.loadFolder();
  coreState.saving = false;
  element("#folderPath").value = "";
  await test.loadFolder();
  element("#folderPath").value = "G:/fixture";
  context.api = async () => { coreState.catalogEpoch += 1; return { images: [] }; };
  await test.loadFolder();
  context.api = async () => { throw new Error("folder unavailable"); };
  await test.loadFolder();
}

async function testDetectionImportAndSaveBehaviour() {
  const { element } = browserFixture();
  const state = { settings: { importing: { parallelism: "" } }, importing: false, candidateUpdateChains: new Map(), images: [], currentId: null, detectionDialogBaseIds: [], detectionDialogFilterable: false, detectionDialogSubmitting: false, pendingDetectionTargetIds: [] };
  const calls = [];
  const context = {
    Promise, Map, Set, Array, Object, Number, String, Boolean, Math, JSON, structuredClone,
    state, $: (selector) => element(selector),
    isBusy: () => false, activeDetection: () => false, currentImageActionPending: () => false, catalogStagingEditsActive: () => false, isProcessableImage: (image) => Boolean(image && !image.hidden), flushAllImageMutations: async () => {}, flushAllWorkspaceMutations: async () => {}, processableImages: (images = state.images) => images.filter((image) => !image.hidden), imageMatchesStateFilter: () => true, updateActionButtons() {}, updateProgress() {}, showUserError() {}, setStatusKey() {}, closeProcessing() {},
    saveDraft: async () => calls.push("draft"), refreshMaskStatus: () => calls.push("refresh"), saveTargets: () => ["one"],
    openApplyDialog: async () => calls.push("apply"), openSingleSaveDialog: async (id) => calls.push(`single:${id}`), waitForCandidateMutations: async () => { calls.push("wait"); }, imageHasMask: () => true,
    detectionConfidence: () => 0.5, normaliseDetectionConfidence: Number, setDetectionConfidence() {}, showModalFromInvoker() {},
    t: (key) => key, api: async () => ({}), isCurrentGeneration: () => true, setSettingsForm() {}, scheduleJobPoll() {}, showProcessing() {}, syncDetectionTargetSwitch() {}, syncDetectionFluidColorFill() {},
  };
  const source = fs.readFileSync(path.join(jsRoot, "detection.js"), "utf8");
  context.requestAnimationFrame = (callback) => setImmediate(callback);
  vm.runInNewContext(source, context, { filename: path.join(jsRoot, "detection.js") });
  context.validateDetectionTargets = () => true;
  vm.runInNewContext("globalThis.detectionCoverage={ detectionParallelism, detectionTargets, setDetectionTargets, detectionImageFilters, setDetectionImageFilters, syncDetectionDialog, resetDetectionDialogState, normaliseImportParallelism, importParallelism, openDetectionDialog, runDetection, startDetectionFromDialog, cancelDetection, saveCurrent, saveAll };", context, { filename: "test-detection-exports.js" });
  assert.equal(context.detectionCoverage.importParallelism(), 3);
  state.settings.importing.parallelism = "12";
  assert.equal(context.detectionCoverage.importParallelism(), 12, "import parallelism preserves values above the former artificial maximum");
  assert.equal(context.detectionCoverage.normaliseImportParallelism(""), 3, "blank import parallelism keeps the default");
  assert.equal(context.detectionCoverage.normaliseImportParallelism(null), 3, "missing import parallelism keeps the default");
  assert.equal(context.detectionCoverage.normaliseImportParallelism("bad"), 3, "invalid import parallelism keeps the default");
  assert.equal(context.detectionCoverage.normaliseImportParallelism(0), 1, "import parallelism clamps to one");
  element("#detectParallelism").value = "99";
  assert.equal(context.detectionCoverage.detectionParallelism(), 99, "detection parallelism preserves explicitly selected parallelism");
  element("#detectParallelism").value = "bad";
  assert.equal(context.detectionCoverage.detectionParallelism(), 2, "invalid detection parallelism keeps the default");
  element("#dialogTargetPenis").checked = true; element("#dialogTargetPussy").checked = false;
  assert.deepEqual(JSON.parse(JSON.stringify(context.detectionCoverage.detectionTargets("dialogTarget"))), ["penis"], "dialog target selection reads public controls");
  state.settings.detection = { targets: ["pussy"] };
  context.detectionCoverage.setDetectionTargets(["pussy"], "dialogTarget");
  assert.equal(element("#dialogTargetPenis").checked, false);
  assert.equal(element("#dialogTargetPussy").checked, true);
  context.detectionCoverage.setDetectionTargets(null, "dialogTarget");
  assert.equal(element("#dialogTargetPenis").checked, true, "missing targets keep the public default set");
  state.images = [{ id: "one" }];
  context.detectionCoverage.openDetectionDialog([]);
  context.detectionCoverage.openDetectionDialog(["one"]);
  assert.deepEqual(JSON.parse(JSON.stringify(state.pendingDetectionTargetIds)), ["one"], "opening detection preserves target ids");
  assert.equal(element("#detectImageFilters").hidden, true, "selected-image detection hides the all-image filters");
  context.detectionCoverage.resetDetectionDialogState();
  context.detectionCoverage.openDetectionDialog(["one"], { filterable: true });
  assert.equal(element("#detectImageFilters").hidden, false, "all-image detection exposes its image filters");
  await context.detectionCoverage.runDetection([], .5, 1, ["penis"]);
  await context.detectionCoverage.runDetection(["one"], .5, 99, []);
  await context.detectionCoverage.runDetection(["one"], .5, 99, ["penis"]);
  assert.deepEqual(JSON.parse(JSON.stringify(state.detectionTargetIds)), ["one"], "detection start persists target ids");
  state.currentId = "one"; state.currentImage = { id: "one" }; state.images = [{ id: "one" }];
  await context.detectionCoverage.saveCurrent();
  assert.ok(calls.includes("single:one"), "single save opens only for a current masked image");
  state.currentId = null; await context.detectionCoverage.saveCurrent();
  state.currentId = "one"; state.candidateUpdateChains.set("one", Promise.resolve()); await context.detectionCoverage.saveCurrent(); state.candidateUpdateChains.clear();
  context.imageHasMask = () => false; await context.detectionCoverage.saveCurrent(); context.imageHasMask = () => true;
  await context.detectionCoverage.cancelDetection();
  state.job = { kind: "detect", state: "running" }; context.activeDetection = () => true;
  await context.detectionCoverage.cancelDetection();
  assert.equal(state.detectCancelRequested, true, "cancelling detection records the in-flight cancellation");
  context.activeDetection = () => false; state.detectCancelRequested = false;
  await context.detectionCoverage.saveAll();
  assert.deepEqual(calls.slice(-3), ["draft", "refresh", "apply"]);
  context.busy = true; context.isBusy = () => context.busy;
  await context.detectionCoverage.saveAll();
  context.busy = false; state.importing = true;
  await context.detectionCoverage.saveAll();
  state.importing = false;
  state.candidateUpdateChains.set("one", Promise.resolve());
  context.waitForCandidateMutations = async () => { state.importing = true; };
  await context.detectionCoverage.saveAll();
  state.importing = false; state.candidateUpdateChains.clear();
  state.detectionStarting = true;
  await context.detectionCoverage.runDetection(["one"], .5, 1, ["penis"]);
  state.detectionStarting = false;
  context.busy = true;
  await context.detectionCoverage.runDetection(["one"], .5, 1, ["penis"]);
  context.busy = false;
  state.importing = true;
  await context.detectionCoverage.runDetection(["one"], .5, 1, ["penis"]);
  state.importing = false;
  context.validateDetectionTargets = () => false;
  await context.detectionCoverage.runDetection(["one"], .5, 1, ["penis"]);
  context.validateDetectionTargets = () => true;
  state.detectionDialogBaseIds = [];
  await context.detectionCoverage.startDetectionFromDialog({ preventDefault() {} });
  state.detectionDialogBaseIds = ["one"];
  context.validateDetectionTargets = () => false;
  await context.detectionCoverage.startDetectionFromDialog({ preventDefault() {} });
  context.validateDetectionTargets = () => true;
  state.settings = { detection: {} };
  context.api = async () => { throw new Error("settings unavailable"); };
  await context.detectionCoverage.startDetectionFromDialog({ preventDefault() {} });
}

nodeTest("application startup, catalog state, and detection controls", async () => {
  await testApplicationStartupPaths();
  await testBoundApplicationEvents();
  await testCoreBoundaryAndWorkspaceBehaviour();
  await testDetectionImportAndSaveBehaviour();
});
