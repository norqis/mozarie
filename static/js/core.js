const $ = (selector) => document.querySelector(selector);

const state = {
  images: [], currentId: null, currentImage: null, pendingImageId: null, galleryFilter: new Set(), maskStatus: new Map(),
  viewMode: "edit", displayMode: "single", compareSplit: .5, overviewFilter: new Set(), overviewQuery: "", overviewFolder: "", overviewColumns: null, reviewedImageIds: new Set(), hiddenImageIds: new Set(), reviewRoot: "",
  reorder: null,
  selectedImageIds: new Set(), selectionAnchorId: null, batchMode: false,
  navigationShortcutsEnabled: true, pointerShortcutFocus: false,
  candidates: [], candidateImages: new Map(), candidatePaddingPreviewImages: new Map(), drafts: new Map(),
  tool: "brush", panning: false, drawing: false, gestureDisplaySide: null, hoverDisplaySide: "left", boundaryPending: false,
  boundaryRoi: null, boundaryStart: null, boundaryStartClient: null, boundaryPoint: null, boundaryPromptPoint: null, boundaryDragging: false, boundaryDisplaySide: "left",
  boundaryDrafts: [], boundaryDraftSequence: 0, boundaryActiveId: null, boundaryBrushStroke: null,
  polygonPoints: [], polygonDragIndex: -1, polygonDraftDrag: null, blinkCandidateIds: new Set(), blinkModes: new Map(), blinkRoleModes: new Map(), blinkPhase: false, blinkTimer: null,
  pointer: null, hover: null, brushCursorGeometry: "", history: [], historyIndex: 0, activeStroke: null, manualStrokePaintFrame: 0, removedCandidateIds: new Set(),
  view: { scale: 1, x: 0, y: 0 }, job: null, saving: false, saveStarting: false, detectionStarting: false, masksClearing: false, transformPending: false,
  catalogMutation: false, imageGeneration: 0, catalogEpoch: 0, serverCatalogGeneration: null, catalogTransition: null, viewGeneration: 0, historyRestoreBusy: false, projectHistoryRefreshTokens: new Map(), workspaceId: null, historyDurable: false, translations: {},
  applyTargetIds: [], applyCatalogSnapshot: null, applyRunning: false, applyFinishing: false, handledApplyStartedAt: null, importing: false, mosaicPreviewEnabled: true, mosaicPreviewGeneration: 0, mosaicWorker: null, mosaicPreviewRequested: false, mosaicWorkerBusy: false, mosaicPending: null, mosaicPreviewRoi: null, mosaicPreviewFull: false, mosaicSourceImage: null, mosaicSourceId: "", mosaicSourcePromise: null, mosaicPreviewFailureReported: false,
  outputDirectoryPicking: false, outputDirectoryCommitPending: false, singleSave: null, applyDialogInitialized: false, singleSaveDialogInitialized: false,
  detectionTargetIds: [], pendingDetectionTargetIds: [], detectionDialogBaseIds: [], detectionDialogFilterable: false, detectionDialogSubmitting: false, detectCancelRequested: false,
  pageLoadedAt: Date.now() / 1000, handledDetectionStartedAt: null, importSession: null,
  candidateUpdateChains: new Map(), candidateUpdateVersions: new Map(), candidateDeleting: new Set(), candidateBatchPending: new Set(), imageMutationChains: new Map(), candidateControlLocks: new Map(),
  manualMaskPresent: false, manualExclusionPresent: false, manualExclusionErasePresent: false, manualEnabled: true, manualExclusionEnabled: true, manualExclusionForced: true, manualExclusionEraseEnabled: true,
  galleryNodes: new Map(), overviewNodes: new Map(), contextMenuImageId: null, contextMenuOrigin: null, contextMenuScroll: null, renameImage: null, renamePending: false, browserSave: null, pollInFlight: null, pollFailures: 0,
  // Browser file handles never leave this tab. They make imported images real save targets.
  sourceAccess: new Map(),
  // Projectless directory imports retain their root only until the session is named.
  projectlessDirectorySources: new Map(),
  processing: null, imageInflight: new Map(), candidateInflight: new Map(), imageLoadControllers: new Map(), candidateLoadControllers: new Map(), loadingDelay: null, pendingImageKey: null, pendingCandidateKey: null,
  galleryCollapsed: false, inspectorCollapsed: false,
  settings: null, settingsStatus: null, jobPollTimer: null,
  imageCache: null, candidateBundleCache: null, catalogLoadControllers: new Set(), resourceImageKeys: new Set(), resourceCandidateKeys: new Set(), hoverPrefetchId: null,
  fillWorker: null, fillPending: false, areaFill: null, areaFillOperation: null,
  project: null, projectReadOnly: false, projectHistory: new Map(), projectHistoryBusy: false, projectOperationPending: false,
  missingNativeSources: [],
  renderFrame: 0,
  maskDirty: false, draftDirty: false, draftLayerDirty: new Set(), draftDirtyRois: new Map(), historyBaseDirty: false, draftSaveChains: new Map(),
};

function currentImageActionPending() { return Boolean(state.pendingImageId) || state.candidateBatchPending.size > 0; }

const canvas = $("#editorCanvas");
const stage = $("#canvasStage");
const toolRail = $("#canvasToolRail");
const ctx = canvas.getContext("2d");
const addCanvas = document.createElement("canvas");
const exclusionCanvas = document.createElement("canvas");
const exclusionEraseCanvas = document.createElement("canvas");
const effectiveExclusionCanvas = document.createElement("canvas");
const combinedCanvas = document.createElement("canvas");
const mosaicCanvas = document.createElement("canvas");
const originalCanvas = document.createElement("canvas");
const historyAddCanvas = document.createElement("canvas");
const historyExclusionCanvas = document.createElement("canvas");
const historyExclusionEraseCanvas = document.createElement("canvas");
const layerCanvas = document.createElement("canvas");
const boundaryOverlayCanvas = document.createElement("canvas");
const addCtx = addCanvas.getContext("2d");
const exclusionCtx = exclusionCanvas.getContext("2d");
const exclusionEraseCtx = exclusionEraseCanvas.getContext("2d");
const effectiveExclusionCtx = effectiveExclusionCanvas.getContext("2d");
const combinedCtx = combinedCanvas.getContext("2d");
const mosaicCtx = mosaicCanvas.getContext("2d");
const originalCtx = originalCanvas.getContext("2d", { willReadFrequently: true });
const layerCtx = layerCanvas.getContext("2d");
const boundaryOverlayCtx = boundaryOverlayCanvas.getContext("2d");
let renderedWidth = 0;
let renderedHeight = 0;
let translationGeneration = 0;

function t(key, params = {}) {
  let value = state.translations[key];
  if (typeof value !== "string") return "";
  for (const [name, replacement] of Object.entries(params)) value = value.replaceAll(`{${name}}`, replacement);
  return value;
}

const USER_ERROR_CODES = {
  gpu_unsupported: "gpu_not_available", gpu_unavailable: "gpu_runtime_unavailable",
  gpu_out_of_memory: "gpu_memory_low", memory_allocation_failed: "system_memory_low",
  no_effective_mask: "no_mosaic_area", stale_asset: "image_changed",
  model_profile_invalid: "model_file_invalid", sam_checkpoint_invalid: "model_type_mismatch",
  sam_provider_unavailable: "gpu_runtime_unavailable", hand_segmentation_invalid: "model_load_failed",
  model_picker_busy: "operation_in_progress", model_picker_failed: "model_picker_failed", model_picker_invalid: "model_file_invalid",
  model_download_invalid: "model_download_invalid", catalog_changed: "catalog_changed", stale_catalog: "catalog_changed", job_running: "operation_in_progress",
  mask_not_found: "mask_not_found", candidate_not_found: "mask_not_found", invalid_settings: "input_invalid", invalid_request: "input_invalid",
  api_not_found: "response_invalid", connection_lost: "connection_lost", output_folder_unavailable: "output_folder_unavailable", output_permission_denied: "output_permission_denied", request_failed: "internal_error",
  image_not_found: "image_not_found", image_hidden: "image_hidden", image_read_failed: "image_read_failed", image_format_unsupported: "image_format_unsupported",
  save_write_failed: "save_write_failed", save_state_changed: "save_state_changed", save_recovery_pending: "save_recovery_pending", folder_not_found: "folder_not_found",
  source_restore_failed: "project_source_unavailable", source_unavailable: "project_source_unavailable", source_changed: "image_changed", source_delete_failed: "source_delete_failed", source_delete_recovery_unavailable: "source_delete_recovery_unavailable", source_delete_cleanup_pending: "source_delete_cleanup_pending", browser_source_not_deleted: "source_delete_failed", source_delete_not_prepared: "catalog_changed", project_source_unavailable: "project_source_unavailable", project_source_conflict: "project_source_conflict", project_source_no_match: "project_source_no_match", project_name_invalid: "project_name_invalid", project_name_duplicate: "project_name_duplicate", project_read_only: "project_read_only",
  project_not_found: "folder_not_found", workspace_recreate_required: "workspace_corrupt", source_mismatch: "image_changed",
  source_permission_denied: "source_permission_denied", source_action_unavailable: "source_action_unavailable",
  source_busy: "source_busy", source_write_unsupported: "source_write_unsupported", output_write_unsupported: "output_write_unsupported", output_cleanup_failed: "output_cleanup_failed",
  output_files_exist: "output_files_exist", output_name_conflict: "output_name_conflict", rename_conflict: "rename_conflict", rename_case_only_unsupported: "rename_case_only_unsupported", rename_extension_unsupported: "rename_extension_unsupported",
  clipboard_write_failed: "clipboard_write_failed",
  workspace_corrupt: "workspace_corrupt", workspace_write_failed: "workspace_write_failed", workspace_database_error: "workspace_write_failed",
  manual_revision_conflict: "manual_revision_conflict",
  candidate_revision_conflict: "candidate_revision_conflict",
  output_unavailable: "output_folder_unavailable", model_not_configured: "model_not_configured",
  directory_picker_unsupported: "directory_picker_unsupported", output_name_exhausted: "output_name_exhausted",
  model_file_missing: "model_file_missing", model_file_invalid: "model_file_invalid", model_load_failed: "model_load_failed", sam_checkpoint_missing: "sam_checkpoint_missing",
  gpu_runtime_unavailable: "gpu_runtime_unavailable", operation_in_progress: "operation_in_progress", operation_cancelled: "operation_cancelled", outline_not_found: "outline_not_found",
  input_invalid: "input_invalid", session_expired: "session_expired", model_download_network: "model_download_network",
  model_download_write_failed: "model_download_write_failed", model_download_integrity: "model_download_integrity",
  mosaic_preview_failed: "mosaic_preview_failed",
  numbering_overflow: "numbering_overflow",
  numbering_limit: "numbering_limit",
  browser_numbering_source_conflict: "browser_numbering_source_conflict",
  internal_error: "internal_error",
  update_preparation_failed: "update_preparation_failed",
};

const CANDIDATE_CLASS_TOKENS = new Set(["penis", "pussy", "testicles", "boundary", "boundary_polygon", "hand", "fluid"]);
const CANDIDATE_SOURCE_TOKENS = new Set(["auto", "target", "ntd11", "sensitive", "boundary", "hand_exclusion", "fluid_exclusion"]);
const CANDIDATE_REFINEMENT_TOKENS = new Set(["sam_fallback", "sam_high_precision"]);

function validCandidateTokens(candidate) {
  return CANDIDATE_CLASS_TOKENS.has(candidate?.labelToken)
    && CANDIDATE_SOURCE_TOKENS.has(candidate.source)
    && (candidate.refinement === null || CANDIDATE_REFINEMENT_TOKENS.has(candidate.refinement));
}

function codedError(code, params = {}, cause = undefined) {
  const error = new Error(code, cause === undefined ? undefined : { cause });
  error.code = code;
  error.params = params;
  return error;
}

function userErrorCode(error) {
  const code = typeof error === "string" ? error : error?.code;
  return USER_ERROR_CODES[code] || "internal_error";
}

function sourceDeleteErrorCode(reason) {
  return reason === "source_action_unavailable" ? "source_delete_failed" : reason;
}

function reportClientError(error, invoker = document.activeElement, source = "showUserError") {
  const code = userErrorCode(error);
  const describe = (value) => ({ name: value?.name || "", message: value?.message || String(value?.code || value || ""), stack: value?.stack || "" });
  try {
    const batch = $("#applyDialog")?.open;
    const imageId = error?.imageId || (batch ? "" : state.singleSave?.imageId || state.currentId);
    const image = state.images.find((item) => item.id === imageId);
    const access = state.sourceAccess.get(image?.id);
    const format = $(batch ? "#applyOutputFormat" : "#singleSaveOutputFormat")?.value || "";
    const request = fetch("/api/client-error", {
      method: "POST", headers: catalogRequestHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ source, code, ...describe(error), cause: error?.cause ? describe(error.cause) : null,
        title: t(`errorDialog.${code}.title`, error?.params || {}),
        displayedCause: t(`errorDialog.${code}.cause`, error?.params || {}),
        action: t(`errorDialog.${code}.action`, error?.params || {}),
        path: location.pathname, requestPath: error?.requestPath || "", phase: error?.savePhase || error?.cause?.savePhase || "",
        control: invoker?.id || "", imageId: image?.id || "", image: imageDisplayPath(image) || "",
        saveMode: document.querySelector(`input[name="${batch ? "batchSaveMode" : "singleSaveMode"}"]:checked`)?.value || "",
        format, sourceKind: image?.sourceKind || "", sourceName: access?.fileHandle?.name || "",
        targetName: access?.fileHandle && typeof renamedSourceFileName === "function" ? renamedSourceFileName(image, access, format) : "",
        hasSourceHandle: String(Boolean(access?.fileHandle)), hasParentHandle: String(Boolean(access?.parentHandle)) }),
    });
    void request.catch(() => {});
  } catch { /* Logging must not interrupt the original error display. */ }
}

window.addEventListener("error", (event) => { if (event.error) reportClientError(event.error, null, "error"); });
window.addEventListener("unhandledrejection", (event) => { reportClientError(event.reason, null, "unhandledrejection"); });

function showUserError(error, invoker = document.activeElement) {
  const code = userErrorCode(error);
  if (code === "connection_lost") { showConnectionFailure(error, invoker); return; }
  reportClientError(error, invoker);
  const dialog = $("#errorDialog");
  if (!dialog) return;
  $("#errorDialogTitle").textContent = t(`errorDialog.${code}.title`, error?.params || {});
  $("#errorDialogCause").textContent = t(`errorDialog.${code}.cause`, error?.params || {});
  $("#errorDialogAction").textContent = t(`errorDialog.${code}.action`, error?.params || {});
  if (dialog.open) { focusElement($("#errorDialogClose")); return; }
  showModalFromInvoker(dialog, invoker);
}

async function loadTranslations(languageOverride = null) {
  const generation = ++translationGeneration;
  const language = languageOverride === "en" || (!languageOverride && state.settings?.general?.language === "en") ? "en" : "ja";
  document.documentElement.lang = language;
  state.translations = {};
  document.querySelectorAll("[data-i18n]:not([data-i18n-dynamic]), .candidate-section h3").forEach((element) => { element.textContent = ""; });
  document.querySelectorAll("[data-i18n-title]").forEach((element) => { element.removeAttribute("title"); });
  document.querySelectorAll("[data-i18n-aria-label]").forEach((element) => { element.removeAttribute("aria-label"); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((element) => { element.removeAttribute("placeholder"); });
  let translations;
  try {
    const response = await fetch(`/i18n/${language}.json`);
    if (!response.ok) throw new Error("translation request failed");
    translations = await response.json();
    if (!translations || Array.isArray(translations) || typeof translations !== "object") throw new Error("invalid translation response");
  } catch {
    return false;
  }
  if (generation !== translationGeneration) return false;
  state.translations = translations;
  document.querySelectorAll("[data-i18n]:not([data-i18n-dynamic])").forEach((element) => {
    const value = state.translations[element.dataset.i18n]; if (value) element.textContent = value;
  });
  document.querySelectorAll("[data-i18n-title]").forEach((element) => {
    const value = state.translations[element.dataset.i18nTitle]; if (value) element.title = value;
  });
  document.querySelectorAll("[data-i18n-aria-label]").forEach((element) => {
    const value = state.translations[element.dataset.i18nAriaLabel]; if (value) element.setAttribute("aria-label", value);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((element) => {
    const value = state.translations[element.dataset.i18nPlaceholder]; if (value) element.placeholder = value;
  });
  const sectionHeadings = document.querySelectorAll(".candidate-section h3");
  if (sectionHeadings[0]) sectionHeadings[0].textContent = t("candidates.applyRanges");
  if (sectionHeadings[1]) sectionHeadings[1].textContent = t("candidates.excludeRanges");
  renderModelStatus();
  renderLocalizedDynamicState();
  const modelHelpDialog = $("#modelHelpDialog");
  if (modelHelpDialog?.open && modelHelpDialog.dataset.modelHelpKey && typeof openModelHelp === "function") {
    openModelHelp(modelHelpDialog.dataset.modelHelpKey);
  }
  document.querySelectorAll(".target-chip input").forEach((input) => syncDetectionTargetSwitch(input));
  updateBoundaryActions();
  renderCatalogViews(); renderCandidates(); render();
  return true;
}

function responseError(response, payload) {
  const code = typeof payload?.error_code === "string"
    ? payload.error_code
    : (response.status === 404 ? "api_not_found" : "internal_error");
  const params = payload?.params && typeof payload.params === "object" && !Array.isArray(payload.params) ? payload.params : {};
  const error = codedError(code, params);
  error.status = response.status;
  error.requestPath = response.url ? new URL(response.url).pathname : "";
  return error;
}

function catalogRequestHeaders(headers = {}) {
  const token = document.querySelector('meta[name="mozarie-token"]')?.content || "";
  const expectedCatalogGeneration = state.serverCatalogGeneration;
  return {
    "X-Mozarie-Token": token,
    "X-Mozarie-Expected-Project-Id": encodeURIComponent(state.project?.id || ""),
    ...(Number.isSafeInteger(expectedCatalogGeneration) ? { "X-Mozarie-Expected-Catalog-Generation": String(expectedCatalogGeneration) } : {}),
    ...headers,
  };
}

let catalogResync = null;

async function resyncCurrentCatalog(epoch = state.catalogEpoch) {
  if (!catalogResync || catalogResync.epoch !== epoch) {
    const promise = resyncCatalog(epoch).finally(() => {
      if (catalogResync?.promise === promise) catalogResync = null;
    });
    catalogResync = { epoch, promise };
  }
  return catalogResync.promise;
}

async function resyncAfterStaleCatalog(error, epoch = state.catalogEpoch) {
  if (error?.code !== "stale_catalog" || error.catalogResynced) return;
  try { await resyncCurrentCatalog(epoch); } catch { /* Keep the original operation error. */ }
  error.catalogResynced = true;
}
function catalogFailureMayHaveCommitted(error) {
  return !Number.isInteger(error?.status) || error.status >= 500 || error?.code === "stale_catalog";
}

async function api(path, options = {}) {
  const { resyncOnStale = true, ...requestOptions } = options;
  try {
    const response = await fetch(path, {
    ...requestOptions,
    headers: catalogRequestHeaders({ "Content-Type": "application/json", ...(options.headers || {}) }),
    });
    if (state.status?.connectionFailure) clearStatus();
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw responseError(response, data);
    applyCatalogGeneration(data);
    return data;
  } catch (error) {
    if (error?.code) {
      if (resyncOnStale && error?.name !== "AbortError") await resyncAfterStaleCatalog(error);
      throw error;
    }
    const safeError = codedError("connection_lost", {}, error);
    safeError.requestPath = path.split(/[?#]/, 1)[0];
    throw safeError;
  }
}

function showConnectionFailure(error = "connection_lost", invoker = document.activeElement) {
  reportClientError(error, invoker);
  state.status = { message: t("error.connectionLost"), kind: "error", connectionFailure: true };
  renderStatus();
}

function setStatus(message, kind = "") {
  if (kind === "error") { state.status = { message: "", kind: "" }; renderStatus(); showUserError(message); return; }
  state.status = { message, kind };
  renderStatus();
}

function setStatusKey(key, params = {}, kind = "") {
  if (kind === "error") {
    if (key === "error.connectionLost") { showConnectionFailure(); return; }
    state.status = { message: "", kind: "" }; renderStatus(); showUserError("internal_error"); return;
  }
  state.status = { key, params, kind };
  renderStatus();
}
function clearStatus() { state.status = { message: "", kind: "" }; renderStatus(); }

function processingTitle(kind) {
  return t(kind === "detect" ? "processing.detect" : "processing.import");
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600); const minutes = Math.floor((total % 3600) / 60); const remainder = total % 60;
  if (hours) return `${t("duration.hour", { count: hours })} ${t("duration.minute", { count: minutes })}`;
  if (minutes) return `${t("duration.minute", { count: minutes })} ${t("duration.second", { count: remainder })}`;
  return t("duration.second", { count: remainder });
}

function progressText(job) {
  const progress = job.kind === "detect" ? (job.processed ?? job.completed ?? 0) : (job.completed || 0);
  const count = t("status.progressCount", { completed: progress, total: job.total || 0 });
  if (job.kind !== "detect" || job.state !== "running" || !progress || progress >= job.total) return count;
  const key = `${job.kind}:${job.startedAt || ""}`;
  const eta = state.detectionEta;
  if (!eta || eta.key !== key || Number(progress) > eta.completed) {
    state.detectionEta = {
      key,
      completed: Number(progress),
      remaining: (Number(job.activeElapsed) / Number(progress)) * (Number(job.total) - Number(progress)),
    };
  }
  return `${count} · ${t("status.eta", { duration: formatDuration(state.detectionEta.remaining) })}`;
}

function processingCurrentPath(job) {
  if (job.kind === "detect" && job.phase === "preparing_request") return t("processing.preparingDetection");
  if (job?.kind !== "detect") return job?.current || "";
  if (job.phase === "preparing_models" && ["running", "pausing", "paused"].includes(job.state)) return t("processing.preparingModels");
  if (job.phase === "finalizing_masks") return t("processing.finalizingMasks");
  if (job.phase === "saving_detection") return t("processing.savingDetection");
  if (job.phase === "refreshing_images") return t("processing.refreshingImages");
  const imageIds = job.imageIds || [];
  const completedIds = new Set(job.completedImageIds || []);
  const targetIds = new Set(imageIds);
  if (!targetIds.size) return job.current || "";
  if (![...targetIds].some((imageId) => !completedIds.has(imageId))) return "";
  // Parallel workers do not finish in request order. Without an active path,
  // do not guess a filename from the staged count.
  if (job.processed != null) return job.current || "";
  const nextImage = state.images.find((image) => targetIds.has(image.id) && !completedIds.has(image.id));
  return nextImage ? imageDisplayPath(nextImage) : (job.current || "");
}

function showProcessing(processing) {
  state.processing = { ...state.processing, ...processing };
  const current = state.processing;
  const modal = $("#processingDialog");
  $("#processingTitle").textContent = processingTitle(current.kind);
  $("#processingCurrent").textContent = processingCurrentPath(current);
  $("#processingProgress").max = Math.max(1, Number(current.total) || 1);
  const progress = current.kind === "detect" ? (current.processed ?? current.completed) : current.completed;
  $("#processingProgress").value = Math.min($("#processingProgress").max, Number(progress) || 0);
  $("#processingProgressText").textContent = progressText(current);
  const cancelling = Boolean(current.cancelRequested || state.detectCancelRequested || state.importSession?.cancelled);
  const detectionPublicationPending = current.kind === "detect" && current.state === "running"
    && Number(current.processed) >= Number(current.total);
  const controlsLocked = cancelling || (current.kind === "detect"
    && ["preparing_request", "saving_detection", "refreshing_images"].includes(current.phase));
  $("#processingPauseButton").textContent = t(current.state === "paused" ? "apply.resume" : "apply.pause");
  $("#processingPauseButton").disabled = controlsLocked || current.state === "pausing" || detectionPublicationPending;
  $("#processingCancelButton").disabled = controlsLocked;
  showModalFromInvoker(modal);
}

function closeProcessing() {
  state.processing = null;
  state.detectionEta = null;
  for (const id of ["#processingPauseButton", "#processingCancelButton"]) {
    const control = $(id); control.disabled = false; delete control.dataset.disabledByLock;
  }
  const modal = $("#processingDialog");
  if (modal.open) modal.close();
  updateActionButtons();
}

function renderStatus() {
  const status = state.status;
  let params = status?.params;
  if (status?.key?.startsWith("sourceDelete.result")) {
    const { count, cleanup, failures } = params;
    params = { count, cleanup, failed: failures.length,
      details: failures.map(({ name, reason }) => `${name}: ${t(`errorDialog.${userErrorCode(sourceDeleteErrorCode(reason))}.cause`)}`).join(", ") };
  }
  const message = status ? (status.key ? t(status.key, params) : status.message) : "";
  const headerStatus = $("#connectionStatus");
  headerStatus.textContent = message;
  headerStatus.className = `appbar-status ${status?.kind || ""}`;
  const isError = status?.kind === "error";
  headerStatus.setAttribute("role", isError ? "alert" : "status");
  headerStatus.setAttribute("aria-live", isError ? "assertive" : "polite");
  headerStatus.hidden = !message;
}

function renderLocalizedDynamicState() {
  const record = currentRecord();
  $("#currentFileName").textContent = record && state.currentImage
    ? imageDisplayPath(record)
    : t("editor.none");
  updateNavigationControls();
  updateCandidateStatus();
  syncApplyMode();
  updateProgress(state.job);
  renderStatus();
  updateFilterMenuButtons();
  if (typeof renderProjectTable === "function") renderProjectTable();
}

function imageDisplayPath(image) {
  const canonical = String(image?.relativePath || "");
  const edited = String(image?.editedFilename || "").trim();
  if (!edited) return canonical;
  const separator = canonical.lastIndexOf("/");
  return separator < 0 ? edited : `${canonical.slice(0, separator + 1)}${edited}`;
}

function updateFilterMenuButtons() {
  for (const [buttonId, filter] of [["#galleryFilterButton", state.galleryFilter], ["#overviewFilterButton", state.overviewFilter]]) {
    const button = $(buttonId); if (!button) continue;
    const count = filter?.size || 0;
    const label = count ? t("filters.selected", { count }) : t("filters.button");
    button.textContent = label;
    button.setAttribute("aria-label", label);
  }
}

let currentRecordIndex = -1;
function currentRecord() {
  if (!state.currentId) return null;
  if (state.images[currentRecordIndex]?.id !== state.currentId) currentRecordIndex = imageIndex();
  return state.images[currentRecordIndex] || null;
}
function isCurrentGeneration(generation) { return state.imageGeneration === generation; }
function normaliseDetectionConfidence(value) { return Math.max(0.10, Math.min(1.00, Number(value) || 0.50)); }
function detectionConfidence() { return normaliseDetectionConfidence(state.settings?.detection?.threshold); }
function setDetectionConfidence(value) {
  const confidence = normaliseDetectionConfidence(value);
  $("#detectConfidenceRange").value = confidence.toFixed(2);
  $("#detectConfidenceNumber").value = confidence.toFixed(2);
}
function activeDetection() { return state.job?.kind === "detect" && ["running", "pausing", "paused"].includes(state.job?.state); }
function normaliseDivisor(value) { return Math.max(1, Math.round(Number(value) || 100)); }
function mosaicDivisor() { return normaliseDivisor($("#divisor").value); }
function calculatedBlockSize(image = currentRecord(), divisor = mosaicDivisor()) {
  return image ? Math.max(4, Math.ceil(Math.max(image.width, image.height) / divisor)) : 0;
}
function isBusy({ ignoreOutputDirectoryCommit = false, ignoreReorder = false } = {}) {
  return ["running", "pausing", "paused"].includes(state.job?.state)
    || (!ignoreReorder && Boolean(state.reorder)) || state.saving || state.saveStarting || state.detectionStarting || state.masksClearing
    || state.processing?.kind === "detect"
    || state.catalogMutation || state.boundaryPending || state.fillPending || state.transformPending || state.outputDirectoryPicking || (!ignoreOutputDirectoryCommit && state.outputDirectoryCommitPending) || state.projectHistoryBusy || state.historyRestoreBusy;
}
function beginCatalogEpoch() { state.catalogEpoch += 1; return state.catalogEpoch; }
function isCurrentCatalogEpoch(epoch) { return state.catalogEpoch === epoch; }
function catalogStagingEditsActive() { return state.catalogTransition?.allowEdits === true; }
function catalogExpectation(payload = {}) {
  return {
    ...payload,
    expectedProjectId: state.project?.id || null,
    expectedCatalogGeneration: state.serverCatalogGeneration,
  };
}
function applyCatalogGeneration(snapshot) {
  const generation = snapshot?.catalogGeneration;
  if (!Number.isSafeInteger(generation)) return true;
  if (state.serverCatalogGeneration !== null && generation < state.serverCatalogGeneration) return false;
  state.serverCatalogGeneration = generation;
  return true;
}
function isCompleteCatalogSnapshot(snapshot) {
  return Array.isArray(snapshot?.images)
    && Object.prototype.hasOwnProperty.call(snapshot, "project")
    && Object.prototype.hasOwnProperty.call(snapshot, "readOnly");
}
function catalogResponse(snapshot) {
  if (!applyCatalogGeneration(snapshot)) throw codedError("stale_catalog");
  if (isCompleteCatalogSnapshot(snapshot) && typeof applyProjectSnapshot === "function") applyProjectSnapshot(snapshot);
  return snapshot;
}
function replaceCatalogSnapshot(snapshot, expectedProjectId, expectedWorkspaceId) {
  const images = snapshot.images || [];
  const preservesCatalog = (snapshot?.project?.id || null) === (expectedProjectId || null)
    && (Boolean(state.currentId && state.currentImage && images.some((image) => image.id === state.currentId))
      || (!state.currentId && expectedWorkspaceId && snapshot.workspaceId === expectedWorkspaceId));
  if (!preservesCatalog) { resetCatalog(images, snapshot.root || ""); return; }
  const previousImages = new Map(state.images.map((image) => [image.id, image]));
  for (const image of images) {
    const previous = previousImages.get(image.id);
    if (!previous || (Number(state.workspaceDraftRevisions?.get(image.id) ?? previous.manualRevision ?? 0) === Number(image.manualRevision || 0)
      && Number(previous.candidateRevision || 0) === Number(image.candidateRevision || 0)
      && imageAssetVersion(previous) === imageAssetVersion(image))) continue;
    if (hasPendingWorkspaceDraft(image.id)) {
      const { hidden, reviewed, flipH, flipV, transformRevision } = image;
      Object.assign(image, previous, { hidden, reviewed, flipH, flipV, transformRevision });
    } else if (image.id !== state.currentId) {
      state.drafts.delete(image.id); state.maskStatus.delete(image.id);
      state.workspaceDraftRevisions?.delete(image.id);
    }
  }
  const availableIds = new Set(images.map((image) => image.id));
  for (const image of state.images.filter((image) => !availableIds.has(image.id))) {
    releaseImageCaches(image.id); state.sourceAccess.delete(image.id); state.drafts.delete(image.id); state.maskStatus.delete(image.id);
    state.workspaceDraftRevisions?.delete(image.id);
    clearReviewForRemovedImage(image); state.selectedImageIds.delete(image.id);
  }
  state.images = images;
  loadReviewedPaths(); pruneSourceAccess(); renderCatalogViews(); updateSelectionActionBar(); updateNavigationControls(); updateActionButtons();
}
function reconcileCatalogSnapshot(snapshot, expectedProjectId, expectedCatalogGeneration) {
  const expectedWorkspaceId = state.workspaceId;
  const projectId = snapshot?.project?.id || null;
  const replaced = isCompleteCatalogSnapshot(snapshot)
    && (projectId !== (expectedProjectId || null) || snapshot.catalogGeneration !== expectedCatalogGeneration);
  catalogResponse(snapshot);
  if (replaced) {
    replaceCatalogSnapshot(snapshot, expectedProjectId, expectedWorkspaceId);
    applyProjectSnapshot(snapshot);
    state.missingNativeSources = typeof missingNativeSources === "function" ? missingNativeSources(snapshot.sources) : [];
    if (typeof restoreBrowserProjectSourcesForCurrentCatalog === "function") void restoreBrowserProjectSourcesForCurrentCatalog(snapshot.sources).catch(() => {});
  }
  return replaced;
}
async function catalogApi(path, payload = {}, options = {}) {
  const { resyncOnFailure = true, ...requestOptions } = options;
  const expectedProjectId = state.project?.id || null;
  const expectedCatalogGeneration = state.serverCatalogGeneration;
  const requestEpoch = state.catalogEpoch;
  try {
    const request = {
      ...requestOptions,
      resyncOnStale: false,
      headers: {
        "X-Mozarie-Expected-Project-Id": state.project?.id || "",
        ...(Number.isSafeInteger(expectedCatalogGeneration) ? { "X-Mozarie-Expected-Catalog-Generation": String(expectedCatalogGeneration) } : {}),
        ...(requestOptions.headers || {}),
      },
    };
    if ((requestOptions.method || "POST").toUpperCase() === "DELETE") delete request.body;
    else request.body = JSON.stringify(catalogExpectation(payload));
    return catalogResponse(await api(path, request));
  } catch (error) {
    const ambiguous = catalogFailureMayHaveCommitted(error);
    if (resyncOnFailure && ambiguous && !error.catalogResynced && error?.name !== "AbortError") {
      const snapshot = await api("/api/images", { resyncOnStale: false }).catch(() => null);
      if (snapshot && isCurrentCatalogEpoch(requestEpoch)) {
        reconcileCatalogSnapshot(snapshot, expectedProjectId, expectedCatalogGeneration);
        if (error?.code === "stale_catalog") error.catalogResynced = true;
      }
    }
    throw error;
  }
}
async function resyncCatalog(epoch = state.catalogEpoch, signal = undefined) {
  const currentProjectId = state.project?.id || null;
  const currentWorkspaceId = state.workspaceId;
  const snapshot = await api("/api/images", { signal, resyncOnStale: false });
  if (!isCurrentCatalogEpoch(epoch)) return null;
  catalogResponse(snapshot);
  if (typeof flushPendingBrowserSaveAcks === "function") void flushPendingBrowserSaveAcks();
  replaceCatalogSnapshot(snapshot, currentProjectId, currentWorkspaceId);
  applyProjectSnapshot(snapshot);
  state.missingNativeSources = typeof missingNativeSources === "function" ? missingNativeSources(snapshot.sources) : [];
  if (typeof restoreBrowserProjectSourcesForCurrentCatalog === "function") void restoreBrowserProjectSourcesForCurrentCatalog(snapshot.sources).catch(() => {});
  return snapshot;
}
async function syncCatalogOnReturn() {
  if (document.visibilityState !== "visible" || state.catalogTransition || state.importing) return;
  state.catalogRefreshController?.abort();
  const controller = new AbortController();
  state.catalogRefreshController = controller;
  const epoch = state.catalogEpoch;
  const knownProjectId = state.project?.id || null;
  const knownWorkspaceId = state.workspaceId;
  try {
    const snapshot = await api("/api/images", { signal: controller.signal });
    if (controller.signal.aborted || !isCurrentCatalogEpoch(epoch)) return;
    const previous = currentRecord();
    const current = (snapshot?.project?.id || null) === knownProjectId
      ? snapshot.images.find((image) => image.id === state.currentId) : null;
    const resourcesChanged = previous && current && (imageAssetVersion(previous) !== imageAssetVersion(current)
      || Number(previous.candidateRevision || 0) !== Number(current.candidateRevision || 0)
      || state.workspaceDraftRevisions?.get(previous.id) !== Number(current.manualRevision || 0));
    const deferReload = resourcesChanged && (hasPendingWorkspaceDraft(previous.id) || isBusy() || isGestureActive()
      || state.activeStroke || currentImageActionPending() || state.candidateUpdateChains.has(previous.id)
      || state.imageMutationChains.has(previous.id));
    const retainCurrentResources = (record = current) => {
      // Keep old pixels paired with their old revision while an edit is pending.
      const { hidden, reviewed, flipH, flipV, transformRevision } = record;
      Object.assign(record, previous, { hidden, reviewed, flipH, flipV, transformRevision });
    };
    if (deferReload) retainCurrentResources();
    catalogResponse(snapshot);
    if (typeof flushPendingBrowserSaveAcks === "function") void flushPendingBrowserSaveAcks();
    replaceCatalogSnapshot(snapshot, knownProjectId, knownWorkspaceId);
    state.missingNativeSources = typeof missingNativeSources === "function" ? missingNativeSources(snapshot.sources) : [];
    if (typeof restoreBrowserProjectSourcesForCurrentCatalog === "function") void restoreBrowserProjectSourcesForCurrentCatalog(snapshot.sources).catch(() => {});
    if (resourcesChanged && !deferReload) {
      const previousDraft = state.drafts.get(previous.id);
      const previousMaskStatus = state.maskStatus.get(previous.id);
      state.drafts.delete(previous.id); state.maskStatus.delete(previous.id);
      const loading = selectImage(previous.id, true, { preserveView: true, saveCurrentDraft: false, preserveOnFailure: true });
      const generation = state.imageGeneration;
      if (!await loading && isCurrentGeneration(generation) && isCurrentCatalogEpoch(epoch) && state.currentId === previous.id) {
        retainCurrentResources(currentRecord());
        if (previousDraft) state.drafts.set(previous.id, previousDraft);
        if (previousMaskStatus !== undefined) state.maskStatus.set(previous.id, previousMaskStatus);
        syncResourceOwnership();
        syncFlipControls(); render();
      }
    } else if (current && state.currentImage) {
      syncFlipControls(); render();
    }
  } catch (error) {
    if (error?.name !== "AbortError") showUserError(error);
  } finally {
    if (state.catalogRefreshController === controller) state.catalogRefreshController = null;
  }
}
async function runCatalogTransition(work, { allowEdits = false, allowNested = false } = {}) {
  if (state.catalogTransition) {
    if (!allowNested) return null;
    const active = state.catalogTransition;
    try { return await work(active); }
    catch (error) {
      if (isCurrentCatalogEpoch(active.epoch) && catalogFailureMayHaveCommitted(error) && !error.catalogResynced && error?.name !== "AbortError") {
        await resyncCurrentCatalog(active.epoch).catch(() => {});
        if (error?.code === "stale_catalog") error.catalogResynced = true;
      }
      throw error;
    }
  }
  const ownsProjectOperation = !allowEdits && !state.projectOperationPending;
  if (ownsProjectOperation && typeof beginProjectOperation === "function" && !beginProjectOperation()) return null;
  const transition = state.catalogTransition || { epoch: beginCatalogEpoch(), controller: new AbortController(), allowEdits };
  state.catalogTransition = transition;
  updateActionButtons();
  const { epoch, controller } = transition;
  try {
    return await work({ epoch, signal: controller.signal });
  } catch (error) {
    if (isCurrentCatalogEpoch(epoch) && catalogFailureMayHaveCommitted(error) && !error.catalogResynced && error?.name !== "AbortError") {
      await resyncCurrentCatalog(epoch).catch(() => {});
      if (error?.code === "stale_catalog") error.catalogResynced = true;
    }
    throw error;
  } finally {
    if (state.catalogTransition?.epoch === epoch) state.catalogTransition = null;
    if (ownsProjectOperation && typeof endProjectOperation === "function") endProjectOperation();
    else updateActionButtons();
  }
}
function catalogRecordMatches(record, epoch, { version = imageAssetVersion(record), revision = null } = {}) {
  const current = state.images.find((image) => image.id === record?.id);
  return Boolean(record) && isCurrentCatalogEpoch(epoch) && current === record && imageAssetVersion(current) === version
    && (revision == null || Number(current.candidateRevision || 0) === Number(revision));
}
function abortCatalogLoads() {
  for (const controller of state.catalogLoadControllers) controller.abort();
  state.catalogLoadControllers.clear();
  state.imageLoadControllers.clear(); state.candidateLoadControllers.clear();
  state.imageInflight.clear(); state.candidateInflight.clear();
}
function cancelFillWork() {
  if (typeof cancelAreaFill === "function" && state.areaFillOperation?.phase === "committing") return;
  if (typeof cancelAreaFill === "function") cancelAreaFill();
  state.fillWorker?.terminate?.(); state.fillWorker = null; state.fillPending = false;
  renderCandidates(); updateActionButtons();
}
function isGestureActive() { return state.drawing || state.panning || state.boundaryDragging; }
function imageHasMask(image) { return state.maskStatus.get(image.id) ?? image.hasEffectiveMask === true; }
function isProcessableImage(image) { return Boolean(image) && !isHidden(image); }
function processableImages(images = state.images) { return images.filter(isProcessableImage); }
function saveTargets(mode = "all") {
  const images = processableImages();
  if (mode === "current") return images.some((image) => image.id === state.currentId) ? [state.currentId] : [];
  // Saving never consumes editor state. The normal batch path starts from the
  // complete catalogue every time; narrower targets are explicit choices.
  if (mode === "masked") return images.filter(imageHasMask).map((image) => image.id);
  if (mode === "reviewed") return images.filter(isReviewed).map((image) => image.id);
  return images.map((image) => image.id);
}
function normaliseReviewRoot(value) { return String(value || "").trim().replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase(); }
function isReviewed(image) { return state.reviewedImageIds.has(image.id); }
function allImageDetectionTargets(images = state.images) { return processableImages(images); }
function isHidden(image) { return state.hiddenImageIds.has(image.id); }
function loadReviewedPaths() {
  state.reviewedImageIds = new Set(state.images.filter((image) => image.reviewed).map((image) => image.id));
  state.hiddenImageIds = new Set(state.images.filter((image) => image.hidden).map((image) => image.id));
}
function publishWorkspaceFlags(imageId, flags) {
  const image = state.images.find((item) => item.id === imageId);
  if (!image) return false;
  if (typeof flags.hidden === "boolean") {
    image.hidden = flags.hidden;
    if (flags.hidden) state.hiddenImageIds.add(imageId); else state.hiddenImageIds.delete(imageId);
  }
  if (typeof flags.reviewed === "boolean") {
    image.reviewed = flags.reviewed;
    if (flags.reviewed) state.reviewedImageIds.add(imageId); else state.reviewedImageIds.delete(imageId);
  }
  return true;
}
function candidateControlLocked(imageId) { return (state.candidateControlLocks.get(imageId) || 0) > 0; }
function manualCanvasInputLocked(imageId = state.currentId) {
  return candidateControlLocked(imageId) || state.candidateBatchPending.has(imageId);
}
function queueImageMutation(imageId, send, { lockCandidateControls = false } = {}) {
  if (!imageId) return Promise.resolve(false);
  if (lockCandidateControls) {
    state.candidateControlLocks.set(imageId, (state.candidateControlLocks.get(imageId) || 0) + 1);
    updateActionButtons();
    if (imageId === state.currentId && typeof renderCandidates === "function") renderCandidates();
  }
  const previous = state.imageMutationChains.get(imageId) || Promise.resolve();
  const queued = previous.catch(() => {}).then(send);
  const tracked = queued.finally(() => {
    if (state.imageMutationChains.get(imageId) === tracked) state.imageMutationChains.delete(imageId);
    if (lockCandidateControls) {
      const count = (state.candidateControlLocks.get(imageId) || 1) - 1;
      if (count > 0) state.candidateControlLocks.set(imageId, count); else state.candidateControlLocks.delete(imageId);
    }
    updateActionButtons();
    if (lockCandidateControls && imageId === state.currentId && typeof renderCandidates === "function") renderCandidates();
  });
  state.imageMutationChains.set(imageId, tracked);
  return tracked;
}
async function flushAllImageMutations() {
  while (state.imageMutationChains.size) await Promise.allSettled([...state.imageMutationChains.values()]);
}
function saveWorkspaceFlagNow(image, field, desired, onSaved, force = false) {
  if (!image) return Promise.resolve(false);
  const key = `${image.id}:${field}`;
  const pending = state.workspaceFlagPending.get(key);
  if (!force && pending?.desired === desired) return pending.promise;
  if (!force && !pending && image[field] === desired) return Promise.resolve(true);
  let promise;
  promise = (async () => {
    if (field === "reviewed" && hasDurableHistory()) await flushWorkspaceDraft(image.id);
    return queueWorkspaceFlags(image.id, { [field]: desired });
  })().then((flags) => {
    if (!publishWorkspaceFlags(image.id, flags)) return false;
    onSaved?.();
    return true;
  }).catch((error) => {
    showUserError(error);
    return false;
  }).finally(() => {
    if (state.workspaceFlagPending.get(key)?.promise === promise) state.workspaceFlagPending.delete(key);
  });
  state.workspaceFlagPending.set(key, { desired, promise });
  return promise;
}
function saveWorkspaceFlag(image, field, desired, onSaved) {
  if (!image) return Promise.resolve(false);
  return queueImageMutation(image.id, () => saveWorkspaceFlagNow(image, field, desired, onSaved), { lockCandidateControls: true });
}
function preserveCatalogScroll(renderCatalogs, positions = null) {
  const gallery = $("#gallery"); const overview = $("#overviewGrid");
  const galleryTop = positions?.gallery ?? gallery.scrollTop; const overviewTop = positions?.overview ?? overview.scrollTop;
  renderCatalogs();
  gallery.scrollTop = galleryTop; overview.scrollTop = overviewTop;
}
function setHidden(image, hidden) {
  const scroll = state.contextMenuScroll;
  if (!image) return Promise.resolve(false);
  return queueImageMutation(image.id, async () => {
    // Non-displayable images reject later manual saves. Persist the current
    // drawing before publishing the hidden flag so hiding never drops it.
    if (hidden) await flushWorkspaceDraft(image.id);
    const changed = image.hidden !== hidden;
    return saveWorkspaceFlagNow(image, "hidden", hidden, () => {
      if (!state.images.some((item) => item.id === image.id)) return;
      preserveCatalogScroll(renderCatalogViews, scroll); updateSelectionActionBar(); updateNavigationControls(); updateActionButtons();
    }).then((saved) => {
      if (saved && changed && !hasDurableHistory() && image.id === state.currentId && typeof recordHistoryOperation === "function") recordHistoryOperation({ kind: "workspaceFlag" });
      return saved;
    });
  }, { lockCandidateControls: true }).catch((error) => {
    showUserError(error);
    return false;
  });
}
function clearStoredCatalogState() { state.reviewedImageIds.clear(); state.hiddenImageIds.clear(); }
function selectedImages() {
  const visibleIds = state.batchMode ? new Set(overviewImages().map((image) => image.id)) : null;
  return state.images.filter((image) => state.selectedImageIds.has(image.id) && (!visibleIds || visibleIds.has(image.id)));
}
function clearBatchSelection() { state.selectedImageIds.clear(); state.selectionAnchorId = null; }
function updateSelectionProcessActions(visibleImages) {
  const mutationLocked = state.projectReadOnly || Boolean(currentRecord()?.sourceDimensionsChanged) || state.projectOperationPending;
  const disabled = isBusy() || state.importing || mutationLocked || catalogStagingEditsActive()
    || !state.selectedImageIds.size
    || !(visibleImages ?? (state.batchMode ? overviewImages() : state.images)).some((image) => state.selectedImageIds.has(image.id) && isProcessableImage(image));
  for (const button of document.querySelectorAll('[data-selection-action="detect"], [data-selection-action="clear"]')) button.disabled = disabled;
}
function updateSelectionActionBar(visibleImages) {
  const count = state.selectedImageIds.size;
  $("#batchModeButton").setAttribute("aria-pressed", String(state.batchMode));
  $("#overviewSelectionBar").hidden = !state.batchMode;
  $("#selectionCount").textContent = t("selection.count", { count });
  $("#selectionActionsButton").disabled = count === 0;
  updateSelectionProcessActions(visibleImages);
}
function selectCatalogImage(imageId) {
  if (!state.images.some((image) => image.id === imageId)) return;
  clearBatchSelection();
  updateSelectionActionBar();
  void selectImage(imageId);
}
function refreshReviewViews(scroll = null) {
  preserveCatalogScroll(() => { renderGallery(true); if (state.viewMode === "overview") renderOverview(); }, scroll);
  updateNavigationControls();
  updateActionButtons();
}
function setReviewed(image, reviewed) {
  const scroll = state.contextMenuScroll;
  if (!image) return Promise.resolve(false);
  const previous = image.reviewed === true;
  publishWorkspaceFlags(image.id, { reviewed });
  return queueImageMutation(image.id, () => saveWorkspaceFlagNow(image, "reviewed", reviewed, () => {
    if (state.images.some((item) => item.id === image.id)) refreshReviewViews(scroll);
  }, true), { lockCandidateControls: true }).then((saved) => {
    if (!saved) publishWorkspaceFlags(image.id, { reviewed: previous });
    return saved;
  });
}
function refreshCurrentReviewAndMask(additiveRoi = null) {
  return refreshMaskStatus(true, additiveRoi);
}
function imageIndex(imageId = state.currentId) { return state.images.findIndex((image) => image.id === imageId); }
function hasOpenDialog() { return [...document.querySelectorAll("dialog")].some((dialog) => dialog.open); }
function isEditableTarget(target) {
  return Boolean(target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target?.tagName));
}
function isTextEditableTarget(target) {
  if (target?.isContentEditable || target?.tagName === "TEXTAREA") return true;
  if (target?.tagName !== "INPUT") return false;
  return !["button", "checkbox", "color", "radio", "range", "submit"].includes(String(target.type || "text").toLowerCase());
}
function focusElement(element) { element?.focus({ preventScroll: true }); }
function focusCanvas() { focusElement(canvas); }
function setNavigationShortcutsEnabled(enabled) {
  state.navigationShortcutsEnabled = Boolean(enabled);
  if (state.settings?.general) state.settings.general.shortcuts_enabled = state.navigationShortcutsEnabled;
  if (state.settings?.shortcuts) state.settings.shortcuts.enabled = state.navigationShortcutsEnabled;
  const settingsControl = $("#settingsShortcutsEnabled");
  if (settingsControl) settingsControl.checked = state.navigationShortcutsEnabled;
  updateNavigationControls();
  focusCanvas();
}
function canRemoveCurrentImage() {
  const current = currentRecord();
  return Boolean(state.currentId && state.currentImage && current)
    && !isBusy() && !state.importing && !state.projectReadOnly && !current.sourceDimensionsChanged
    && !state.projectOperationPending && !catalogStagingEditsActive() && !currentImageActionPending();
}

function canRemoveImagesFromList(images) {
  return images.length > 0 && !isBusy() && !state.importing && !state.projectReadOnly
    && !state.projectOperationPending && !catalogStagingEditsActive() && !currentImageActionPending();
}

function applyBusyControlLock(controls, busyLocked, confirmDialog) {
  if (!busyLocked) return;
  const canEditSavePreferences = state.outputDirectoryCommitPending && !state.applyRunning && !state.importing
    && !isBusy({ ignoreOutputDirectoryCommit: true });
  for (const control of controls) {
    if ((["applyPauseButton", "applyCancelButton"].includes(control.id) && state.applyRunning)
      || (["processingPauseButton", "processingCancelButton"].includes(control.id) && state.processing)
      || control.id === "errorDialogClose" || (confirmDialog.open && confirmDialog.contains(control))
      || (canEditSavePreferences && (control.matches("[data-apply-image-filter]") || (control.closest("#applySettings, #singleSaveSettings") && !control.closest(".output-directory-row"))))) continue;
    if (!control.disabled) control.dataset.disabledByLock = "true";
    control.disabled = true;
  }
}

function updateActionButtons() {
  const running = isBusy();
  const catalogStaging = catalogStagingEditsActive();
  const sourceIncompatible = Boolean(currentRecord()?.sourceDimensionsChanged);
  const busyLocked = running || state.importing;
  const mutationLocked = state.projectReadOnly || sourceIncompatible || state.projectOperationPending;
  const mutatingCandidates = state.candidateUpdateChains.size > 0;
  // Do not let controls mutate the image that is being replaced under the
  // editor.  Gallery selection may still supersede this request; its generation
  // check owns that race.
  const switchingImages = currentImageActionPending();
  const current = currentRecord();
  const hasImage = Boolean(state.currentId && state.currentImage && current);
  const currentProcessable = hasImage && isProcessableImage(current);
  const candidateLocked = candidateControlLocked(state.currentId);
  const filterLocked = busyLocked || catalogStaging;
  const candidateViewLocked = busyLocked || switchingImages || candidateLocked;
  const candidateControlsLocked = mutationLocked || candidateViewLocked || !currentProcessable;
  const presence = hasImage && !candidateViewLocked ? manualLayerPresence()
    : { hasManualExclude: false, hasManualExclusionErase: false };
  const controls = [...document.querySelectorAll("button, input, select, textarea")];
  const confirmDialog = $("#confirmDialog");
  for (const control of controls) {
    if (control.dataset.disabledByLock === "true") {
      control.disabled = false;
      delete control.dataset.disabledByLock;
    }
    if (control.dataset.disabledByEmptyEditor === "true") {
      control.disabled = false;
      delete control.dataset.disabledByEmptyEditor;
    }
  }
  $("#pickFolder").disabled = busyLocked || mutationLocked || catalogStaging;
  const detectAllButton = $("#detectAllButton");
  detectAllButton.textContent = t("gallery.detectAll");
  const hasProcessableImage = state.images.some(isProcessableImage);
  detectAllButton.disabled = busyLocked || mutationLocked || catalogStaging || !hasProcessableImage;
  $("#detectCurrentButton").disabled = busyLocked || mutationLocked || catalogStaging || switchingImages || !currentProcessable;
  $("#detectionSettingsButton").disabled = busyLocked || mutationLocked || catalogStaging;
  $("#clearCurrentMasksButton").disabled = busyLocked || mutationLocked || catalogStaging || switchingImages || candidateLocked || !currentProcessable
    || !(current.candidateCount || state.manualMaskPresent || presence?.hasManualExclude || presence?.hasManualExclusionErase || imageHasMask(current));
  const visibilityButton = $("#removeCurrentImageButton");
  visibilityButton.disabled = busyLocked || mutationLocked || switchingImages || !hasImage;
  const visibilityLabel = t(current && isHidden(current) ? "editor.show" : "editor.hide");
  visibilityButton.textContent = visibilityLabel; visibilityButton.title = visibilityLabel; visibilityButton.setAttribute("aria-label", visibilityLabel);
  for (const id of ["#galleryFilterButton", "#overviewFilterButton"]) $(id).disabled = filterLocked;
  for (const input of document.querySelectorAll("[data-gallery-filter], [data-overview-filter]")) input.disabled = filterLocked;
  if (filterLocked) closeFilterPopovers();
  $("#clearAllMasksButton").disabled = busyLocked || mutationLocked || catalogStaging || !hasProcessableImage;
  for (const id of ["#clearCatalogButton", "#batchMoreButton"]) $(id).disabled = busyLocked || mutationLocked || catalogStaging || state.images.length === 0;
  $("#batchModeButton").disabled = busyLocked || mutationLocked || state.images.length === 0;
  $("#saveAllButton").disabled = busyLocked || mutationLocked || catalogStaging || mutatingCandidates || !hasProcessableImage;
  const currentSaveDisabled = busyLocked || mutationLocked || catalogStaging || switchingImages || mutatingCandidates || !currentProcessable;
  $("#saveButton").disabled = currentSaveDisabled;
  const editorControlsLocked = busyLocked || mutationLocked || switchingImages || (Boolean(state.currentId) && !currentProcessable);
  for (const control of document.querySelectorAll("[data-toolbar-item]:not(#singleViewButton):not(#compareViewButton):not(#fitButton):not(#mosaicPreviewButton), #rectangleTool, #polygonTool, #boundaryBrushTool, #brushSize, #bucketTolerance, #bucketToleranceDecrease, #bucketToleranceIncrease, #areaReplaceExisting")) {
    if (editorControlsLocked && !control.disabled) { control.dataset.disabledByLock = "true"; control.disabled = true; }
    else if (!currentProcessable && !control.disabled) { control.dataset.disabledByEmptyEditor = "true"; control.disabled = true; }
  }
  $("#applyStartButton").disabled = busyLocked || mutationLocked || catalogStaging || mutatingCandidates || state.applyTargetIds.length === 0
    || Boolean(applyRestrictionMessage()) || (selectedSaveMode() === "copy" && !state.settings?.saving?.default_output_directory);
  $("#overviewButton").disabled = busyLocked || state.images.length === 0;
  $("#gallerySortButton").disabled = filterLocked || mutationLocked || switchingImages || state.images.length < 2;
  const visibleImages = galleryFilteredImages();
  const visibleIndex = visibleImages.findIndex((image) => image.id === state.currentId);
  $("#previousImageButton").disabled = busyLocked || switchingImages || visibleImages.length === 0 || visibleIndex === 0;
  $("#nextImageButton").disabled = busyLocked || switchingImages || visibleImages.length === 0 || visibleIndex === visibleImages.length - 1;
  $("#reviewAndNextButton").disabled = busyLocked || mutationLocked || switchingImages || !hasImage;
  $("#removeAndNextButton").disabled = !canRemoveCurrentImage();
  $("#removeFromListButton").disabled = !canRemoveImagesFromList(current ? [current] : []);
  $("#hideAndNextButton").disabled = busyLocked || mutationLocked || switchingImages || !hasImage;
  $("#downloadCurrentMosaicMask").disabled = switchingImages || !currentProcessable || !state.project;
  $("#downloadCurrentExcludeMask").disabled = switchingImages || !currentProcessable || !state.project;
  if (switchingImages) for (const control of document.querySelectorAll("#candidatePane button, #candidatePaddingPopover button, #candidatePaddingPopover input")) {
    if (!control.disabled) control.dataset.disabledByLock = "true";
    control.disabled = true;
  }
  updateCandidateBatchButtons(hasImage, candidateControlsLocked || catalogStaging, presence, candidateViewLocked || catalogStaging);
  updateSelectionProcessActions();
  for (const button of document.querySelectorAll("[data-selection-action]")) {
    if (["hide", "show", "reviewed", "unreviewed"].includes(button.dataset.selectionAction)) continue;
    if (["detect", "clear"].includes(button.dataset.selectionAction)) continue;
    if (catalogStaging && !button.disabled) { button.dataset.disabledByCatalogStaging = "true"; button.disabled = true; }
    if (!catalogStaging && button.dataset.disabledByCatalogStaging === "true") { button.disabled = false; delete button.dataset.disabledByCatalogStaging; }
  }
  for (const id of ["#boundaryTool", "#rectangleTool", "#polygonTool", "#boundaryBrushTool", "#boundaryDetectButton", "#boundaryCancelButton"]) {
    const button = $(id);
    if (catalogStaging && !button.disabled) { button.dataset.disabledByCatalogStaging = "true"; button.disabled = true; }
    if (!catalogStaging && button.dataset.disabledByCatalogStaging === "true") { button.disabled = false; delete button.dataset.disabledByCatalogStaging; }
  }
  updateHistoryButtons();
  if (typeof syncFlipControls === "function") syncFlipControls();
  if (mutationLocked) {
    const availableInReadOnly = new Set([
      "projectButton", "projectClose", "projectOpenList", "projectListClose", "projectResume", "projectCloseWorkspace", "projectNew",
      "downloadCurrentMosaicMask", "downloadCurrentExcludeMask", "updateToast", "updateToastClose",
      "singleViewButton", "compareViewButton", "fitButton", "mosaicPreviewButton", "previousImageButton", "nextImageButton",
      "overviewButton", "overviewSmallerButton", "overviewLargerButton", "galleryFilterButton", "overviewFilterButton", "collapseGalleryButton", "collapseInspectorButton", "settingsButton", "settingsCloseButton", "errorDialogClose",
      "closeOverviewButton", "overviewQuery", "overviewFolder", "sourceMismatchCancel", "detectCancelButton",
      "projectDeleteCancel", "projectDeleteConfirm", "projectDeleteImages", "copyImagePathMenuItem",
    ]);
    const availableInReadOnlyControls = new Set([
      ...document.querySelectorAll(".gallery-item, .overview-item, [data-gallery-filter], [data-overview-filter], .project-table [data-project-action], .project-sort-button, [data-candidate-display-toggle], [data-candidate-effective-toggle], [data-candidate-display-id], [data-candidate-effective-id]"),
    ]);
    if (sourceIncompatible && !state.projectReadOnly && !state.projectOperationPending) {
      availableInReadOnly.add("removeFromListButton"); availableInReadOnly.add("removeFromListMenuItem");
      for (const control of document.querySelectorAll('[data-selection-action="removeFromList"]')) availableInReadOnlyControls.add(control);
    }
    const availableInReadOnlyDialogs = ["#settingsDialog", "#modelHelpDialog", "#modelDownloadDialog", ...(projectNameMode === "new" ? ["#projectNameDialog"] : []), ...(sourceIncompatible ? ["#sourceMismatchDialog"] : [])].map($);
    for (const control of controls) {
      if (availableInReadOnly.has(control.id) || availableInReadOnlyControls.has(control)
        || availableInReadOnlyDialogs.some((dialog) => dialog.contains(control))) continue;
      if (!control.disabled) control.dataset.disabledByLock = "true";
      control.disabled = true;
    }
  }
  $("#gallery").classList.toggle("locked", busyLocked);
  canvas.style.pointerEvents = busyLocked || mutationLocked || switchingImages || !currentProcessable ? "none" : "";
  canvas.setAttribute("aria-disabled", String(busyLocked || mutationLocked || switchingImages || !currentProcessable));
  syncDetectionActions();
  if (typeof renderProjectCurrent === "function") renderProjectCurrent();
  if (typeof renderProjectTableControls === "function") renderProjectTableControls();
  applyBusyControlLock([...document.querySelectorAll("button, input, select, textarea")], busyLocked, confirmDialog);
  if (state.reorder) {
    for (const control of document.querySelectorAll("#reorderActions button, #overviewGrid .overview-item, #closeOverviewButton, #overviewSmallerButton, #overviewLargerButton")) {
      if (!state.reorder.pending) delete control.dataset.disabledByLock;
      control.disabled = state.reorder.pending;
    }
    syncReorderControls();
  }
  if (typeof syncOverviewSizeButtons === "function") syncOverviewSizeButtons();
}

function updateCandidateBatchButtons(hasImage = Boolean(state.currentId && state.currentImage && currentRecord()), mutationLocked = isBusy() || state.importing || state.projectReadOnly || currentRecord()?.sourceDimensionsChanged || state.candidateBatchPending.has(state.currentId), presence, viewLocked = mutationLocked) {
  if (mutationLocked) {
    for (const button of document.querySelectorAll("[data-candidate-batch]")) button.disabled = true;
    for (const button of document.querySelectorAll("[data-candidate-padding-batch]")) button.disabled = true;
    if (viewLocked) {
      for (const button of document.querySelectorAll("[data-candidate-display-toggle], [data-candidate-effective-toggle]")) button.disabled = true;
      return;
    }
  } else for (const button of document.querySelectorAll("[data-candidate-padding-batch]")) {
    const role = button.dataset.candidatePaddingBatch;
    button.disabled = !hasImage || !state.candidates.some((candidate) => candidate.role === role && !state.removedCandidateIds.has(candidate.id));
  }
  const manualPresence = presence || manualLayerPresence();
  if (!mutationLocked) for (const button of document.querySelectorAll("[data-candidate-batch]")) {
    const [role, operation] = button.dataset.candidateBatch.split(":");
    const hasManual = role === "apply" ? state.manualMaskPresent : manualPresence.hasManualExclude || manualPresence.hasManualExclusionErase;
    const hasRoleCandidate = hasImage && (state.candidates.some((candidate) => candidate.role === role && !state.removedCandidateIds.has(candidate.id)) || hasManual);
    button.disabled = !hasRoleCandidate;
    if (operation === "toggle") {
      const enabled = state.candidates.filter((candidate) => candidate.role === role && !state.removedCandidateIds.has(candidate.id)).map((candidate) => candidate.enabled);
      if (role === "apply" ? state.manualMaskPresent : manualPresence.hasManualExclude) enabled.push(role === "apply" ? state.manualEnabled : state.manualExclusionEnabled);
      if (role === "exclude" && manualPresence.hasManualExclusionErase) enabled.push(state.manualExclusionEraseEnabled);
      const active = enabled.length > 0 && enabled.every(Boolean);
      button.setAttribute("aria-pressed", String(active));
    }
  }
  for (const button of document.querySelectorAll("[data-candidate-display-toggle], [data-candidate-effective-toggle]")) {
    const role = button.dataset.candidateDisplayToggle || button.dataset.candidateEffectiveToggle;
    const hasRoleCandidate = hasImage && candidateDisplayIdsForRole(role, manualPresence).length > 0;
    button.disabled = !hasRoleCandidate;
  }
}

function clearBoundaryInteraction() {
  state.boundaryRoi = null;
  state.boundaryStart = null;
  state.boundaryStartClient = null;
  state.boundaryPoint = null;
  state.boundaryPromptPoint = null;
  state.boundaryDragging = false;
  state.boundaryDisplaySide = "left";
  state.boundaryDrafts = [];
  state.boundaryActiveId = null;
  state.boundaryBrushStroke = null;
  state.polygonPoints = [];
  state.polygonDragIndex = -1;
  state.polygonDraftDrag = null;
  updateBoundaryActions();
}

function clearBoundaryConstruction() {
  state.boundaryRoi = null;
  state.boundaryStart = null;
  state.boundaryStartClient = null;
  state.boundaryPoint = null;
  state.boundaryPromptPoint = null;
  state.boundaryDragging = false;
  state.boundaryBrushStroke = null;
  state.polygonPoints = [];
  state.polygonDragIndex = -1;
  state.polygonDraftDrag = null;
}

function setMosaicPreviewEnabled(enabled) {
  if (isBusy() || state.importing) return;
  if (enabled) state.mosaicPreviewFailureReported = false;
  state.mosaicPreviewEnabled = enabled;
  const button = $("#mosaicPreviewButton");
  button.classList.toggle("active", enabled);
  button.setAttribute("aria-pressed", String(enabled));
  if (enabled) requestMosaicPreview(); else releaseMosaicPreview();
  render();
}

function resetCatalog(images, root, { preserveSourceAccess = false } = {}) {
  if (typeof clearPendingBrowserProjectSources === "function") clearPendingBrowserProjectSources();
  ++state.imageGeneration;
  closeBoundaryModeMenu({ restoreFocus: true });
  closeCatalogContextMenu();
  abortCatalogLoads();
  cancelFillWork();
  releaseImageCaches();
  state.images = images;
  state.singleSave = null;
  state.projectHistory.clear();
  if (preserveSourceAccess) pruneSourceAccess();
  else {
    state.sourceAccess.clear();
    state.projectlessDirectorySources.clear();
  }
  state.missingNativeSources = [];
  state.galleryFilter.clear(); state.overviewFilter.clear(); state.overviewQuery = "";
  for (const input of document.querySelectorAll("[data-gallery-filter], [data-overview-filter]")) input.checked = false;
  $("#overviewQuery").value = "";
  state.reviewRoot = normaliseReviewRoot(root);
  state.overviewFolder = "";
  loadReviewedPaths();
  state.currentId = null; state.currentImage = null; state.pendingImageId = null; state.pendingImageKey = null; state.pendingCandidateKey = null; state.maskStatus.clear();
  state.candidates = []; state.candidateImages = new Map(); state.drafts.clear(); state.selectedImageIds.clear(); state.selectionAnchorId = null; state.batchMode = false; clearCandidateBlink(); state.contextMenuImageId = null; state.contextMenuOrigin = null; clearBoundaryInteraction();
  state.workspaceDraftRevisions?.clear();
  state.candidateUpdateChains.clear(); state.candidateUpdateVersions.clear(); state.candidateDeleting.clear(); state.candidateBatchPending.clear(); state.imageMutationChains.clear(); state.candidateControlLocks.clear();
  discardCatalogNodes(state.galleryNodes, $("#gallery"));
  discardCatalogNodes(state.overviewNodes, $("#overviewGrid"));
  resetCatalogWindows();
  renderCatalogViews(); updateSelectionActionBar(); clearEditor();
}

function applyProjectSnapshot(snapshot) {
  state.project = snapshot?.project || null;
  state.workspaceId = snapshot?.workspaceId || null;
  state.historyDurable = snapshot?.historyDurable === true;
  state.projectReadOnly = snapshot?.readOnly === true || state.project?.status === "completed";
  if (typeof renderProjectCurrent === "function") renderProjectCurrent(snapshot?.removedImageIds?.length ? snapshot.sources : null);
  updateActionButtons();
}

function hasDurableHistory() { return state.historyDurable === true; }

function discardCatalogNodes(nodes, container) {
  let clearedHover = false;
  for (const item of nodes.values()) {
    if (state.hoverPrefetchId === item.dataset?.id) {
      state.hoverPrefetchId = null;
      clearedHover = true;
    }
    const preview = item.querySelector?.("img");
    if (preview) forgetThumbnail(preview);
    item.remove?.();
  }
  nodes.clear();
  if (clearedHover) syncResourceOwnership();
}

function updateProgress(job) {
  if (job?.kind === "detect" && job.cancelRequested) {
    state.detectCancelRequested = true;
    setStatusKey("status.detectCancelling", {}, "running");
  }
  if (job?.kind !== "apply" && ["running", "pausing", "paused"].includes(job?.state)) showProcessing(job);
  updateActionButtons();
}

async function loadFolder({ skipSameSourceWarning = false, path: suppliedPath = null, allowDuringCatalogTransition = false, newProjectName } = {}) {
  if (isBusy() || state.importing || (state.catalogTransition && !allowDuringCatalogTransition)) {
    setStatusKey("status.importUnavailable");
    return;
  }
  const path = suppliedPath || $("#folderPath").value.trim();
  if (!path) return setStatusKey("status.enterFolder");
  if (!skipSameSourceWarning && typeof openSameSourceDialog === "function" && await openSameSourceDialog(path)) return;
  const picker = $("#pickerMenu");
  if (picker?.matches?.(":popover-open")) picker.hidePopover();
  const projectSuggestion = skipSameSourceWarning ? null : captureProjectImportSuggestion();
  let importSucceeded = false;
  let importedRoot = path;
  try {
    await runCatalogTransition(async ({ epoch, signal }) => {
      ++state.imageGeneration;
      setStatusKey("status.loadingImages", {}, "running");
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
      const data = await catalogApi("/api/folder", { path, newProjectName }, { method: "POST", signal, resyncOnFailure: false });
      if (!isCurrentCatalogEpoch(epoch)) return;
      resetCatalog(data.images || [], data.root || path, { preserveSourceAccess: !newProjectName });
      importedRoot = data.root || path;
      importSucceeded = true;
      applyProjectSnapshot(data);
      state.missingNativeSources = typeof missingNativeSources === "function" ? missingNativeSources(data.sources) : [];
      if (typeof restoreBrowserProjectSourcesForCurrentCatalog === "function") void restoreBrowserProjectSourcesForCurrentCatalog(data.sources).catch(() => {});
      setStatusKey("status.imagesLoaded", { count: state.images.length });
      showImportFailures(data.importFailures, state.images.length, $("loadFolderButton"));
      if (typeof showSourceMismatches === "function") await showSourceMismatches();
    }, { allowEdits: true, allowNested: allowDuringCatalogTransition });
    completeProjectImportSuggestion(projectSuggestion, importedRoot.replace(/[\\/]+$/, "").split(/[\\/]/).pop(), importSucceeded);
  } catch (error) {
    if (Array.isArray(error?.params?.failures)) showImportFailures(error.params.failures, 0, $("loadFolderButton"));
    else showUserError(error);
  }
  return importSucceeded;
}
