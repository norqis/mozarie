// Every id-addressable control in static/index.html has one contract here.
// Dynamic template controls deliberately use data-* selectors and are exercised
// by the candidate, gallery, overview, model, and context-menu E2E cases.
const ids = `
gallerySortButton gallerySortName gallerySortAdded
updateToastClose
overviewSmallerButton overviewLargerButton
mosaicAreaBucketTool mosaicEncloseTool excludeAreaBucketTool excludeEncloseTool areaReplaceExisting
projectDetailBack projectDetailResume projectDetailDelete projectDetailMosaic projectDetailExclude
projectButton projectClose projectNew projectName projectOpenList projectSourceAdd projectSourceRelink projectResume projectComplete projectCloseWorkspace projectListClose projectNameInput projectNameCancel projectNameConfirm sourceMismatchClear sourceMismatchCancel sourceMismatchConfirm sameSourceOpen sameSourceSeparate sameSourceWithoutProject sameSourceCancel projectDeleteImages projectDeleteCancel projectDeleteConfirm nativeRelinkPath nativeRelinkCancel nativeRelinkConfirm pickFolder detectAllButton saveAllButton folderPath loadFolderButton pickImages pickFolderFiles settingsButton updateToast batchMoreButton clearAllMasksButton clearCatalogButton galleryFilterButton overviewButton collapseGalleryButton
brushTool bucketTool eraserTool excludeBucketTool excludeEraserTool boundaryTool rectangleTool polygonTool boundaryBrushTool singleViewButton compareViewButton fitButton flipHorizontalButton flipVerticalButton undoButton redoButton mosaicPreviewButton brushSize mosaicHelpButton divisor bucketTolerance bucketToleranceDecrease bucketToleranceIncrease bucketToleranceClose
previousImageButton nextImageButton removeAndNextButton removeFromListButton hideAndNextButton reviewAndNextButton boundaryDetectButton boundaryCancelButton collapseInspectorButton detectCurrentButton saveButton downloadCurrentMosaicMask downloadCurrentExcludeMask clearCurrentMasksButton removeCurrentImageButton detectionSettingsButton
candidatePaddingDecrease candidatePaddingInput candidatePaddingIncrease candidatePaddingReset candidatePaddingConfirm
closeOverviewButton batchModeButton overviewFilterButton overviewQuery overviewFolder selectionActionsButton selectionClearButton toggleReviewMenuItem copyImagePathMenuItem renameImageMenuItem removeImageMenuItem removeFromListMenuItem confirmNeverShow confirmCancel confirmAccept errorDialogClose
sourceDeleteResume
detectParallelism dialogTargetPenis dialogTargetPussy detectFilterMasked detectFilterUnmasked detectFilterReviewed detectFilterUnreviewed detectConfidenceRange detectConfidenceNumber detectCandidatePadding detectExcludeCandidatePadding detectFluidColorFillEnabled detectFluidColorFillTolerance detectCancelButton detectStartButton
settingsCloseButton settingsTabGeneral settingsTabModels settingsTabDisplay settingsTabShortcuts settingsTabConfirm settingsTabInfo settingsLanguage settingsPort settingsDefaultOutputDirectory settingsChooseOutputDirectory settingsImportParallelism settingsSaveParallelism settingsOpenBrowser settingsProvider settingsGpuDevice settingsTargetModel settingsNtd11Toggle settingsNtd11Model settingsSensitiveToggle settingsSensitiveModel settingsPrecisionToggle settingsSamType settingsSamModel settingsHandToggle settingsHandModel settingsHandSegmentationToggle settingsHandSegmentationModel settingsFluidToggle settingsApplyColor settingsExcludeColor settingsOpacity settingsMosaicPreview settingsExcludeForcedDefault settingsShortcutsEnabled confirmClearMasks confirmClearCatalog confirmRemoveImage confirmCandidateDelete confirmCandidateRoleDelete confirmOverwriteSource confirmDeleteSourceAfterCopy confirmExitApp checkUpdateButton settingsResetButton settingsSaveButton
modelDownloadClose modelDownloadCopy modelDownloadStart modelDownloadCancel applyFilterMasked applyFilterUnmasked applyFilterReviewed applyFilterUnreviewed applyCopyMode applyOverwriteMode applySuffix deleteOriginal applyPreserveDirectoryStructure applyOutputDirectoryStatus chooseOutputDirectoryButton applyDivisor applyOutputFormat applyKeepMetadata applyRemoveSaved applyCloseButton applyPauseButton applyCancelButton applyStartButton singleSaveCopyMode singleSaveOverwriteMode singleSaveSuffix singleSaveDeleteOriginal singleSavePreserveDirectoryStructure singleSaveOutputDirectoryStatus singleSaveChooseOutputDirectoryButton singleSaveOutputFormat singleSaveKeepMetadata singleSaveRemoveSaved singleSaveCloseButton singleSaveStartButton renameImageFilename renameImageRestoreOriginal renameImageCancel renameImageConfirm mosaicHelpCloseButton processingPauseButton processingCancelButton modelHelpCloseButton modelHelpCopy
reorderImagesButton reorderFirst reorderPrevious reorderNext reorderLast reorderCancel reorderApply applyNumbering applyNumberingPerDirectory applyNumberingDigits applyNumberingPlacement importFailuresClose gallerySplitter editorCanvas compareSplitter candidateSplitter
`.trim().split(/\s+/);

// Text-entry controls are exercised with a real keyboard event.  Selects,
// switches, ranges, and numeric inputs receive input/change.  Every remaining
// id is a button-style activation.  The separate list keeps a new control from
// silently bypassing the interaction sweep.
const keyboardIds = new Set(`
projectNameInput nativeRelinkPath folderPath overviewQuery candidatePaddingInput settingsDefaultOutputDirectory settingsTargetModel settingsNtd11Model settingsSensitiveModel settingsSamModel settingsHandModel settingsHandSegmentationModel applySuffix applyOutputDirectoryStatus singleSaveSuffix singleSaveOutputDirectoryStatus renameImageFilename gallerySplitter compareSplitter candidateSplitter
`.trim().split(/\s+/));
const changeIds = new Set(`
  projectDeleteImages sourceMismatchClear brushSize divisor bucketTolerance detectParallelism dialogTargetPenis dialogTargetPussy detectFilterMasked detectFilterUnmasked detectFilterReviewed detectFilterUnreviewed applyFilterMasked applyFilterUnmasked applyFilterReviewed applyFilterUnreviewed detectConfidenceRange detectConfidenceNumber detectCandidatePadding detectExcludeCandidatePadding detectFluidColorFillEnabled detectFluidColorFillTolerance overviewFolder confirmNeverShow settingsLanguage settingsPort settingsImportParallelism settingsSaveParallelism settingsOpenBrowser settingsProvider settingsGpuDevice settingsNtd11Toggle settingsSensitiveToggle settingsPrecisionToggle settingsSamType settingsHandToggle settingsHandSegmentationToggle settingsFluidToggle settingsApplyColor settingsExcludeColor settingsOpacity settingsMosaicPreview settingsExcludeForcedDefault settingsShortcutsEnabled confirmClearMasks confirmClearCatalog confirmRemoveImage confirmCandidateDelete confirmCandidateRoleDelete confirmOverwriteSource confirmDeleteSourceAfterCopy confirmExitApp applyCopyMode applyOverwriteMode deleteOriginal applyPreserveDirectoryStructure applyDivisor applyOutputFormat applyKeepMetadata applyRemoveSaved singleSaveCopyMode singleSaveOverwriteMode singleSaveDeleteOriginal singleSavePreserveDirectoryStructure singleSaveOutputFormat singleSaveKeepMetadata singleSaveRemoveSaved
`.trim().split(/\s+/));

const fixtureForScenario = {
  import: "import",
  detection: "detect",
  editor: "editor",
  overview: "overview",
  settings: "settings",
  save: "save",
  processing: "processing",
  confirmation: "confirmation",
  gallery: "workspace",
  candidate: "editor",
  workspace: "workspace",
};
const IMPORTER_TEST = "node:tests/test_import_picker_e2e.cjs::import picker browser coverage";
const PROJECT_ENTRY_TEST = "node:tests/test_project_ui_runtime.cjs::project entry controls open and close their intended dialogs";
const PROJECT_RUNTIME_TEST = "node:tests/test_project_ui_runtime.cjs::project dialogs, A-B-A switching, failed-open recovery, and duplicate transition guards";
const PROJECT_CREATION_TEST = "node:tests/test_project_ui_runtime.cjs::project creation, cancellation, duplicate rejection, table columns, and relink payload preserve workspace state";
const PROJECT_DETAILS_TEST = "node:tests/workspace/test_project_manager_details_e2e.cjs::project manager details keep the catalogue unchanged and expose resume downloads deletion and exact path copying";
const PROJECT_LIFECYCLE_TEST = "node:tests/test_project_ui_runtime.cjs::project close, complete, resume, and delete produce exact workspace outcomes";
const PROJECT_CANCEL_TEST = "node:tests/test_project_ui_runtime.cjs::project completion and deletion cancellation preserve the exact project and image list";
const SEPARATE_PROJECT_TEST = "node:tests/projects/test_first_import_project_prompt_e2e.cjs::same-folder separate creation keeps work on cancel and duplicate then lists the named project";
const SAME_SOURCE_TEST = "node:tests/test_project_ui_runtime.cjs::same-source warning offers open separate and cancel without changing work until chosen";
const WORKSPACE_SPLITTER_TEST = "node:tests/test_workspace_splitters_e2e.cjs::workspace pane splitters preserve content and use gesture deltas";
const OVERVIEW_SIZE_TEST = "node:tests/gallery/test_overview_size_e2e.cjs::overview size buttons preserve virtual scrolling selection reorder and keyboard operation";
const AREA_FILL_CONTROLS_TEST = "node:tests/editor/test_area_fill_e2e.cjs::area tools expose distinct controls persist replacement and preserve color fills";
const FIRST_IMPORT_PROJECT_TEST = "node:tests/projects/test_first_import_project_prompt_e2e.cjs::first path import offers project creation and preserves the imported workspace through retry and reload";
const exemptions = {
  ...Object.fromEntries(["gallerySortButton", "gallerySortName", "gallerySortAdded"].map(id => [id, {
    reason: "dedicated browser scenario observes both sorted lists and the reorder request",
    testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::gallery sorts by edited numeric filename or addition order without losing filters and selection"],
  }])),
  mosaicAreaBucketTool: { reason: "covered by area tool selection and replacement preference browser interactions", testIds: [AREA_FILL_CONTROLS_TEST] },
  mosaicEncloseTool: { reason: "covered by area tool selection and replacement preference browser interactions", testIds: [AREA_FILL_CONTROLS_TEST] },
  excludeAreaBucketTool: { reason: "covered by area tool selection and replacement preference browser interactions", testIds: [AREA_FILL_CONTROLS_TEST] },
  excludeEncloseTool: { reason: "covered by area tool selection and replacement preference browser interactions", testIds: [AREA_FILL_CONTROLS_TEST] },
  areaReplaceExisting: { reason: "covered by area tool selection and replacement preference browser interactions", testIds: [AREA_FILL_CONTROLS_TEST] },
  overviewSmallerButton: { reason: "gallery size and disabled state are covered by the dedicated browser scenario", testIds: [OVERVIEW_SIZE_TEST] },
  overviewLargerButton: { reason: "gallery size and disabled state are covered by the dedicated browser scenario", testIds: [OVERVIEW_SIZE_TEST] },
  reorderImagesButton: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  reorderFirst: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  reorderPrevious: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  reorderNext: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  reorderLast: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  reorderCancel: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  reorderApply: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  applyNumbering: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  applyNumberingPerDirectory: { reason: "covered by the browser directory identity and numbering scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::per-directory numbering groups interleaved browser originals by actual parent identity"] },
  applyNumberingDigits: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },
  applyNumberingPlacement: { reason: "covered by the dedicated reorder and numbering browser scenario", testIds: ["node:tests/gallery/test_catalog_reorder_e2e.cjs::overview scrolling, native drag suppression, reorder drafts and numbering controls"] },

  gallerySplitter: { reason: "covered by real pointer and keyboard resizing with content preservation", testIds: [WORKSPACE_SPLITTER_TEST] },
  candidateSplitter: { reason: "covered by real pointer and keyboard resizing with content preservation", testIds: [WORKSPACE_SPLITTER_TEST] },
  compareSplitter: { reason: "covered by real pointer and keyboard split changes, bounds and persistence", testIds: ["node:tests/test_padding_splitter_e2e.cjs::<file>"] },
  editorCanvas: { reason: "covered by real drawing gestures and pixel-layer assertions", testIds: ["node:tests/test_editor_basic_tools_e2e.cjs::basic editor tools keep their pixel-layer contracts"] },
  settingsSamType: { reason: "hidden selected-SAM value; input[name=settingsSamVariant] is the operable control", testIds: [IMPORTER_TEST] },
  // Project lifecycle needs both native directory handles and browser file
  // handles.  A compact VM browser-runtime suite exercises every branch,
  // including readonly/resume, all sorts, mismatch choices and deletion,
  // without making the canvas performance E2E reopen OS pickers.
  projectButton: { reason: "covered by the dedicated project entry-control suite", testIds: [PROJECT_ENTRY_TEST] },
  projectClose: { reason: "covered by the dedicated project entry-control suite", testIds: [PROJECT_ENTRY_TEST] },
  projectNew: { reason: "covered by the dedicated project entry-control suite", testIds: [PROJECT_ENTRY_TEST] },
  projectName: { reason: "covered by the dedicated project entry-control suite", testIds: [PROJECT_ENTRY_TEST] },
  projectOpenList: { reason: "covered by the dedicated project entry-control suite", testIds: [PROJECT_ENTRY_TEST] },
  projectResume: { reason: "covered by the project lifecycle suite", testIds: [PROJECT_LIFECYCLE_TEST] },
  projectComplete: { reason: "covered by the project lifecycle suite", testIds: [PROJECT_LIFECYCLE_TEST] },
  projectCloseWorkspace: { reason: "covered by the project lifecycle suite", testIds: [PROJECT_LIFECYCLE_TEST] },
  projectListClose: { reason: "covered by the dedicated project entry-control suite", testIds: [PROJECT_ENTRY_TEST] },
  projectDetailBack: { reason: "covered by real project details navigation and focus restoration", testIds: [PROJECT_DETAILS_TEST] },
  projectDetailResume: { reason: "covered by real project details resume request and resulting catalogue", testIds: [PROJECT_DETAILS_TEST] },
  projectDetailDelete: { reason: "covered by project details deletion confirmation and cancellation", testIds: [PROJECT_DETAILS_TEST] },
  projectDetailMosaic: { reason: "covered by the project details mosaic ZIP download", testIds: [PROJECT_DETAILS_TEST] },
  projectDetailExclude: { reason: "covered by the project details exclusion ZIP download", testIds: [PROJECT_DETAILS_TEST] },
  projectNameInput: { reason: "covered by the project creation and rename suite", testIds: [PROJECT_CREATION_TEST, FIRST_IMPORT_PROJECT_TEST, SEPARATE_PROJECT_TEST] },
  projectNameCancel: { reason: "covered by the project creation and rename suite", testIds: [PROJECT_CREATION_TEST, FIRST_IMPORT_PROJECT_TEST, SEPARATE_PROJECT_TEST] },
  projectNameConfirm: { reason: "covered by the project creation and rename suite", testIds: [PROJECT_CREATION_TEST, FIRST_IMPORT_PROJECT_TEST, SEPARATE_PROJECT_TEST] },
  sourceMismatchClear: { reason: "covered by the project transition suite", testIds: [PROJECT_RUNTIME_TEST] },
  sourceMismatchCancel: { reason: "covered by the project transition suite", testIds: [PROJECT_RUNTIME_TEST] },
  sourceMismatchConfirm: { reason: "covered by the project transition suite", testIds: [PROJECT_RUNTIME_TEST] },
  sameSourceOpen: { reason: "covered by the same-source choice suite", testIds: [SAME_SOURCE_TEST] },
  sameSourceSeparate: { reason: "covered by the same-source choice and named creation suites", testIds: [SAME_SOURCE_TEST, SEPARATE_PROJECT_TEST] },
  sameSourceWithoutProject: { reason: "path imports preserve the active workspace and do not repeat the project prompt",
    testIds: ["node:tests/projects/test_first_import_project_prompt_e2e.cjs::same-folder path opens without another prompt and keeps the current workspace"] },
  sameSourceCancel: { reason: "covered by the same-source choice suite", testIds: [SAME_SOURCE_TEST] },
  projectDeleteImages: { reason: "covered by deletion opt-in, cancellation and browser originals", testIds: ["node:tests/workspace/test_project_manager_details_e2e.cjs::project deletion removes only opted-in original files after approval and retains handles for retry"] },
  projectDeleteCancel: { reason: "covered by the project cancellation suite", testIds: [PROJECT_CANCEL_TEST] },
  projectDeleteConfirm: { reason: "covered by the project lifecycle suite", testIds: [PROJECT_LIFECYCLE_TEST] },
  downloadCurrentMosaicMask: { reason: "covered by the project export runtime suite", testIds: [PROJECT_RUNTIME_TEST] },
  downloadCurrentExcludeMask: { reason: "covered by the project export runtime suite", testIds: [PROJECT_RUNTIME_TEST] },
  candidatePaddingDecrease: { reason: "covered by the real-browser candidate padding scenario", testIds: [IMPORTER_TEST] },
  candidatePaddingInput: { reason: "covered by the real-browser candidate padding scenario", testIds: [IMPORTER_TEST] },
  candidatePaddingIncrease: { reason: "covered by the real-browser candidate padding scenario", testIds: [IMPORTER_TEST] },
  candidatePaddingReset: { reason: "covered by the real-browser candidate padding scenario", testIds: [IMPORTER_TEST] },
  candidatePaddingConfirm: { reason: "covered by the real-browser candidate padding scenario", testIds: [IMPORTER_TEST] },
  bucketToleranceClose: { reason: "covered by the real-browser fill-tolerance scenario", testIds: [IMPORTER_TEST] },
  confirmCancel: { reason: "covered by browser confirmation cancellation scenarios", testIds: [IMPORTER_TEST] },
};

function interactionFor(id) {
  const action = keyboardIds.has(id) ? "keyboard" : changeIds.has(id) ? "change" : "click";
  let resultKind = "dom";
  let scenario = "workspace";
  if (id === "importFailuresClose") {
    resultKind = "dialog"; scenario = "import";
  } else if (/^project/.test(id) || /^sourceMismatch/.test(id)) {
    resultKind = "dialog"; scenario = "workspace";
  } else if (/^(pickFolder|folderPath|loadFolderButton|pickImages|pickFolderFiles)/.test(id)) {
    resultKind = "dialog"; scenario = "import";
  } else if (/^(detect|confidence|boundaryDetectButton|boundaryCancelButton)/.test(id)) {
    resultKind = "api"; scenario = "detection";
  } else if (/^(candidatePadding|candidateSplitter$)/.test(id)) {
    resultKind = "dom"; scenario = "candidate";
  } else if (/^(save|apply|deleteOriginal|chooseOutputDirectoryButton|singleSave)/.test(id)) {
    resultKind = "api"; scenario = "save";
  } else if (/^gallerySort/.test(id)) {
    resultKind = id === "gallerySortButton" ? "dom" : "api"; scenario = "gallery";
  } else if (/^renameImage/.test(id)) {
    resultKind = /^(renameImageFilename|renameImageRestoreOriginal)$/.test(id) ? "value" : (id === "renameImageConfirm" ? "api" : "dialog"); scenario = "gallery";
  } else if (/^(settings|modelDownload|modelHelp)/.test(id)) {
    resultKind = /^settings(?:Language|Port|DefaultOutputDirectory|ImportParallelism|SaveParallelism|OpenBrowser|Provider|GpuDevice|TargetModel|Ntd11|Sensitive|Precision|Sam|Hand|Fluid|ApplyColor|ExcludeColor|Opacity|MosaicPreview|ExcludeForcedDefault|ShortcutsEnabled)/.test(id) ? "value" : "dialog";
    scenario = "settings";
  } else if (id === "compareSplitter") {
    resultKind = "dom"; scenario = "editor";
  } else if (/^(editorCanvas|brush|eraser|excludeEraser|boundaryTool|rectangleTool|polygonTool|boundaryBrushTool|bucketTool|excludeBucketTool|singleViewButton|compareViewButton|fitButton|undoButton|redoButton|mosaicPreviewButton|brushSize|divisor|bucketTolerance)/.test(id)) {
    resultKind = "canvas"; scenario = "editor";
  } else if (/^(overview|closeOverview|batchMode|overviewQuery|overviewFolder|selection)/.test(id)) {
    resultKind = "navigation"; scenario = "overview";
  } else if (/^(confirm|errorDialog)/.test(id)) {
    resultKind = "dialog"; scenario = "confirmation";
  } else if (/^(processing)/.test(id)) {
    resultKind = "api"; scenario = "processing";
  } else if (/^(previousImage|nextImage|removeAndNext|hideAndNext|reviewAndNext|clearAllMasks|clearCatalog|galleryFilter|gallerySplitter|batchMore|collapseGallery|sourceDeleteResume)/.test(id)) {
    resultKind = "dom"; scenario = "gallery";
  }
  const expected = `${resultKind} result is asserted by the ${scenario} fixture scenario`;
  // `assertionId` is deliberately a stable, inspectable link to the browser
  // ledger.  The ledger is allowed to use a fresh page for the same fixture,
  // but it may not silently treat a merely-present control as covered.
  const assertionId = `${scenario}:${id}`;
  const exemption = exemptions[id];
  return { action, resultKind, scenario, fixture: fixtureForScenario[scenario], assertionId, predicateId: assertionId, exemptReason: exemption?.reason, testIds: exemption?.testIds, expected };
}

const controls = ids.map((id) => ({ id, ...interactionFor(id) }));
const dynamicControls = [
  ...[
    ["[data-candidate-batch]", "click", "dom", "candidate", "editor", "candidate:data-candidate-batch", "selects the candidate batch"],
    ["[data-candidate-padding-batch]", "click", "dom", "candidate", "editor", "candidate:data-candidate-padding-batch", "opens batch candidate padding"],
    ["[data-candidate-display-toggle]", "click", "canvas", "candidate", "editor", "candidate:data-candidate-display-toggle", "changes candidate display visibility"],
    ["[data-candidate-effective-toggle]", "click", "canvas", "candidate", "editor", "candidate:data-candidate-effective-toggle", "changes effective candidate visibility"],
    ["[data-overview-filter]", "change", "navigation", "overview", "overview", "overview:data-overview-filter", "filters the overview fixture"],
    ["[data-selection-action]", "click", "api", "overview", "overview", "overview:data-selection-action", "applies an isolated selection action"],
    ["[data-project-sort]", "click", "navigation", "workspace", "workspace", "workspace:data-project-sort", "sorts the project table"],
    ['[data-project-action="open"]', "click", "dialog", "workspace", "workspace", "workspace:data-project-action:open", "shows details without changing the current catalogue"],
    ['[data-project-action="copy-path"]', "click", "value", "workspace", "workspace", "workspace:data-project-action:copy-path", "copies the exact native source path"],
    ['[data-project-action="mosaic"]', "click", "download", "workspace", "workspace", "workspace:data-project-action:mosaic", "downloads the selected project's mosaic masks"],
    ['[data-project-action="exclude"]', "click", "download", "workspace", "workspace", "workspace:data-project-action:exclude", "downloads the selected project's exclusion masks"],
    ['[data-project-action="delete"]', "click", "dialog", "workspace", "workspace", "workspace:data-project-action:delete", "opens deletion confirmation for the exact selected project"],
    ["#projectBrowserRestoreList button", "click", "api", "workspace", "workspace", "workspace:projectBrowserRestoreList", "restores one browser project source"],
    ["#nativeRelinkSources button", "click", "dom", "workspace", "workspace", "workspace:nativeRelinkSources", "selects one native source to relink"],
    ["#sameSourceList button", "click", "dom", "workspace", "workspace", "workspace:sameSourceList", "selects one matching-source project"],
    [".gallery-item", "click", "navigation", "gallery", "workspace", "gallery:gallery-item", "selects the isolated gallery image"],
    [".overview-item", "click", "navigation", "overview", "overview", "overview:overview-item", "selects the isolated overview image"],
    ["[data-model-download]", "click", "dialog", "settings", "settings", "settings:data-model-download", "opens the model download dialog"],
    ["[data-model-help]", "click", "dialog", "settings", "settings", "settings:data-model-help", "opens model help"],
    ["[data-model-picker]", "click", "dialog", "settings", "settings", "settings:data-model-picker", "uses the picker fixture"],
    ["input[name=settingsSamVariant]", "change", "value", "settings", "settings", "settings:settingsSamVariant", "selects the SAM variant"],
    ["[data-shortcut-action]", "keyboard", "value", "settings", "settings", "settings:data-shortcut-action", "updates one shortcut binding"],
    ["[data-shortcut-enabled]", "change", "value", "settings", "settings", "settings:data-shortcut-enabled", "enables one shortcut action"],
    [".candidate-row .candidate-toggle", "click", "dom", "candidate", "editor", "candidate:candidate-toggle", "toggles one candidate row"],
    [".candidate-row .candidate-display-toggle", "click", "canvas", "candidate", "editor", "candidate:candidate-display-toggle", "shows one candidate row range"],
    [".candidate-row .candidate-effective-toggle", "click", "canvas", "candidate", "editor", "candidate:candidate-effective-toggle", "shows one candidate row effective range"],
    [".candidate-row .candidate-padding-button", "click", "dialog", "candidate", "editor", "candidate:candidate-padding-button", "opens one candidate row padding control"],
    [".candidate-row .candidate-forced", "click", "dom", "candidate", "editor", "candidate:candidate-forced", "toggles one exclusion candidate force state"],
    [".candidate-row .candidate-delete", "click", "api", "candidate", "editor", "candidate:candidate-delete", "removes one candidate row"],
  ].map(([selector, action, resultKind, scenario, fixture, assertionId, expected]) => ({ selector, action, resultKind, scenario, fixture, assertionId, predicateId: assertionId, expected })),
];

// Static controls without ids are separate operation variants. Keep every
// concrete value here so a newly added checkbox or button cannot be hidden
// behind one broad data-* selector in the interaction ledger.
const anonymousStaticControls = [
  ...["name", "created", "updated"].map((value) => `[data-project-sort="${value}"]`),
  ...["masked", "unmasked", "reviewed", "unreviewed", "hidden"].map((value) => `[data-gallery-filter="${value}"]`),
  ...["apply:toggle", "apply:delete", "exclude:toggle", "exclude:delete"].map((value) => `[data-candidate-batch="${value}"]`),
  ...["apply", "exclude"].flatMap((value) => [
    `[data-candidate-display-toggle="${value}"]`,
    `[data-candidate-effective-toggle="${value}"]`,
    `[data-candidate-padding-batch="${value}"]`,
  ]),
  ...["masked", "unmasked", "reviewed", "unreviewed", "hidden"].map((value) => `[data-overview-filter="${value}"]`),
  ...["remove", "removeFromList", "hide", "show", "clear", "detect", "reviewed", "unreviewed"].map((value) => `[data-selection-action="${value}"]`),
  ".gallery-item",
  ".overview-item",
  ...["all", "target", "ntd11", "sensitive", "sam", "hand_detection", "hand_segmentation"].map((value) => `[data-model-download="${value}"]`),
  ...["target", "ntd11", "sensitive", "precision", "hand", "handSegmentation", "fluid"].map((value) => `[data-model-help="${value}"]`),
  ...["target_segmentation", "ntd11", "sensitive", "sam_checkpoint", "hand_detection", "hand_segmentation"].map((value) => `[data-model-picker="${value}"]`),
  ...["vit_b", "vit_l", "vit_h"].map((value) => `input[name="settingsSamVariant"][value="${value}"]`),
];

// Dynamic controls cannot be discovered from the static id sweep.  These
// markers tie each manifest contract to the DOM template or generator that
// creates it, so a removed operation fails this compact contract check.
const dynamicSurfaceContracts = [
  { selector: "[data-project-sort]", source: "static/index.html", markers: ['data-project-sort="name"', 'data-project-sort="created"', 'data-project-sort="updated"'] },
  { selector: '[data-project-action="open"]', source: "static/js/app.js", markers: ['projectActionButton(project, "open"'] },
  { selector: '[data-project-action="copy-path"]', source: "static/js/app.js", markers: ['copy.dataset.projectAction = "copy-path"'] },
  ...["mosaic", "exclude", "delete"].map((action) => ({ selector: `[data-project-action="${action}"]`, source: "static/index.html", markers: [`data-project-action="${action}"`] })),
  { selector: "#projectBrowserRestoreList button", source: "static/js/app.js", markers: ['const list = $("#projectBrowserRestoreList")', "restoreBrowserProjectSource(source)"] },
  { selector: "#nativeRelinkSources button", source: "static/js/app.js", markers: ['const list = $("#nativeRelinkSources")', "nativeRelinkSourceId = item.id"] },
  { selector: "#sameSourceList button", source: "static/js/app.js", markers: ['const list = $("#sameSourceList")', "sameSourceSelectedProjectId = project.id"] },
  { selector: "[data-shortcut-action]", source: "static/js/settings.js", markers: ["input.dataset.shortcutAction = action", "input.addEventListener(\"keydown\""] },
  { selector: "[data-shortcut-enabled]", source: "static/js/settings.js", markers: ["enabled.dataset.shortcutEnabled = action"] },
  { selector: ".candidate-row .candidate-toggle", source: "static/js/editor-masks.js", markers: ['button.className = "candidate-toggle"', "actionRow.append(enabled"] },
  { selector: ".candidate-row .candidate-display-toggle", source: "static/js/editor-masks.js", markers: ['button.className = "candidate-display-toggle"'] },
  { selector: ".candidate-row .candidate-effective-toggle", source: "static/js/editor-masks.js", markers: ['button.className = "candidate-effective-toggle"'] },
  { selector: ".candidate-row .candidate-padding-button", source: "static/js/editor-masks.js", markers: ['button.className = "candidate-padding-button"'] },
  { selector: ".candidate-row .candidate-forced", source: "static/js/editor-masks.js", markers: ['button.className = "candidate-forced"'] },
  { selector: ".candidate-row .candidate-delete", source: "static/js/editor-masks.js", markers: ['remove.className = "candidate-delete"'] },
];

const scenarioContracts = Object.fromEntries([...new Set([...controls, ...dynamicControls].map((control) => control.scenario))].map((scenario) => {
  const scenarioControls = [...controls, ...dynamicControls].filter((control) => control.scenario === scenario);
  return [scenario, {
    controls: scenarioControls.map((control) => control.id || control.selector),
    assertions: [...new Set(scenarioControls.map((control) => `${control.resultKind}:${control.expected}`))],
  }];
}));

function controlEvidenceContract() {
  return {
    domain: "ui-control-evidence",
    observations: controls.filter((control) => control.exemptReason).map((control) => ({
      key: `CONTROL-${control.id}`,
      status: "automated",
      testIds: [...control.testIds],
    })),
  };
}

module.exports = {
  controls,
  anonymousStaticControls,
  dynamicControls,
  dynamicSurfaceContracts,
  scenarioContracts,
  controlEvidenceContract,
};
