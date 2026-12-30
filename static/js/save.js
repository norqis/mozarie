function setApplyResult(message, error = false) {
  if (error) { showUserError(message, $("#applyStartButton")); return; }
  const result = $("#applyResult"); result.textContent = message; result.classList.toggle("error", false);
}

function showApplyError(error, invoker = $("#applyStartButton")) {
  setApplyResult("");
  showUserError(error, invoker);
}

function isCancelledSaveSourceAccess(error) {
  return error?.name === "AbortError";
}

async function publishCommittedCatalogImages(committed, imageId, deferRender) {
  if (Array.isArray(committed?.images)) state.images = committed.images;
  else if (imageId && typeof committed?.relativePath === "string") {
    state.images = state.images.map((image) => image.id === imageId
      ? { ...image, relativePath: committed.relativePath, editedFilename: Object.prototype.hasOwnProperty.call(committed, "editedFilename") ? committed.editedFilename : image.editedFilename }
      : image);
  } else if (imageId) {
    const latest = await api("/api/images");
    state.images = latest.images || state.images;
  } else return;
  loadReviewedPaths();
  const current = imageId && state.currentId === imageId ? state.images.find((image) => image.id === imageId) : null;
  if (current) $("#currentFileName").textContent = imageDisplayPath(current);
  if (!deferRender) renderCatalogViews();
}

function isTerminalApply(job) {
  if (job.kind !== "apply" || !["complete", "cancelled", "error"].includes(job.state)) return false;
  return state.applyRunning || (job.startedAt != null && state.handledApplyStartedAt !== job.startedAt);
}

function selectedSaveMode() { return document.querySelector('input[name="batchSaveMode"]:checked').value; }
function selectedApplyOutputFormat() { return $("#applyOutputFormat").value; }
function selectedSingleOutputFormat() { return $("#singleSaveOutputFormat").value; }
let outputDirectoryStatus = null;
let outputDirectoryStatusRequest = null;
function configuredOutputDirectory() { return state.settings?.saving?.default_output_directory || ""; }
function currentOutputDirectoryStatus() {
  return outputDirectoryStatus?.path === configuredOutputDirectory() ? outputDirectoryStatus.state : null;
}
function invalidateOutputDirectoryStatus() {
  outputDirectoryStatus = null;
  syncApplyMode(); if (state.singleSave) syncSingleSaveMode();
}
async function refreshOutputDirectoryStatus(force = false) {
  const path = configuredOutputDirectory();
  if (!path) return invalidateOutputDirectoryStatus();
  if (force) invalidateOutputDirectoryStatus();
  if (outputDirectoryStatus?.path === path) return outputDirectoryStatus;
  if (outputDirectoryStatusRequest?.path === path) return outputDirectoryStatusRequest.promise;
  invalidateOutputDirectoryStatus();
  const promise = api("/api/output-directory/status", { method: "POST", body: "{}" }).then((result) => {
    if (configuredOutputDirectory() !== result.path) throw codedError("save_state_changed");
    outputDirectoryStatus = result;
    return result;
  }).catch((error) => {
    if (configuredOutputDirectory() === path) outputDirectoryStatus = { path, state: "unusable" };
    throw error;
  }).finally(() => {
    if (outputDirectoryStatusRequest?.promise === promise) outputDirectoryStatusRequest = null;
    syncApplyMode(); if (state.singleSave) syncSingleSaveMode();
  });
  outputDirectoryStatusRequest = { path, promise };
  return promise;
}
async function prepareCopyOutputDirectory(onConfirm) {
  const status = currentOutputDirectoryStatus();
  if (status === "ready") { onConfirm(); return true; }
  if (status === "unusable") throw codedError("output_folder_unavailable");
  if (status !== "missing") return false;
  const path = configuredOutputDirectory();
  const accepted = await confirmAction(
    t("confirm.createOutputDirectory.title"), t("confirm.createOutputDirectory.message", { path }), null,
    onConfirm, { acceptLabel: t("confirm.createOutputDirectory.accept"), neutral: true, hideNeverShow: true },
  );
  if (!accepted) return false;
  const result = await api("/api/output-directory/create", { method: "POST", body: JSON.stringify({ expectedPath: path }) });
  if (configuredOutputDirectory() !== result.path) throw codedError("save_state_changed");
  outputDirectoryStatus = result;
  return true;
}
let applyKeepMetadataPreference = true;
let applyKeepMetadataForcedOff = false;
let singleKeepMetadataPreference = true;
let singleKeepMetadataForcedOff = false;
function preserveDirectoryStructure() { return state.settings?.saving?.preserve_directory_structure !== false; }
function mergeSavingSettings(response, fields) {
  const saving = response?.settings?.saving;
  if (!saving || !state.settings?.saving) return;
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(saving, field)) state.settings.saving[field] = saving[field];
  }
}
const APPLY_IMAGE_FILTERS = ["masked", "unmasked", "reviewed", "unreviewed"];
function applyImageFilters() {
  return APPLY_IMAGE_FILTERS.filter((name) => $(`[data-apply-image-filter="${name}"]`).checked);
}
function setApplyImageFilters(filters) {
  const selected = new Set(filters || []);
  for (const name of APPLY_IMAGE_FILTERS) {
    const input = $(`[data-apply-image-filter="${name}"]`);
    input.checked = selected.has(name);
    syncDetectionTargetSwitch(input);
  }
}
async function persistApplyImageFilters(filters) {
  const current = state.settings?.saving?.image_filters || [];
  if (current.length === filters.length && current.every((filter, index) => filter === filters[index])) return;
  const response = await api("/api/settings?status=0", {
    method: "POST", body: JSON.stringify({ saving: { image_filters: filters } }),
  });
  mergeSavingSettings(response, ["image_filters"]);
}
function renderDirectoryStructurePreference() {
  const preserve = preserveDirectoryStructure();
  $("#applyPreserveDirectoryStructure").checked = preserve;
  $("#singleSavePreserveDirectoryStructure").checked = preserve;
}
let directoryStructurePreferenceMutation = Promise.resolve();
let directoryStructurePreferenceVersion = 0;
async function saveDirectoryStructurePreference(input) {
  const preserve = Boolean(input.checked); const previous = preserveDirectoryStructure(); const version = ++directoryStructurePreferenceVersion;
  $("#applyPreserveDirectoryStructure").checked = preserve;
  $("#singleSavePreserveDirectoryStructure").checked = preserve;
  if (previous === preserve) return true;
  state.settings.saving.preserve_directory_structure = preserve;
  const save = directoryStructurePreferenceMutation.catch(() => {}).then(() => api("/api/settings?status=0", {
    method: "POST", body: JSON.stringify({ saving: { preserve_directory_structure: preserve } }),
  }));
  directoryStructurePreferenceMutation = save;
  try {
    const response = await save;
    if (version === directoryStructurePreferenceVersion) {
      mergeSavingSettings(response, ["preserve_directory_structure"]); renderDirectoryStructurePreference();
    }
    return true;
  }
  catch (error) {
    if (version === directoryStructurePreferenceVersion) {
      state.settings.saving.preserve_directory_structure = previous;
      renderDirectoryStructurePreference(); showUserError(error, input);
    }
    return false;
  }
}
async function ensureDirectoryStructurePreference(input) {
  return input.checked === preserveDirectoryStructure() ? directoryStructurePreferenceMutation.then(() => true, () => false) : saveDirectoryStructurePreference(input);
}
function syncApplyOutputOptions() {
  const format = selectedApplyOutputFormat();
  const metadata = $("#applyKeepMetadata"); const note = $("#applyFormatNote");
  if (format !== "jpg" && !applyKeepMetadataForcedOff) applyKeepMetadataPreference = metadata.checked;
  metadata.disabled = format === "jpg" || state.applyRunning || state.saveStarting;
  metadata.checked = format === "jpg" ? false : applyKeepMetadataPreference;
  applyKeepMetadataForcedOff = format === "jpg";
  note.textContent = format === "jpg" ? t("apply.jpgMetadataDisabled") : "";
  note.classList.toggle("save-option-warning", format === "jpg");
  note.hidden = !note.textContent;
  $("#applyOverwriteMode").disabled = !applyTargetsSupport("overwrite", format) || state.applyRunning || state.saveStarting;
  $("#applyOverwriteRow").classList.toggle("muted", $("#applyOverwriteMode").disabled);
}
function syncSingleOutputOptions() {
  const save = state.singleSave; const format = selectedSingleOutputFormat();
  const metadata = $("#singleSaveKeepMetadata"); const note = $("#singleSaveFormatNote");
  if (format !== "jpg" && !singleKeepMetadataForcedOff) singleKeepMetadataPreference = metadata.checked;
  metadata.disabled = format === "jpg" || state.saving || state.saveStarting;
  metadata.checked = format === "jpg" ? false : singleKeepMetadataPreference;
  singleKeepMetadataForcedOff = format === "jpg";
  note.textContent = format === "jpg" ? t("apply.jpgMetadataDisabled") : "";
  note.classList.toggle("save-option-warning", format === "jpg");
  note.hidden = !note.textContent;
  $("#singleSaveOverwriteMode").disabled = !sourceCanOverwrite(state.images.find((image) => image.id === save?.imageId), format) || state.saving || state.saveStarting;
  $("#singleSaveOverwriteRow").classList.toggle("muted", $("#singleSaveOverwriteMode").disabled);
}
function sourceAccessFor(imageId) { return state.sourceAccess.get(imageId) || null; }
function sourceCanOverwrite(image, format = "original") {
  const access = sourceAccessFor(image?.id);
  if (image?.sourceKind === "filesystem") return true;
  return Boolean(access?.fileHandle);
}
function sourceCanDelete(image) {
  if (image?.sourceKind === "filesystem") return true;
  const access = sourceAccessFor(image?.id);
  return Boolean(access?.fileHandle);
}
function applyTargetsSupport(capability, format = "original") {
  const imagesById = new Map(state.images.map((image) => [image.id, image]));
  return state.applyTargetIds.every((imageId) => {
    const image = imagesById.get(imageId);
    return capability === "overwrite" ? sourceCanOverwrite(image, format) : sourceCanDelete(image);
  });
}
function applyRestrictionMessage() {
  if (selectedSaveMode() !== "overwrite") return "";
  const imagesById = new Map(state.images.map((image) => [image.id, image]));
  const format = selectedApplyOutputFormat();
  const unavailable = state.applyTargetIds.filter((imageId) => !sourceCanOverwrite(imagesById.get(imageId), format)).length;
  return unavailable ? t("apply.overwriteUnavailable", { count: unavailable }) : "";
}
function applyNumberingSettings(count) {
  if (!$("#applyNumbering").checked) return null;
  const digits = Number($("#applyNumberingDigits").value);
  const placement = $("#applyNumberingPlacement").value;
  if (!Number.isInteger(digits) || digits < 2 || digits > 5 || !["only", "prefix", "suffix"].includes(placement)) throw codedError("input_invalid");
  if ($("#applyNumberingPerDirectory").checked) return { digits, placement, perDirectory: true };
  if (count >= 10 ** digits) throw codedError(count >= 100000 ? "numbering_limit" : "numbering_overflow", { count, digits, required: String(count).length });
  return { digits, placement };
}

function syncApplyMode() {
  const imagesById = new Map(state.images.map((image) => [image.id, image]));
  const unavailable = state.applyTargetIds.filter((imageId) => !sourceCanOverwrite(imagesById.get(imageId), selectedApplyOutputFormat())).length;
  const canOverwrite = unavailable === 0;
  const copying = selectedSaveMode() === "copy";
  $("#applySuffixRow").hidden = !copying;
  $("#deleteOriginalRow").hidden = !copying;
  $("#applyOutputDirectoryRow").hidden = !copying;
  $("#applyPreserveDirectoryStructureRow").hidden = !copying;
  const outputDirectoryPending = state.outputDirectoryPicking || state.outputDirectoryCommitPending;
  const numbering = $("#applyNumbering").checked;
  $("#applyNumbering").disabled = state.applyRunning || state.saveStarting;
  for (const id of ["applyNumberingPerDirectory", "applyNumberingDigits", "applyNumberingPlacement"]) $("#" + id).disabled = !numbering || state.applyRunning || state.saveStarting;
  $("#applySuffix").disabled = state.applyRunning || state.saveStarting || state.outputDirectoryPicking;
  document.querySelectorAll("[data-apply-image-filter]").forEach((input) => {
    input.disabled = state.applyRunning || state.saveStarting || state.outputDirectoryPicking;
  });
  $("#chooseOutputDirectoryButton").disabled = outputDirectoryPending || state.applyRunning || state.saveStarting;
  $("#applyOutputDirectoryStatus").disabled = outputDirectoryPending || state.applyRunning || state.saveStarting;
  $("#applyRemoveSaved").disabled = state.outputDirectoryPicking || state.applyRunning || state.saveStarting;
  $("#applyPreserveDirectoryStructure").disabled = state.outputDirectoryPicking || state.applyRunning || state.saveStarting;
  $("#deleteOriginal").disabled = !copying || state.applyRunning || state.saveStarting;
  $("#applyOverwriteMode").disabled = !canOverwrite || state.applyRunning;
  $("#applyOverwriteRow").classList.toggle("muted", !canOverwrite);
  const restriction = !copying && unavailable ? t("apply.overwriteUnavailable", { count: unavailable }) : "";
  const capabilityNote = !canOverwrite ? t("apply.overwriteUnavailable", { count: unavailable }) : "";
  $("#applyTemporarySourceNote").textContent = restriction || capabilityNote || t("apply.handleSource");
  $("#applyTemporarySourceNote").hidden = !restriction && !capabilityNote;
  $("#applyStartButton").disabled = Boolean(restriction) || outputDirectoryPending || state.applyRunning || state.saveStarting || state.applyTargetIds.length === 0 || (copying && (!configuredOutputDirectory() || !currentOutputDirectoryStatus()));
  syncApplyOutputOptions();
}

function refreshApplyTargets() {
  const filters = new Set(applyImageFilters());
  state.applyTargetIds = processableImages().filter((image) => imageMatchesStateFilter(image, filters)).map((image) => image.id);
  $("#applyTargetCount").textContent = t("apply.target", { count: state.applyTargetIds.length });
  syncApplyMode();
}

async function openApplyDialog() {
  const invoker = document.activeElement;
  if (state.candidateUpdateChains.size) await waitForCandidateMutations();
  if (isBusy() || state.importing) return;
  try { await flushDraftSaves(); }
  catch (error) { showUserError(error); return; }
  if (!state.applyDialogInitialized) setApplyImageFilters(state.settings?.saving?.image_filters || []);
  $("#applyNumberingDigits").value = Math.min(5, Math.max(2, String(state.images.length).length));
  refreshApplyTargets();
  state.applyRunning = false;
  if (!state.applyDialogInitialized) {
    $("#applyDivisor").value = $("#divisor").value;
    $("#applyCopyMode").checked = true;
    $("#deleteOriginal").checked = false;
    $("#applyOutputFormat").value = "original";
    $("#applyKeepMetadata").checked = true;
    $("#applyRemoveSaved").checked = false;
    renderDirectoryStructurePreference();
  }
  updateBlockSizeDisplay();
  $("#applyProgressPanel").hidden = true;
  $("#applyStartButton").hidden = false;
  $("#applyCloseButton").hidden = false;
  $("#applyPauseButton").hidden = true;
  $("#applyCancelButton").hidden = true;
  $("#applySettings").disabled = false;
  setApplyResult(""); renderOutputDirectory(); renderDirectoryStructurePreference(); syncApplyMode();
  showModalFromInvoker($("#applyDialog"), invoker);
  state.applyDialogInitialized = true;
  void refreshOutputDirectoryStatus(true).catch((error) => showApplyError(error));
}

function selectedSingleSaveMode() { return document.querySelector('input[name="singleSaveMode"]:checked').value; }
function setSingleSaveResult(message, error = false) {
  const result = $("#singleSaveResult"); result.textContent = message; result.classList.toggle("error", error);
}
function syncSingleSaveMode() {
  const save = state.singleSave;
  const image = state.images.find((entry) => entry.id === save?.imageId);
  const copying = selectedSingleSaveMode() === "copy";
  const canOverwrite = sourceCanOverwrite(image, selectedSingleOutputFormat());
  $("#singleSaveSuffixRow").hidden = !copying;
  $("#singleSaveDeleteOriginalRow").hidden = !copying;
  $("#singleSaveOutputDirectoryRow").hidden = !copying;
  $("#singleSavePreserveDirectoryStructureRow").hidden = !copying;
  $("#singleSaveOverwriteMode").disabled = !canOverwrite || state.saving || state.saveStarting;
  $("#singleSaveOverwriteRow").classList.toggle("muted", !canOverwrite);
  $("#singleSaveDeleteOriginal").disabled = !copying || state.saving || state.saveStarting;
  const outputDirectoryPending = state.outputDirectoryPicking || state.outputDirectoryCommitPending;
  $("#singleSaveChooseOutputDirectoryButton").disabled = outputDirectoryPending || state.saving || state.saveStarting;
  $("#singleSaveOutputDirectoryStatus").disabled = outputDirectoryPending || state.saving || state.saveStarting;
  $("#singleSaveRemoveSaved").disabled = state.outputDirectoryPicking || state.saving || state.saveStarting;
  $("#singleSavePreserveDirectoryStructure").disabled = state.outputDirectoryPicking || state.saving || state.saveStarting;
  $("#singleSaveStartButton").disabled = outputDirectoryPending || state.saving || state.saveStarting || !isProcessableImage(image) || (copying && (!configuredOutputDirectory() || !currentOutputDirectoryStatus())) || (!copying && !canOverwrite);
  $("#singleSaveSettings").disabled = state.outputDirectoryPicking || state.saving || state.saveStarting;
  syncSingleOutputOptions();
}

async function openSingleSaveDialog(imageId = state.currentId) {
  const invoker = document.activeElement;
  const generation = state.imageGeneration;
  if (!imageId || isBusy() || state.importing || currentImageActionPending()) return;
  if (state.candidateUpdateChains.size) await waitForCandidateMutations();
  try { await flushWorkspaceDraft(imageId); }
  catch (error) { showUserError(error, invoker); return; }
  const image = state.images.find((entry) => entry.id === imageId);
  if (!isProcessableImage(image) || isBusy() || state.importing || currentImageActionPending() || state.currentId !== imageId || !isCurrentGeneration(generation)
    || !state.currentImage || state.projectReadOnly || image.sourceDimensionsChanged) return;
  state.singleSave = { imageId, generation, manualRevision: workspaceDraftRevision(imageId), divisor: Number($("#divisor").value), draft: draftPayload([imageId])[imageId] || null, invoker };
  $("#singleSaveTarget").textContent = t("apply.singleTarget", { name: imageDisplayPath(image) });
  if (!state.singleSaveDialogInitialized) {
    $("#singleSaveCopyMode").checked = true;
    $("#singleSaveDeleteOriginal").checked = false;
    $("#singleSaveOutputFormat").value = "original";
    $("#singleSaveKeepMetadata").checked = true;
    $("#singleSaveRemoveSaved").checked = false;
    renderDirectoryStructurePreference();
  }
  setSingleSaveResult("");
  renderOutputDirectory(); renderDirectoryStructurePreference();
  syncSingleSaveMode();
  showModalFromInvoker($("#singleSaveDialog"), invoker);
  state.singleSaveDialogInitialized = true;
  void refreshOutputDirectoryStatus(true).catch((error) => showUserError(error, $("#singleSaveStartButton")));
}

async function chooseSingleOutputDirectory() {
  if (state.saving || state.saveStarting || state.outputDirectoryCommitPending) return;
  try { await pickOutputDirectory(); setSingleSaveResult(""); }
  catch (error) { if (error?.name !== "AbortError") { setSingleSaveResult(t(`errorCode.${userErrorCode(error)}`), true); showUserError(error, $("#singleSaveChooseOutputDirectoryButton")); } }
  syncSingleSaveMode();
}

async function renderSingleSave(payload) {
  const response = await fetch("/api/save/render", {
    method: "POST", headers: catalogRequestHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (response.ok) return response;
  const error = responseError(response, await response.json().catch(() => ({})));
  await resyncAfterStaleCatalog(error);
  throw error;
}

function newClientSaveToken() {
  return crypto.randomUUID();
}

const pendingSaveStorageKey = "mozarie.pending-save-token.";
const legacyPendingSaveStorageKey = "mozarie.pending-save-tokens";

function pendingSaveTokens() {
  const pending = {};
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key?.startsWith(pendingSaveStorageKey)) continue;
    try { pending[key.slice(pendingSaveStorageKey.length)] = JSON.parse(localStorage.getItem(key)); } catch {}
  }
  try { Object.assign(pending, JSON.parse(localStorage.getItem(legacyPendingSaveStorageKey) || "{}")); } catch {}
  return pending;
}

function rememberPendingSave(entry, token, sourceAction = "keep") {
  localStorage.setItem(`${pendingSaveStorageKey}${token}`, JSON.stringify({
    imageId: entry.imageId, candidateRevision: entry.candidateRevision, sourceAction,
    browserSource: sourceAction === "overwrite" && Boolean(sourceAccessFor(entry.imageId)?.fileHandle),
    displayName: entry.relativePath || entry.name || "",
  }));
}

function updatePendingSaveAction(token, sourceAction) {
  const entry = pendingSaveTokens()[token];
  if (entry) localStorage.setItem(`${pendingSaveStorageKey}${token}`, JSON.stringify({ ...entry, sourceAction }));
}

function forgetPendingSave(token) {
  localStorage.removeItem(`${pendingSaveStorageKey}${token}`);
  try {
    const legacy = JSON.parse(localStorage.getItem(legacyPendingSaveStorageKey) || "{}");
    if (legacy && typeof legacy === "object") { delete legacy[token]; localStorage.setItem(legacyPendingSaveStorageKey, JSON.stringify(legacy)); }
  } catch {}
}

async function acknowledgePendingBrowserSave(token, overwrite) {
  try { await finishPendingBrowserOverwrite(token, overwrite); }
  catch (error) { error.saveState = "committed"; throw error; }
  try { const result = await api("/api/save/ack", { method: "POST", body: JSON.stringify({ saveToken: token }), resyncOnStale: false }); if (result?.acknowledged === true) { forgetPendingSave(token); return true; } return false; }
  catch { return false; }
}

async function reserveSaveRender(entry, payload, clientSaveToken) {
  rememberPendingSave(entry, clientSaveToken, payload.sourceAction || (payload.copyToDefault ? "keep" : "overwrite"));
  const reserved = await api("/api/save/reserve", { method: "POST", body: JSON.stringify({
    imageId: entry.imageId, candidateRevision: entry.candidateRevision, clientSaveToken,
    copyToDefault: payload.copyToDefault === true, suffix: payload.suffix, format: payload.format,
    keepMetadata: payload.keepMetadata, outputFilename: payload.outputFilename,
  }) });
  if (reserved.state !== "rendering" && reserved.state !== "pending") throw Object.assign(new Error("save_state_changed"), { code: "save_state_changed" });
  return reserved;
}

const browserSaveOwnershipLock = "mozarie-browser-save-ownership";

function withBrowserSaveOwnership(callback, mode = "shared") {
  return globalThis.navigator?.locks?.request
    ? navigator.locks.request(browserSaveOwnershipLock, { mode }, callback)
    : callback();
}

function withBrowserOverwriteLock(imageId, callback) {
  return imageId && globalThis.navigator?.locks?.request
    ? navigator.locks.request(`mozarie-browser-overwrite.${imageId}`, { mode: "exclusive" }, callback) : callback();
}

function browserOverwriteRecord(entry, access, image) {
  return { entry, access: { ...access }, projectId: state.project?.id || null, baseline: {
    workspaceId: state.workspaceId, sourceId: image.sourceId, relativePath: image.relativePath,
    originalMtimeMs: sourceCommitMetadata(access).sourceMtimeMs, originalSizeBytes: access.size,
  } };
}

async function pendingBrowserOverwrite(saveToken) {
  const entry = JSON.parse(localStorage.getItem(`${pendingSaveStorageKey}${saveToken}`) || "null");
  return entry?.browserSource ? browserOverwriteStore(saveToken) : null;
}

function sourceFileMatches(file, mtimeMs, sizeBytes) {
  return Math.round(file.lastModified) === mtimeMs && file.size === sizeBytes;
}

async function finishPendingBrowserOverwrite(saveToken, overwrite) {
  // Keep live WebView2 grants through cleanup. Recovery still reads the durable journal.
  const pending = overwrite ?? await pendingBrowserOverwrite(saveToken);
  if (!pending) return;
  if (pending.targetName) {
    const access = pending.access;
    const handle = await access.parentHandle.getFileHandle(pending.targetName);
    const file = await handle.getFile();
    const relativePath = (access.relativePath || "").split("/").slice(0, -1).concat(pending.targetName).join("/");
    const replacement = { ...access, fileHandle: handle, name: file.name, relativePath, size: file.size, lastModified: file.lastModified };
    if (pending.projectId && access.sourceKind === "browser-files") {
      await rememberProjectSource(pending.projectId, handle, pending.entry.imageId,
        access.rememberedSourceId || access.sourceId, access.clientKey, relativePath, access.parentHandle);
    }
    const live = state.sourceAccess.get(pending.entry.imageId);
    if (live) Object.assign(live, replacement);
    const image = state.images.find((item) => item.id === pending.entry.imageId);
    if (image) { image.relativePath = relativePath; image.editedFilename = null; }
    try {
      const oldName = access.fileHandle.name || access.name;
      const oldFile = await (await access.parentHandle.getFileHandle(oldName)).getFile();
      if (!sourceFileMatches(oldFile, pending.baseline.originalMtimeMs, pending.baseline.originalSizeBytes)) throw codedError("source_rename_cleanup_pending");
      await access.parentHandle.removeEntry(oldName);
    } catch (error) {
      if (error?.name !== "NotFoundError") { renderCatalogViews(); throw codedError("source_rename_cleanup_pending"); }
    }
  }
  // Keep the server receipt until physical finalization is durable. A crash
  // after this deletion is handled by the ordinary pending-token ACK path.
  await browserOverwriteStore(saveToken, null);
}

async function restorePendingBrowserOverwrite(saveToken, pending) {
  if (pending.targetName) {
    try {
      const target = await (await pending.access.parentHandle.getFileHandle(pending.targetName)).getFile();
      if (!sourceFileMatches(target, pending.written?.sourceMtimeMs, pending.written?.sourceSizeBytes)) throw codedError("source_restore_failed");
      await pending.access.parentHandle.removeEntry(pending.targetName);
    } catch (error) { if (error?.name !== "NotFoundError") throw codedError("source_restore_failed"); }
    if (pending.projectId && pending.access.sourceKind === "browser-files") {
      await forgetPendingProjectSource(pending.projectId, pending.access.rememberedSourceId || pending.access.sourceId, pending.access.clientKey);
    }
  } else {
    const current = await pending.access.fileHandle.getFile();
    if (pending.restored) {
      if (!sourceFileMatches(current, pending.restored.sourceMtimeMs, pending.restored.sourceSizeBytes)) throw codedError("source_restore_failed");
    } else {
      if (sourceFileMatches(current, pending.baseline.originalMtimeMs, pending.baseline.originalSizeBytes)) {
        pending.restored = sourceCommitMetadata(current);
      } else {
        if (!sourceFileMatches(current, pending.written?.sourceMtimeMs, pending.written?.sourceSizeBytes)) throw codedError("source_restore_failed");
        await restoreSourceHandle(pending.access, pending.snapshot, false);
        pending.restored = sourceCommitMetadata(pending.access);
      }
      await browserOverwriteStore(saveToken, pending);
    }
    await api("/api/save/cancel", { method: "POST", body: JSON.stringify({
      ...pending.entry, saveToken, restoredSource: { ...pending.baseline, ...pending.restored },
    }), resyncOnStale: false });
    const image = state.images.find((item) => item.id === pending.entry.imageId);
    if (image) { image.mtimeNs = pending.restored.sourceMtimeMs * 1000000; image.sizeBytes = pending.restored.sourceSizeBytes; }
    const access = state.sourceAccess.get(pending.entry.imageId);
    if (access) { access.size = pending.restored.sourceSizeBytes; access.lastModified = pending.restored.sourceMtimeMs; }
  }
  await browserOverwriteStore(saveToken, null);
}

let browserSaveReconciliation = null;
function reconcilePendingBrowserSaves() {
  if (!browserSaveReconciliation) {
    const pending = reconcileAbandonedBrowserSaves().finally(() => {
      if (browserSaveReconciliation === pending) browserSaveReconciliation = null;
    });
    browserSaveReconciliation = pending;
  }
  return browserSaveReconciliation;
}

async function reconcileAbandonedBrowserSaves() {
  // Every save creates fresh tokens while holding shared ownership. Snapshot
  // only abandoned tokens; release before HTTP so recovery never queues saves.
  const pending = globalThis.navigator?.locks?.request
    ? await navigator.locks.request(browserSaveOwnershipLock, { mode: "exclusive", ifAvailable: true }, (lock) => lock ? pendingSaveTokens() : {})
    : (state.saving ? {} : pendingSaveTokens());
  let batchTokens;
  try { batchTokens = typeof reconcileNumberedSaves === "function" && !state.saving ? await reconcileNumberedSaves() : new Set(); }
  catch { setStatusKey("save.recoveryPending", {}, "warning"); return false; }
  for (const token of batchTokens) delete pending[token];
  const deferred = [];
  let recovered = batchTokens.size === 0;
  const recoverEntry = ([saveToken, entry]) => withBrowserOverwriteLock(entry.imageId, async () => {
    try {
    const status = await api("/api/save/status", { method: "POST", body: JSON.stringify({ ...entry, saveToken, sourceAction: entry.sourceAction || "keep" }) });
    if (["unknown", "cancelled"].includes(status.state)) {
      const overwrite = await pendingBrowserOverwrite(saveToken);
      if (overwrite) await restorePendingBrowserOverwrite(saveToken, overwrite);
      forgetPendingSave(saveToken); return;
    }
    if (status.state === "committed") {
      if (status.sourceDeletePending) deferred.push(entry.displayName || status.outputPath || entry.imageId || saveToken);
      if (!await acknowledgePendingBrowserSave(saveToken)) recovered = false;
      return;
    }
    if (["rendering", "pending", "cleanup_pending"].includes(status.state) && !await cancelBrowserSave(entry, saveToken)) recovered = false;
    } catch { recovered = false; }
  });
  const entries = Object.entries(pending); let next = 0;
  await Promise.all(Array.from({ length: Math.min(entries.length, state.settings?.saving?.parallelism || 1) }, async () => {
    while (next < entries.length) await recoverEntry(entries[next++]);
  }));
  if (deferred.length) setStatus(t("sourceDelete.batchNotAvailable", {
    complete: t("apply.complete", { completed: deferred.length }),
    names: new Intl.ListFormat(document.documentElement.lang === "en" ? "en" : "ja", { style: "long", type: "conjunction" }).format(deferred),
  }), "warning");
  if (!recovered) setStatusKey("save.recoveryPending", {}, "warning");
  return recovered;
}

function outputPathFromResponse(response) {
  const encoded = response.headers.get("X-Mozarie-Output-Path-B64") || "";
  if (!encoded) return "";
  const bytes = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (value) => value.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function renderDefaultCopy(entry, payload) {
  payload = { ...payload, outputFilename: entry.outputFilename || undefined };
  const clientSaveToken = newClientSaveToken();
  try {
    const reserved = await reserveSaveRender(entry, payload, clientSaveToken);
    if (reserved.state === "pending") return { saveToken: clientSaveToken, outputPath: reserved.outputPath || "", noEffect: false };
    const response = await renderSingleSave({ ...payload, clientSaveToken });
    return {
      saveToken: response.headers.get("X-Mozarie-Save-Token") || clientSaveToken,
      outputPath: outputPathFromResponse(response),
      noEffect: response.headers.get("X-Mozarie-No-Effect") === "1",
    };
  } catch (error) {
    const status = await api("/api/save/status", { method: "POST", body: JSON.stringify({
      imageId: entry.imageId, candidateRevision: entry.candidateRevision, saveToken: clientSaveToken, sourceAction: "keep",
    }) }).catch(() => ({ state: "unknown" }));
    if (status.state === "pending") return { saveToken: clientSaveToken, outputPath: status.outputPath || "", noEffect: status.noEffect === true };
    if (status.state === "rendering") {
      try {
        const response = await renderSingleSave({ ...payload, clientSaveToken });
        return { saveToken: clientSaveToken, outputPath: outputPathFromResponse(response), noEffect: response.headers.get("X-Mozarie-No-Effect") === "1" };
      } catch (retryError) { error = retryError; }
    }
    await cancelBrowserSave(entry, clientSaveToken);
    throw error;
  }
}

async function renderStreamedSave(entry, payload, clientSaveToken = newClientSaveToken()) {
  payload = { ...payload, outputFilename: entry.outputFilename || undefined };
  try {
    await reserveSaveRender(entry, payload, clientSaveToken);
    return await renderSingleSave({ ...payload, clientSaveToken });
  } catch (error) {
    const status = await api("/api/save/status", { method: "POST", body: JSON.stringify({
      imageId: entry.imageId, candidateRevision: entry.candidateRevision, saveToken: clientSaveToken, sourceAction: "overwrite",
    }) }).catch(() => ({ state: "unknown" }));
    if (status.state === "rendering") {
      try { return await renderSingleSave({ ...payload, clientSaveToken }); }
      catch (retryError) { error = retryError; }
    }
    await cancelBrowserSave(entry, clientSaveToken);
    error.saveState = status.state || "unknown";
    throw error;
  }
}

async function startSingleSave(event) {
  event.preventDefault();
  const save = state.singleSave;
  const image = state.images.find((entry) => entry.id === save?.imageId);
  if (!save || !isProcessableImage(image) || state.saving || state.saveStarting || isBusy() || state.importing || catalogStagingEditsActive() || currentImageActionPending()
    || state.currentId !== save.imageId || !isCurrentGeneration(save.generation) || !state.currentImage || state.projectReadOnly || image.sourceDimensionsChanged) return;
  const mode = selectedSingleSaveMode(); const copying = mode === "copy";
  const deleteOriginal = copying && $("#singleSaveDeleteOriginal").checked;
  const format = selectedSingleOutputFormat(); const keepMetadata = $("#singleSaveKeepMetadata").checked;
  let sourcePreparation = null;
  let sourceRestored = false;
  const beginPreparation = () => { sourcePreparation = beginSaveSourcePreparation([save.imageId], mode, deleteOriginal, format); };
  if (!copying) beginPreparation();
  const outputDirectory = $("#singleSaveOutputDirectoryStatus");
  const outputPathChanged = copying && outputDirectory.value.trim() !== configuredOutputDirectory();
  if (outputPathChanged && !await commitOutputDirectory(outputDirectory)) return;
  if (copying && !currentOutputDirectoryStatus()) await refreshOutputDirectoryStatus();
  if (outputPathChanged && currentOutputDirectoryStatus() === "ready" && deleteOriginal && sourceAccessFor(save.imageId)?.fileHandle) {
    setSingleSaveResult(t("apply.outputDirectoryReadyRetry")); return;
  }
  if (state.saving || state.saveStarting || isBusy()) return;
  const removeSaved = $("#singleSaveRemoveSaved").checked;
  const removalSelection = removeSaved ? deletionSelectionSnapshot(new Set([save.imageId]), galleryFilteredImages()) : null;
  const catalogEpoch = state.catalogEpoch;
  const suffix = $("#singleSaveSuffix").value;
  if (copying && !state.settings?.saving?.default_output_directory) return syncSingleSaveMode();
  state.saveStarting = true;
  syncSingleSaveMode();
  try {
    if (copying && !await prepareCopyOutputDirectory(beginPreparation)) return;
    if (copying) await ensureSaveSources([save.imageId], "copy", deleteOriginal, format, sourcePreparation);
    if (copying && !await ensureDirectoryStructurePreference($("#singleSavePreserveDirectoryStructure"))) return;
    if (!copying && !await confirmAction(t("confirm.overwriteSource.title"), t("confirm.overwriteSource.message"), "overwriteSource")) return;
    if (deleteOriginal && !await confirmAction(t("confirm.deleteSourceAfterCopy.title"), t("confirm.deleteSourceAfterCopy.message"), "deleteSourceAfterCopy")) return;
    await withBrowserSaveOwnership(async () => {
    state.saving = true; updateActionButtons(); syncSingleSaveMode(); setSingleSaveResult("");
    let entry; let saveToken = ""; let output = null; let sourceSnapshot = null; let sourceRename = null; let cleanupIntent = null; let browserSourceDelete = null;
    const cleanupProjectId = state.project?.id || null;
    try {
    const prepared = await api("/api/save/prepare", { method: "POST", body: JSON.stringify({ imageIds: [save.imageId], divisor: save.divisor, suffix, deleteOriginal: false, copyToDefault: copying, format, keepMetadata, collectConflicts: true }) });
    entry = prepared.entries?.[0]; if (!entry) throw Object.assign(new Error("save_state_changed"), { code: "save_state_changed" });
    await flushWorkspaceDraft(save.imageId);
    const access = sourceAccessFor(save.imageId);
    if (!copying) await ensureSaveSources([save.imageId], "overwrite", false, format, sourcePreparation);
    if (copying) assertNoSaveConflicts(prepared.conflicts || []);
    if (!copying) await ensureDistinctBrowserSaveSources({ mode, format, deleteOriginal: false,
      sources: new Map([[save.imageId, { image, access }]]), conflicts: prepared.conflicts || [] });
    const rendered = copying
      ? await renderDefaultCopy(entry, { imageId: save.imageId, candidateRevision: entry.candidateRevision, expectedManualRevision: save.manualRevision, divisor: save.divisor, draft: save.draft, copyToDefault: true, suffix, format, keepMetadata })
      : { response: await renderStreamedSave(entry, { imageId: save.imageId, candidateRevision: entry.candidateRevision, expectedManualRevision: save.manualRevision, divisor: save.divisor, draft: save.draft, suffix, format, keepMetadata, streamImage: image.sourceKind !== "filesystem" || Boolean(access?.fileHandle) }) };
    const response = rendered.response;
    saveToken = rendered.saveToken || response?.headers.get("X-Mozarie-Save-Token") || "";
    if (!saveToken) throw Object.assign(new Error("save_state_changed"), { code: "save_state_changed" });
    const noEffect = rendered.noEffect ?? (response?.headers.get("X-Mozarie-No-Effect") === "1");
    let sourceAction = noEffect ? "keep" : "overwrite";
    let committed; let commitStarted = false;
    await withBrowserOverwriteLock(!copying && access?.fileHandle ? save.imageId : null, async () => {
    try {
      if (copying) {
        output = rendered.outputPath || "";
        // Browser handles use the durable source-delete operation after the
        // copy receipt is committed.  The save journal therefore remains a
        // copy-only transaction and never tries to restore JS-local bytes.
        sourceAction = deleteOriginal && !access?.fileHandle ? "deleted" : "keep";
        if (access?.fileHandle) {
          await ensureHandlePermission(access, deleteOriginal);
        }
      } else if (access?.fileHandle) {
        if (noEffect) await ensureHandlePermission(access, false);
        else {
          await ensureHandlePermission(access, true);
          if (renamedSourceFileName(image, access, format)) sourceRename = await writeFormattedSourceHandle(access, image, format, response, saveToken, entry);
          else {
            sourceSnapshot = await snapshotSourceHandle(access);
            if (!(sourceSnapshot instanceof Blob)) throw codedError("source_restore_failed");
            const overwrite = { ...browserOverwriteRecord(entry, access, image), snapshot: sourceSnapshot };
            await browserOverwriteStore(saveToken, overwrite);
            await writeSourceHandle(access, response);
            await browserOverwriteStore(saveToken, { ...overwrite, written: sourceCommitMetadata(access) });
          }
          await ensureHandlePermission(access, false);
        }
      }
      if (sourceAction === "deleted" && cleanupProjectId) cleanupIntent = await rememberProjectImageSourceCleanup(cleanupProjectId, save.imageId);
      if (sourceAction === "deleted") updatePendingSaveAction(saveToken, "deleted");
      commitStarted = true;
      committed = await commitBrowserSaveWithRetry({ imageId: save.imageId, candidateRevision: entry.candidateRevision, saveToken, sourceAction, ...(sourceAction === "overwrite" && access?.fileHandle ? sourceCommitMetadata(sourceRename?.replacement || access) : {}) }, sourceRename?.overwrite);
      if (sourceAction === "overwrite") await publishCommittedCatalogImages(committed, save.imageId, removeSaved && !committed.stale);
      if (committed.sourceDeletePending) browserSourceDelete = { deleted: false, retryable: false };
      if (copying && committed.outputPath) output = committed.outputPath;
      if (copying && deleteOriginal && access?.fileHandle) browserSourceDelete = committed.stale
        ? { deleted: false, error: codedError("save_state_changed") } : await deleteCopiedBrowserSource(image, saveToken, { candidateRevision: entry.candidateRevision, manualRevision: committed.manualRevision, transformRevision: committed.transformRevision });
      sourceRestored = Boolean(browserSourceDelete?.restored);
    }
    catch (error) {
      const reconcile = !commitStarted || isDefinitiveCommitRejection(error) || error.saveState === "pending";
      if (reconcile) {
        await cancelBrowserSave(entry, saveToken, sourceRename?.overwrite);
      }
      throw error;
    } finally {
      sourceSnapshot = null; sourceRename = null;
    }
    });
    // A copy that retains its source does not change the catalogue. Avoid the
    // expensive image reload (and forced editor reload) in that common path.
    // Overwrites and source deletion do need authoritative reconciliation.
    let refreshCatalog = false;
    if ((sourceAction === "overwrite") || deleteOriginal) {
      const capturedProjectId = state.project?.id || null;
      const capturedCatalogGeneration = state.serverCatalogGeneration;
      const latest = await api("/api/images").catch((error) => {
        if (copying && deleteOriginal && browserSourceDelete) {
          console.warn("コピー保存後の一覧更新は保留です: %s", error?.code || error);
          return null;
        }
        throw error;
      });
      if (latest) {
      reconcileCatalogSnapshot(latest, capturedProjectId, capturedCatalogGeneration); state.images = latest.images;
      loadReviewedPaths();
      if (deleteOriginal && cleanupProjectId && !state.images.some((item) => item.id === save.imageId)
        && await forgetProjectImageSources(cleanupProjectId, [save.imageId]) && cleanupIntent) {
        await clearProjectSourceCleanup({ intentIds: [cleanupIntent] });
      }
      pruneSourceAccess();
      refreshCatalog = true;
      }
    }
    let listRemovalFailed = false;
    let removalRendered = false;
    if (removeSaved && !committed.stale && (copying || !noEffect)) {
      try { removalRendered = await removeSavedCatalogEntries([save.imageId], catalogEpoch, removalSelection); }
      catch (error) { console.warn("保存後の一覧削除に失敗しました: %s", error?.code || error); listRemovalFailed = true; }
    }
    if (refreshCatalog && isCurrentCatalogEpoch(catalogEpoch)) {
      if (!deleteOriginal && state.currentId === save.imageId && state.images.some((item) => item.id === save.imageId)) {
        await selectImage(save.imageId, true, { saveCurrentDraft: false });
      }
      if (!removalRendered) {
        if (deleteOriginal) reconcileBrowserSaveState();
        else renderCatalogViews();
      }
    }
    state.singleSave = null;
    if (browserSourceDelete && !browserSourceDelete.deleted) {
      if (browserSourceDelete.retryable === false) setSingleSaveResult(t("sourceDelete.notAvailable", { complete: t("apply.complete", { completed: 1 }), output }), true);
      else
      setSingleSaveResult(t("sourceDelete.singlePending", { complete: t("apply.complete", { completed: 1 }), output }), true);
    } else setSingleSaveResult(`${copying ? `${t("apply.complete", { completed: 1 })} ${output}` : t("apply.complete", { completed: 1 })}${listRemovalFailed ? ` ${t("apply.removeSavedFailed")}` : ""}`, listRemovalFailed);
    } catch (error) {
      if (saveToken && entry && error.saveState !== "committed") await cancelBrowserSave(entry, saveToken);
      if (cleanupIntent && isDefinitiveCommitRejection(error)) await clearProjectSourceCleanup({ intentIds: [cleanupIntent] });
      if (!isCancelledSaveSourceAccess(error)) {
        setSingleSaveResult(t(`errorCode.${userErrorCode(error)}`), true); showUserError(error, $("#singleSaveStartButton"));
      }
    } finally {
      state.saving = false; renderCandidates(); updateActionButtons(); syncSingleSaveMode();
    }
    });
  } catch (error) {
    if (!isCancelledSaveSourceAccess(error)) {
      setSingleSaveResult(t(`errorCode.${userErrorCode(error)}`), true);
      showUserError(error, $("#singleSaveStartButton"));
    }
  } finally {
    state.saveStarting = false; renderCandidates(); updateActionButtons(); syncSingleSaveMode();
    if (sourceRestored) await syncCatalogOnReturn();
  }
}

function draftPayload(imageIds) {
  const drafts = {};
  for (const imageId of imageIds) {
    const draft = state.drafts.get(imageId);
    if (draft) drafts[imageId] = {
      add: draft.manualEnabled === false ? "" : draft.add,
      exclusion: draft.manualExclusionEnabled === false ? "" : draft.exclusion,
      exclusionErase: draft.manualExclusionEraseEnabled === false ? "" : draft.exclusionErase,
      manualExclusionForced: draft.manualExclusionForced ?? (state.settings?.detection?.exclude_forced_default !== false),
      removedCandidateIds: draft.removedCandidateIds || [],
    };
  }
  return drafts;
}

function renderOutputDirectory() {
  const configuredDirectory = state.settings?.saving?.default_output_directory || "";
  $("#settingsDefaultOutputDirectory").value = configuredDirectory;
  $("#applyOutputDirectoryStatus").value = configuredDirectory;
  $("#singleSaveOutputDirectoryStatus").value = configuredDirectory;
  $("#applyOutputDirectoryStatus").placeholder = t("apply.outputDirectoryUnset");
  $("#singleSaveOutputDirectoryStatus").placeholder = t("apply.outputDirectoryUnset");
  if (outputDirectoryStatus?.path !== configuredDirectory) invalidateOutputDirectoryStatus();
}

async function commitOutputDirectory(input, { duringSaveStart = false } = {}) {
  if (state.outputDirectoryPicking || state.outputDirectoryCommitPending || state.applyRunning || (state.saveStarting && !duringSaveStart) || state.saving) return false;
  const directory = input.value.trim();
  if (directory === (state.settings?.saving?.default_output_directory || "")) return true;
  state.outputDirectoryCommitPending = true;
  syncApplyMode(); if (state.singleSave) syncSingleSaveMode(); updateActionButtons();
  try {
    const data = await api("/api/settings?status=0", { method: "POST", body: JSON.stringify({ saving: { default_output_directory: directory } }) });
    mergeSavingSettings(data, ["default_output_directory"]);
    renderOutputDirectory();
    void refreshOutputDirectoryStatus().catch((error) => showUserError(error, input));
    return true;
  } catch (error) {
    input.value = directory;
    // The dialog keeps its invoker only while it is enabled, so release this
    // narrow request lock before presenting a retryable settings error.
    state.outputDirectoryCommitPending = false;
    syncApplyMode(); if (state.singleSave) syncSingleSaveMode(); updateActionButtons();
    showUserError(error, input);
    return false;
  } finally {
    state.outputDirectoryCommitPending = false;
    syncApplyMode(); if (state.singleSave) syncSingleSaveMode(); updateActionButtons();
  }
}

let outputDirectoryPickRequest = null;
let outputPickerDisabledControls = null;

function setOutputDirectoryPickerBusy(picking) {
  state.outputDirectoryPicking = picking;
  if (picking) {
    outputPickerDisabledControls = new Map([...document.querySelectorAll("#settingsForm button, #settingsForm input, #settingsForm select")].map((control) => [control, control.disabled]));
    for (const control of outputPickerDisabledControls.keys()) control.disabled = true;
  } else if (outputPickerDisabledControls) {
    for (const [control, disabled] of outputPickerDisabledControls) control.disabled = disabled;
    outputPickerDisabledControls = null;
  }
  syncApplyMode();
  if (state.singleSave) syncSingleSaveMode();
  updateActionButtons();
}

async function pickOutputDirectory() {
  if (!outputDirectoryPickRequest) {
    setOutputDirectoryPickerBusy(true);
    outputDirectoryPickRequest = api("/api/output-directory/pick", {
      method: "POST", body: JSON.stringify({ currentPath: state.settings?.saving?.default_output_directory || "" }),
    }).then((data) => {
        if (data.cancelled) return null;
        mergeSavingSettings(data, ["default_output_directory"]);
        // The picker persists only the output directory.  Re-rendering the
        // whole settings form here would discard edits the user has not saved.
        renderOutputDirectory();
        void refreshOutputDirectoryStatus().catch((error) => showUserError(error));
        return data.path;
      })
      .finally(() => {
        outputDirectoryPickRequest = null;
        setOutputDirectoryPickerBusy(false);
      });
  }
  return outputDirectoryPickRequest;
}

async function chooseOutputDirectory() {
  if (state.applyRunning || state.saveStarting || state.outputDirectoryCommitPending) return;
  try {
    if (!await pickOutputDirectory()) return;
    setApplyResult("");
  } catch (error) { if (error?.name !== "AbortError") showApplyError(error, $("#chooseOutputDirectoryButton")); }
}

async function waitForBrowserSave(save) {
  while (save.paused && !save.cancelled && !save.failed) await new Promise((resolve) => setTimeout(resolve, 100));
  return !save.cancelled && !save.failed;
}

function showBrowserSaveProgress(save, entry) {
  const displayName = imageDisplayPath(save.imagesById?.get(entry?.imageId)) || entry?.relativePath || "";
  const numbered = save.numberedProgress;
  const locked = Boolean(numbered && numbered.phase !== "preparing");
  $("#applyPauseButton").disabled = locked;
  $("#applyCancelButton").disabled = locked;
  state.job = { kind: "apply", state: save.paused ? "paused" : "running", total: save.entries.length, completed: save.completed, current: displayName };
  const counted = numbered && ["preparing", "writing"].includes(numbered.phase);
  $("#applyProgress").max = Math.max(1, counted ? numbered.total : save.entries.length);
  if (numbered && !counted && numbered.phase !== "complete") $("#applyProgress").removeAttribute("value");
  else $("#applyProgress").value = counted ? numbered.completed : save.completed;
  $("#applyCurrentName").textContent = displayName;
  $("#applyProgressText").textContent = numbered && numbered.phase !== "complete"
    ? t(`apply.numbered.${numbered.phase}`, numbered)
    : t("apply.progress", { completed: save.completed, total: save.entries.length });
  $("#applyPauseButton").textContent = t(save.paused ? "apply.resume" : "apply.pause");
}

function reconcileStoredMaskStatuses() {
  const remainingImageIds = new Set(state.images.map((image) => image.id));
  for (const imageId of state.maskStatus.keys()) {
    if (!remainingImageIds.has(imageId)) state.maskStatus.delete(imageId);
  }
  for (const image of state.images) {
    const draft = state.drafts.get(image.id);
    if (!draft) {
      state.maskStatus.delete(image.id);
      continue;
    }
    state.maskStatus.set(image.id, draft.hasEffectiveMask === true);
  }
}

function discardRemovedBrowserSaveState() {
  const remainingImageIds = new Set(state.images.map((image) => image.id));
  const removedImageIds = new Set();
  const collectRemoved = (ids) => {
    for (const imageId of ids) if (!remainingImageIds.has(imageId)) removedImageIds.add(imageId);
  };
  collectRemoved(state.drafts.keys());
  collectRemoved(state.workspaceDraftRevisions?.keys() || []);
  collectRemoved(state.projectHistory.keys());
  collectRemoved(state.maskStatus.keys());
  collectRemoved(state.sourceAccess.keys());
  collectRemoved(state.draftSaveChains.keys());
  collectRemoved(state.workspaceDraftChains.keys());
  collectRemoved(state.workspaceDraftTimers.keys());
  collectRemoved(state.workspaceDraftPending?.keys() || []);
  collectRemoved(state.workspaceMutationErrors.keys());
  collectRemoved(state.selectedImageIds);
  collectRemoved(state.applyCatalogSnapshot?.order || []);
  if (state.singleSave?.imageId && !remainingImageIds.has(state.singleSave.imageId)) removedImageIds.add(state.singleSave.imageId);
  for (const [imageId, timer] of state.workspaceDraftTimers) {
    if (!remainingImageIds.has(imageId)) { clearTimeout(timer); state.workspaceDraftTimers.delete(imageId); }
  }
  for (const [imageId, pending] of state.workspaceDraftPending || []) {
    if (!remainingImageIds.has(imageId)) { pending.resolve(); state.workspaceDraftPending.delete(imageId); }
  }
  for (const imageId of removedImageIds) {
    if (typeof invalidateProjectHistoryRefresh === "function") invalidateProjectHistoryRefresh(imageId);
    state.drafts.delete(imageId);
    state.workspaceDraftRevisions?.delete(imageId);
    state.projectHistory.delete(imageId);
    state.maskStatus.delete(imageId);
    state.draftSaveChains.delete(imageId);
    state.workspaceDraftChains.delete(imageId);
    state.workspaceDraftPending?.delete(imageId);
    state.workspaceMutationErrors.delete(imageId);
    clearCandidateMutationState(imageId);
    releaseImageCaches(imageId);
    releaseCandidateBundles(imageId);
  }
  for (const [imageId] of state.sourceAccess) if (!remainingImageIds.has(imageId)) state.sourceAccess.delete(imageId);
  for (const [imageId] of state.draftSaveChains) if (!remainingImageIds.has(imageId)) state.draftSaveChains.delete(imageId);
  for (const [imageId] of state.workspaceDraftChains) if (!remainingImageIds.has(imageId)) state.workspaceDraftChains.delete(imageId);
  for (const [imageId] of state.workspaceMutationErrors) if (!remainingImageIds.has(imageId)) state.workspaceMutationErrors.delete(imageId);
  for (const key of state.workspaceFlagPending.keys()) if (!remainingImageIds.has(key.split(":", 1)[0])) state.workspaceFlagPending.delete(key);
  state.selectedImageIds = new Set([...state.selectedImageIds].filter((imageId) => remainingImageIds.has(imageId)));
  pruneSourceAccess();
}

function reconcileBrowserSaveState() {
  discardRemovedBrowserSaveState();
  reconcileStoredMaskStatuses();
  if (state.currentId && !state.images.some((image) => image.id === state.currentId)) {
    const removedCurrentId = state.currentId;
    releaseCandidateBundles(removedCurrentId);
    clearCurrentImageSelection();
  } else if (state.currentId) {
    refreshMaskStatus();
    renderCandidates();
    render();
  }
  renderCatalogViews();
}

async function removeSavedCatalogEntries(imageIds, catalogEpoch, selection) {
  if (!imageIds.length || !isCurrentCatalogEpoch(catalogEpoch)) return false;
  const expectedProjectId = state.project?.id || null;
  const data = await catalogApi("/api/catalog/remove", { imageIds }, { method: "POST" });
  if (!isCurrentCatalogEpoch(catalogEpoch)) return false;
  state.images = data.images || state.images;
  loadReviewedPaths();
  const removedImageIds = Array.isArray(data.removedImageIds) ? data.removedImageIds : [];
  if (expectedProjectId && removedImageIds.length) await forgetProjectImageSources(expectedProjectId, removedImageIds, data.sources);
  const removed = new Set(removedImageIds);
  if (removed.has(state.pendingImageId)) {
    state.pendingImageId = null; state.pendingImageKey = null; state.pendingCandidateKey = null;
    abortCatalogLoads(); state.prefetchQueue = []; state.hoverPrefetchId = null;
  }
  if (removed.has(state.selectionAnchorId)) state.selectionAnchorId = null;
  if (removed.has(state.contextMenuImageId)) {
    state.contextMenuImageId = null; state.contextMenuOrigin = null; state.contextMenuScroll = null;
  }
  reconcileBrowserSaveState();
  if (selection && removedImageIds.length) await restoreDeletionSelection(selection, new Set(removedImageIds));
  return true;
}

async function querySavePermission(handle, options, requestPermission = true) {
  const permission = await handle.queryPermission?.(options);
  if (permission === "prompt" && requestPermission && navigator.userActivation?.isActive !== false) {
    return await handle.requestPermission?.(options);
  }
  return permission;
}

async function ensureHandlePermission(access, requireWrite = true, requestedPermission = null, requestPermission = true) {
  const handle = access?.fileHandle;
  if (!handle) return;
  const options = requireWrite ? { mode: "readwrite" } : { mode: "read" };
  const permission = requestedPermission ? await preparedRequest(requestedPermission) : await querySavePermission(handle, options, requestPermission);
  if (permission && permission !== "granted") throw codedError("source_permission_denied");
  const file = await handle.getFile();
  if (access.size != null && (file.size !== access.size || Math.round(file.lastModified) !== Math.round(access.lastModified))) {
    throw codedError("stale_asset");
  }
}

function sourceNeedsParent(image, access, mode, deleteOriginal, format) {
  return Boolean(access?.fileHandle) && ((mode === "overwrite" && renamedSourceFileName(image, access, format)) || (mode === "copy" && deleteOriginal));
}

// Keep the last verified folder in this tab even after removing the saved image.
let lastSaveSourceRoot = null;

function beginSaveSourcePreparation(imageIds, mode, deleteOriginal, format = "original", filenames = null, requireParent = false) {
  const prepared = new Map();
  const imagesById = new Map(state.images.map((image) => [image.id, filenames?.get(image.id) ? { ...image, editedFilename: filenames.get(image.id) } : image]));
  const settle = (request, phase = "source_permission") => {
    const failed = (error) => { error.savePhase = phase; return { error }; };
    try { return Promise.resolve(request()).then((value) => ({ value }), failed); }
    catch (error) { return Promise.resolve(failed(error)); }
  };
  let roots, sharedPicker;
  const sourceParent = async (fileHandle, item) => {
    if (!roots) {
      const known = new Set([lastSaveSourceRoot]);
      for (const access of state.sourceAccess.values()) known.add(access.rootHandle || access.parentHandle);
      roots = [...known].filter((root) => root?.resolve).map((root) => ({ root }));
    }
    for (const candidate of roots) {
      const { root } = candidate;
      candidate.permission ??= settle(() => querySavePermission(root, { mode: "readwrite" }, false));
      if ((await candidate.permission).value !== "granted") continue;
      try {
        const path = await root.resolve(fileHandle);
        if (path?.length) {
          item.parentPermission = item.filePermission = candidate.permission;
          return { root, path };
        }
      } catch { /* A previously granted folder may no longer be available. */ }
    }
    if (!window.showDirectoryPicker) throw codedError("source_action_unavailable");
    sharedPicker ??= window.showDirectoryPicker({ mode: "readwrite", startIn: fileHandle });
    return { root: await sharedPicker };
  };
  const permissions = new Map();
  for (const imageId of imageIds) {
    const image = imagesById.get(imageId);
    const access = sourceAccessFor(imageId);
    if (!access?.fileHandle) continue;
    const write = mode === "overwrite" || deleteOriginal;
    const needsParent = requireParent || sourceNeedsParent(image, access, mode, deleteOriginal, format);
    const item = {};
    if (needsParent && !access.parentHandle) item.parentPicker = settle(() => sourceParent(access.fileHandle, item), "pick_source_parent");
    else if (write) {
      // Start permission checks in the save gesture, before any rendering or I/O.
      // A directory grant covers its descendants and is shared for this batch.
      const handle = access.rootHandle || access.parentHandle || access.fileHandle;
      if (!permissions.has(handle)) permissions.set(handle, settle(() => querySavePermission(handle, { mode: "readwrite" })));
      item.filePermission = permissions.get(handle);
      if (needsParent) item.parentPermission = item.filePermission;
    }
    prepared.set(imageId, item);
  }
  return prepared;
}

function numberingNativeFolders(imageIds, perDirectory) {
  const selected = new Set(imageIds);
  const folders = new Map();
  for (const image of state.images) {
    if (!selected.has(image.id) || image.sourceKind !== "filesystem" || !image.sourcePath) continue;
    const parts = image.sourcePath.toLowerCase().split(/[\\/]/);
    const key = perDirectory ? "" : parts.at(-1);
    if (!folders.has(key)) folders.set(key, new Set());
    folders.get(key).add(parts.at(-2));
  }
  if (perDirectory || (folders.size && imageIds.some((id) => folders.has(sourceAccessFor(id)?.fileHandle?.name?.toLowerCase())))) return folders;
  return null;
}

async function prepareNumberingDirectories(preparation, numbering, folders, probes) {
  const parents = new Map();
  for (const image of state.images) {
    const item = preparation.get(image.id);
    if (!item) continue;
    const access = sourceAccessFor(image.id);
    if (!access.parentHandle) await reconnectSaveSourceParent(image, access, await preparedRequest(item.parentPicker));
    parents.set(image.id, access.parentHandle);
  }
  const byHandle = await directoryHandleGroups(parents.values());
  const candidates = new Map();
  const paths = new Map();
  numbering.directoryGroups = {};
  for (const [id, parent] of parents) {
    const group = byHandle.get(parent);
    numbering.directoryGroups[id] = group;
    if (!folders.size) continue;
    if (nativeParentPaths.has(parent)) paths.set(group, nativeParentPaths.get(parent));
    if (candidates.has(group)) continue;
    const key = numbering.perDirectory ? "" : sourceAccessFor(id).fileHandle.name.toLowerCase();
    if (folders.get(key)?.has(parent.name.toLowerCase())) candidates.set(group, { parent, id });
  }
  for (const [group, { parent, id: imageId }] of candidates) {
    const path = paths.get(group);
    if (path) {
      (numbering.directoryParents ??= {})[group] = path;
      continue;
    }
    // Browser handles hide absolute paths. The server checks this empty directory only during prepare.
    await ensureParentPermission(parent, preparation.get(imageId).parentPermission);
    const id = crypto.randomUUID();
    const name = ".mozarie-" + id;
    try {
      await parent.getDirectoryHandle(name);
      throw codedError("save_write_failed");
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
    }
    await parent.getDirectoryHandle(name, { create: true });
    probes.push({ parent, name });
    (numbering.directoryProbes ??= {})[group] = { name: parent.name, id };
  }
}

async function preparedRequest(result) {
  if (!result) return null;
  const settled = await result;
  if (settled.error) throw settled.error;
  return settled.value;
}

async function ensureParentPermission(parentHandle, requestedPermission = null) {
  const options = { mode: "readwrite" };
  const permission = requestedPermission ? await preparedRequest(requestedPermission) : await querySavePermission(parentHandle, options);
  if (permission && permission !== "granted") throw codedError("source_permission_denied");
}

async function persistBrowserSourceAccess(imageId, access, canonicalImage = null) {
  if (!state.project?.id || access?.sourceKind !== "browser-files" || !access.fileHandle) return;
  if (canonicalImage?.relativePath) {
    access.relativePath = canonicalImage.relativePath;
    access.name = String(canonicalImage.relativePath).split("/").at(-1) || access.name;
  }
  await rememberProjectSource(state.project.id, access.fileHandle, imageId, access.rememberedSourceId || access.sourceId, access.clientKey, access.relativePath, access.parentHandle || null);
}

async function reconnectSaveSourceParent(image, access, { root: parentHandle, path }) {
  const canonicalName = String(image?.relativePath || "").split("/").at(-1) || access.fileHandle.name || access.name;
  const candidates = [];
  try {
    const resolvedPath = path || await parentHandle.resolve?.(access.fileHandle);
    if (Array.isArray(resolvedPath) && resolvedPath.length) {
      let resolvedParent = parentHandle;
      for (const part of resolvedPath.slice(0, -1)) resolvedParent = await resolvedParent.getDirectoryHandle(part);
      candidates.push(resolvedParent);
    }
  } catch { /* Fall back to the picked directory and canonical relative path. */ }
  candidates.push(parentHandle);
  let nested = parentHandle;
  try {
    for (const part of String(image?.relativePath || "").split("/").slice(0, -1)) nested = await nested.getDirectoryHandle(part);
    if (nested !== parentHandle && !candidates.includes(nested)) candidates.push(nested);
  } catch { /* The chosen directory may already be the direct parent. */ }
  let matched = null;
  for (const candidate of candidates) {
    try {
      const resolved = await candidate.getFileHandle(canonicalName);
      if (resolved.isSameEntry && await resolved.isSameEntry(access.fileHandle)) { matched = { parentHandle: candidate, fileHandle: resolved }; break; }
    } catch { /* Try the canonical relative parent next. */ }
  }
  if (!matched) throw codedError("source_action_unavailable");
  const file = await matched.fileHandle.getFile();
  if (access.size != null && (file.size !== access.size || Math.round(file.lastModified) !== Math.round(access.lastModified))) throw codedError("stale_asset");
  access.parentHandle = matched.parentHandle;
  access.rootHandle = parentHandle;
  lastSaveSourceRoot = parentHandle;
  access.fileHandle = matched.fileHandle;
  access.name = file.name;
  await persistBrowserSourceAccess(image.id, access);
}

async function ensureSaveSources(imageIds, mode, deleteOriginal, format = "original", preparation = null, filenames = null) {
  const imagesById = new Map(state.images.map((image) => [image.id, filenames?.get(image.id) ? { ...image, editedFilename: filenames.get(image.id) } : image]));
  for (const imageId of imageIds) {
    const image = imagesById.get(imageId);
    const access = sourceAccessFor(imageId);
    const item = preparation?.get(imageId);
    try {
    if (mode === "overwrite" && !sourceCanOverwrite(image, format)) throw codedError("source_action_unavailable");
    if (mode === "copy" && deleteOriginal && !sourceCanDelete(image)) throw codedError("source_action_unavailable");
    if (!access?.fileHandle) continue;
    if (sourceNeedsParent(image, access, mode, deleteOriginal, format)) {
      if (!access.parentHandle) {
        if (!item?.parentPicker) throw codedError("source_action_unavailable");
        await reconnectSaveSourceParent(image, access, await preparedRequest(item.parentPicker));
      }
      await ensureParentPermission(access.parentHandle, item?.parentPermission);
    }
    await ensureHandlePermission(access, mode === "overwrite" || deleteOriginal, item?.filePermission, !sourceNeedsParent(image, access, mode, deleteOriginal, format));
    } catch (error) { error.imageId = imageId; error.savePhase ||= "prepare_source"; throw error; }
  }
}

async function writeSourceHandle(access, response) {
  let stream;
  try {
    stream = await access.fileHandle.createWritable({ keepExistingData: false, mode: "exclusive" });
  } catch (error) {
    error.savePhase = "create_source_writer";
    if (["NoModificationAllowedError", "InvalidStateError"].includes(error?.name)) {
      throw codedError("source_busy", {}, error);
    }
    if (["TypeError", "NotSupportedError"].includes(error?.name)) throw codedError("source_write_unsupported", {}, error);
    throw error;
  }
  try {
    await response.body.pipeTo(stream);
    const file = await access.fileHandle.getFile();
    access.name = file.name;
    access.size = file.size;
    access.lastModified = file.lastModified;
  }
  catch (error) { error.savePhase = "write_source"; try { await stream.abort?.(); } catch { /* Preserve the original whenever possible. */ } throw error; }
}

function renamedSourceFileName(image, access, format) {
  const currentName = access?.fileHandle?.name || access?.name || String(image?.relativePath || "").split("/").at(-1);
  const name = String(image?.editedFilename || "").trim() || currentName;
  if (!name) return "";
  if (format === "original") return name === currentName ? "" : name;
  const extension = name.split(".").at(-1).toLowerCase();
  const targetExtension = format === "jpg" ? "jpg" : "png";
  const targetName = extension === targetExtension || (format === "jpg" && extension === "jpeg") ? name : `${name.slice(0, -(extension.length + 1))}.${targetExtension}`;
  return targetName === currentName ? "" : targetName;
}

async function writeFormattedSourceHandle(access, image, format, response, saveToken, entry) {
  const targetName = renamedSourceFileName(image, access, format);
  if (!targetName) { await writeSourceHandle(access, response); return null; }
  if (!access.parentHandle) throw codedError("source_action_unavailable");
  try {
    await access.parentHandle.getFileHandle(targetName);
    throw codedError("output_files_exist", { files: targetName });
  } catch (error) {
    if (typeof error?.code === "string" || error?.name !== "NotFoundError") { error.savePhase = "check_renamed_target"; throw error; }
  }
  access.clientKey ||= newClientKey();
  const overwrite = { ...browserOverwriteRecord(entry, access, image), targetName };
  await browserOverwriteStore(saveToken, overwrite);
  const targetHandle = await access.parentHandle.getFileHandle(targetName, { create: true });
  overwrite.written = sourceCommitMetadata(await targetHandle.getFile());
  await browserOverwriteStore(saveToken, overwrite);
  const relativePath = access.relativePath ? `${access.relativePath.split("/").slice(0, -1).concat(targetName).filter(Boolean).join("/")}` : targetName;
  const replacement = { ...access, fileHandle: targetHandle, name: targetName, relativePath };
  const pendingProjectId = access.sourceKind === "browser-files" ? state.project?.id : null;
  await writeSourceHandle(replacement, response);
  overwrite.written = sourceCommitMetadata(replacement);
  await browserOverwriteStore(saveToken, overwrite);
  if (pendingProjectId) {
    replacement.clientKey ||= newClientKey();
    // Retain both handles until the server decides which relative path won.
    await rememberProjectSource(pendingProjectId, targetHandle, null, replacement.rememberedSourceId || replacement.sourceId, replacement.clientKey, relativePath, replacement.parentHandle);
  }
  return { previousName: access.fileHandle.name || access.name, replacement, pendingProjectId, overwrite };
}

function sourceCommitMetadata(access) {
  return { sourceMtimeMs: Math.max(0, Math.round(Number(access.lastModified || 0))), sourceSizeBytes: Math.max(0, Number(access.size || 0)) };
}

async function snapshotSourceHandle(access) {
  try {
    const file = await access.fileHandle.getFile();
    if (!(file instanceof Blob) || typeof file.arrayBuffer !== "function") return null;
    // File.slice() may retain a lazy link to the source. Read the bytes before
    // any overwrite or deletion; access retains the exact source name.
    return new Blob([await file.arrayBuffer()], { type: file.type });
  } catch { throw codedError("source_restore_failed"); }
}

async function restoreSourceHandle(access, snapshot, deleted) {
  if (deleted) {
    try {
      await access.parentHandle.getFileHandle(access.fileHandle.name || access.name);
      throw codedError("source_restore_failed");
    } catch (error) { if (error?.name !== "NotFoundError") throw error; }
  }
  const handle = deleted
    ? await access.parentHandle.getFileHandle(access.fileHandle.name || access.name, { create: true })
    : access.fileHandle;
  let stream;
  try { stream = await handle.createWritable({ keepExistingData: false, mode: "exclusive" }); }
  catch (error) {
    if (["NoModificationAllowedError", "InvalidStateError"].includes(error?.name)) throw codedError("source_busy");
    if (["TypeError", "NotSupportedError"].includes(error?.name)) throw codedError("source_write_unsupported");
    throw error;
  }
  try { await stream.write(snapshot); await stream.close(); }
  catch (error) { try { await stream.abort?.(); } catch {} throw error; }
  access.fileHandle = handle;
  const file = await handle.getFile();
  access.name = file.name; access.size = file.size; access.lastModified = file.lastModified;
}

async function deleteCopiedBrowserSource(image, saveToken, savedEdits) {
  // The output has already been committed when this starts.  Keep deletion's
  // File System Access handle and server claim in IndexedDB so a lost response
  // or closed tab can finish this exact operation once.  The entry below also
  // carries a durable source snapshot until the deletion receipt is final.
  const browserEntry = browserDeleteEntry(image);
  if (!browserEntry) return { deleted: false, error: codedError("source_action_unavailable") };
  // The browser deletion happens before the server can atomically commit its
  // catalogue change. Persist reversible bytes first; without them a 4xx
  // commit rejection could leave an output copy with an unrecoverable source.
  let sourceSnapshot;
  try { sourceSnapshot = await snapshotSourceHandle(browserEntry); }
  catch (error) { return { deleted: false, error: codedError("source_restore_failed") }; }
  if (!(sourceSnapshot instanceof Blob)) return { deleted: false, error: codedError("source_restore_failed") };
  browserEntry.sourceSnapshot = sourceSnapshot;
  const deleteToken = crypto.randomUUID();
  // Persist the handle before prepare: a server receipt must never outlive
  // the browser capability needed to complete its claimed deletion.
  let pending = { deleteToken, saveToken, savedEdits, projectId: state.project?.id || null, workspaceId: state.workspaceId,
    retryOnResume: true, imageIds: [image.id], browserDeletedImageIds: [], browserEntries: [browserEntry], state: "preparing" };
  return withSourceDeleteLock(deleteToken, async () => {
  try {
    await rememberPendingSourceDelete(pending);
    const prepared = await catalogApi("/api/catalog/delete-source/prepare", { imageIds: [image.id], deleteToken, savedEdits }, { method: "POST" });
    if (!(prepared.preparedImageIds || []).includes(image.id)) throw codedError("save_state_changed");
    pending = { ...pending, state: "prepared" };
    await rememberPendingSourceDelete(pending);
    await claimSourceDelete(deleteToken);
    browserEntry.state = "deleting"; pending.state = "deleting";
    await rememberPendingSourceDelete(pending);
    await browserDeleteHandle(browserEntry, image);
    browserEntry.state = "deleted"; pending.browserDeletedImageIds = [image.id]; pending.state = "deleted";
    await rememberPendingSourceDelete(pending);
    const committed = await commitSourceDeleteWithRetry({ imageIds: [image.id], deleteToken, browserDeletedImageIds: [image.id] });
    const status = await api("/api/catalog/delete-source/status", { method: "POST", body: JSON.stringify({ deleteToken }), resyncOnStale: false });
    if (status.state === "committed") {
      await acknowledgeSourceDelete(deleteToken);
      return { deleted: true, committed };
    }
    return { deleted: false, error: codedError("source_delete_cleanup_pending") };
  } catch (error) {
    if (browserEntry.state === "deleted" && isDefinitiveCommitRejection(error)) {
      if (!await restoreCopiedBrowserSourcesAfterRejectedDelete(pending)) {
        // The durable IDB snapshot and handles remain available for an
        // explicit recovery action.  Do not report source deletion as done.
        return { deleted: false, error: codedError("source_restore_failed") };
      }
      return { deleted: false, error, restored: true };
    }
    // Do not cancel or remove the durable record. resumePendingSourceDeletes
    // reconciles the claimed/deleted state after reconnect or restart.
    console.warn("コピー後のブラウザー元画像削除は保留です: %s", error?.code || error?.code || error);
    return { deleted: false, error };
  }
  });
}

async function restoreCopiedBrowserSourcesAfterRejectedDelete(pending) {
  const entries = (pending.browserEntries || []).filter((entry) => ["deleted", "restored"].includes(entry.state));
  if (!entries.length || entries.some((entry) => !(entry.sourceSnapshot instanceof Blob))) return false;
  try {
    for (const entry of entries) {
      if (entry.state === "restored") {
        if (!sourceFileMatches(await entry.fileHandle.getFile(), entry.lastModified, entry.size)) throw codedError("source_restore_failed");
      } else {
        await restoreSourceHandle(entry, entry.sourceSnapshot, true);
        entry.state = "restored";
      }
    }
    pending.browserDeletedImageIds = []; pending.state = "restored"; pending.retryOnResume = false;
    await rememberPendingSourceDelete(pending);
    await releaseSourceDeleteClaim(pending.deleteToken);
    const result = await api("/api/catalog/delete-source/cancel", { method: "POST", body: JSON.stringify({
      deleteToken: pending.deleteToken, restoredSources: entries.map((entry) => ({ imageId: entry.imageId, ...sourceCommitMetadata(entry) })),
    }), resyncOnStale: false });
    if (result.state !== "cancelled") throw codedError("source_restore_failed");
    for (const entry of entries) {
      const access = { fileHandle: entry.fileHandle, parentHandle: entry.parentHandle, rootHandle: entry.rootHandle,
        sourceId: entry.sourceId, rememberedSourceId: entry.rememberedSourceId, clientKey: entry.clientKey,
        relativePath: entry.relativePath, sourceKind: entry.sourceKind, name: entry.name, size: entry.size, lastModified: entry.lastModified };
      if (pending.projectId && entry.sourceKind === "browser-files") await rememberProjectSource(pending.projectId, entry.fileHandle, entry.imageId,
        entry.rememberedSourceId || entry.sourceId, entry.clientKey, entry.relativePath, entry.parentHandle);
      const image = state.images.find((image) => image.id === entry.imageId);
      if (state.workspaceId === pending.workspaceId && image && image.sourceId === entry.sourceId && image.relativePath === entry.relativePath) {
        image.mtimeNs = entry.lastModified * 1000000; image.sizeBytes = entry.size;
        state.sourceAccess.set(entry.imageId, access);
      }
    }
    await acknowledgeSourceDelete(pending.deleteToken);
    return true;
  } catch {
    return false;
  }
}

function assertNoSaveConflicts(conflicts) {
  if (!conflicts.length) return;
  const byPath = new Map(conflicts.map((file) => [file.replaceAll("\\", "/").toLowerCase(), file]));
  const files = [...byPath].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, file]) => file);
  throw Object.assign(codedError("output_files_exist", { files: files.join("\n") }), { savePhase: "check_output_targets" });
}

async function ensureDistinctBrowserSaveSources(inputs) {
  if (inputs.mode !== "overwrite") assertNoSaveConflicts(inputs.conflicts || []);
  if (inputs.mode !== "overwrite" && !inputs.deleteOriginal) return;
  const sourcesByName = new Map();
  const pathsByName = new Map();
  const outsideByName = new Map();
  const liveIds = new Set(state.images.map((image) => image.id));
  for (const [imageId, access] of state.sourceAccess) {
    if (inputs.sources.has(imageId) || !liveIds.has(imageId) || !access?.fileHandle?.name) continue;
    const name = access.fileHandle.name.toLowerCase();
    const bucket = outsideByName.get(name) || [];
    bucket.push(access.fileHandle); outsideByName.set(name, bucket);
  }
  const sameHandle = async (left, right) => left === right || Boolean(left?.isSameEntry && await left.isSameEntry(right));
  const directoryPath = (access) => access?.sourceKind === "browser-directory" && access.sourceId && access.relativePath && access.rootHandle
    ? String(access.relativePath).replaceAll("\\", "/").toLowerCase() : null;
  const compareSource = async (left, right) => {
    if (await sameHandle(left, right)) throw codedError(inputs.numbered ? "output_name_conflict" : "save_write_failed");
  };
  const addPath = async (name, access, imageId, renamed) => {
    if (!name || !access.parentHandle) return;
    const key = name.toLowerCase();
    const bucket = pathsByName.get(key) || { bySource: new Map(), other: [] };
    const path = directoryPath(access);
    const current = { parentHandle: access.parentHandle, imageId, renamed };
    const check = async (other) => {
      if (current.imageId !== other.imageId && (current.renamed || other.renamed)
        && await sameHandle(current.parentHandle, other.parentHandle)) throw codedError("save_write_failed");
    };
    if (path) {
      const dirname = path.slice(0, path.lastIndexOf("/") + 1);
      const paths = bucket.bySource.get(access.sourceId) || new Map();
      for (const other of paths.get(dirname) || []) {
        if (current.imageId !== other.imageId && (current.renamed || other.renamed)) throw codedError("save_write_failed");
      }
      for (const [sourceId, group] of bucket.bySource) {
        if (sourceId === access.sourceId) continue;
        for (const entries of group.values()) for (const other of entries) await check(other);
      }
      for (const other of bucket.other) await check(other);
      const siblings = paths.get(dirname) || [];
      siblings.push(current);
      paths.set(dirname, siblings);
      bucket.bySource.set(access.sourceId, paths);
    } else {
      for (const group of bucket.bySource.values()) for (const entries of group.values()) for (const other of entries) await check(other);
      for (const other of bucket.other) await check(other);
      bucket.other.push(current);
    }
    pathsByName.set(key, bucket);
  };
  for (const [imageId, { image, access }] of inputs.sources) {
    if (!access?.fileHandle) continue;
    const name = access.fileHandle.name || access.name || "";
    const key = name.toLowerCase();
    if (inputs.numbered) for (const other of outsideByName.get(key) || []) {
      if (await sameHandle(access.fileHandle, other)) throw codedError("output_name_conflict");
    }
    const bucket = sourcesByName.get(key) || { bySource: new Map(), other: [] };
    const path = directoryPath(access);
    if (path) {
      const paths = bucket.bySource.get(access.sourceId) || new Map();
      if (paths.has(path)) throw codedError(inputs.numbered ? "output_name_conflict" : "save_write_failed");
      for (const [sourceId, group] of bucket.bySource) {
        if (sourceId === access.sourceId) continue;
        for (const other of group.values()) await compareSource(access.fileHandle, other);
      }
      for (const other of bucket.other) await compareSource(access.fileHandle, other);
      paths.set(path, access.fileHandle);
      bucket.bySource.set(access.sourceId, paths);
    } else {
      for (const group of bucket.bySource.values()) for (const other of group.values()) await compareSource(access.fileHandle, other);
      for (const other of bucket.other) await compareSource(access.fileHandle, other);
      bucket.other.push(access.fileHandle);
    }
    sourcesByName.set(key, bucket);
    if (inputs.mode === "overwrite") {
      if (!inputs.numbered) await addPath(name, access, imageId, false);
      await addPath(renamedSourceFileName(image, access, inputs.format) || (inputs.numbered ? name : ""), access, imageId, true);
    }
  }
  if (inputs.mode === "overwrite") {
    const conflicts = [...(inputs.conflicts || [])];
    for (const { image, access } of inputs.sources.values()) {
      const targetName = access?.fileHandle && renamedSourceFileName(image, access, inputs.format);
      if (!targetName) continue;
      if (!access.parentHandle) throw codedError("source_action_unavailable");
      try {
        const target = await access.parentHandle.getFileHandle(targetName);
        let selected = false;
        if (inputs.numbered) {
          const bucket = sourcesByName.get(targetName.toLowerCase());
          const candidates = bucket ? [...bucket.other, ...[...bucket.bySource.values()].flatMap((group) => [...group.values()])] : [];
          for (const handle of candidates) if (await sameHandle(handle, target)) { selected = true; break; }

        }
        if (selected) inputs.batchOverwrite = true;
        else conflicts.push([access.rootHandle?.name || access.parentHandle?.name,
          (access.relativePath || targetName).split("/").slice(0, -1).concat(targetName).join("/")].filter(Boolean).join("/"));
      } catch (error) {
        if (typeof error?.code === "string" || error?.name !== "NotFoundError") { error.imageId = image.id; error.savePhase = "check_output_target"; throw error; }
      }
    }
    assertNoSaveConflicts(conflicts);
  }
}

async function runBrowserSave(imageIds, suffix, deleteOriginal, mode = "copy", removeSaved = false, prepared = null) {
  const imagesById = new Map(state.images.map((image) => [image.id, image]));
  const drafts = new Map(Object.entries(draftPayload(imageIds)));
  const inputs = {
    imageIds: [...imageIds],
    divisor: Number($("#applyDivisor").value),
    suffix,
    format: selectedApplyOutputFormat(),
    keepMetadata: $("#applyKeepMetadata").checked,
    deleteOriginal,
    mode,
    removeSaved,
    projectId: state.project?.id || null,
    parallelism: Math.max(1, Math.round(Number(state.settings?.saving?.parallelism) || 2)),
    drafts,
    sources: new Map(imageIds.map((imageId) => [imageId, {
      image: imagesById.get(imageId),
      manualRevision: drafts.has(imageId) ? workspaceDraftRevision(imageId) : Number(imagesById.get(imageId)?.manualRevision || 0),
      access: sourceAccessFor(imageId) ? { ...sourceAccessFor(imageId) } : null,
    }])),
    conflicts: prepared?.conflicts || [],
    numbered: Boolean(prepared?.entries?.some((entry) => entry.outputFilename)),
    batchOverwrite: Boolean(prepared?.entries?.some((entry) => entry.batchOverwrite)),
  };
  for (const entry of prepared?.entries || []) {
    const source = inputs.sources.get(entry.imageId);
    if (entry.outputFilename && source?.image) source.image = { ...source.image, editedFilename: entry.outputFilename };
  }
  await ensureDistinctBrowserSaveSources(inputs);
  const result = prepared || await api("/api/save/prepare", {
    method: "POST",
    body: JSON.stringify({ imageIds: inputs.imageIds, divisor: inputs.divisor, suffix: inputs.suffix, deleteOriginal: false, copyToDefault: mode === "copy", format: inputs.format, keepMetadata: inputs.keepMetadata }),
  });
  const save = {
    entries: result.entries, completed: 0, stale: 0, paused: false, cancelled: false, failed: false,
    imagesById,
    sourceDeleteFailures: [], catalogEpoch: state.catalogEpoch, cleanupIntents: new Map(), savedImageIds: new Set(),
    removalSelection: removeSaved ? deletionSelectionSnapshot(new Set(imageIds), galleryFilteredImages()) : null,
  };
  state.browserSave = save;
  $("#applyPauseButton").disabled = false;
  state.saving = true;
  state.applyRunning = true;
  $("#applySettings").disabled = true;
  $("#applyProgressPanel").hidden = false;
  $("#applyStartButton").hidden = true;
  $("#applyCloseButton").hidden = true;
  $("#applyPauseButton").hidden = false;
  $("#applyCancelButton").hidden = false;
  updateActionButtons();
  try {
    await withBrowserSaveOwnership(async () => {
      if (inputs.batchOverwrite) {
        await runNumberedOverwriteBatch(inputs, save);
        return;
      }
      const saveEntry = async (entry) => {
        showBrowserSaveProgress(save, entry);
        const draft = inputs.drafts.get(entry.imageId) || null;
        const source = inputs.sources.get(entry.imageId) || {};
        const sourceImage = source.image;
        const access = source.access;
        let sourceAction = "keep";
        if (inputs.mode === "copy") {
          let rendered;
          try {
            rendered = await renderDefaultCopy(entry, { imageId: entry.imageId, candidateRevision: entry.candidateRevision,
              expectedManualRevision: source.manualRevision, divisor: inputs.divisor, draft, copyToDefault: true, suffix: inputs.suffix, format: inputs.format, keepMetadata: inputs.keepMetadata });
          } finally { inputs.drafts.delete(entry.imageId); }
          const saveToken = rendered.saveToken;
          if (!saveToken) throw Object.assign(new Error("save_state_changed"), { code: "save_state_changed" });
          const commitCopy = async () => {
            const browserCopyDelete = inputs.deleteOriginal && Boolean(access?.fileHandle);
            const sourceAction = inputs.deleteOriginal && !browserCopyDelete ? "deleted" : "keep";
            let commitStarted = false;
            let cleanupIntent = null;
            try {
              if (access?.fileHandle) {
                await ensureHandlePermission(access, inputs.deleteOriginal);
              }
              if (sourceAction === "deleted" && inputs.projectId) {
                cleanupIntent = await rememberProjectImageSourceCleanup(inputs.projectId, entry.imageId);
                if (cleanupIntent) save.cleanupIntents.set(entry.imageId, cleanupIntent);
              }
              if (sourceAction === "deleted") updatePendingSaveAction(saveToken, "deleted");
              commitStarted = true;
              const committed = await commitBrowserSaveWithRetry({
                imageId: entry.imageId, candidateRevision: entry.candidateRevision, deleteOriginal: inputs.deleteOriginal, sourceAction, saveToken,
              });
              if (committed.sourceDeletePending) { save.sourceDeleteFailures.push(sourceImage?.name || entry.imageId); save.sourceDeleteNotAvailable = true; }
              if (!browserCopyDelete) return { committed, sourceAction };
              const sourceDelete = committed.stale ? { deleted: false } : await deleteCopiedBrowserSource(sourceImage, saveToken, { candidateRevision: entry.candidateRevision, manualRevision: committed.manualRevision, transformRevision: committed.transformRevision });
              if (!sourceDelete.deleted) save.sourceDeleteFailures.push(sourceImage?.name || entry.imageId);
              if (sourceDelete.restored) save.sourceRestored = true;
              return { committed, sourceAction: sourceDelete.deleted ? "deleted" : "keep" };
            }
            catch (error) {
              const reconcile = !commitStarted || isDefinitiveCommitRejection(error) || error.saveState === "pending";
              if (reconcile) {
                await cancelBrowserSave(entry, saveToken);
              }
              if (cleanupIntent && isDefinitiveCommitRejection(error)) {
                await clearProjectSourceCleanup({ intentIds: [cleanupIntent] });
                save.cleanupIntents.delete(entry.imageId);
              }
              throw error;
            }
          };
          sourceAction = inputs.deleteOriginal && !access?.fileHandle ? "deleted" : "keep";
          const copyResult = await commitCopy();
          return finishBrowserSaveEntry(copyResult.committed, entry, save, copyResult.sourceAction);
        } else if (access?.fileHandle) {
          let binary;
          try {
            binary = await renderStreamedSave(entry, {
              imageId: entry.imageId, candidateRevision: entry.candidateRevision, expectedManualRevision: source.manualRevision, divisor: inputs.divisor, draft,
              format: inputs.format, keepMetadata: inputs.keepMetadata,
            });
          } finally { inputs.drafts.delete(entry.imageId); }
          const saveToken = binary.headers?.get("X-Mozarie-Save-Token") || "";
          const noEffect = binary.headers?.get("X-Mozarie-No-Effect") === "1";
          let sourceSnapshot = null; let sourceRename = null;
          let commitStarted = false;
          return withBrowserOverwriteLock(entry.imageId, async () => { try {
            if (!noEffect) {
              await ensureHandlePermission(access, true);
              if (renamedSourceFileName(sourceImage, access, inputs.format)) sourceRename = await writeFormattedSourceHandle(access, sourceImage, inputs.format, binary, saveToken, entry);
              else {
                sourceSnapshot = await snapshotSourceHandle(access);
                if (!(sourceSnapshot instanceof Blob)) throw codedError("source_restore_failed");
                const overwrite = { ...browserOverwriteRecord(entry, access, sourceImage), snapshot: sourceSnapshot };
                await browserOverwriteStore(saveToken, overwrite);
                await writeSourceHandle(access, binary);
                await browserOverwriteStore(saveToken, { ...overwrite, written: sourceCommitMetadata(access) });
              }
              sourceAction = "overwrite";
            } else {
              await ensureHandlePermission(access, false);
              sourceAction = "keep";
            }
            commitStarted = true;
            const committed = await commitBrowserSaveWithRetry({ imageId: entry.imageId, candidateRevision: entry.candidateRevision, deleteOriginal: inputs.deleteOriginal, sourceAction, saveToken, ...sourceCommitMetadata(sourceRename?.replacement || access) }, sourceRename?.overwrite);
            if (sourceAction === "overwrite") {
              save.needsCatalogReconcile = true;
              if (state.currentId === entry.imageId) save.reloadCurrent = true;
            }
            // The server has committed the new relative path. Keep the live
            // directory handle aligned even if retiring the old name fails.
            const liveAccess = sourceAccessFor(entry.imageId);
            if (sourceRename) Object.assign(access, sourceRename.replacement);
            if (liveAccess) Object.assign(liveAccess, access);
            return finishBrowserSaveEntry(committed, entry, save, sourceAction, noEffect);
          } catch (error) {
            const reconcile = !commitStarted || isDefinitiveCommitRejection(error) || error.saveState === "pending";
            if (reconcile) await cancelBrowserSave(entry, saveToken, sourceRename?.overwrite);
            throw error;
          } finally { sourceSnapshot = null; sourceRename = null; } });
        } else if (sourceImage?.sourceKind === "filesystem") {
          let binary;
          try {
            binary = await renderStreamedSave(entry, {
              imageId: entry.imageId, candidateRevision: entry.candidateRevision, expectedManualRevision: source.manualRevision, divisor: inputs.divisor, draft,
              format: inputs.format, keepMetadata: inputs.keepMetadata, streamImage: false,
            });
          } finally { inputs.drafts.delete(entry.imageId); }
          const saveToken = binary.headers?.get("X-Mozarie-Save-Token") || "";
          const noEffect = binary.headers?.get("X-Mozarie-No-Effect") === "1";
          sourceAction = noEffect ? "keep" : "overwrite";
          try {
            const committed = await commitBrowserSaveWithRetry({ imageId: entry.imageId, candidateRevision: entry.candidateRevision, deleteOriginal: inputs.deleteOriginal, sourceAction, saveToken });
            return finishBrowserSaveEntry(committed, entry, save, sourceAction, noEffect);
          } catch (error) {
            if (isDefinitiveCommitRejection(error) || error.saveState === "pending") await cancelBrowserSave(entry, saveToken);
            throw error;
          }
        } else {
          throw codedError("source_action_unavailable");
        }
      };
      const finishBrowserSaveEntry = (committed, entry, save, sourceAction, noEffect = false) => {
        // Saving is output-only: no candidate, manual, review, hidden, or
        // list state may be reset as a side effect.
        if (committed.stale) save.stale += 1;
        if (sourceAction === "overwrite" && state.currentId === entry.imageId) save.reloadCurrent = true;
        if (sourceAction !== "keep") save.needsCatalogReconcile = true;
        if (inputs.removeSaved && !committed.stale && (inputs.mode === "copy" || !noEffect)) save.savedImageIds.add(entry.imageId);
        save.completed += 1;
        showBrowserSaveProgress(save, entry);
      };
      let nextEntry = 0;
      const parallelism = Math.min(save.entries.length, inputs.parallelism);
      const settled = await Promise.allSettled(Array.from({ length: parallelism }, async () => {
        while (true) {
          // Cancellation is observed only before an entry starts. Once an output or source has
          // changed, commit that entry so browser files and catalog state remain consistent.
          if (!await waitForBrowserSave(save)) return;
          const entry = save.entries[nextEntry++];
          if (!entry) return;
          try { await saveEntry(entry); }
          catch (error) {
            error.imageId = entry.imageId;
            save.failed = true; throw error;
          }
        }
      }));
      const failed = settled.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    }, inputs.batchOverwrite ? "exclusive" : "shared");
    const cancelled = save.cancelled;
    setApplyResult(cancelled
      ? t("apply.cancelled", { completed: save.completed })
      : (save.sourceDeleteFailures.length
        ? t(save.sourceDeleteNotAvailable ? "sourceDelete.batchNotAvailable" : "sourceDelete.batchPending", { complete: t("apply.complete", { completed: save.completed }), names: save.sourceDeleteFailures.join("、") })
        : (save.stale ? t("apply.completeWithStale", { completed: save.completed, stale: save.stale }) : t("apply.complete", { completed: save.completed }))));
  } finally {
    inputs.drafts.clear();
    inputs.sources.clear();
    try {
      let catalogCurrent = false;
      if (save.needsCatalogReconcile) {
        try {
          // Commits may resolve out of order; apply one authoritative catalogue
          // snapshot only after every started entry has settled.
          const capturedProjectId = state.project?.id || null;
          const capturedCatalogGeneration = state.serverCatalogGeneration;
          const latest = await api("/api/images");
          reconcileCatalogSnapshot(latest, capturedProjectId, capturedCatalogGeneration);
          catalogCurrent = isCurrentCatalogEpoch(save.catalogEpoch);
          if (catalogCurrent) {
            state.images = latest.images; loadReviewedPaths();
            if (inputs.projectId) {
              const previousImageIds = state.applyCatalogSnapshot?.order || [];
              const currentImageIds = new Set(state.images.map((image) => image.id));
              const removed = previousImageIds.filter((imageId) => !currentImageIds.has(imageId));
              if (removed.length && await forgetProjectImageSources(inputs.projectId, removed)) {
                await clearProjectSourceCleanup({ intentIds: removed.map((imageId) => save.cleanupIntents.get(imageId)).filter(Boolean) });
                removed.forEach((imageId) => save.cleanupIntents.delete(imageId));
              }
            }
          }
        } catch (error) {
          showApplyError(error);
        }
      }
      // Render only the final catalog. Refreshing overwritten thumbnails here
      // would race their removal and request images that no longer exist.
      const reloadId = save.reloadCurrent && state.currentId;
      let removalRendered = false;
      if (inputs.removeSaved && save.savedImageIds.size) {
        try {
          removalRendered = await removeSavedCatalogEntries([...save.savedImageIds], save.catalogEpoch, save.removalSelection);
        } catch (error) {
          console.warn("保存後の一覧削除に失敗しました: %s", error?.code || error);
          setApplyResult(`${$("#applyResult").textContent} ${t("apply.removeSavedFailed")}`);
          showUserError(error, $("#applyStartButton"));
        }
      }
      if (catalogCurrent && isCurrentCatalogEpoch(save.catalogEpoch)) {
        if (!removalRendered) reconcileBrowserSaveState();
        if (reloadId && state.currentId === reloadId && state.images.some((image) => image.id === reloadId)) {
          await selectImage(reloadId, true, { saveCurrentDraft: false });
        }
      }
    } finally {
      if (save.numberedProgress && save.numberedProgress.phase !== "complete") {
        save.numberedProgress = null;
        showBrowserSaveProgress(save);
      }
      state.saving = false;
      state.applyRunning = false;
      state.applyCatalogSnapshot = null;
      state.browserSave = null;
      state.job = { kind: "idle", state: "idle" };
      $("#applyPauseButton").hidden = true;
      $("#applyPauseButton").disabled = false;
      $("#applyCancelButton").hidden = true;
      $("#applyCloseButton").hidden = false;
      refreshApplyTargets(); renderCandidates(); updateActionButtons();
      if (save.sourceRestored) await syncCatalogOnReturn();
    }
  }
}

async function commitBrowserSaveWithRetry(payload, overwrite) {
  updatePendingSaveAction(payload.saveToken, payload.sourceAction || "keep");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 150));
    try {
      const committed = await api("/api/save/commit", { method: "POST", body: JSON.stringify(payload) });
      if (committed?.sourceAction) updatePendingSaveAction(payload.saveToken, committed.sourceAction);
      await acknowledgePendingBrowserSave(payload.saveToken, overwrite);
      return committed;
    } catch (error) {
      if (error.saveState === "committed") throw error;
      // A database write may have completed after the server started returning
      // an error. Retry the identical token once, then ask the server which
      // state won; 400-class validation errors remain definitive.
      const retryable = !error?.status || [408, 429, 500, 502, 503, 504].includes(error.status);
      if (!retryable || attempt) {
        if (!retryable) throw error;
        const status = await api("/api/save/status", { method: "POST", body: JSON.stringify(payload) }).catch(() => ({ state: "unknown" }));
        if (status.state === "committed") {
          await acknowledgePendingBrowserSave(payload.saveToken, overwrite); return status;
        }
        error.saveState = status.state || "unknown";
        throw error;
      }
    }
  }
}

async function cancelBrowserSave(entry, saveToken, liveOverwrite) {
  const result = await api("/api/save/cancel", { method: "POST", body: JSON.stringify({
    imageId: entry.imageId, candidateRevision: entry.candidateRevision, saveToken,
  }) }).catch(() => null);
  if (result?.state === "committed") return acknowledgePendingBrowserSave(saveToken, liveOverwrite);
  if (result && ["cancelled", "unknown", "cleanup_pending"].includes(result.state)) {
    const overwrite = liveOverwrite ?? await pendingBrowserOverwrite(saveToken);
    if (overwrite) await restorePendingBrowserOverwrite(saveToken, overwrite);
    if (result.state !== "cleanup_pending") { forgetPendingSave(saveToken); return true; }
  }
  return false;
}

window.addEventListener("online", () => { void reconcilePendingBrowserSaves(); });

function isDefinitiveCommitRejection(error) { return Number.isInteger(error?.status) && error.status >= 400 && error.status < 500; }

async function startApplyFromDialog(event) {
  event.preventDefault();
  if (state.saveStarting || state.saving || isBusy() || state.importing || catalogStagingEditsActive()) return;
  refreshApplyTargets();
  const filters = applyImageFilters();
  const capturedImageIds = [...state.applyTargetIds];
  if (!capturedImageIds.length) return;
  let numbering;
  try { numbering = applyNumberingSettings(capturedImageIds.length); }
  catch (error) { showApplyError(error); return; }
  let prepared = null; let filenames = null;
  const mode = selectedSaveMode();
  const copy = mode === "copy";
  let sourcePreparation = null;
  const folders = !copy && numbering && numberingNativeFolders(capturedImageIds, numbering.perDirectory);
  const groupParents = Boolean(folders);
  const beginPreparation = () => { sourcePreparation = beginSaveSourcePreparation(capturedImageIds, mode, copy && $("#deleteOriginal").checked, selectedApplyOutputFormat(), filenames, groupParents); };
  if (!copy && (!numbering || groupParents)) beginPreparation();
  const removeSaved = $("#applyRemoveSaved").checked;
  const outputDirectory = $("#applyOutputDirectoryStatus");
  const outputPathChanged = copy && outputDirectory.value.trim() !== configuredOutputDirectory();
  const suffix = $("#applySuffix").value;
  const format = selectedApplyOutputFormat();
  state.saveStarting = true;
  syncApplyMode();
  try {
    if (outputPathChanged && !await commitOutputDirectory(outputDirectory, { duringSaveStart: true })) return;
    if (copy && !currentOutputDirectoryStatus()) await refreshOutputDirectoryStatus();
    if (outputPathChanged && currentOutputDirectoryStatus() === "ready" && $("#deleteOriginal").checked
      && capturedImageIds.some((imageId) => sourceAccessFor(imageId)?.fileHandle)) {
      setApplyResult(t("apply.outputDirectoryReadyRetry")); return;
    }
    if (numbering) {
      if (copy && !await ensureDirectoryStructurePreference($("#applyPreserveDirectoryStructure"))) return;
      const probes = [];
      try {
        if (groupParents && sourcePreparation.size) await prepareNumberingDirectories(sourcePreparation, numbering, folders, probes);
        prepared = await api("/api/save/prepare", { method: "POST", body: JSON.stringify({ imageIds: capturedImageIds, divisor: Number($("#applyDivisor").value), suffix, deleteOriginal: false, copyToDefault: copy, format, keepMetadata: $("#applyKeepMetadata").checked, numbering, collectConflicts: true }) });
      } finally {
        await Promise.all(probes.map(({ parent, name }) => parent.removeEntry(name)));
      }
      if (copy) assertNoSaveConflicts(prepared.conflicts || []);
      filenames = new Map(prepared.entries.map((entry) => [entry.imageId, entry.outputFilename]));
      if (!copy && !sourcePreparation) beginPreparation();
    }
    if (copy && !await prepareCopyOutputDirectory(beginPreparation)) return;
    await persistApplyImageFilters(filters);
    const processableIds = new Set(processableImages().map((image) => image.id));
    const imageIds = capturedImageIds.filter((imageId) => processableIds.has(imageId));
    if (imageIds.length !== state.applyTargetIds.length) {
      state.applyTargetIds = imageIds;
      $("#applyTargetCount").textContent = t("apply.target", { count: imageIds.length });
      syncApplyMode();
    }
    if (!imageIds.length || state.saving || state.importing || catalogStagingEditsActive()) return;
    if (copy && !state.settings?.saving?.default_output_directory) { syncApplyMode(); return; }
    if (!copy && !await confirmAction(t("confirm.overwriteSource.title"), t("confirm.overwriteSource.message"), "overwriteSource")) return;
    if (copy && $("#deleteOriginal").checked && !await confirmAction(t("confirm.deleteSourceAfterCopy.title"), t("confirm.deleteSourceAfterCopy.message"), "deleteSourceAfterCopy")) return;
    state.saving = true;
    state.applyRunning = true;
    state.applyCatalogSnapshot = { order: state.images.map((image) => image.id), recordsById: new Map(state.images.map((image) => [image.id, image])) };
    updateActionButtons();
    await ensureSaveSources(imageIds, mode, copy && $("#deleteOriginal").checked, format, sourcePreparation, filenames);
    if (copy && !numbering && !await ensureDirectoryStructurePreference($("#applyPreserveDirectoryStructure"))) return;
    if (state.candidateUpdateChains.size) await waitForCandidateMutations();
    if (state.importing) return;
    prepared ||= await api("/api/save/prepare", { method: "POST", body: JSON.stringify({ imageIds, divisor: Number($("#applyDivisor").value), suffix, deleteOriginal: false, copyToDefault: copy, format: selectedApplyOutputFormat(), keepMetadata: $("#applyKeepMetadata").checked, collectConflicts: true }) });
    await Promise.all(imageIds.map((imageId) => flushWorkspaceDraft(imageId)));
    state.saveStarting = false;
    await runBrowserSave(imageIds, suffix, copy && $("#deleteOriginal").checked, mode, removeSaved, prepared);
  } catch (error) {
    if (!isCancelledSaveSourceAccess(error)) showApplyError(error);
    if (!state.saveStarting) {
      state.saving = false;
      state.applyRunning = false;
      state.applyCatalogSnapshot = null;
      state.browserSave = null;
      $("#applyPauseButton").hidden = true;
      $("#applyCancelButton").hidden = true;
      $("#applyCloseButton").hidden = false;
      renderCandidates(); updateActionButtons();
    }
  } finally {
    if (state.saveStarting) finishSaveStart();
  }
}

function finishSaveStart() {
  state.saveStarting = false;
  state.saving = false;
  state.applyRunning = false;
  state.applyCatalogSnapshot = null;
  syncApplyMode(); renderCandidates(); updateActionButtons();
}

async function controlApply(action) {
  if (state.browserSave) {
    if (state.browserSave.numberedProgress && state.browserSave.numberedProgress.phase !== "preparing") return;
    if (action === "cancel") state.browserSave.cancelled = true;
    if (action === "pause") state.browserSave.paused = true;
    if (action === "resume") state.browserSave.paused = false;
    showBrowserSaveProgress(state.browserSave, state.browserSave.entries[state.browserSave.completed]);
    return;
  }
  try { await api(`/api/job/${action}`, { method: "POST", body: JSON.stringify({}) }); }
  catch (error) { showApplyError(error, $("#applyCancelButton")); }
}

function showRunningApply(job) {
  state.applyRunning = true;
  $("#applySettings").disabled = true;
  $("#applyProgressPanel").hidden = false;
  $("#applyStartButton").hidden = true;
  $("#applyCloseButton").hidden = true;
  $("#applyPauseButton").hidden = false;
  $("#applyCancelButton").hidden = false;
  const dialog = $("#applyDialog");
  showModalFromInvoker(dialog);
}

async function finishApplyJob(job) {
  if (state.applyFinishing) return;
  state.applyFinishing = true;
  let reconciled = false;
  let generation = ++state.imageGeneration;
  const catalogEpoch = state.catalogEpoch;
  try {
    const keepCurrent = state.currentId;
    const requestedImageIds = Array.isArray(job.imageIds) ? job.imageIds : state.applyTargetIds;
    const completedImageIds = Array.isArray(job.completedImageIds)
      ? job.completedImageIds
      : [];
    const reloadCurrent = Boolean(keepCurrent && completedImageIds.includes(keepCurrent));
    const capturedProjectId = state.project?.id || null;
    const capturedCatalogGeneration = state.serverCatalogGeneration;
    const data = await api("/api/images");
    reconcileCatalogSnapshot(data, capturedProjectId, capturedCatalogGeneration);
    if (!isCurrentGeneration(generation) || !isCurrentCatalogEpoch(catalogEpoch)) return;
    state.images = data.images;
    for (const imageId of completedImageIds) state.maskStatus.delete(imageId);
    loadReviewedPaths();
    pruneSourceAccess();
    state.applyTargetIds = requestedImageIds;
    const reloadedCurrent = reloadCurrent && state.images.some((image) => image.id === keepCurrent);
    if (reloadedCurrent) {
      await selectImage(keepCurrent, true, { saveCurrentDraft: false });
    } else if (keepCurrent && state.images.some((image) => image.id === keepCurrent)) {
      refreshMaskStatus();
      renderCandidates();
      render();
    }
    else clearCurrentImageSelection();
    renderCatalogViews();
    state.saving = false;
    state.applyRunning = false;
    $("#applyPauseButton").hidden = true;
    $("#applyPauseButton").disabled = false;
    $("#applyCancelButton").hidden = true;
    $("#applyCloseButton").hidden = false;
    if (job.state === "complete") setApplyResult(t("apply.complete", { completed: job.completed }));
    else if (job.state === "cancelled") setApplyResult(t("apply.cancelled", { completed: job.completed }));
    else showApplyError({ code: job.errorCode || "internal_error" });
    refreshApplyTargets(); renderCandidates(); updateActionButtons();
    reconciled = true;
  } finally {
    if (reconciled && job.startedAt != null) state.handledApplyStartedAt = job.startedAt;
    if (reconciled) state.applyCatalogSnapshot = null;
    state.applyFinishing = false;
  }
}

function isTerminalDetection(job, previous) {
  if (job.kind !== "detect" || !["complete", "cancelled", "error"].includes(job.state) || job.startedAt == null || state.handledDetectionStartedAt === job.startedAt) return false;
  const observedRunning = previous?.kind === "detect" && previous?.startedAt === job.startedAt && ["running", "pausing", "paused"].includes(previous.state);
  const reconciliationPending = state.processing?.kind === "detect" && state.processing?.startedAt === job.startedAt;
  return observedRunning || Number(job.startedAt) >= state.pageLoadedAt || reconciliationPending;
}

async function finishDetectionJob(job) {
  const invoker = modalInvokers.get($("#processingDialog"));
  if (state.processing?.kind === "detect") showProcessing({ ...job, phase: "refreshing_images" });
  const generation = ++state.imageGeneration;
  const catalogEpoch = state.catalogEpoch;
  const keepCurrent = state.currentId;
  const requestedIds = Array.isArray(job.imageIds) && job.imageIds.length ? job.imageIds : state.detectionTargetIds;
  const targetIds = Array.isArray(job.completedImageIds) && job.completedImageIds.length
    ? job.completedImageIds
    : (job.state === "complete" ? requestedIds : []);
  const capturedProjectId = state.project?.id || null;
  const capturedCatalogGeneration = state.serverCatalogGeneration;
  const data = await api("/api/images");
  reconcileCatalogSnapshot(data, capturedProjectId, capturedCatalogGeneration);
  if (!isCurrentGeneration(generation) || !isCurrentCatalogEpoch(catalogEpoch)) return;
  state.images = data.images;
  loadReviewedPaths();
  pruneSourceAccess();
  // Auto-detection replaces candidate IDs and mask bitmaps. Never allow a
  // cached bundle (including the currently pinned one) to survive that
  // revision boundary.
  for (const imageId of targetIds) {
    state.maskStatus.delete(imageId);
    releaseCandidateBundles(imageId);
  }
  state.handledDetectionStartedAt = job.startedAt;
  state.detectionTargetIds = [];
  state.detectCancelRequested = false;
  try {
    if (keepCurrent && state.images.some((image) => image.id === keepCurrent)) {
      await selectImage(keepCurrent, true, { saveCurrentDraft: false });
    }
    renderCatalogViews();
  } finally {
    closeProcessing();
  }
  return invoker;
}

async function pollJob() {
  if (state.browserSave) { scheduleJobPoll(); return; }
  if (state.pollInFlight) return state.pollInFlight;
  state.pollInFlight = (async () => {
  try {
    const job = await api("/api/job"); const previous = state.job; state.job = job; state.pollFailures = 0; updateProgress(job);
    const terminalApply = isTerminalApply(job);
    if (terminalApply) {
      await finishApplyJob(job);
      if (job.state === "complete") setStatusKey("status.applyDone");
      else if (job.state === "cancelled") setStatusKey("status.applyCancelled");
      else showUserError({ code: job.errorCode || "internal_error" });
    } else if (job.kind === "apply" && ["running", "pausing", "paused"].includes(job.state)) {
      if (!state.applyRunning) showRunningApply(job);
      $("#applyProgress").max = Math.max(1, Number(job.total) || 1);
      $("#applyProgress").value = Math.min(Number(job.total) || 1, Number(job.completed) || 0);
      $("#applyCurrentName").textContent = job.current || "";
      $("#applyProgressText").textContent = t("apply.progress", { completed: job.completed, total: job.total });
      $("#applyPauseButton").textContent = t(job.state === "paused" ? "apply.resume" : "apply.pause");
      $("#applyPauseButton").disabled = job.state === "pausing";
      if (job.state === "running") setStatusKey("status.applyProgress", { completed: job.completed, total: job.total, current: job.current }, "running");
    } else if (isTerminalDetection(job, previous)) {
    const invoker = await finishDetectionJob(job);
      if (job.state === "error") showUserError({ code: job.errorCode || "internal_error" }, invoker);
      else if (job.state === "cancelled") setStatusKey("status.detectCancelled", { completed: job.completed });
      else setStatusKey("status.detectDone");
    }
  } catch (error) {
    state.pollFailures += 1;
    if (state.pollFailures >= 3) setStatusKey("error.connectionLost", {}, "error");
  }
  })();
  try { return await state.pollInFlight; }
  finally { state.pollInFlight = null; scheduleJobPoll(); }
}
function scheduleJobPoll(immediate = false) {
  clearTimeout(state.jobPollTimer);
  const active = ["running", "pausing", "paused"].includes(state.job?.state);
  const delay = immediate ? 0 : document.visibilityState === "hidden" ? 10000 : state.pollFailures ? Math.min(15000, 2500 * (2 ** Math.min(state.pollFailures, 3))) : active ? 600 : 2500;
  state.jobPollTimer = setTimeout(() => { void pollJob(); }, delay);
}
