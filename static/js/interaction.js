function setTool(tool) {
  if (isBusy() || state.importing || (catalogStagingEditsActive() && ["boundary", "polygon", "boundary_brush"].includes(tool))) return;
  if (state.areaFill) cancelAreaFill();
  const previousTool = state.tool;
  const toggleTolerance = fillToleranceToggleRequest === tool;
  fillToleranceToggleRequest = null;
  const focusedInBoundaryMenu = closeBoundaryModeMenu();
  const boundaryTools = new Set(["boundary", "polygon", "boundary_brush"]);
  if (!boundaryTools.has(tool)) clearBoundaryInteraction();
  else if (state.tool !== tool) clearBoundaryConstruction();
  state.tool = tool;
  for (const [id, name] of [["#mosaicAreaBucketTool", "area_bucket"], ["#mosaicEncloseTool", "area_enclose"], ["#excludeAreaBucketTool", "exclude_area_bucket"], ["#excludeEncloseTool", "exclude_area_enclose"], ["#brushTool", "brush"], ["#bucketTool", "bucket"], ["#eraserTool", "eraser"], ["#excludeBucketTool", "exclude_bucket"], ["#excludeEraserTool", "exclude_eraser"], ["#rectangleTool", "boundary"], ["#polygonTool", "polygon"], ["#boundaryBrushTool", "boundary_brush"]]) {
    const active = tool === name; $(id).classList.toggle("active", active); $(id).setAttribute("aria-pressed", String(active));
  }
  $("#boundaryTool").classList.toggle("active", boundaryTools.has(tool));
  $("#boundaryTool").setAttribute("aria-pressed", String(boundaryTools.has(tool)));
  const toleranceAnchor = tool === "bucket" ? $("#bucketToolAnchor") : (tool === "exclude_bucket" ? $("#excludeBucketToolAnchor") : null);
  if (toleranceAnchor && previousTool === tool && (toggleTolerance || (fillToleranceSession?.anchor === toleranceAnchor && $("#bucketToleranceControl").matches?.(":popover-open")))) closeFillToleranceControl({ focus: true });
  else if (toleranceAnchor) openFillToleranceControl(toleranceAnchor);
  else closeFillToleranceControl();
  const toleranceOpen = $("#bucketToleranceControl").matches?.(":popover-open") === true;
  $("#bucketTool").setAttribute("aria-expanded", String(toleranceOpen && tool === "bucket"));
  $("#excludeBucketTool").setAttribute("aria-expanded", String(toleranceOpen && tool === "exclude_bucket"));
  syncAreaFillOptions();
  canvas.style.cursor = "default";
  updateBoundaryActions(); render(); updateBrushCursor();
  if (focusedInBoundaryMenu) focusCanvas();
}

let fillToleranceSession = null;
let fillToleranceToggleRequest = null;

function rememberFillToleranceTrigger(tool) {
  const anchor = tool === "bucket" ? $("#bucketToolAnchor") : $("#excludeBucketToolAnchor");
  fillToleranceToggleRequest = state.tool === tool && fillToleranceSession?.anchor === anchor && $("#bucketToleranceControl").matches?.(":popover-open") ? tool : null;
}

function positionFillToleranceControl(anchor) {
  const panel = $("#bucketToleranceControl");
  const anchorRect = anchor.getBoundingClientRect(); const panelRect = panel.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - panelRect.width - 8, anchorRect.left));
  const below = anchorRect.bottom + 5;
  const top = below + panelRect.height <= window.innerHeight - 8 ? below : Math.max(8, anchorRect.top - panelRect.height - 5);
  panel.style.left = `${left}px`; panel.style.top = `${top}px`;
}

function openFillToleranceControl(anchor) {
  const panel = $("#bucketToleranceControl");
  if (panel.matches?.(":popover-open") && fillToleranceSession?.anchor === anchor) return;
  if (fillToleranceSession) closeFillToleranceControl();
  fillToleranceSession = { anchor };
  panel.showPopover(); positionFillToleranceControl(anchor);
}

function closeFillToleranceControl({ focus = false } = {}) {
  const session = fillToleranceSession;
  if (!session) return;
  fillToleranceSession = null;
  const panel = $("#bucketToleranceControl");
  if (panel.matches?.(":popover-open")) panel.hidePopover();
  $("#bucketTool").setAttribute("aria-expanded", "false");
  $("#excludeBucketTool").setAttribute("aria-expanded", "false");
  if (focus && session.anchor?.isConnected) session.anchor.querySelector("button")?.focus();
}

function setBoundaryModeMenuOpen(open) {
  const menu = $("#boundaryModeMenu");
  menu.hidden = !open;
  $("#boundaryTool").setAttribute("aria-expanded", String(open));
}

function closeBoundaryModeMenu({ restoreFocus = false } = {}) {
  const menu = $("#boundaryModeMenu");
  const focusedInMenu = menu.contains?.(document.activeElement);
  setBoundaryModeMenuOpen(false);
  if (focusedInMenu && restoreFocus) focusElement($("#boundaryTool"));
  return Boolean(focusedInMenu);
}
function updateBrushSize(value) {
  if (isBusy() || state.importing) return;
  const input = $("#brushSize"); input.value = Math.min(300, Math.max(1, Math.round(Number(value)) || 1));
  $("#brushSizeValue").textContent = t("editor.pixels", { value: input.value }); render(); updateBrushCursor();
}
function updateBlockSizeDisplay() {
  const currentBlockSize = calculatedBlockSize(currentRecord(), mosaicDivisor());
  const applyBlockSize = calculatedBlockSize(currentRecord(), normaliseDivisor($("#applyDivisor").value));
  $("#blockSizeValue").textContent = currentBlockSize ? t("editor.calculatedPixels", { value: currentBlockSize }) : "";
  $("#applyBlockSize").textContent = applyBlockSize ? t("editor.calculatedPixels", { value: applyBlockSize }) : "";
}

let pendingConfirmationFinish = null;
function confirmAction(title, message, key = null, onConfirm = null, options = null) {
  const newConfirmation = new Set(["candidateDelete", "candidateRoleDelete", "overwriteSource", "deleteSourceAfterCopy"]);
  const dialog = $("#confirmDialog");
  if (dialog.open) return Promise.resolve(false);
  pendingConfirmationFinish?.();
  const accept = () => { try { onConfirm?.(); } catch { /* The caller turns a failed preflight into a normal per-image failure. */ } };
  if (key && (newConfirmation.has(key) ? state.settings?.confirmations?.[key] !== true : state.settings?.confirmations?.[key] === false)) {
    accept(); return Promise.resolve(true);
  }
  $("#confirmTitle").textContent = title;
  $("#confirmMessage").textContent = message;
  const acceptButton = $("#confirmAccept");
  const neverShow = $("#confirmNeverShow").parentElement;
  acceptButton.textContent = options?.acceptLabel || t("dialog.confirm");
  acceptButton.classList.toggle("danger", !options?.neutral);
  if (neverShow) neverShow.hidden = Boolean(options?.hideNeverShow);
  return new Promise((resolve) => {
    const finish = () => {
      if (dialog.open || pendingConfirmationFinish !== finish) return;
      pendingConfirmationFinish = null;
      $("#confirmAccept").removeEventListener("click", accept);
      dialog.removeEventListener("close", finish);
      const wasAccepted = dialog.returnValue === "confirm";
      if (wasAccepted && options?.onNeverShow && $("#confirmNeverShow").checked) {
        options.onNeverShow();
      } else if (wasAccepted && key && $("#confirmNeverShow").checked && state.settings) {
        state.settings.confirmations = { ...state.settings.confirmations, [key]: false };
        void api("/api/settings?status=0", { method: "POST", body: JSON.stringify(state.settings) }).then((data) => {
          state.settings = data.settings;
        }).catch(() => {});
      }
      $("#confirmNeverShow").checked = false; resolve(wasAccepted);
      acceptButton.textContent = t("dialog.confirm");
      acceptButton.classList.add("danger");
      if (neverShow) neverShow.hidden = false;
    };
    pendingConfirmationFinish = finish;
    $("#confirmAccept").addEventListener("click", accept, { once: true });
    dialog.addEventListener("close", finish);
    showModalFromInvoker(dialog);
    if (state.saveStarting || key === "exitApp") {
      for (const control of dialog.querySelectorAll("button, input, select, textarea")) {
        if (control.dataset.disabledByLock !== "true") continue;
        control.disabled = false;
        delete control.dataset.disabledByLock;
      }
    }
  });
}
function bindDesktopExit() {
  const webview = window.chrome?.webview;
  if (!webview?.postMessage) return;
  let pending = false;
  webview.addEventListener("message", async ({ data }) => {
    if (data?.type !== "mozarie-exit-request" || pending) return;
    pending = true;
    let approved = false;
    try {
      let neverShow = false;
      if (!await confirmAction(t("confirm.exitApp.title"), t("confirm.exitApp.message"), "exitApp", null, {
        acceptLabel: t("confirm.exitApp.accept"), neutral: true, onNeverShow: () => { neverShow = true; },
      })) return;
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
      if (neverShow) {
        const settings = { confirmations: { exitApp: false } };
        const saved = await api("/api/settings?status=0", { method: "POST", body: JSON.stringify(settings) });
        state.settings = saved.settings;
      }
      approved = true;
    } catch (error) {
      showUserError(error);
    } finally {
      pending = false;
      webview.postMessage({ type: "mozarie-exit-result", id: data.id, approved });
    }
  });
  webview.postMessage({ type: "mozarie-exit-ready" });
}

function confirmationRequired(key) {
  const newConfirmation = new Set(["candidateDelete", "candidateRoleDelete", "overwriteSource", "deleteSourceAfterCopy"]);
  return newConfirmation.has(key) ? state.settings?.confirmations?.[key] === true : state.settings?.confirmations?.[key] !== false;
}

function resetCurrentDraft() {
  if (!state.currentImage) return;
  addCtx.clearRect(0, 0, addCanvas.width, addCanvas.height);
  exclusionCtx.clearRect(0, 0, exclusionCanvas.width, exclusionCanvas.height);
  exclusionEraseCtx.clearRect(0, 0, exclusionEraseCanvas.width, exclusionEraseCanvas.height);
  state.manualMaskPresent = false; state.manualExclusionPresent = false; state.manualExclusionErasePresent = false; state.manualEnabled = true; state.manualExclusionEnabled = true; state.manualExclusionEraseEnabled = true;
  state.maskDirty = true; flushMaskComposition();
  resetHistoryToCurrentManualMask(); refreshMaskStatus(true); render();
}

async function clearMasks(imageIds, titleKey, messageKey, expectedImageId = null, expectedGeneration = null) {
  const ids = new Set(processableImages().map((image) => image.id));
  imageIds = [...new Set(imageIds)].filter((imageId) => ids.has(imageId));
  if (!imageIds.length || isBusy() || state.importing || catalogStagingEditsActive() || currentImageActionPending()) return;
  if (!await confirmAction(t(titleKey, { count: imageIds.length }), t(messageKey, { count: imageIds.length }), "clearMasks")) return;
  if (expectedImageId && (state.currentId !== expectedImageId || !isCurrentGeneration(expectedGeneration) || currentImageActionPending())) return;
  state.masksClearing = true;
  let catalogEpoch = null;
  updateActionButtons();
  try {
    await flushAllImageMutations();
    await Promise.all([...new Set(imageIds)].map(flushWorkspaceDraft));
    if (expectedImageId && (state.currentId !== expectedImageId || !isCurrentGeneration(expectedGeneration) || currentImageActionPending())) return;
    catalogEpoch = beginCatalogEpoch();
    await api("/api/masks/clear", { method: "POST", body: JSON.stringify({ imageIds }) });
    if (!isCurrentCatalogEpoch(catalogEpoch)) return;
    const capturedProjectId = state.project?.id || null; const capturedCatalogGeneration = state.serverCatalogGeneration;
    const refreshed = await api("/api/images");
    const replaced = reconcileCatalogSnapshot(refreshed, capturedProjectId, capturedCatalogGeneration);
    if (!isCurrentCatalogEpoch(catalogEpoch)) return;
    if (!replaced) await refreshWorkspaceImages(refreshed, imageIds, { clearWorkspace: true });
    clearStatus();
  } catch (error) { if (catalogEpoch === null || isCurrentCatalogEpoch(catalogEpoch)) showUserError(error); }
  finally { state.masksClearing = false; renderCandidates(); updateActionButtons(); }
}

async function clearCatalog() {
  if (!state.images.length || isBusy() || state.importing || catalogStagingEditsActive()) return;
  if (!await confirmAction(t("confirm.clearCatalog.title"), t("confirm.clearCatalog.message"), "clearCatalog")) return;
  state.catalogMutation = true;
  const catalogEpoch = beginCatalogEpoch();
  ++state.imageGeneration;
  updateActionButtons();
  try {
    await flushAllImageMutations();
    await flushAllWorkspaceMutations();
    await catalogApi("/api/catalog/clear", {}, { method: "POST" });
    if (!isCurrentCatalogEpoch(catalogEpoch)) return;
    clearStoredCatalogState();
    resetCatalog([], "");
    state.project = null;
    state.projectReadOnly = false;
    state.missingNativeSources = [];
    renderProjectCurrent();
    clearStatus();
  } catch (error) { if (isCurrentCatalogEpoch(catalogEpoch)) showUserError(error); }
  finally { state.catalogMutation = false; updateActionButtons(); }
}

function closeCatalogContextMenu({ restoreFocus = true } = {}) {
  const menu = $("#catalogContextMenu");
  if (menu.matches?.(":popover-open")) menu.hidePopover();
  state.contextMenuImageId = null;
  state.contextMenuScroll = null;
  const origin = state.contextMenuOrigin;
  state.contextMenuOrigin = null;
  if (restoreFocus) focusElement(origin);
}

function positionCatalogContextMenu(menu, clientX, clientY) {
  const padding = 8;
  const viewportWidth = document.documentElement?.clientWidth || window.innerWidth;
  const viewportHeight = document.documentElement?.clientHeight || window.innerHeight;
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(Math.max(padding, clientX), Math.max(padding, viewportWidth - width - padding))}px`;
  menu.style.top = `${Math.min(Math.max(padding, clientY), Math.max(padding, viewportHeight - height - padding))}px`;
}

function openCatalogContextMenu(event, imageId) {
  if (isBusy() || state.importing) return;
  const image = state.images.find((item) => item.id === imageId);
  if (!image) return;
  event.preventDefault();
  state.contextMenuImageId = imageId;
  const keyboardEvent = event.type === "keydown";
  state.contextMenuOrigin = keyboardEvent ? event.currentTarget || document.activeElement : document.activeElement;
  state.contextMenuScroll = { gallery: $("#gallery").scrollTop, overview: $("#overviewGrid").scrollTop };
  $("#toggleReviewMenuItem").textContent = t(isReviewed(image) ? "context.unreview" : "context.review");
  const rename = $("#renameImageMenuItem"); const renameAvailable = canRenameCatalogImage(image);
  rename.disabled = !renameAvailable;
  rename.textContent = t("context.rename");
  rename.title = renameAvailable ? "" : t("context.renameUnavailableHelp");
  $("#copyImagePathMenuItem").hidden = !image.sourcePath;
  $("#removeImageMenuItem").textContent = t(isHidden(image) ? "editor.show" : "editor.hide");
  $("#removeFromListMenuItem").disabled = !canRemoveImagesFromList([image]);
  const menu = $("#catalogContextMenu");
  const cardRect = (event.currentTarget || state.contextMenuOrigin)?.getBoundingClientRect?.();
  const clientX = !keyboardEvent && Number.isFinite(event.clientX) ? event.clientX : (cardRect ? cardRect.left + Math.min(24, cardRect.width / 2) : 8);
  const clientY = !keyboardEvent && Number.isFinite(event.clientY) ? event.clientY : (cardRect ? cardRect.top + Math.min(24, cardRect.height / 2) : 8);
  menu.style.left = `${clientX}px`;
  menu.style.top = `${clientY}px`;
  menu.showPopover?.();
  positionCatalogContextMenu(menu, clientX, clientY);
  if (keyboardEvent) focusElement($("#toggleReviewMenuItem"));
}

function canRenameCatalogImage(image) {
  if (!image || isBusy() || state.importing || state.projectReadOnly || state.renamePending || currentImageActionPending() || catalogStagingEditsActive()) return false;
  return true;
}

function openRenameImageDialog(imageId = state.contextMenuImageId || state.currentId) {
  const image = state.images.find((entry) => entry.id === imageId); const invoker = state.contextMenuOrigin || document.activeElement;
  closeCatalogContextMenu({ restoreFocus: false });
  if (!canRenameCatalogImage(image)) { showUserError({ code: "source_action_unavailable" }, invoker); return; }
  state.renameImage = { imageId: image.id, invoker };
  const input = $("#renameImageFilename"); input.value = imageDisplayPath(image).split(/[\\/]/).pop() || "";
  $("#renameImageResult").textContent = ""; $("#renameImageResult").classList.remove("error");
  showModalFromInvoker($("#renameImageDialog"), invoker); requestAnimationFrame(() => { input.focus(); input.select(); });
}

async function submitRenameImage(event) {
  event.preventDefault(); const rename = state.renameImage; const image = state.images.find((entry) => entry.id === rename?.imageId);
  const input = $("#renameImageFilename"); const filename = input.value.trim();
  if (!rename || state.renamePending || !canRenameCatalogImage(image)) return;
  state.renamePending = true;
  $("#renameImageFilename").disabled = true; $("#renameImageRestoreOriginal").disabled = true; $("#renameImageCancel").disabled = true; $("#renameImageConfirm").disabled = true;
  updateActionButtons();
  try {
    await flushWorkspaceDraft(image.id);
    const result = await catalogApi("/api/catalog/rename", { imageId: image.id, filename }, { method: "POST" });
    state.images = result.images || state.images; state.serverCatalogGeneration = result.catalogGeneration ?? state.serverCatalogGeneration;
    if (state.currentId === image.id && state.currentImage) $("#currentFileName").textContent = imageDisplayPath(state.images.find((entry) => entry.id === image.id));
    try { renderCatalogViews(); } catch (error) { console.warn("名前変更後の画面更新に失敗しました", error); }
    try { $("#renameImageDialog").close(); } catch (error) { console.warn("名前変更後のダイアログ終了に失敗しました", error); }
  } catch (error) {
    $("#renameImageResult").textContent = t(`errorCode.${userErrorCode(error)}`); $("#renameImageResult").classList.add("error"); showUserError(error, input);
  } finally {
    state.renamePending = false;
    $("#renameImageFilename").disabled = false; $("#renameImageRestoreOriginal").disabled = false; $("#renameImageCancel").disabled = false; $("#renameImageConfirm").disabled = false;
    updateActionButtons();
  }
}

async function copyContextMenuImagePath() {
  const image = state.images.find((item) => item.id === state.contextMenuImageId);
  const origin = state.contextMenuOrigin;
  closeCatalogContextMenu();
  if (!image?.sourcePath) return;
  try {
    await navigator.clipboard.writeText(image.sourcePath);
    setStatusKey("status.pathCopied");
  } catch {
    showUserError({ code: "clipboard_write_failed" }, origin);
  }
}

function clearReviewForRemovedImage(image) {
  state.reviewedImageIds.delete(image.id);
  state.hiddenImageIds.delete(image.id);
}
function deletionSelectionSnapshot(imageIds, visibleImages) {
  const pendingImageId = state.pendingImageId;
  const currentImageId = state.currentId;
  return {
    currentImageId,
    pendingImageId,
    visibleImages,
    anchorImageId: imageIds.has(pendingImageId) ? pendingImageId : currentImageId,
    removesSelection: imageIds.has(currentImageId) || imageIds.has(pendingImageId),
  };
}
function invalidatePendingImage() {
  if (!state.pendingImageId) return;
  ++state.imageGeneration;
  state.pendingImageId = null; state.pendingImageKey = null; state.pendingCandidateKey = null;
  updateActionButtons();
}
async function restoreDeletionSelection(snapshot, imageIds) {
  const availableIds = new Set(state.images.map((image) => image.id));
  const removedIds = new Set([...imageIds].filter((imageId) => !availableIds.has(imageId)));
  // A batch can partially fail.  Only change the editor selection when the
  // image that was actually current (or loading) was removed; deleting a
  // different selected image must leave its canvas in place.
  const removesSelection = removedIds.has(snapshot.currentImageId) || removedIds.has(snapshot.pendingImageId);
  const target = removesSelection
    ? nextVisibleImage(snapshot.visibleImages, snapshot.anchorImageId, { excludedImageIds: removedIds, fallback: true })
    : null;
  const imageId = [target?.id, snapshot.pendingImageId, snapshot.currentImageId].find((id) => availableIds.has(id));
  if (!imageId) clearCurrentImageSelection();
  else if (!(state.currentId === imageId && state.currentImage)) await selectImage(imageId, true, { saveCurrentDraft: false });
}
function browserDeleteEntry(image) {
  const access = sourceAccessFor(image.id);
  return access?.fileHandle && access?.parentHandle ? {
    imageId: image.id, name: access.fileHandle.name || access.name, fileHandle: access.fileHandle, parentHandle: access.parentHandle,
    rootHandle: access.rootHandle, sourceId: image.sourceId, rememberedSourceId: access.rememberedSourceId,
    clientKey: access.clientKey, relativePath: image.relativePath, sourceKind: access.sourceKind,
    sizeBytes: image.sizeBytes, mtimeNs: image.mtimeNs, state: "ready",
  } : null;
}
function beginBrowserDeletePermissionRequests(images) {
  const parents = new Map(); const entries = new Map();
  for (const image of images) {
    if (image.sourceKind !== "filesystem") {
      const entry = browserDeleteEntry(image); entries.set(image.id, entry);
      if (entry) parents.set(entry.parentHandle, null);
    }
  }
  // This runs inside the confirm button's click handler. Do not move the
  // request behind the dialog close event or any await: Chromium drops
  // transient activation there.
  for (const parentHandle of parents.keys()) {
    try { parents.set(parentHandle, Promise.resolve(parentHandle.requestPermission?.({ mode: "readwrite" }))); }
    catch (error) { parents.set(parentHandle, Promise.reject(error)); }
  }
  return async () => {
    const settled = new Map(await Promise.all([...parents.entries()].map(async ([parentHandle, request]) => [parentHandle, await Promise.resolve(request).then(
      (permission) => !permission || permission === "granted", () => false,
    )])));
    return images.filter((image) => image.sourceKind !== "filesystem").flatMap((image) => {
      const entry = entries.get(image.id);
      return entry && settled.get(entry.parentHandle) ? [] : [{ imageId: image.id, reason: entry ? "source_permission_denied" : "source_action_unavailable" }];
    });
  };
}
async function checkedBrowserDeleteFile(entry, image, requestPermission = false) {
  const handle = entry.parentHandle || entry.fileHandle;
  const options = { mode: "readwrite" };
  let permission = await handle.queryPermission?.(options);
  if (permission && permission !== "granted" && requestPermission && handle.requestPermission) {
    // Recovered IDB handles survive a restart but their write grant may not.
    // When resume runs from a user action the browser can ask again; otherwise
    // retain the durable operation for that explicit retry.
    permission = await handle.requestPermission(options);
  }
  if (permission && permission !== "granted") throw codedError("source_permission_denied");
  const resolved = entry.parentHandle ? await entry.parentHandle.getFileHandle(entry.name) : entry.fileHandle;
  if (!entry.parentHandle && !resolved.remove) throw codedError("source_action_unavailable");
  if (entry.fileHandle && resolved.isSameEntry && !await resolved.isSameEntry(entry.fileHandle)) throw codedError("stale_asset");
  const file = await resolved.getFile();
  if (file.size !== image.sizeBytes || Math.round(file.lastModified) * 1_000_000 !== image.mtimeNs) throw codedError("stale_asset");
  return resolved;
}
async function browserDeleteHandle(entry, image, requestPermission = false) {
  const file = await checkedBrowserDeleteFile(entry, image, requestPermission);
  if (entry.parentHandle) await entry.parentHandle.removeEntry(entry.name);
  else await file.remove();
}
async function preflightBrowserSourceDelete(images, permissionFailures = []) {
  const ready = []; const failed = [];
  const blocked = new Map(permissionFailures.map((failure) => [failure.imageId, failure]));
  for (const image of images) {
    if (image.sourceKind === "filesystem") { ready.push(image); continue; }
    try {
      if (blocked.has(image.id)) throw codedError(blocked.get(image.id).reason);
      if (!sourceCanDelete(image)) throw codedError("source_action_unavailable");
      const entry = browserDeleteEntry(image); if (!entry) throw codedError("source_action_unavailable");
      await checkedBrowserDeleteFile(entry, image);
      ready.push(image);
    } catch (error) { failed.push({ imageId: image.id, reason: error?.code || "source_delete_failed" }); }
  }
  return { ready, failed };
}

async function deleteBrowserSources(images, entries, onChanged = null, requestPermission = false) {
  const deleted = []; const failed = [];
  for (const image of images) {
    if (image.sourceKind === "filesystem") continue;
    try {
      const entry = entries.find((candidate) => candidate.imageId === image.id);
      if (!entry) throw codedError("source_action_unavailable");
      entry.state = "deleting"; await onChanged?.();
      await browserDeleteHandle(entry, image, requestPermission); entry.state = "deleted"; deleted.push(image.id);
      await onChanged?.();
    }
    catch (error) { failed.push({ imageId: image.id, reason: error?.code || "source_delete_failed" }); }
  }
  return { deleted, failed };
}

async function commitSourceDeleteWithRetry(payload) {
  try { return await catalogApi("/api/catalog/delete-source", payload, { method: "POST" }); }
  catch (error) {
    if (error?.code !== "connection_lost") throw error;
    // The source may already be gone while only the response was lost.  The
    // server keeps this token's receipt, so repeating it is safe.
    return catalogApi("/api/catalog/delete-source", payload, { method: "POST" });
  }
}
async function claimSourceDelete(deleteToken) {
  return catalogApi("/api/catalog/delete-source/claim", { deleteToken }, { method: "POST" });
}
async function releaseSourceDeleteClaim(deleteToken) {
  return catalogApi("/api/catalog/delete-source/release", { deleteToken }, { method: "POST" });
}

async function acknowledgeSourceDelete(deleteToken) {
  await api("/api/catalog/delete-source/ack", { method: "POST", body: JSON.stringify({ deleteToken }), resyncOnStale: false });
  await forgetPendingSourceDelete(deleteToken);
}

async function recoverPendingBrowserDeletes(pending) {
  const entries = Array.isArray(pending.browserEntries) ? pending.browserEntries : [];
  if (!entries.length) return { deleted: pending.browserDeletedImageIds || [], unresolved: false };
  let unresolved = false;
  for (const entry of entries.filter((candidate) => candidate.state === "deleting" || candidate.state === "unknown")) {
    try {
      await entry.parentHandle.getFileHandle(entry.name);
      entry.state = "ready";
    } catch (error) {
      if (error?.name === "NotFoundError") entry.state = "deleted";
      else { entry.state = "unknown"; unresolved = true; }
    }
  }
  pending.browserDeletedImageIds = entries.filter((entry) => entry.state === "deleted").map((entry) => entry.imageId);
  await rememberPendingSourceDelete(pending);
  return { deleted: pending.browserDeletedImageIds, unresolved };
}

function withSourceDeleteLock(token, callback, ifAvailable = false) {
  return globalThis.navigator?.locks?.request
    ? navigator.locks.request(`mozarie-source-delete:${token}`, { ifAvailable }, (lock) => lock ? callback() : undefined)
    : callback();
}

async function resumePendingSourceDeletes(requestPermission = false) {
  if (state.catalogMutation || state.saving) return;
  const pendingDeletes = await pendingSourceDeletes();
  if (!pendingDeletes.length) return;
  const pendingImageIds = new Set(pendingDeletes.flatMap((pending) => pending.imageIds || []));
  const recoverySelection = deletionSelectionSnapshot(pendingImageIds, galleryFilteredImages());
  let recovered = false;
  for (const pending of pendingDeletes) {
    await withSourceDeleteLock(pending.deleteToken, async () => {
    recovered = true;
    try {
      let status;
      try {
        status = await api("/api/catalog/delete-source/status", { method: "POST", body: JSON.stringify({ deleteToken: pending.deleteToken }), resyncOnStale: false });
      } catch (error) {
        if (error?.code !== "source_delete_not_prepared" || pending.state !== "preparing") throw error;
        // The initial prepare request may never have reached the server. The
        // local durable intent includes the handle, so prepare it now instead
        // of throwing the user's copy+delete request away.
        const images = pending.imageIds.map((imageId) => state.images.find((image) => image.id === imageId)).filter(Boolean);
        const prepared = await catalogApi("/api/catalog/delete-source/prepare", { imageIds: images.map((image) => image.id), deleteToken: pending.deleteToken, savedEdits: pending.savedEdits }, { method: "POST" });
        if (!pending.browserEntries?.length) pending.browserEntries = images.filter((image) => (prepared.preparedImageIds || []).includes(image.id)).map(browserDeleteEntry).filter(Boolean);
        pending.imageIds = prepared.preparedImageIds || pending.imageIds;
        pending.state = "prepared";
        await rememberPendingSourceDelete(pending);
        status = await api("/api/catalog/delete-source/status", { method: "POST", body: JSON.stringify({ deleteToken: pending.deleteToken }), resyncOnStale: false });
      }
      if (pending.state === "restored") {
        if (!await restoreCopiedBrowserSourcesAfterRejectedDelete(pending)) throw codedError("source_restore_failed");
        return;
      }
      const recovery = ["prepared", "claimed"].includes(status.state) ? await recoverPendingBrowserDeletes(pending) : { deleted: pending.browserDeletedImageIds || [], unresolved: false };
      if (["prepared", "claimed"].includes(status.state) && recovery.unresolved) return;
      // A copy's output has already committed before it requests source
      // deletion.  Its durable intent explicitly retries the browser phase;
      // do not silently cancel that request and strand the user's deletion.
      if (pending.retryOnResume && ["prepared", "claimed"].includes(status.state) && !recovery.deleted.length) {
        if (status.state === "prepared") status = await claimSourceDelete(pending.deleteToken);
        const retryImages = pending.imageIds.map((imageId) => state.images.find((image) => image.id === imageId)).filter(Boolean);
        const browser = await deleteBrowserSources(retryImages, pending.browserEntries || [], async () => {
          pending.browserDeletedImageIds = pending.browserEntries.filter((entry) => entry.state === "deleted").map((entry) => entry.imageId);
          await rememberPendingSourceDelete(pending);
        }, requestPermission);
        recovery.deleted = browser.deleted;
        pending.browserDeletedImageIds = browser.deleted;
        await rememberPendingSourceDelete(pending);
        if (!recovery.deleted.length) {
          setStatus(t("sourceDelete.copyPending"), "warning");
          const known = new Map((state.pendingSourceDeleteEntries || []).map((entry) => [entry.imageId, entry]));
          for (const entry of pending.browserEntries || []) known.set(entry.imageId, entry);
          state.pendingSourceDeleteEntries = [...known.values()];
          $("#sourceDeleteResume").hidden = false;
          return;
        }
      }
      if (status.state === "claimed" && !recovery.deleted.length) {
        await releaseSourceDeleteClaim(pending.deleteToken);
        status = await api("/api/catalog/delete-source/status", { method: "POST", body: JSON.stringify({ deleteToken: pending.deleteToken }), resyncOnStale: false });
      }
      if (["prepared", "claimed"].includes(status.state) && recovery.deleted.length) {
        await commitSourceDeleteWithRetry({ imageIds: pending.imageIds, deleteToken: pending.deleteToken,
          browserDeletedImageIds: recovery.deleted });
      } else if (status.state === "prepared" && Object.values(status.preparedSourceKinds || {}).includes("filesystem")) {
        // Native files were never removed by the browser. Keep the durable
        // confirmation visible for an explicit retry instead of silently
        // cancelling it after a restart.
        setStatus(t("sourceDelete.confirmPending"), "warning");
        return;
      } else if (status.state === "prepared") {
        await api("/api/catalog/delete-source/cancel", { method: "POST", body: JSON.stringify({ deleteToken: pending.deleteToken }), resyncOnStale: false });
      }
      const settled = await api("/api/catalog/delete-source/status", { method: "POST", body: JSON.stringify({ deleteToken: pending.deleteToken }), resyncOnStale: false });
      if (["committed", "cancelled"].includes(settled.state)) await acknowledgeSourceDelete(pending.deleteToken);
    } catch (error) {
      if (pending.retryOnResume && isDefinitiveCommitRejection(error)
        && await restoreCopiedBrowserSourcesAfterRejectedDelete(pending)) return;
      if (error?.code === "source_delete_not_prepared" && pending.state !== "preparing") await forgetPendingSourceDelete(pending.deleteToken);
      // Keep prepared and cleanup-pending operations until a terminal receipt is acknowledged.
    }
    }, true);
  }
  if (!recovered) return;
  const snapshot = await resyncCatalog().catch(() => null);
  if (snapshot) {
    await restoreDeletionSelection(recoverySelection, pendingImageIds);
    if (!state.currentImage && state.images[0]) await selectImage(state.images[0].id, true, { saveCurrentDraft: false });
  }
}

async function resumePendingSourceDeletesFromUser() {
  $("#sourceDeleteResume").hidden = true;
  // Start the permission prompts synchronously inside the click turn. The
  // durable IDB handles were cached while showing this explicit control.
  const requests = (state.pendingSourceDeleteEntries || []).map((entry) => {
    try { return Promise.resolve(entry.parentHandle.requestPermission?.({ mode: "readwrite" })); } catch { return Promise.resolve("denied"); }
  });
  await Promise.all(requests);
  await resumePendingSourceDeletes(true);
}

window.addEventListener("online", () => { void resumePendingSourceDeletes(false).catch(() => {}); });

function setSourceDeleteStatus(count, failures, cleanup = 0) {
  const key = failures.length ? "sourceDelete.resultFailed" : "sourceDelete.result";
  setStatusKey(cleanup ? `${key}Cleanup` : key, {
    count, cleanup, failures: failures.map((failure) => ({ name: failure.relativePath || failure.imageId || "", reason: failure.reason })),
  }, failures.length ? "warning" : "success");
}

async function permanentlyDeleteImages(images, visibleImages) {
  if (!images.length || isBusy() || state.importing) return;
  const ids = images.map((image) => image.id);
  const title = ids.length === 1 ? t("confirm.removeImage.title") : t("confirm.removeImages.title");
  const message = ids.length === 1 ? t("confirm.removeImage.message") : t("confirm.removeImages.message", { count: ids.length });
  let resolveBrowserPermissions = null;
  if (!await confirmAction(title, message, "removeImage", () => { resolveBrowserPermissions = beginBrowserDeletePermissionRequests(images); })) return;
  const imageIds = new Set(ids);
  const selection = deletionSelectionSnapshot(imageIds, visibleImages);
  const token = crypto.randomUUID();
  state.catalogMutation = true; invalidatePendingImage(); updateActionButtons();
  try {
    await withSourceDeleteLock(token, async () => {
    // Claim the token locally before prepare. A close or lost prepare response
    // can now be reconciled on the next launch instead of leaving a server
    // receipt without an owner.
    await rememberPendingSourceDelete({ deleteToken: token, imageIds: ids, browserDeletedImageIds: [], browserEntries: [], state: "preparing" });
    await flushAllImageMutations();
    await flushAllWorkspaceMutations();
    const permissionFailures = resolveBrowserPermissions ? await resolveBrowserPermissions() : [];
    const local = await preflightBrowserSourceDelete(images, permissionFailures);
    if (!local.ready.length) {
      await forgetPendingSourceDelete(token);
      const details = local.failed.map((failure) => `${failure.imageId}: ${failure.reason}`).join("、");
      console.warn("元画像を完全削除: 開始 対象=%d 成功=0 失敗=%d 詳細=%s", images.length, local.failed.length, details);
      setSourceDeleteStatus(0, local.failed);
      showUserError(codedError(sourceDeleteErrorCode(local.failed[0]?.reason || "source_action_unavailable")));
      return;
    }
    const prepared = await catalogApi("/api/catalog/delete-source/prepare", { imageIds: local.ready.map((image) => image.id), deleteToken: token }, { method: "POST" });
    const preparedIds = new Set(prepared.preparedImageIds || []);
    const preparedImages = local.ready.filter((image) => preparedIds.has(image.id));
    const pending = { deleteToken: token, imageIds: preparedImages.map((image) => image.id), browserDeletedImageIds: [],
      browserEntries: preparedImages.filter((image) => image.sourceKind !== "filesystem").map(browserDeleteEntry).filter(Boolean) };
    await rememberPendingSourceDelete(pending);
    await claimSourceDelete(token);
    const browser = await deleteBrowserSources(preparedImages, pending.browserEntries, async () => {
      pending.browserDeletedImageIds = pending.browserEntries.filter((entry) => entry.state === "deleted").map((entry) => entry.imageId);
      await rememberPendingSourceDelete(pending);
    });
    pending.browserDeletedImageIds = browser.deleted;
    await rememberPendingSourceDelete(pending);
    const browserDeleted = new Set(browser.deleted);
    const commitImages = preparedImages.filter((image) => image.sourceKind === "filesystem" || browserDeleted.has(image.id));
    let data = { images: state.images, removedImageIds: [], failed: [] };
    if (commitImages.length) data = await commitSourceDeleteWithRetry({
      imageIds: commitImages.map((image) => image.id), deleteToken: token, browserDeletedImageIds: browser.deleted,
    });
    else {
      await releaseSourceDeleteClaim(token);
      data = await api("/api/catalog/delete-source/cancel", { method: "POST", body: JSON.stringify({ deleteToken: token }), resyncOnStale: false });
      data = await api("/api/catalog/delete-source/status", { method: "POST", body: JSON.stringify({ deleteToken: token }), resyncOnStale: false });
      await acknowledgeSourceDelete(token);
    }
    const removed = new Set(data.removedImageIds || []);
    for (const image of images.filter((item) => removed.has(item.id))) {
      invalidateProjectHistoryRefresh(image.id);
      releaseImageCaches(image.id); releaseCandidateBundles(image.id); clearCandidateMutationState(image.id);
      state.sourceAccess.delete(image.id); state.drafts.delete(image.id); state.projectHistory.delete(image.id); state.maskStatus.delete(image.id); clearReviewForRemovedImage(image);
      state.workspaceDraftRevisions?.delete(image.id);
      state.selectedImageIds.delete(image.id);
    }
    state.images = data.images || state.images;
    if (state.project?.id && removed.size) await forgetProjectImageSources(state.project.id, [...removed]);
    loadReviewedPaths(); pruneSourceAccess();
    if (!state.images.length) { state.batchMode = false; clearBatchSelection(); }
    if (removed.has(selection.currentImageId) || removed.has(selection.pendingImageId)) clearCurrentImageSelection();
    renderCatalogViews(); updateSelectionActionBar();
    await restoreDeletionSelection(selection, imageIds);
    const failed = [...new Map([...local.failed, ...(prepared.failed || []), ...browser.failed, ...(data.failed || [])]
      .map((failure) => [`${failure.imageId || failure.relativePath || ""}:${failure.reason || ""}`, failure])).values()];
    const failureDetails = failed.map((failure) => `${failure.relativePath || failure.imageId}: ${failure.reason}`).join("、");
    if (failed.length) console.warn("元画像を完全削除: 対象=%d 成功=%d 失敗=%d 詳細=%s", images.length, removed.size, failed.length, failureDetails);
    setSourceDeleteStatus(removed.size, failed, data.cleanupPendingCount);
    if (failed.length) showUserError(codedError(sourceDeleteErrorCode(failed[0].reason)));
    if (data.state === "committed") await acknowledgeSourceDelete(token);
    });
  } catch (error) {
    await restoreDeletionSelection(selection, imageIds);
    showUserError(error);
  } finally { state.catalogMutation = false; renderCandidates(); updateActionButtons(); updateSelectionActionBar(); }
}

async function removeImageFromCatalog(imageId = state.contextMenuImageId) {
  if (!canRemoveCurrentImage() || imageId !== state.currentId) return;
  const image = state.images.find((item) => item.id === imageId);
  if (image) await permanentlyDeleteImages([image], galleryFilteredImages());
}

async function removeImagesFromList(images, visibleImages = galleryFilteredImages()) {
  if (!canRemoveImagesFromList(images)) return;
  const ids = new Set(images.map((image) => image.id));
  const selection = deletionSelectionSnapshot(ids, visibleImages);
  const epoch = state.catalogEpoch;
  state.catalogMutation = true; updateActionButtons();
  try {
    await flushAllImageMutations();
    await flushAllWorkspaceMutations();
    if (!await removeSavedCatalogEntries([...ids], epoch, selection)) return;
    if (!state.images.length) { state.batchMode = false; clearBatchSelection(); }
    updateSelectionActionBar();
    setStatusKey("status.removedFromList", { count: ids.size }, "success");
  } catch (error) {
    if (isCurrentCatalogEpoch(epoch)) showUserError(error);
  } finally { state.catalogMutation = false; renderCandidates(); updateActionButtons(); updateSelectionActionBar(); }
}

function removeContextImagesFromList() {
  const image = state.images.find((item) => item.id === state.contextMenuImageId);
  const fromOverview = Boolean(state.contextMenuOrigin?.closest("#overviewGrid"));
  const images = fromOverview && state.batchMode && state.selectedImageIds.has(image?.id) ? selectedImages() : image ? [image] : [];
  closeCatalogContextMenu();
  return removeImagesFromList(images, fromOverview ? overviewImages() : galleryFilteredImages());
}

async function runSelectionAction(action) {
  const images = selectedImages(); if (!images.length || isBusy() || state.importing) return;
  if (catalogStagingEditsActive() && !["hide", "show", "reviewed", "unreviewed"].includes(action)) return;
  closeBatchMoreMenus();
  const ids = images.map((image) => image.id);
  if (["hide", "show", "reviewed", "unreviewed"].includes(action)) {
    const flags = action === "hide" ? { hidden: true } : action === "show" ? { hidden: false }
      : { reviewed: action === "reviewed" };
    const epoch = state.catalogEpoch; state.catalogMutation = true; updateActionButtons();
    try {
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
      const data = await api("/api/workspace/images", { method: "POST", body: JSON.stringify({ imageIds: ids, ...flags }) });
      if (!isCurrentCatalogEpoch(epoch)) return;
      for (const image of images) publishWorkspaceFlags(image.id, data.flags?.[image.id] || flags);
      preserveCatalogScroll(renderCatalogViews); updateSelectionActionBar(); updateNavigationControls();
    } catch (error) { if (isCurrentCatalogEpoch(epoch)) showUserError(error); }
    finally { state.catalogMutation = false; updateActionButtons(); }
    return;
  }
  if (action === "detect") return openDetectionDialog(images.filter(isProcessableImage).map((image) => image.id));
  if (action === "clear") return clearMasks(images.filter(isProcessableImage).map((image) => image.id), "confirm.clearAllMasks.title", "confirm.clearAllMasks.message");
  if (action === "remove") {
    await permanentlyDeleteImages(images, overviewImages());
  }
  if (action === "removeFromList") await removeImagesFromList(images, overviewImages());
}

function droppedFile(file, relativePath = file.name, fileHandle = null, parentHandle = null) {
  return { file, relativePath, fileHandle, parentHandle };
}

async function collectImportHandle(handle, relativePath, parentHandle, rootHandle, entries, session, file = null) {
  if (!await waitForImportSession(session)) return false;
  if (handle.kind === "file") {
    entries.push({ handle, relativePath, parentHandle, ...(rootHandle ? { rootHandle } : {}), ...(file ? { file } : {}) });
  } else {
    for await (const child of handle.values()) {
      const path = relativePath ? `${relativePath}/${child.name}` : child.name;
      if (!await collectImportHandle(child, path, handle, rootHandle, entries, session)) return false;
    }
  }
  return true;
}

const nativeParentPaths = new WeakMap();

async function attachNativeDropParents(snapshots) {
  const webview = window.chrome?.webview;
  if (!webview?.postMessageWithAdditionalObjects) return;
  const pending = new Map();
  function receive(event) {
    if (event.data?.type !== "mozarie-drop") return;
    pending.get(event.data.id)?.(event);
    pending.delete(event.data.id);
  }
  webview.addEventListener("message", receive);
  const timeout = setTimeout(() => {
    for (const resolve of pending.values()) resolve(null);
  }, 5000);
  try {
    await Promise.all(snapshots.map(async (snapshot) => {
      const { file, handle } = snapshot;
      if (handle?.kind !== "file" || !(file instanceof File) || file.name !== handle.name || !isSupportedImageFile(file)) return;
      try {
        const event = await new Promise((resolve) => {
          const id = crypto.randomUUID();
          pending.set(id, resolve);
          webview.postMessageWithAdditionalObjects({ type: "mozarie-drop", id }, [file]);
        });
        const parent = event?.additionalObjects?.[0];
        if (parent?.kind !== "directory") return;
        const resolved = await parent.getFileHandle(file.name);
        if (await resolved.isSameEntry(handle)) {
          snapshot.handle = resolved;
          snapshot.parentHandle = parent;
          if (event.data.parent) nativeParentPaths.set(parent, event.data.parent);
        }
      } catch {
        // Keep the original drop handle and let save request the folder if needed.
      }
    }));
  } finally {
    clearTimeout(timeout);
    webview.removeEventListener("message", receive);
  }
}

async function directFilesFromDrop(dataTransfer, session, trusted = false) {
  // Both APIs must be called during the drop event, before its data store is
  // protected again. Keep File snapshots when handle access is unsupported,
  // rejected, or returns null (for example a drag from another application).
  const files = [...(dataTransfer.files || [])];
  const items = [...(dataTransfer.items || [])].filter((item) => item.kind === "file");
  const pending = items.map((item, index) => {
    const file = item.getAsFile?.() || files[index] || null;
    let handle;
    try { handle = item.getAsFileSystemHandle?.(); } catch { handle = null; }
    return Promise.resolve(handle).catch(() => null).then((handle) => ({ handle, file }));
  });
  const snapshots = pending.length ? await Promise.all(pending) : files.map((file) => ({ handle: null, file }));
  const entries = [];
  if (trusted && window.__mozarieNativeDrop && !session.cancelled) await attachNativeDropParents(snapshots);
  for (const { handle, file, parentHandle = null } of snapshots) {
    if (handle) {
      if (!await collectImportHandle(handle, handle.name, parentHandle, null, entries, session, file)) break;
    } else {
      if (!await waitForImportSession(session)) break;
      if (file) entries.push(droppedFile(file, file.webkitRelativePath || file.name));
    }
  }
  return { handleEntries: entries };
}

function isSupportedImageFile(file) {
  return /\.(png|jpe?g|webp)$/i.test(file.name);
}

function newClientKey() {
  return crypto.randomUUID();
}

function importFailure(entry, error) {
  const relativePath = String(entry?.relativePath || entry?.file?.name || entry?.fileHandle?.name || "");
  const unavailable = ["NotFoundError", "NotReadableError", "SecurityError"].includes(error?.name);
  return { relativePath, reason: unavailable ? "file_unavailable" : (error?.code || "image_read_failed") };
}

function isFileLocalImportFailure(error) {
  return ["image_read_failed", "image_format_unsupported"].includes(error?.code)
    || ["NotFoundError", "NotReadableError", "SecurityError"].includes(error?.name);
}

function showImportFailures(failures, loaded, invoker = document.activeElement) {
  if (!Array.isArray(failures) || !failures.length) return;
  const normalized = failures
    .filter((failure) => failure && typeof failure.relativePath === "string" && failure.relativePath)
    .map((failure) => ({ relativePath: failure.relativePath, reason: typeof failure.reason === "string" ? failure.reason : "image_read_failed" }))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  if (!normalized.length) return;
  $("#importFailuresTitle").textContent = t("importFailures.title");
  $("#importFailuresSummary").textContent = t("importFailures.summary", { loaded, failed: normalized.length });
  const list = $("#importFailuresList"); list.textContent = "";
  for (const failure of normalized) {
    const item = document.createElement("li");
    const reason = t(`importFailures.reason.${failure.reason}`) || t("importFailures.reason.image_read_failed");
    item.textContent = `${failure.relativePath}: ${reason}`;
    list.append(item);
  }
  showModalFromInvoker($("#importFailuresDialog"), invoker);
}

function pruneSourceAccess() {
  const imageIds = new Set(state.images.map((image) => image.id));
  for (const imageId of state.sourceAccess.keys()) if (!imageIds.has(imageId)) state.sourceAccess.delete(imageId);
  for (const [sourceId, source] of state.projectlessDirectorySources) {
    source.imageIds = new Set([...source.imageIds].filter((imageId) => imageIds.has(imageId)));
    if (!source.imageIds.size) state.projectlessDirectorySources.delete(sourceId);
  }
}

async function rememberImportedSource(result, session) {
  const rememberedSourceId = result.entry.rememberedSourceId || session.rememberedSourceId || result.sourceId;
  for (const imported of result.data.imported || []) {
    if (imported.clientKey !== result.clientKey || !result.entry.fileHandle || !imported.imageId) continue;
    state.sourceAccess.set(imported.imageId, {
      fileHandle: result.entry.fileHandle, parentHandle: result.entry.parentHandle || null, rootHandle: result.entry.rootHandle || null,
      name: result.entry.file.name, size: result.entry.file.size, lastModified: result.entry.file.lastModified,
      sourceId: result.sourceId, rememberedSourceId, clientKey: result.clientKey, relativePath: result.entry.relativePath, sourceKind: session.sourceKind,
    });
    if (session.sourceKind === "browser-directory") {
      const source = state.projectlessDirectorySources.get(result.sourceId);
      if (source) source.imageIds.add(imported.imageId);
      continue;
    }
    if (state.project?.id) await rememberProjectSource(state.project.id, result.entry.fileHandle, imported.imageId, rememberedSourceId, result.clientKey, result.entry.relativePath, result.entry.parentHandle || null);
  }
}

// Different handles can refer to the same folder, even within a single drop.
async function directoryHandleGroups(handles) {
  const groups = new Map();
  const byName = new Map();
  let nextGroup = 0;
  for (const handle of handles) {
    if (groups.has(handle)) continue;
    if (!handle) { groups.set(handle, nextGroup++); continue; }
    const name = (handle.name || "").toLowerCase();
    const bucket = byName.get(name) || [];
    for (const known of bucket) {
      if (await handle.isSameEntry?.(known)) { groups.set(handle, groups.get(known)); break; }
    }
    if (!groups.has(handle)) {
      groups.set(handle, nextGroup++);
      bucket.push(handle);
      byName.set(name, bucket);
    }
  }
  return groups;
}

async function importFiles(files) {
  const session = arguments.length > 1 ? arguments[1] : beginImportSession();
  if (!session || state.importSession !== session) return false;
  if (session.sourceKind === "browser-files") session.sourceId ||= crypto.randomUUID();
  const supportedFiles = [...files]
    .map((entry) => entry.file || entry.getFile ? entry : { file: entry, relativePath: entry.name, fileHandle: null, parentHandle: null })
    .filter((entry) => isSupportedImageFile(entry.file || { name: entry.name || entry.relativePath }));
  if (!supportedFiles.length) { finishImportSession(session); return true; }
  try {
    await flushAllImageMutations();
    await flushAllWorkspaceMutations();
    await startImportServerSession(session);
    session.total = supportedFiles.length; session.completed = 0; session.successes = 0; session.failures = [];
    showProcessing({ kind: "import", state: session.paused ? "paused" : "running", total: session.total, completed: 0, current: "" });
    const sourceIds = new Map();
    if (session.sourceKind === "browser-files" && session.importIntent !== "restore" && supportedFiles.some((entry) => entry.parentHandle)) {
      const groups = await directoryHandleGroups(supportedFiles.map((entry) => entry.parentHandle || null));
      const ids = [session.sourceId];
      for (const [parent, group] of groups) sourceIds.set(parent, ids[group] ||= crypto.randomUUID());
    }
    session.requestedParallelism = importParallelism();
    const workerCount = Math.min(supportedFiles.length, session.requestedParallelism);
    session.parallelism = workerCount;
    let nextIndex = 0;
    const worker = async () => {
      while (true) {
        while (session.paused && !session.cancelled) await new Promise((resolve) => setTimeout(resolve, 80));
        if (session.cancelled) return;
        const index = nextIndex; nextIndex += 1;
        if (index >= supportedFiles.length) return;
        const descriptor = supportedFiles[index]; const clientKey = descriptor.clientKey || newClientKey();
        let file;
        try { file = descriptor.file || await descriptor.getFile(); }
        catch (error) {
          if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return;
          if (session.catalogId && descriptor.fileHandle && error?.name === "NotFoundError") {
            session.missingFileHandles = true;
            session.completed += 1;
            showProcessing({ kind: "import", state: session.paused ? "paused" : "running", total: session.total, completed: session.completed, current: descriptor.relativePath || descriptor.fileHandle.name });
            continue;
          }
          if (isFileLocalImportFailure(error)) {
            session.failures.push(importFailure(descriptor, error));
            session.completed += 1;
            showProcessing({ kind: "import", state: session.paused ? "paused" : "running", total: session.total, completed: session.completed, current: descriptor.relativePath || descriptor.fileHandle?.name || "" });
            continue;
          }
          throw error;
        }
        if (session.cancelled || state.importSession !== session) return;
        if (!isSupportedImageFile(file)) continue;
        const entry = { ...descriptor, file, relativePath: descriptor.relativePath || file.name };
        showProcessing({ kind: "import", state: session.paused ? "paused" : "running", total: session.total, completed: session.completed, current: entry.relativePath });
        const stagedSource = Boolean(session.catalogId && session.sourceKind === "browser-files" && entry.fileHandle && session.importIntent !== "restore");
        const sourceId = sourceIds.get(entry.parentHandle || null) || session.sourceId;
        if (stagedSource) await rememberProjectSource(session.catalogId, entry.fileHandle, null, sourceId, clientKey, entry.relativePath, entry.parentHandle);
        let data;
        try { data = await importSingleFile(entry, clientKey, session.catalogId, sourceId, session.sourceKind, session.importIntent, session); }
        catch (error) {
          if (stagedSource && Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
            await forgetPendingProjectSource(session.catalogId, sourceId, clientKey);
          }
          if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return;
          if (isFileLocalImportFailure(error)) {
            session.failures.push(importFailure(entry, error));
            session.completed += 1;
            showProcessing({ kind: "import", state: session.paused ? "paused" : "running", total: session.total, completed: session.completed, current: entry.relativePath });
            continue;
          }
          throw error;
        }
        if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return;
        if (!session.catalogId && data.catalogId) session.catalogId = data.catalogId;
        const result = { entry, clientKey, data, sourceId };
        // Keep source access for each committed upload, including a later
        // cancellation or an unrelated upload failure.
        await rememberImportedSource(result, session);
        session.completed += 1;
        session.successes += 1;
        showProcessing({ kind: "import", state: session.paused ? "paused" : "running", total: session.total, completed: session.completed, current: entry.relativePath });
      }
    };
    const workers = Array.from({ length: workerCount }, worker);
    try {
      await Promise.all(workers);
    } catch (error) {
      // Do not schedule more files after an upload failure.  Wait for the
      // in-flight requests so the server can discard their temporary files.
      session.cancelled = true;
      await Promise.allSettled(workers);
      throw error;
    }
    if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return false;
    const capturedProjectId = state.project?.id || null;
    const capturedCatalogGeneration = state.serverCatalogGeneration;
    const latest = await api("/api/images");
    if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return false;
    reconcileCatalogSnapshot(latest, capturedProjectId, capturedCatalogGeneration);
    state.images = latest.images;
    loadReviewedPaths();
    pruneSourceAccess(); renderCatalogViews();
    if (session.cancelled) { setStatusKey("status.importCancelled", { completed: session.completed }); return false; }
    if (session.missingFileHandles) showUserError({ code: "project_source_unavailable" });
    setStatusKey("gallery.imported", { count: session.successes });
    showImportFailures(session.failures, session.successes);
    session.failed = session.failures.length > 0;
    return !session.missingFileHandles;
  } catch (error) {
    session.failed = true;
    if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return false;
    try {
      const capturedProjectId = state.project?.id || null;
      const capturedCatalogGeneration = state.serverCatalogGeneration;
      const latest = await api("/api/images");
      if (!isCurrentCatalogEpoch(session.epoch) || state.importSession !== session) return false;
      reconcileCatalogSnapshot(latest, capturedProjectId, capturedCatalogGeneration);
      state.images = latest.images; loadReviewedPaths(); renderCatalogViews();
    } catch { /* Keep the import failure visible. */ }
    if (isCurrentCatalogEpoch(session.epoch) && state.importSession === session) showUserError(error);
    return false;
  } finally {
    await finishImportServerSession(session);
    finishImportSession(session);
  }
}

async function importSingleFile(entry, clientKey, catalogId = null, sourceId = null, sourceKind = null, importIntent = "add", session = null) {
  const token = document.querySelector('meta[name="mozarie-token"]')?.content || "";
  const response = await fetch("/api/import/file", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Mozarie-Token": token,
      "X-Mozarie-Name": encodeURIComponent(entry.file.name),
      "X-Mozarie-Relative-Path": encodeURIComponent(entry.relativePath),
      "X-Mozarie-Client-Key": encodeURIComponent(clientKey),
      "X-Mozarie-File-Mtime": String(Math.max(0, Math.round(Number(entry.file.lastModified || 0)))),
      "X-Mozarie-File-Size": String(Math.max(0, Number(entry.file.size || 0))),
      ...(sourceId ? { "X-Mozarie-Source-Id": encodeURIComponent(sourceId) } : {}),
      ...(sourceKind ? { "X-Mozarie-Source-Kind": sourceKind } : {}),
      "X-Mozarie-Import-Intent": importIntent,
      "X-Mozarie-Import-Session": session?.id || "",
      ...(catalogId ? { "X-Mozarie-Catalog-Id": encodeURIComponent(catalogId) } : {}),
      "X-Mozarie-Expected-Project-Id": encodeURIComponent(session?.expectedProjectId ?? state.project?.id ?? ""),
      ...(Number.isSafeInteger(session?.expectedCatalogGeneration) ? { "X-Mozarie-Expected-Catalog-Generation": String(session.expectedCatalogGeneration) } : {}),
    },
    body: entry.file,
  });
  const data = await response.json().catch(() => ({}));
  const currentSession = !session || (isCurrentCatalogEpoch(session.epoch) && state.importSession === session);
  if (!response.ok) {
    const error = responseError(response, data);
    if (currentSession) await resyncAfterStaleCatalog(error);
    throw error;
  }
  if (currentSession) applyCatalogGeneration(data);
  return data;
}

function beginImportSession({ allowDuringCatalogTransition = false } = {}) {
  if (isBusy() || state.importing || (state.catalogTransition && !allowDuringCatalogTransition)) {
    setStatusKey("status.importUnavailable");
    return null;
  }
  const session = { id: newClientKey(), epoch: state.catalogTransition?.epoch || beginCatalogEpoch(), expectedProjectId: state.project?.id || "", expectedCatalogGeneration: state.serverCatalogGeneration, paused: false, cancelled: false, failed: false, completed: 0, total: 0, catalogId: null, sourceId: null, sourceKind: "browser-files", importIntent: "add", serverStarted: false };
  state.importing = true; state.importSession = session;
  updateActionButtons();
  return session;
}

async function finishImportServerSession(session) {
  if (!session?.serverStarted || !Number.isSafeInteger(session.expectedCatalogGeneration)) return;
  try {
    await api("/api/import/finish", { method: "POST", body: JSON.stringify({
      sessionId: session.id,
      expectedProjectId: session.expectedProjectId,
      expectedCatalogGeneration: session.expectedCatalogGeneration,
      completed: session.completed,
      failed: Boolean(session.failed),
      cancelled: Boolean(session.cancelled),
    }) });
  } catch { /* A later explicit start replaces an inactive unfinished batch. */ }
}

async function startImportServerSession(session) {
  if (!session?.id || !Number.isSafeInteger(session.expectedCatalogGeneration)) return;
  await api("/api/import/start", { method: "POST", body: JSON.stringify({
    sessionId: session.id,
    expectedProjectId: session.expectedProjectId,
    expectedCatalogGeneration: session.expectedCatalogGeneration,
  }) });
  session.serverStarted = true;
}

function remapImportedImageIds(imageIds) {
  const map = new Map(Object.entries(imageIds).filter(([from, to]) => from && to && from !== to));
  if (!map.size) return;
  const remapMap = (source) => new Map([...source].map(([id, value]) => [map.get(id) || id, value]));
  state.sourceAccess = remapMap(state.sourceAccess);
  state.drafts = remapMap(state.drafts);
  if (state.workspaceDraftRevisions) state.workspaceDraftRevisions = remapMap(state.workspaceDraftRevisions);
  state.maskStatus = remapMap(state.maskStatus);
  for (const [sourceId, source] of state.projectlessDirectorySources) {
    source.imageIds = new Set([...source.imageIds].map((id) => map.get(id) || id));
    if (!source.imageIds.size) state.projectlessDirectorySources.delete(sourceId);
  }
  state.selectedImageIds = new Set([...state.selectedImageIds].map((id) => map.get(id) || id));
  if (state.currentId) state.currentId = map.get(state.currentId) || state.currentId;
  if (state.pendingImageId) state.pendingImageId = map.get(state.pendingImageId) || state.pendingImageId;
}

function finishImportSession(session) {
  if (state.importSession !== session) return;
  state.importSession = null; state.importing = false;
  closeProcessing();
  updateActionButtons();
}

async function waitForImportSession(session) {
  while (session.paused && !session.cancelled) await new Promise((resolve) => setTimeout(resolve, 80));
  return !session.cancelled && state.importSession === session;
}

async function importHandleEntries(entries, session) {
  return importFiles(entries.map((entry) => entry.handle ? ({
    ...entry, name: entry.handle.name, getFile: () => entry.handle.getFile(), fileHandle: entry.handle,
  }) : entry), session);
}

async function importFileHandles(handles, session = beginImportSession()) {
  if (!session) return false;
  session.sourceId ||= crypto.randomUUID();
  session.sourceKind = "browser-files";
  return importHandleEntries(handles.map((item) => {
    const handle = item?.handle || item;
    return { handle, rememberedSourceId: item?.rememberedSourceId, clientKey: item?.clientKey || null, relativePath: item?.relativePath || handle.name, parentHandle: item?.parentHandle || null };
  }), session);
}

async function importDirectoryHandle(directoryHandle, session = beginImportSession()) {
  if (!session) return;
  await flushAllImageMutations();
  await flushAllWorkspaceMutations();
  session.catalogId = await catalogForDirectoryHandle(directoryHandle);
  session.sourceId = await rememberProjectSource(session.catalogId, directoryHandle, null, state.pendingDirectorySourceId || session.sourceId);
  session.sourceKind = "browser-directory";
  state.pendingDirectorySourceId = null;
  const projectlessSource = !session.catalogId
    ? { handle: directoryHandle, imageIds: new Set() }
    : null;
  if (projectlessSource) state.projectlessDirectorySources.set(session.sourceId, projectlessSource);
  const entries = [];
  try {
    showProcessing({ kind: "import", state: "running", total: 1, completed: 0, current: directoryHandle.name || "" });
    await collectImportHandle(directoryHandle, "", null, directoryHandle, entries, session);
    if (!await waitForImportSession(session)) return finishImportSession(session);
    await importHandleEntries(entries, session);
  }
  finally {
    if (projectlessSource && !projectlessSource.imageIds.size) state.projectlessDirectorySources.delete(session.sourceId);
  }
}

async function importProjectDirectoryHandle(directoryHandle, projectId, sourceId = null, importIntent = "add", rememberedSourceId = sourceId) {
  const session = beginImportSession({ allowDuringCatalogTransition: true }); if (!session) return;
  try {
    await flushAllImageMutations();
    await flushAllWorkspaceMutations();
    session.catalogId = projectId;
    const storedSourceId = await rememberProjectSource(projectId, directoryHandle, null, rememberedSourceId);
    session.sourceId = sourceId || storedSourceId;
    session.rememberedSourceId = storedSourceId;
    session.sourceKind = "browser-directory";
    session.importIntent = importIntent;
    const entries = [];
    showProcessing({ kind: "import", state: "running", total: 1, completed: 0, current: directoryHandle.name || "" });
    await collectImportHandle(directoryHandle, "", null, directoryHandle, entries, session);
    if (await waitForImportSession(session) && !await importHandleEntries(entries, session)) throw codedError("project_source_unavailable");
  } finally { finishImportSession(session); }
}

async function importProjectFileHandles(sources, projectId) {
  // File handles are stored one row per image.  Restore them in their original
  // source groups so their durable image IDs, masks, and history are reused.
  const groups = new Map();
  for (const source of sources) {
    const handle = source?.handle || source;
    if (!handle) continue;
    const sourceId = source?.sourceId || crypto.randomUUID();
    const handles = groups.get(sourceId) || [];
    handles.push({ handle, sourceId, rememberedSourceId: source?.rememberedSourceId, clientKey: source?.clientKey || null, relativePath: source?.relativePath || handle.name, parentHandle: source?.parentHandle || null }); groups.set(sourceId, handles);
  }
  const failures = [];
  for (const [sourceId, handles] of groups) {
    const session = beginImportSession({ allowDuringCatalogTransition: true }); if (!session) return failures;
    try {
      await flushAllWorkspaceMutations();
      session.catalogId = projectId;
      session.sourceId = sourceId;
      session.sourceKind = "browser-files";
      session.importIntent = "restore";
      if (!await importFileHandles(handles, session)) failures.push(...handles);
    } catch (error) { failures.push(...handles); }
    finally { finishImportSession(session); }
  }
  return failures;
}

async function pickImageFiles() {
  $("#pickerMenu").hidePopover();
  const suggestion = captureProjectImportSuggestion();
  const session = beginImportSession(); if (!session) return;
  let name = "";
  try {
    const handles = await window.showOpenFilePicker({ multiple: true, types: [{ description: "Images", accept: { "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"], "image/webp": [".webp"] } }] });
    name = importProjectDirectoryName(handles);
    await importFileHandles(handles, session);
  } catch (error) { if (error?.name !== "AbortError") showUserError(error); }
  finally {
    finishImportSession(session);
    completeProjectImportSuggestion(suggestion, name, session.successes > 0 && isCurrentCatalogEpoch(session.epoch));
  }
}

async function pickImageDirectory() {
  $("#pickerMenu").hidePopover();
  const suggestion = captureProjectImportSuggestion();
  const session = beginImportSession(); if (!session) return;
  let name = "";
  try {
    const directory = await window.showDirectoryPicker({ mode: "readwrite", id: "mozarie-source" });
    name = directory.name;
    await importDirectoryHandle(directory, session);
  } catch (error) {
    if (error?.name === "AbortError") setStatusKey("status.folderPickerCancelled");
    else { setStatusKey("status.folderPickerFailed"); showUserError(error); }
  } finally {
    finishImportSession(session);
    completeProjectImportSuggestion(suggestion, name, session.successes > 0 && isCurrentCatalogEpoch(session.epoch));
  }
}

async function importDroppedFiles(event) {
  if (!event.dataTransfer?.types?.includes("Files") && !event.dataTransfer?.files?.length
      && ![...(event.dataTransfer?.items || [])].some((item) => item.kind === "file")) return;
  event.preventDefault();
  event.stopPropagation();
  setGalleryDropOverlay(false);
  const suggestion = captureProjectImportSuggestion();
  const session = beginImportSession();
  if (!session) return;
  let name = "";
  try {
    showProcessing({ kind: "import", state: "running", total: 1, completed: 0, current: "" });
    const dropped = await directFilesFromDrop(event.dataTransfer, session, event.isTrusted);
    if (!await waitForImportSession(session)) return;
    name = importProjectDirectoryName(dropped?.handleEntries || dropped || []);
    if (dropped?.handleEntries) await importHandleEntries(dropped.handleEntries, session);
    else await importFiles(dropped, session);
  } catch (error) { showUserError(error); }
  finally {
    finishImportSession(session); setGalleryDropOverlay(false);
    completeProjectImportSuggestion(suggestion, name, session.successes > 0 && isCurrentCatalogEpoch(session.epoch));
  }
}

function setGalleryDropOverlay(visible) {
  $("#galleryDropOverlay").hidden = !visible;
}

function handleEditorKeydown(event) {
  if (isBusy() || state.importing || isGestureActive() || !state.navigationShortcutsEnabled || isTextEditableTarget(document.activeElement) || hasOpenDialog()) return false;
  if (state.viewMode !== "edit") return false;
  const binding = shortcutFromEvent(event);
  const shortcuts = state.settings?.shortcuts?.bindings || { undo: "Ctrl+Z", redo: "Ctrl+Shift+Z" };
  const enabled = state.settings?.shortcuts?.actions || {};
  const direction = binding === shortcuts.redo ? "redo" : "undo";
  const historyBinding = (binding === shortcuts.undo && enabled.undo !== false) || (binding === shortcuts.redo && enabled.redo !== false);
  if (!currentImageActionPending() && !state.projectReadOnly && currentRecord() && !currentRecord()?.sourceDimensionsChanged && historyBinding) {
    event.preventDefault();
    if (direction === "undo" && undoBoundaryDraft()) return true;
    if (hasDurableHistory()) {
      if (canRestoreProjectHistory(direction)) void restoreProjectHistory(direction);
    } else if (direction === "undo" ? state.historyIndex > 0 : state.historyIndex < state.history.length) {
      void restoreSnapshot(direction === "redo" ? state.historyIndex + 1 : state.historyIndex - 1);
    }
    return true;
  }
  return false;
}

const TOOLBAR_SHORTCUT_BUTTONS = {
  mosaicAreaBucket: "#mosaicAreaBucketTool", mosaicEnclose: "#mosaicEncloseTool", exclusionAreaBucket: "#excludeAreaBucketTool", exclusionEnclose: "#excludeEncloseTool",
  mosaicBrush: "#brushTool", mosaicFill: "#bucketTool",
  boundaryMenu: "#boundaryTool", boundaryRectangle: "#rectangleTool", boundaryPolygon: "#polygonTool", boundaryBrush: "#boundaryBrushTool",
  exclusionBrush: "#eraserTool", exclusionFill: "#excludeBucketTool", exclusionEraser: "#excludeEraserTool",
  singleView: "#singleViewButton", compareView: "#compareViewButton", fitView: "#fitButton",
  flipHorizontal: "#flipHorizontalButton", flipVertical: "#flipVerticalButton", mosaicPreview: "#mosaicPreviewButton",
  mosaicDetectionRanges: '[data-candidate-display-toggle="apply"]', mosaicAppliedRanges: '[data-candidate-effective-toggle="apply"]',
  exclusionDetectionRanges: '[data-candidate-display-toggle="exclude"]', exclusionAppliedRanges: '[data-candidate-effective-toggle="exclude"]',
};
const TOOLBAR_SHORTCUT_CYCLES = {
  cycleMosaicTool: [["brush", "mosaicBrush"], ["bucket", "mosaicFill"], ["area_bucket", "mosaicAreaBucket"], ["area_enclose", "mosaicEnclose"], ["boundary", "boundaryRectangle"], ["polygon", "boundaryPolygon"], ["boundary_brush", "boundaryBrush"]],
  cycleExclusionTool: [["eraser", "exclusionBrush"], ["exclude_bucket", "exclusionFill"], ["exclude_area_bucket", "exclusionAreaBucket"], ["exclude_area_enclose", "exclusionEnclose"], ["exclude_eraser", "exclusionEraser"]],
};

function toolbarShortcutButton(action) {
  const cycle = TOOLBAR_SHORTCUT_CYCLES[action];
  if (cycle) {
    const available = cycle.filter(([, name]) => !$(TOOLBAR_SHORTCUT_BUTTONS[name]).disabled);
    if (!available.length) return null;
    action = available[(available.findIndex(([tool]) => tool === state.tool) + 1) % available.length][1];
  }
  const selector = TOOLBAR_SHORTCUT_BUTTONS[action];
  const button = selector ? $(selector) : null;
  return button && !button.disabled ? button : null;
}

function navigationShortcutAction(event) {
  if (isBusy() || state.importing || isGestureActive() || !state.navigationShortcutsEnabled || hasOpenDialog()) return null;
  const binding = shortcutFromEvent(event);
  const bindings = state.settings?.shortcuts?.bindings || { previous: "ArrowLeft", next: "ArrowRight", previousVisible: "ArrowUp", nextVisible: "ArrowDown", first: "Home", last: "End", reviewAndNext: "Enter", removeImage: "Delete", toggleOverview: "G", undo: "Ctrl+Z", redo: "Ctrl+Shift+Z", renameImage: "F2" };
  const actionForBinding = Object.entries(bindings).find(([, value]) => value === binding)?.[0];
  if (!actionForBinding || state.settings?.shortcuts?.actions?.[actionForBinding] === false) return null;
  const toolbarAction = TOOLBAR_SHORTCUT_BUTTONS[actionForBinding] || TOOLBAR_SHORTCUT_CYCLES[actionForBinding];
  const focusedToolbarButton = document.activeElement?.matches?.("#canvasToolRail button:not(:disabled)");
  const pointerFocusedButton = state.pointerShortcutFocus && document.activeElement?.tagName === "BUTTON"
    && !document.querySelector("[popover]:popover-open:not(#updateNotification)") && $("#boundaryModeMenu").hidden;
  const currentGalleryItem = document.activeElement?.matches("button.gallery-item.current") && document.activeElement.dataset.id === state.currentId;
  const focusedCatalogItem = document.activeElement?.matches("button.gallery-item, button.overview-item");
  if (isEditableTarget(document.activeElement) && !pointerFocusedButton && !(toolbarAction && focusedToolbarButton) && !(actionForBinding === "removeImage" && currentGalleryItem) && !(actionForBinding === "renameImage" && focusedCatalogItem)) return null;
  if (actionForBinding === "toggleOverview") return "toggleOverview";
  if (actionForBinding === "renameImage") {
    const focusedId = document.activeElement?.matches("button.gallery-item, button.overview-item") ? document.activeElement.dataset.id : state.currentId;
    return canRenameCatalogImage(state.images.find((image) => image.id === focusedId)) ? { action: "renameImage", imageId: focusedId } : null;
  }
  if (state.viewMode !== "edit") return null;
  if (toolbarAction) {
    if (event.repeat || currentImageActionPending() || !state.currentImage || !currentRecord()) return null;
    return toolbarShortcutButton(actionForBinding) ? actionForBinding : null;
  }
  if (actionForBinding === "removeImage" && event.repeat) return "removeImageRepeat";
  if (actionForBinding === "removeImage" && !canRemoveCurrentImage()) return null;
  if ((currentImageActionPending() || state.projectReadOnly || currentRecord()?.sourceDimensionsChanged
    || (!currentRecord() && ["undo", "redo"].includes(actionForBinding)))
    && ["reviewAndNext", "undo", "redo"].includes(actionForBinding)) return null;
  return actionForBinding;
}

function handleNavigationKeydown(event) {
  const result = navigationShortcutAction(event);
  if (!result) return false;
  const action = typeof result === "string" ? result : result.action;
  event.preventDefault();
  if (TOOLBAR_SHORTCUT_BUTTONS[action] || TOOLBAR_SHORTCUT_CYCLES[action]) {
    const button = toolbarShortcutButton(action);
    button.click();
    if (TOOLBAR_SHORTCUT_CYCLES[action] && $("#boundaryModeMenu").contains(button)) setBoundaryModeMenuOpen(true);
  } else if (action === "toggleOverview") setViewMode(state.viewMode === "overview" ? "edit" : "overview");
  else if (action === "renameImage") openRenameImageDialog(result.imageId);
  else if (action === "previous") moveCurrentBy(-1);
  else if (action === "next") moveCurrentBy(1);
  else if (action === "previousVisible") moveCurrentBy(-1);
  else if (action === "nextVisible") moveCurrentBy(1);
  else if (action === "first" && galleryFilteredImages()[0]) void selectImage(galleryFilteredImages()[0].id);
  else if (action === "last" && galleryFilteredImages().at(-1)) void selectImage(galleryFilteredImages().at(-1).id);
  else if (action === "reviewAndNext") void reviewAndMoveNext();
  else if (action === "removeImage") void removeImageFromCatalog(state.currentId);
  else if (action === "undo") { if (hasDurableHistory()) { if (canRestoreProjectHistory("undo")) void restoreProjectHistory("undo"); } else if (state.historyIndex > 0) void restoreSnapshot(state.historyIndex - 1); }
  else if (action === "redo") { if (hasDurableHistory()) { if (canRestoreProjectHistory("redo")) void restoreProjectHistory("redo"); } else if (state.historyIndex < state.history.length) void restoreSnapshot(state.historyIndex + 1); }
  return true;
}

function handleWindowKeydown(event) {
  if (handleEditorKeydown(event)) return;
  handleNavigationKeydown(event);
}
