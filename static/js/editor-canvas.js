function canvasSizeForImage(image) {
  releaseMosaicPreview();
  for (const target of [addCanvas, exclusionCanvas, exclusionEraseCanvas, effectiveExclusionCanvas, combinedCanvas, mosaicCanvas]) { target.width = image.width; target.height = image.height; }
  releaseHistoryCanvases();
  addCtx.clearRect(0, 0, image.width, image.height);
  exclusionCtx.clearRect(0, 0, image.width, image.height);
  exclusionEraseCtx.clearRect(0, 0, image.width, image.height);
  state.maskDirty = true;
  state.draftDirty = false;
  state.draftLayerDirty.clear();
  state.draftDirtyRois?.clear();
  state.historyBaseDirty = false;
  state.manualMaskPresent = false;
  state.manualExclusionPresent = false;
  state.manualExclusionErasePresent = false;
  state.manualEnabled = true;
  state.manualExclusionEnabled = true;
  state.manualExclusionEraseEnabled = true;
}

function candidateMaskImage(candidateId) { return state.candidatePaddingPreviewImages?.get(candidateId) || state.candidateImages.get(candidateId); }

function ensureHistoryCanvases() {
  if (!state.currentImage || hasDurableHistory()) { releaseHistoryCanvases(); return false; }
  for (const target of [historyAddCanvas, historyExclusionCanvas, historyExclusionEraseCanvas]) {
    if (target.width !== state.currentImage.width || target.height !== state.currentImage.height) { target.width = state.currentImage.width; target.height = state.currentImage.height; }
  }
  return true;
}
function releaseHistoryCanvases() {
  for (const target of [historyAddCanvas, historyExclusionCanvas, historyExclusionEraseCanvas]) { target.width = 1; target.height = 1; }
}
function clearEditor() {
  state.blinkOverlay?.release();
  if (typeof closeCandidatePadding === "function") closeCandidatePadding();
  closeBoundaryModeMenu({ restoreFocus: true });
  cancelFillWork();
  releaseMosaicPreview();
  state.history = []; state.historyIndex = 0; state.activeStroke = null; state.hover = null; clearBoundaryInteraction();
  state.manualMaskPresent = false; state.manualExclusionPresent = false; state.manualExclusionErasePresent = false; state.manualEnabled = true; state.manualExclusionEnabled = true; state.manualExclusionEraseEnabled = true;
  state.maskDirty = false;
  state.draftDirty = false;
  state.draftLayerDirty.clear();
  state.draftDirtyRois?.clear();
  state.historyBaseDirty = false;
  addCanvas.width = exclusionCanvas.width = exclusionEraseCanvas.width = effectiveExclusionCanvas.width = combinedCanvas.width = mosaicCanvas.width = originalCanvas.width = 1;
  addCanvas.height = exclusionCanvas.height = exclusionEraseCanvas.height = effectiveExclusionCanvas.height = combinedCanvas.height = mosaicCanvas.height = originalCanvas.height = 1;
  releaseHistoryCanvases();
  $("#emptyState").hidden = false;
  $("#currentFileName").textContent = t("editor.none");
  $("#candidateStatus").textContent = t("candidates.unselected");
  renderCandidates(); updateHistoryButtons(); updateNavigationControls(); updateActionButtons(); render(); updateBrushCursor();
}

async function selectImage(imageId, force = false, { saveCurrentDraft = true, preserveView = false, preserveOnFailure = false } = {}) {
  if (state.projectOperationPending || isGestureActive()) return false;
  if ((isBusy() || state.importing || state.candidateBatchPending.size) && !force) return false;
  if (state.currentId === imageId && !force && !state.pendingImageId) return false;
  if (typeof closeCandidatePadding === "function") closeCandidatePadding();
  state.hover = null; updateBrushCursor();
  const generation = ++state.imageGeneration;
  const catalogEpoch = state.catalogEpoch;
  const outgoingId = state.currentId;
  state.pendingImageId = imageId;
  updateActionButtons();
  const record = state.images.find((image) => image.id === imageId);
  if (!record) {
    state.pendingImageId = null; state.pendingImageKey = null; state.pendingCandidateKey = null;
    updateActionButtons();
    return false;
  }
  state.pendingImageKey = imageCacheKey(record);
  state.pendingCandidateKey = candidateCacheKey(imageId, Number(record.candidateRevision || 0));
  const preservedView = preserveView && state.currentId === imageId && state.currentImage ? { ...state.view } : null;
  const imageCached = state.imageCache.has(imageCacheKey(record));
  const candidatesCached = state.candidateBundleCache.has(candidateCacheKey(imageId, Number(record.candidateRevision || 0)));
  if (!imageCached || !candidatesCached) { clearTimeout(state.loadingDelay); state.loadingDelay = null; }
  try {
    if (saveCurrentDraft && outgoingId) await flushDraftSaves([outgoingId]);
    if (!isCurrentGeneration(generation) || !isCurrentCatalogEpoch(catalogEpoch)) return false;
    const [image, candidateBundle] = await Promise.all([
      cachedImage(record),
      loadCandidateBundle(imageId, generation),
    ]);
    if (!isCurrentGeneration(generation) || !isCurrentCatalogEpoch(catalogEpoch)) {
      if (!state.imageCache.has(imageCacheKey(record))) closeBitmap(image);
      if (!state.candidateBundleCache.has(candidateCacheKey(imageId, candidateBundle.candidateRevision))) releaseCandidateBitmapBundle(candidateBundle);
      return false;
    }
    // A tab-local draft is newer than the compact server copy. Otherwise the
    // workspace request and all draft image decodes must finish before the
    // current editor is touched.
    const hasDraft = state.drafts.has(imageId);
    const snapshot = hasDraft ? null : await loadWorkspaceDraft(imageId);
    const draft = hasDraft ? state.drafts.get(imageId) : snapshot.draft;
    const draftImages = await decodeDraftImages(draft);
    try {
      if (!isCurrentGeneration(generation) || !isCurrentCatalogEpoch(catalogEpoch)) {
        if (!state.imageCache.has(imageCacheKey(record))) closeBitmap(image);
        if (!state.candidateBundleCache.has(candidateCacheKey(imageId, candidateBundle.candidateRevision))) releaseCandidateBitmapBundle(candidateBundle);
        return false;
      }
      if (!hasDraft) {
        if (draft) state.drafts.set(imageId, draft); else state.drafts.delete(imageId);
      }
      clearTimeout(state.loadingDelay); state.loadingDelay = null;
      syncCandidateRecord(imageId, candidateBundle.candidates);
      releaseStaleImageVersions(imageId, imageCacheKey(record), candidateCacheKey(imageId, candidateBundle.candidateRevision));
      closeBoundaryModeMenu();
      clearBoundaryInteraction();
      cancelFillWork();
      abortCatalogLoads();
      const previousImage = state.currentImage;
      const previousCandidateImages = state.candidateImages;
      if (state.currentId !== imageId) clearCandidateBlink({ clearRoles: false });
      state.currentId = imageId;
      state.pendingImageId = null; state.pendingImageKey = null; state.pendingCandidateKey = null;
      state.currentImage = image;
      state.candidates = candidateBundle.candidates;
      state.candidateImages = candidateBundle.candidateImages;
      syncResourceOwnership();
      if (previousImage && previousImage !== image && ![...state.imageCache.items].some(([, entry]) => entry.value === previousImage)) closeBitmap(previousImage);
      if (previousCandidateImages !== state.candidateImages
        && ![...state.candidateBundleCache.items].some(([, entry]) => entry.value?.candidateImages === previousCandidateImages)) {
        releaseCandidateBitmapBundle({ candidateImages: previousCandidateImages });
      }
      syncResourceOwnership();
      canvasSizeForImage(record);
      if (!await restoreDraft(imageId, generation, draft, draftImages)) return false;
      for (const role of state.blinkRoleModes.keys()) {
        inheritRoleCandidateDisplayMode(role, candidateDisplayIdsForRole(role));
      }
      if (!hasDraft) {
        state.workspaceDraftRevisions.set(imageId, snapshot.manualRevision);
        const live = state.images.find((image) => image.id === imageId);
        if (live) live.manualRevision = snapshot.manualRevision;
      }
      prepareOriginalImage(); requestMosaicPreview();
      if (preservedView) state.view = preservedView; else fitImage();
      updateBlockSizeDisplay(); refreshMaskStatus();
      $("#emptyState").hidden = true;
      $("#currentFileName").textContent = imageDisplayPath(record);
      updateCandidateStatus();
      renderCandidates(); updateGalleryCurrent(); updateNavigationControls(); updateActionButtons(); render(); clearStatus();
      if (outgoingId && outgoingId !== imageId) releaseInactiveWorkspaceDraft(outgoingId);
      if (hasDurableHistory()) void refreshProjectHistory(imageId);
      prefetchNeighbors(record);
      return true;
    } finally {
      releaseDraftImages(draftImages);
    }
  } catch (error) {
    if (isCurrentGeneration(generation) && isCurrentCatalogEpoch(catalogEpoch)) {
      clearTimeout(state.loadingDelay); state.loadingDelay = null;
      state.pendingImageId = null; state.pendingImageKey = null; state.pendingCandidateKey = null;
      if (error.code === "stale_asset" && !preserveOnFailure) invalidateStaleAsset(imageId);
      if (error.name !== "AbortError") showUserError(error);
      updateActionButtons();
    }
    return false;
  }
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(codedError("image_read_failed")); image.src = source;
  });
}

function imageAssetVersion(record) { return typeof record?.assetVersion === "string" ? record.assetVersion : ""; }
function invalidateStaleAssets(imageIds) {
  const ids = new Set(imageIds);
  if (!ids.size) return;
  abortCatalogLoads();
  const bitmaps = new Set();
  for (const [key] of [...state.imageCache.items]) {
    if (ids.has(key.slice(0, key.indexOf(":")))) bitmaps.add(state.imageCache.take(key));
  }
  for (const [key] of [...state.candidateBundleCache.items]) {
    if (!ids.has(key.slice(0, key.indexOf(":")))) continue;
    for (const bitmap of state.candidateBundleCache.take(key)?.candidateImages?.values() || []) bitmaps.add(bitmap);
  }
  for (const imageId of ids) {
    forgetThumbnail(state.galleryNodes.get(imageId)?.querySelector("img"));
    forgetThumbnail(state.overviewNodes.get(imageId)?.querySelector("img"));
  }
  if (ids.has(state.currentId)) {
    bitmaps.add(state.currentImage);
    for (const bitmap of state.candidateImages.values()) bitmaps.add(bitmap);
  }
  for (const bitmap of bitmaps) closeBitmap(bitmap);
  if (!ids.has(state.currentId)) return;
  closeBoundaryModeMenu({ restoreFocus: true });
  clearCurrentImageSelection();
}

function invalidateStaleAsset(imageId) { invalidateStaleAssets([imageId]); }

async function refreshWorkspaceImages(snapshot, imageIds, { clearWorkspace = false, resetWorkspace = clearWorkspace } = {}) {
  ++state.imageGeneration;
  const ids = new Set(imageIds);
  const currentId = ids.has(state.currentId) ? state.currentId : null;
  invalidateStaleAssets(ids);
  for (const imageId of ids) {
    state.maskStatus.delete(imageId);
    if (!resetWorkspace) continue;
    state.drafts.delete(imageId);
    state.workspaceDraftRevisions.delete(imageId);
    state.projectHistory.delete(imageId);
    clearCandidateMutationState(imageId);
  }
  if (resetWorkspace && currentId) {
    state.removedCandidateIds.clear();
    clearCandidateBlink();
  }
  state.images = snapshot.images || state.images;
  loadReviewedPaths();
  applyProjectSnapshot(snapshot);
  renderCatalogViews();
  if (currentId && state.images.some((image) => image.id === currentId)) {
    clearEditor();
    await selectImage(currentId, true, { saveCurrentDraft: false });
  } else updateNavigationControls();
}
function imageCacheKey(record) { return `${record.id}:${imageAssetVersion(record)}`; }
function candidateCacheKey(imageId, revision) { return `${imageId}:${revision}`; }

async function cachedImage(record) {
  const key = imageCacheKey(record);
  syncResourceOwnership([key]);
  const epoch = state.catalogEpoch; const version = imageAssetVersion(record);
  const cached = state.imageCache.get(key);
  if (cached) return cached;
  const pending = state.imageInflight.get(key);
  if (pending) return pending;
  const controller = new AbortController(); state.catalogLoadControllers.add(controller); state.imageLoadControllers.set(key, controller);
  let request;
  request = fetchBitmap(imageUrl(record), controller.signal).then((image) => {
    if (controller.signal.aborted || !catalogRecordMatches(record, epoch, { version })) { image.close?.(); throw new DOMException("stale catalog", "AbortError"); }
    return state.imageCache.set(key, image);
  }).finally(() => { if (state.imageInflight.get(key) === request) state.imageInflight.delete(key); });
  request.finally(() => { state.catalogLoadControllers.delete(controller); if (state.imageLoadControllers.get(key) === controller) state.imageLoadControllers.delete(key); }).catch(() => {});
  state.imageInflight.set(key, request);
  return request;
}

function prefetchNeighbors(record) {
  for (const neighbor of galleryNavigationNeighbors(record.id)) schedulePrefetch(neighbor);
}

function releaseImageCaches(imageId = null) {
  const matches = (key) => !imageId || key.startsWith(`${imageId}:`);
  for (const [key] of state.imageCache.items) {
    if (!matches(key)) continue;
    state.imageCache.delete(key);
  }
  for (const [key] of state.candidateBundleCache.items) {
    if (!matches(key)) continue;
    state.candidateBundleCache.delete(key);
  }
  for (const key of state.imageInflight.keys()) if (matches(key)) state.imageInflight.delete(key);
  for (const key of state.candidateInflight.keys()) if (matches(key)) state.candidateInflight.delete(key);
  for (const [key, controller] of state.imageLoadControllers) if (matches(key)) { controller.abort(); state.imageLoadControllers.delete(key); }
  for (const [key, controller] of state.candidateLoadControllers) if (matches(key)) { controller.abort(); state.candidateLoadControllers.delete(key); }
}

function releaseStaleImageVersions(imageId, imageKey, candidateKey) {
  for (const [key] of state.imageCache.items) if (key.startsWith(`${imageId}:`) && key !== imageKey) state.imageCache.delete(key);
  for (const [key] of state.candidateBundleCache.items) if (key.startsWith(`${imageId}:`) && key !== candidateKey) state.candidateBundleCache.delete(key);
}

function releaseCandidateBundles(imageId) {
  for (const [key] of state.candidateBundleCache.items) if (key.startsWith(`${imageId}:`)) state.candidateBundleCache.delete(key);
  for (const key of state.candidateInflight.keys()) if (key.startsWith(`${imageId}:`)) state.candidateInflight.delete(key);
  for (const [key, controller] of state.candidateLoadControllers) if (key.startsWith(`${imageId}:`)) { controller.abort(); state.candidateLoadControllers.delete(key); }
  if (state.currentId === imageId) state.candidateImages = new Map();
}

function releaseCandidateBitmap(candidateId) {
  const image = state.candidateImages.get(candidateId);
  if (image) closeBitmap(image);
  state.candidateImages.delete(candidateId);
}

const CANDIDATE_MASK_DECODE_CONCURRENCY = 4;

function invalidateCandidateBundles(imageId) {
  for (const [key, entry] of state.candidateBundleCache.items) {
    const bundle = entry.value;
    if (!key.startsWith(`${imageId}:`)) continue;
    if (bundle.candidateImages === state.candidateImages) continue;
    state.candidateBundleCache.delete(key);
  }
}

function retainCurrentCandidateBundle(imageId, revision) {
  const record = state.images.find((image) => image.id === imageId);
  if (!record) return;
  if (state.currentId !== imageId) { record.candidateRevision = Number(revision || 0); return; }
  const oldKey = candidateCacheKey(imageId, Number(record.candidateRevision || 0));
  const reusable = state.candidateBundleCache.take(oldKey);
  record.candidateRevision = Number(revision || 0);
  if (!reusable) return;
  reusable.candidates = state.candidates;
  reusable.candidateImages = state.candidateImages;
  reusable.candidateRevision = record.candidateRevision;
  state.candidateBundleCache.set(candidateCacheKey(imageId, record.candidateRevision), reusable);
}

async function loadCandidateBundle(imageId, generation, reconciled = false) {
  const record = state.images.find((image) => image.id === imageId);
  const epoch = state.catalogEpoch;
  const version = imageAssetVersion(record);
  const knownRevision = Number(record?.candidateRevision || 0);
  const knownKey = candidateCacheKey(imageId, knownRevision);
  syncResourceOwnership([], [knownKey]);
  const pending = state.candidateInflight.get(knownKey);
  if (pending) return pending;
  let request;
  request = (async () => {
    const controller = new AbortController(); state.catalogLoadControllers.add(controller); state.candidateLoadControllers.set(knownKey, controller);
    let candidateImages;
    try {
      const candidateData = await api(`/api/candidates/${encodeURIComponent(imageId)}`, { signal: controller.signal });
      if (!Array.isArray(candidateData.candidates) || !candidateData.candidates.every((candidate) => typeof candidate?.id === "string" && validCandidateTokens(candidate)) || !Number.isInteger(candidateData.candidateRevision)) {
        throw codedError("response_invalid");
      }
      if (controller.signal.aborted || !catalogRecordMatches(record, epoch, { version })) throw new DOMException("stale catalog", "AbortError");
      const revision = Number(candidateData.candidateRevision);
      const cacheKey = candidateCacheKey(imageId, revision);
      if (state.pendingImageId === imageId || (state.currentId === imageId && isCurrentGeneration(generation))) state.pendingCandidateKey = cacheKey;
      const cached = state.candidateBundleCache.get(cacheKey);
      if (cached) { record.candidateRevision = revision; return cached; }
      candidateImages = new Map();
      const pendingCandidates = [...candidateData.candidates];
      const workers = Array.from({ length: Math.min(CANDIDATE_MASK_DECODE_CONCURRENCY, pendingCandidates.length) }, async () => {
        while (pendingCandidates.length) {
          const candidate = pendingCandidates.shift();
          let bitmap;
          try {
            bitmap = await fetchBitmap(maskUrl(imageId, candidate.id, revision), controller.signal);
            if (controller.signal.aborted) { closeBitmap(bitmap); throw new DOMException("candidate load aborted", "AbortError"); }
            candidateImages.set(candidate.id, bitmap);
          }
          catch (error) { controller.abort(); throw error; }
        }
      });
      const settled = await Promise.allSettled(workers);
      const failed = settled.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      if (controller.signal.aborted || !catalogRecordMatches(record, epoch, { version })) throw new DOMException("stale catalog", "AbortError");
      record.candidateRevision = revision;
      const bundle = { candidates: candidateData.candidates, candidateImages, candidateRevision: revision };
      candidateImages = null;
      state.resourceCandidateKeys.add(cacheKey);
      return state.candidateBundleCache.set(cacheKey, bundle);
    } catch (error) {
      if (candidateImages) releaseCandidateBitmapBundle({ candidateImages });
      if (error.status === 404 && !reconciled && isCurrentGeneration(generation)) {
        state.candidateInflight.delete(knownKey);
        return loadCandidateBundle(imageId, generation, true);
      }
      throw error;
    } finally {
      state.catalogLoadControllers.delete(controller);
      if (state.candidateLoadControllers.get(knownKey) === controller) state.candidateLoadControllers.delete(knownKey);
    }
  })().finally(() => {
    if (state.candidateInflight.get(knownKey) === request) state.candidateInflight.delete(knownKey);
    syncResourceOwnership();
  });
  state.candidateInflight.set(knownKey, request);
  return request;
}

async function reconcileCurrentCandidates(imageId, generation) {
  try {
    const bundle = await loadCandidateBundle(imageId, generation);
    if (state.currentId !== imageId || !isCurrentGeneration(generation)) return false;
    if (typeof closeCandidatePadding === "function") closeCandidatePadding();
    state.candidates = bundle.candidates;
    state.candidateImages = bundle.candidateImages;
    invalidateMaskComposition();
    const presence = manualLayerPresence();
    const visibleIds = new Set(bundle.candidates.filter((candidate) => !state.removedCandidateIds.has(candidate.id)).map((candidate) => candidate.id));
    if (state.manualMaskPresent) visibleIds.add("manual:apply");
    if (presence.hasManualExclude) visibleIds.add("manual:exclude");
    if (presence.hasManualExclusionErase) visibleIds.add("manual:excludeErase");
    for (const id of [...state.blinkCandidateIds]) if (!visibleIds.has(id)) {
      state.blinkCandidateIds.delete(id); state.blinkModes.delete(id);
    }
    for (const role of ["apply", "exclude"]) {
      const ids = bundle.candidates.filter((candidate) => candidate.role === role && !state.removedCandidateIds.has(candidate.id)).map((candidate) => candidate.id);
      inheritRoleCandidateDisplayMode(role, ids);
    }
    syncCandidateBlinkTimer();
    const record = state.images.find((image) => image.id === imageId);
    if (record) {
      const visible = bundle.candidates.filter((candidate) => !state.removedCandidateIds.has(candidate.id));
      record.candidateCount = visible.length;
      record.enabledCandidateCount = visible.filter((candidate) => candidate.enabled && candidate.role !== "exclude").length;
      record.candidateRevision = bundle.candidateRevision;
    }
    invalidateCandidateBundles(imageId);
    refreshMaskStatus(true); updateCandidateStatus(); requestMosaicPreview(); renderCandidates(); render();
    return true;
  } finally {
    if (state.currentId === imageId && isCurrentGeneration(generation) && state.pendingImageId !== imageId) {
      state.pendingCandidateKey = null;
      syncResourceOwnership();
    }
  }
}


function canvasHasPixels(context, target, roi = null) {
  const pixels = roi
    ? context.getImageData(roi.left, roi.top, roi.right - roi.left, roi.bottom - roi.top).data
    : context.getImageData(0, 0, target.width, target.height).data;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index]) return true;
  return false;
}

function syncCandidateRecord(imageId, candidates) {
  const record = state.images.find((image) => image.id === imageId);
  if (!record) return;
  const visible = candidates.filter((candidate) => !state.removedCandidateIds.has(candidate.id));
  record.candidateCount = visible.length;
  record.enabledCandidateCount = visible.filter((candidate) => candidate.enabled && candidate.role !== "exclude").length;
}

function syncCurrentCandidateRecord() { syncCandidateRecord(state.currentId, state.candidates); }

function syncStoredMaskStatus(imageId, candidates) {
  const draft = state.drafts.get(imageId);
  if (!draft) return;
  const record = state.images.find((image) => image.id === imageId);
  if (draft.hasEffectiveMask === true || Number(draft.candidateRevision || 0) === Number(record?.candidateRevision || 0)) {
    state.maskStatus.set(imageId, draft.hasEffectiveMask === true);
  } else {
    state.maskStatus.delete(imageId);
  }
}

async function refreshCandidateRecord(imageId, syncMask = false) {
  const data = await api(`/api/candidates/${encodeURIComponent(imageId)}`);
  syncCandidateRecord(imageId, data.candidates);
  if (syncMask) syncStoredMaskStatus(imageId, data.candidates);
  return data.candidates;
}

function updateCandidateStatus() {
  const status = $("#candidateStatus");
  if (!state.currentId) { status.textContent = t("candidates.unselected"); return; }
  const visibleCount = state.candidates.filter((candidate) => !state.removedCandidateIds.has(candidate.id)).length;
  if (state.manualMaskPresent) {
    status.textContent = visibleCount
      ? t("candidates.countWithManual", { count: visibleCount })
      : t("candidates.manualOnly");
    return;
  }
  status.textContent = visibleCount ? t("candidates.count", { count: visibleCount }) : t("candidates.none");
}

function canvasToDataUrl(target) {
  return new Promise((resolve, reject) => target.toBlob((blob) => {
    if (!blob) return reject(codedError("internal_error"));
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(codedError("internal_error"));
    reader.readAsDataURL(blob);
  }, "image/png"));
}

function releaseDraftImages(images) {
  for (const image of images || []) closeBitmap(image);
}

async function decodeDraftImages(draft) {
  if (!draft) return [null, null, null, null, null, null];
  const historyBase = hasDurableHistory() ? {} : draft.historyBase || {};
  const results = await Promise.allSettled([draft.add, draft.exclusion, draft.exclusionErase, historyBase.add, historyBase.exclusion, historyBase.exclusionErase]
    .map((source) => source ? loadImage(source) : null));
  const failure = results.find((result) => result.status === "rejected");
  if (failure) {
    releaseDraftImages(results.filter((result) => result.status === "fulfilled").map((result) => result.value));
    throw failure.reason;
  }
  return results.map((result) => result.value);
}

async function saveDraft(historyIndexOverride = null, effectiveMask = null) {
  if (!state.currentId || !state.currentImage || !state.draftDirty) return;
  const imageId = state.currentId;
  const catalogEpoch = state.catalogEpoch;
  const dirtyLayers = new Set(state.draftLayerDirty);
  const dirtyRois = Object.fromEntries([...(state.draftDirtyRois || [])]);
  const keepLocalHistory = !hasDurableHistory();
  if (!keepLocalHistory) releaseHistoryCanvases();
  const historyBaseDirty = keepLocalHistory && state.historyBaseDirty;
  const snapshot = {
    manualEnabled: state.manualEnabled, manualExclusionEnabled: state.manualExclusionEnabled, manualExclusionEraseEnabled: state.manualExclusionEraseEnabled,
    manualMaskPresent: state.manualMaskPresent, manualExclusionForced: state.manualExclusionForced,
    candidateRevision: Number(currentRecord()?.candidateRevision || 0), removedCandidateIds: [...state.removedCandidateIds],
    history: keepLocalHistory ? state.history.map((stroke) => ({ ...stroke, points: stroke.points?.map((point) => ({ ...point })), spans: stroke.spans ? [...stroke.spans] : undefined, editorState: stroke.editorState ? structuredClone(stroke.editorState) : undefined })) : [],
    historyIndex: keepLocalHistory ? (historyIndexOverride ?? state.historyIndex) : 0,
    historyRemovedCandidateIds: keepLocalHistory ? [...(state.historyRemovedCandidateIds || [])] : [],
    historyCandidateIds: keepLocalHistory ? [...(state.historyCandidateIds || [])] : [],
    historyEditorState: keepLocalHistory && state.historyEditorState ? structuredClone(state.historyEditorState) : null,
    hasEffectiveMask: effectiveMask ?? hasEffectiveMask(), defaultManualExclusionForced: state.settings?.detection?.exclude_forced_default !== false,
  };
  state.draftDirty = false;
  state.draftLayerDirty.clear();
  state.draftDirtyRois?.clear();
  state.historyBaseDirty = false;
  flushMaskComposition();
  const layers = {
    add: [addCtx, addCanvas], exclusion: [exclusionCtx, exclusionCanvas], exclusionErase: [exclusionEraseCtx, exclusionEraseCanvas],
  };
  const layerPresent = { add: state.manualMaskPresent, exclusion: state.manualExclusionPresent, exclusionErase: state.manualExclusionErasePresent };
  const encoded = {};
  const encodedHistoryBase = {};
  const snapshots = [];
  for (const layer of dirtyLayers) {
    const [context, target] = layers[layer] || [];
    if (!target) continue;
    snapshots.push(Promise.resolve(layerPresent[layer] ? canvasToDataUrl(target) : "").then((value) => { encoded[layer] = value; }));
  }
  if (historyBaseDirty) {
    for (const [layer, context, target] of [["add", historyAddCanvas.getContext("2d"), historyAddCanvas], ["exclusion", historyExclusionCanvas.getContext("2d"), historyExclusionCanvas], ["exclusionErase", historyExclusionEraseCanvas.getContext("2d"), historyExclusionEraseCanvas]]) {
      snapshots.push(Promise.resolve(canvasHasPixels(context, target) ? canvasToDataUrl(target) : "").then((value) => { encodedHistoryBase[layer] = value; }));
    }
  }
  // Start observing encoder failures immediately, even while an earlier save
  // owns this image's write chain.
  const encodedLayers = Promise.all(snapshots);
  encodedLayers.catch(() => {});
  const previousSave = state.draftSaveChains.get(imageId) || Promise.resolve();
  const save = previousSave.catch(() => {}).then(async () => {
    await encodedLayers;
    const previous = state.drafts.get(imageId) || {};
    const retained = { ...previous };
    if (!keepLocalHistory) { delete retained.history; delete retained.historyIndex; delete retained.historyBase; }
    const hasAdd = encoded.add ?? retained.add ?? "";
    const hasExclusion = encoded.exclusion ?? retained.exclusion ?? "";
    const hasExclusionErase = encoded.exclusionErase ?? retained.exclusionErase ?? "";
    if (!hasAdd && !hasExclusion && !hasExclusionErase && snapshot.history.length === 0 && snapshot.removedCandidateIds.length === 0 && snapshot.manualExclusionForced === snapshot.defaultManualExclusionForced) {
      state.drafts.delete(imageId);
      if (keepLocalHistory) void queueWorkspaceDraft(imageId);
      else await queueWorkspaceDraft(imageId, true);
      return;
    }
    const pendingLayers = new Set(previous.dirtyLayers || []);
    dirtyLayers.forEach((layer) => pendingLayers.add(layer));
    const pendingRois = { ...(previous.dirtyRois || {}) };
    for (const [layer, roi] of Object.entries(dirtyRois)) {
      const earlier = pendingRois[layer];
      pendingRois[layer] = earlier ? {
        left: Math.min(earlier.left, roi.left), top: Math.min(earlier.top, roi.top),
        right: Math.max(earlier.right, roi.right), bottom: Math.max(earlier.bottom, roi.bottom),
      } : roi;
    }
    state.drafts.set(imageId, {
      ...retained,
      add: hasAdd,
      exclusion: hasExclusion,
      exclusionErase: hasExclusionErase,
      manualEnabled: snapshot.manualEnabled, manualExclusionEnabled: snapshot.manualExclusionEnabled, manualExclusionEraseEnabled: snapshot.manualExclusionEraseEnabled, manualMaskPresent: snapshot.manualMaskPresent,
      manualExclusionForced: snapshot.manualExclusionForced,
      candidateRevision: snapshot.candidateRevision,
      hasEffectiveMask: snapshot.hasEffectiveMask,
      removedCandidateIds: snapshot.removedCandidateIds,
      ...(keepLocalHistory ? {
        history: snapshot.history,
        historyIndex: snapshot.historyIndex,
        historyBase: {
          ...retained.historyBase,
          add: encodedHistoryBase.add ?? retained.historyBase?.add ?? "",
          exclusion: encodedHistoryBase.exclusion ?? retained.historyBase?.exclusion ?? "",
          exclusionErase: encodedHistoryBase.exclusionErase ?? retained.historyBase?.exclusionErase ?? "",
          removedCandidateIds: snapshot.historyRemovedCandidateIds,
          candidateIds: snapshot.historyCandidateIds,
          editorState: snapshot.historyEditorState,
        },
      } : {}),
      dirtyLayers: [...pendingLayers], dirtyRois: pendingRois,
    });
    if (keepLocalHistory) void queueWorkspaceDraft(imageId);
    else void queueWorkspaceDraft(imageId, true, { dirtyLayers: [...dirtyLayers], dirtyRois }).catch(showUserError);
  }).catch((error) => {
    if (state.currentId === imageId && isCurrentCatalogEpoch(catalogEpoch)) {
      markDraftDirty(...dirtyLayers);
      for (const [layer, roi] of Object.entries(dirtyRois)) markDraftDirtyRoi(layer, roi);
      state.historyBaseDirty ||= historyBaseDirty;
    }
    throw error;
  });
  state.draftSaveChains.set(imageId, save);
  save.finally(() => {
    if (state.draftSaveChains.get(imageId) === save) state.draftSaveChains.delete(imageId);
    releaseInactiveWorkspaceDraft(imageId);
  }).catch(() => {});
  return save;
}

async function restoreDraft(imageId, generation, draft = state.drafts.get(imageId), decodedImages = null) {
  const ownsImages = decodedImages === null;
  const images = decodedImages || await decodeDraftImages(draft);
  try {
    if (state.currentId !== imageId || state.imageGeneration !== generation) return false;
    state.history = []; state.historyIndex = 0; state.activeStroke = null;
  state.manualEnabled = draft?.manualEnabled !== false;
  state.manualExclusionEnabled = draft?.manualExclusionEnabled !== false;
  state.manualExclusionEraseEnabled = draft?.manualExclusionEraseEnabled !== false;
  state.manualExclusionForced = draft?.manualExclusionForced ?? (state.settings?.detection?.exclude_forced_default !== false);
  state.manualMaskPresent = false;
  state.manualExclusionPresent = false;
  state.manualExclusionErasePresent = false;
  const candidateRevisionMatches = !draft || Number(draft.candidateRevision) === Number(currentRecord()?.candidateRevision || 0);
  const currentCandidateIds = new Set(state.candidates.map((candidate) => candidate.id));
  // A new auto-detection revision replaces candidate IDs.  Keep removals for
  // IDs that still exist, rather than restoring a deleted boundary candidate.
  const retainedRemovedIds = (draft?.removedCandidateIds || []).filter((id) => currentCandidateIds.has(id));
  state.removedCandidateIds = new Set(retainedRemovedIds);
  // A force reload can keep the same backing store dimensions. Clear every
  // live manual layer before restoring, otherwise absent pixels retain the
  // previous image's mosaic/exclusion data.
  addCtx.clearRect(0, 0, addCanvas.width, addCanvas.height);
  exclusionCtx.clearRect(0, 0, exclusionCanvas.width, exclusionCanvas.height);
  exclusionEraseCtx.clearRect(0, 0, exclusionEraseCanvas.width, exclusionEraseCanvas.height);
  if (!draft) { resetHistoryToCurrentManualMask(); updateCandidateStatus(); renderCandidates(); return true; }
  const [addImage, exclusionImage, exclusionEraseImage, historyAddImage, historyExclusionImage, historyExclusionEraseImage] = images;
    if (addImage) addCtx.drawImage(addImage, 0, 0);
    if (exclusionImage) exclusionCtx.drawImage(exclusionImage, 0, 0);
    if (exclusionEraseImage) exclusionEraseCtx.drawImage(exclusionEraseImage, 0, 0);
    state.manualMaskPresent = draft.manualMaskPresent ?? Boolean(addImage);
    state.manualExclusionPresent = Boolean(exclusionImage);
    state.manualExclusionErasePresent = Boolean(exclusionEraseImage);
    if (!hasDurableHistory() && Array.isArray(draft.history) && draft.historyBase && ensureHistoryCanvases()) {
      historyAddCanvas.getContext("2d").clearRect(0, 0, historyAddCanvas.width, historyAddCanvas.height);
      historyExclusionCanvas.getContext("2d").clearRect(0, 0, historyExclusionCanvas.width, historyExclusionCanvas.height);
      historyExclusionEraseCanvas.getContext("2d").clearRect(0, 0, historyExclusionEraseCanvas.width, historyExclusionEraseCanvas.height);
      if (historyAddImage) historyAddCanvas.getContext("2d").drawImage(historyAddImage, 0, 0);
      if (historyExclusionImage) historyExclusionCanvas.getContext("2d").drawImage(historyExclusionImage, 0, 0);
      if (historyExclusionEraseImage) historyExclusionEraseCanvas.getContext("2d").drawImage(historyExclusionEraseImage, 0, 0);
      const originalHistory = draft.history.map((stroke) => ({ ...stroke, points: stroke.points?.map((point) => ({ ...point })), spans: stroke.spans ? [...stroke.spans] : undefined, editorState: stroke.editorState ? structuredClone(stroke.editorState) : undefined }));
      const candidateOperation = (stroke) => ["removeCandidates", "restoreCandidates", "addCandidates"].includes(stroke.kind);
      state.history = candidateRevisionMatches ? originalHistory : originalHistory.filter((stroke) => !candidateOperation(stroke));
      state.historyRemovedCandidateIds = new Set(candidateRevisionMatches
        ? (draft.historyBase.removedCandidateIds || []).filter((id) => currentCandidateIds.has(id))
        : retainedRemovedIds);
      state.historyCandidateIds = new Set(candidateRevisionMatches ? (draft.historyBase.candidateIds || state.candidates.map((candidate) => candidate.id)) : state.candidates.map((candidate) => candidate.id));
      state.historyEditorState = candidateRevisionMatches && draft.historyBase.editorState ? structuredClone(draft.historyBase.editorState) : historyEditorState();
      const oldIndex = Math.max(0, Math.min(originalHistory.length, Number(draft.historyIndex) || 0));
      state.historyIndex = candidateRevisionMatches ? Math.min(state.history.length, oldIndex) : originalHistory.slice(0, oldIndex).filter((stroke) => !candidateOperation(stroke)).length;
      rebuildManualMaskFromHistory(); updateHistoryButtons();
      state.historyBaseDirty = false;
    } else resetHistoryToCurrentManualMask();
  state.draftDirty = false; state.draftLayerDirty.clear();
  refreshMaskStatus(true); updateCandidateStatus(); requestMosaicPreview(); renderCandidates(); render();
    return true;
  } finally {
    if (ownsImages) releaseDraftImages(images);
  }
}

const COMPARE_SPLIT_STORAGE_KEY = "mozarie.compareSplit";
const COMPARE_MIN_PANE_PX = 160;

function compareSplitLimits(width = stage.clientWidth) {
  const fixed = width < COMPARE_MIN_PANE_PX * 2;
  const minimum = fixed ? .5 : COMPARE_MIN_PANE_PX / width;
  return { fixed, minimum, maximum: fixed ? .5 : 1 - minimum };
}

function clampCompareSplit(value, width = stage.clientWidth) {
  const limits = compareSplitLimits(width);
  return limits.fixed ? .5 : Math.max(limits.minimum, Math.min(limits.maximum, value));
}

function restoreCompareSplit() {
  const stored = Number(localStorage.getItem(COMPARE_SPLIT_STORAGE_KEY));
  if (Number.isFinite(stored) && stored > 0 && stored < 1) state.compareSplit = clampCompareSplit(stored);
  else state.compareSplit = clampCompareSplit(state.compareSplit);
}

function persistCompareSplit() { localStorage.setItem(COMPARE_SPLIT_STORAGE_KEY, String(state.compareSplit)); }

function compareSplitX(width = stage.clientWidth) { return Math.round(width * clampCompareSplit(state.compareSplit, width)); }

function comparePaneBounds(width = stage.clientWidth) {
  if (state.displayMode !== "compare") return [{ offset: 0, width }];
  const split = compareSplitX(width);
  return [{ offset: 0, width: split }, { offset: split, width: width - split }];
}

function compareSideOffset(side, width = stage.clientWidth) {
  return state.displayMode === "compare" && side === "right" ? compareSplitX(width) : 0;
}

function compareEventSide(event, rect = canvas.getBoundingClientRect()) {
  return state.displayMode === "compare" && event.clientX - rect.left >= compareSplitX(rect.width) ? "right" : "left";
}

function compareEventOffset(event, rect = canvas.getBoundingClientRect()) {
  return compareSideOffset(compareEventSide(event, rect), rect.width);
}

function updateCompareSplitter() {
  const splitter = $("#compareSplitter");
  if (!splitter) return;
  const visible = state.displayMode === "compare";
  stage.dataset.displayMode = state.displayMode;
  const width = stage.clientWidth;
  const limits = compareSplitLimits(width);
  state.compareSplit = clampCompareSplit(state.compareSplit, width);
  splitter.hidden = !visible;
  splitter.style.setProperty("--compare-split", `${state.compareSplit * 100}%`);
  splitter.setAttribute("aria-disabled", String(limits.fixed));
  splitter.setAttribute("aria-valuemin", String(Math.round(limits.minimum * 100)));
  splitter.setAttribute("aria-valuemax", String(Math.round(limits.maximum * 100)));
  splitter.setAttribute("aria-valuenow", String(Math.round(state.compareSplit * 100)));
}

function setDisplayMode(mode) {
  const displayMode = mode === "compare" ? "compare" : "single";
  if (state.displayMode === displayMode) return;
  state.displayMode = displayMode;
  const single = $("#singleViewButton"); const compare = $("#compareViewButton");
  single.classList.toggle("active", displayMode === "single"); compare.classList.toggle("active", displayMode === "compare");
  single.setAttribute("aria-pressed", String(displayMode === "single")); compare.setAttribute("aria-pressed", String(displayMode === "compare"));
  updateCompareSplitter();
  fitImage();
}

function fitImage() {
  if (!state.currentImage) return;
  const inset = { left: 20, right: 20, top: Math.max(58, toolRail.offsetHeight + 12), bottom: 62 };
  const panelWidth = Math.min(...comparePaneBounds().map((pane) => pane.width));
  const width = Math.max(1, panelWidth - inset.left - inset.right);
  const height = Math.max(1, stage.clientHeight - inset.top - inset.bottom);
  state.view.scale = Math.min(width / state.currentImage.width, height / state.currentImage.height);
  state.view.x = inset.left + (width - state.currentImage.width * state.view.scale) / 2;
  state.view.y = inset.top + (height - state.currentImage.height * state.view.scale) / 2;
  render(); updateBrushCursor();
}

function resizeRenderCanvas() {
  const width = stage.clientWidth; const height = stage.clientHeight; const dpr = window.devicePixelRatio || 1;
  if (renderedWidth === width && renderedHeight === height && canvas.width === Math.round(width * dpr)) return;
  renderedWidth = width; renderedHeight = height;
  canvas.width = Math.max(1, Math.round(width * dpr)); canvas.height = Math.max(1, Math.round(height * dpr));
  layerCanvas.width = canvas.width; layerCanvas.height = canvas.height;
  boundaryOverlayCanvas.width = canvas.width; boundaryOverlayCanvas.height = canvas.height;
  updateCompareSplitter();
  render(); updateBrushCursor();
}

function setCssTransform(context) { const dpr = window.devicePixelRatio || 1; context.setTransform(dpr, 0, 0, dpr, 0, 0); }

function desiredFlipHorizontal(record = currentRecord()) { return record?.flipH === true; }
function desiredFlipVertical(record = currentRecord()) { return record?.flipV === true; }
function effectiveFlipHorizontal(record = currentRecord()) { return desiredFlipHorizontal(record) !== (record?.sourceFlipH === true); }
function effectiveFlipVertical(record = currentRecord()) { return desiredFlipVertical(record) !== (record?.sourceFlipV === true); }

function transformImagePoint(point, record = currentRecord()) {
  if (!state.currentImage) return point;
  return {
    x: desiredFlipHorizontal(record) ? state.currentImage.width - point.x : point.x,
    y: desiredFlipVertical(record) ? state.currentImage.height - point.y : point.y,
  };
}

function inverseTransformImagePoint(point, record = currentRecord()) { return transformImagePoint(point, record); }

function applyImageDrawTransform(target, offset = 0, record = currentRecord()) {
  target.translate(offset + state.view.x, state.view.y);
  target.scale(state.view.scale, state.view.scale);
  if (desiredFlipHorizontal(record)) { target.translate(state.currentImage.width, 0); target.scale(-1, 1); }
  if (desiredFlipVertical(record)) { target.translate(0, state.currentImage.height); target.scale(1, -1); }
}

function releaseMosaicPreview() {
  state.mosaicPreviewGeneration += 1;
  state.mosaicWorker?.postMessage?.({ type: "release" });
  state.mosaicWorker?.terminate?.();
  state.mosaicWorker = null;
  state.mosaicWorkerBusy = false;
  state.mosaicPending = null;
  state.mosaicPreviewRoi = null;
  state.mosaicPreviewFull = false;
  state.mosaicInFlightSourceId = "";
  state.mosaicInFlightGeneration = 0;
  state.mosaicSourceImage = null;
  state.mosaicSourceId = "";
  state.mosaicSourcePromise = null;
  mosaicCanvas.width = mosaicCanvas.height = 1;
}

function prepareOriginalImage() {
  if (!state.currentImage) return;
  originalCanvas.width = state.currentImage.width; originalCanvas.height = state.currentImage.height;
  originalCtx.clearRect(0, 0, originalCanvas.width, originalCanvas.height);
  originalCtx.save();
  const record = currentRecord();
  if (record?.sourceFlipH === true) { originalCtx.translate(originalCanvas.width, 0); originalCtx.scale(-1, 1); }
  if (record?.sourceFlipV === true) { originalCtx.translate(0, originalCanvas.height); originalCtx.scale(1, -1); }
  originalCtx.drawImage(state.currentImage, 0, 0); originalCtx.restore();
}

function mosaicPreviewFailed() {
  if (!state.mosaicPreviewFailureReported) {
    state.mosaicPreviewFailureReported = true;
    if (typeof showUserError === "function") showUserError({ code: "mosaic_preview_failed" }, $("#mosaicPreviewButton"));
  }
  state.mosaicPreviewEnabled = false;
  const button = $("#mosaicPreviewButton"); button?.classList?.remove?.("active"); button?.setAttribute?.("aria-pressed", "false");
  releaseMosaicPreview();
  render();
}

function createMosaicWorker() {
  if (state.mosaicWorker) return state.mosaicWorker;
  try {
    const worker = state.mosaicWorker = new Worker("/js/masked-mosaic-worker.js");
    worker.onmessage = ({ data }) => {
      if (state.mosaicWorker !== worker) { data.output?.close?.(); return; }
      const activeFrame = data.sourceId === state.mosaicInFlightSourceId && data.generation === state.mosaicInFlightGeneration;
      if (data.type === "error") {
        if (activeFrame || (state.mosaicWorkerBusy && !state.mosaicInFlightGeneration)) mosaicPreviewFailed();
        return;
      }
      if (data.type !== "frame") return;
      if (!activeFrame) { data.output?.close?.(); return; }
      const hasPending = Boolean(state.mosaicPending);
      state.mosaicWorkerBusy = false;
      state.mosaicPending = false;
      state.mosaicInFlightSourceId = "";
      state.mosaicInFlightGeneration = 0;
      let paintFailed = false;
      try {
        if (state.currentImage && data.sourceId === state.mosaicSourceId && data.generation === state.mosaicPreviewGeneration) {
          if (data.patch) {
            mosaicCtx.clearRect(data.left, data.top, data.width, data.height);
            mosaicCtx.drawImage(data.output, data.left, data.top);
          } else {
            mosaicCtx.clearRect(0, 0, originalCanvas.width, originalCanvas.height);
            mosaicCtx.drawImage(data.output, 0, 0);
          }
          render();
        }
      } catch { paintFailed = true; } finally { data.output?.close?.(); }
      if (paintFailed) return mosaicPreviewFailed();
      if (hasPending) void rebuildMosaicPreview();
    };
    worker.onerror = () => { if (state.mosaicWorker === worker) mosaicPreviewFailed(); };
    return worker;
  } catch {
    mosaicPreviewFailed(); return null;
  }
}

async function ensureMosaicPreviewSource(worker) {
  if (state.mosaicSourceImage === state.currentImage && state.mosaicSourceId) return state.mosaicSourceId;
  if (state.mosaicSourcePromise) return state.mosaicSourcePromise;
  const image = state.currentImage;
  const sourceGeneration = ++state.mosaicPreviewGeneration;
  const sourceId = `${state.imageGeneration}:${state.currentId}:${sourceGeneration}`;
  let sourcePromise;
  sourcePromise = (async () => {
    let source = null;
    try {
      if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") throw new Error("preview APIs unavailable");
      source = await createImageBitmap(originalCanvas);
      if (state.currentImage !== image || state.mosaicWorker !== worker) { source.close?.(); return ""; }
      worker.postMessage({ type: "source", sourceId, source, generation: sourceGeneration }, [source]);
      source = null;
      state.mosaicSourceImage = image; state.mosaicSourceId = sourceId;
      return sourceId;
    } catch {
      source?.close?.();
      if (state.currentImage === image && state.mosaicWorker === worker) mosaicPreviewFailed();
      return "";
    } finally { if (state.mosaicSourcePromise === sourcePromise) state.mosaicSourcePromise = null; }
  })();
  state.mosaicSourcePromise = sourcePromise;
  return sourcePromise;
}

function mergeMosaicPreviewRoi(current, next) {
  if (!next) return current;
  if (!current) return { ...next };
  return {
    left: Math.min(current.left, next.left), top: Math.min(current.top, next.top),
    right: Math.max(current.right, next.right), bottom: Math.max(current.bottom, next.bottom),
  };
}

function takeMosaicPreviewRequest() {
  const full = state.mosaicPreviewFull === true;
  const roi = state.mosaicPreviewRoi;
  state.mosaicPreviewRoi = null;
  state.mosaicPreviewFull = false;
  return { full, roi: full ? null : roi };
}

async function rebuildMosaicPreview() {
  if (!state.mosaicPreviewEnabled || !state.currentImage) return;
  if (mosaicCanvas.width !== state.currentImage.width || mosaicCanvas.height !== state.currentImage.height) {
    mosaicCanvas.width = state.currentImage.width; mosaicCanvas.height = state.currentImage.height;
  }
  if (state.mosaicWorkerBusy) { state.mosaicPending = true; return; }
  const worker = createMosaicWorker(); if (!worker) return;
  state.mosaicWorkerBusy = true;
  const sourceId = await ensureMosaicPreviewSource(worker);
  if (!sourceId || !state.mosaicPreviewEnabled || state.mosaicWorker !== worker) { state.mosaicWorkerBusy = false; return; }
  // Requests received while the source bitmap was being prepared are already
  // represented by the latest dirty rectangle below, so one current render is
  // sufficient.
  state.mosaicPending = false;
  const { full, roi } = takeMosaicPreviewRequest();
  if (full) flushMaskComposition();
  const generation = ++state.mosaicPreviewGeneration;
  state.mosaicInFlightSourceId = sourceId;
  state.mosaicInFlightGeneration = generation;
  let mask = null;
  try {
    if (roi) mask = await createImageBitmap(combinedCanvas, roi.left, roi.top, roi.right - roi.left, roi.bottom - roi.top);
    else mask = await createImageBitmap(combinedCanvas);
    if (state.mosaicWorker !== worker || !state.mosaicPreviewEnabled) { mask.close?.(); state.mosaicWorkerBusy = false; state.mosaicInFlightSourceId = ""; state.mosaicInFlightGeneration = 0; return; }
    if (state.mosaicPending) {
      mask.close?.(); state.mosaicWorkerBusy = false; state.mosaicInFlightSourceId = ""; state.mosaicInFlightGeneration = 0;
      if (full) { state.mosaicPreviewFull = true; state.mosaicPreviewRoi = null; }
      else if (!state.mosaicPreviewFull) state.mosaicPreviewRoi = mergeMosaicPreviewRoi(roi, state.mosaicPreviewRoi);
      state.mosaicPending = false; void rebuildMosaicPreview();
      return;
    }
    worker.postMessage(roi
      ? { type: "patch", sourceId, mask, left: roi.left, top: roi.top, width: roi.right - roi.left, height: roi.bottom - roi.top, blockSize: calculatedBlockSize(), generation }
      : { type: "render", sourceId, mask, width: originalCanvas.width, height: originalCanvas.height, blockSize: calculatedBlockSize(), generation }, [mask]);
    mask = null;
  } catch { mask?.close?.(); state.mosaicWorkerBusy = false; state.mosaicInFlightSourceId = ""; state.mosaicInFlightGeneration = 0; mosaicPreviewFailed(); }
}

function requestMosaicPreview(roi = null) {
  if (!state.mosaicPreviewEnabled || !state.currentImage) return;
  if (roi) state.mosaicPreviewRoi = mergeMosaicPreviewRoi(state.mosaicPreviewRoi, roi);
  else { state.mosaicPreviewFull = true; state.mosaicPreviewRoi = null; }
  if (state.mosaicWorkerBusy) { state.mosaicPending = true; return; }
  if (state.mosaicPreviewRequested) return;
  state.mosaicPreviewRequested = true;
  requestAnimationFrame(() => {
    state.mosaicPreviewRequested = false;
    rebuildMosaicPreview();
  });
}

function drawEffectiveExclusions(target, forcedOnly = false, omittedCandidateId = "") {
  composeEnabledExclusionMask(forcedOnly, omittedCandidateId);
  target.drawImage(effectiveExclusionCanvas, 0, 0);
}

function withMaskRoi(context, roi, draw) {
  if (!roi) return draw();
  context.save(); context.beginPath(); context.rect(roi.left, roi.top, roi.right - roi.left, roi.bottom - roi.top); context.clip();
  try { draw(); } finally { context.restore(); }
}

function drawMaskRoi(target, source, roi) {
  if (!roi) { target.drawImage(source, 0, 0); return; }
  const width = roi.right - roi.left; const height = roi.bottom - roi.top;
  target.drawImage(source, roi.left, roi.top, width, height, roi.left, roi.top, width, height);
}

function composeEnabledExclusionMask(forcedOnly = false, omittedCandidateId = "", roi = null) {
  withMaskRoi(effectiveExclusionCtx, roi, () => {
    const target = roi || { left: 0, top: 0, right: effectiveExclusionCanvas.width, bottom: effectiveExclusionCanvas.height };
    effectiveExclusionCtx.clearRect(target.left, target.top, target.right - target.left, target.bottom - target.top);
  for (const candidate of state.candidates) {
    if (state.removedCandidateIds.has(candidate.id)) continue;
    if (candidate.id !== omittedCandidateId && candidate.enabled && candidate.role === "exclude" && (!forcedOnly || candidate.forced)) drawMaskRoi(effectiveExclusionCtx, candidateMaskImage(candidate.id), roi);
  }
  if (state.manualExclusionEnabled && (!forcedOnly || state.manualExclusionForced)) drawMaskRoi(effectiveExclusionCtx, exclusionCanvas, roi);
  if (state.manualExclusionEraseEnabled) {
    effectiveExclusionCtx.save(); effectiveExclusionCtx.globalCompositeOperation = "destination-out";
    drawMaskRoi(effectiveExclusionCtx, exclusionEraseCanvas, roi); effectiveExclusionCtx.restore();
  }
  });
  return effectiveExclusionCanvas;
}

function composeCurrentMask(roi = null) {
  if (!state.currentImage) return;
  const hasNonForcedExclusion = state.candidates.some((candidate) => !state.removedCandidateIds.has(candidate.id) && candidate.enabled && candidate.role === "exclude" && !candidate.forced)
    || (state.manualExclusionEnabled && !state.manualExclusionForced);
  // When every active exclusion is forced, the normal and forced unions are
  // identical.  Reuse the same clipped union during a stroke instead of
  // redrawing every exclusion layer three times.
  composeEnabledExclusionMask(false, "", roi);
  withMaskRoi(combinedCtx, roi, () => {
  const target = roi || { left: 0, top: 0, right: combinedCanvas.width, bottom: combinedCanvas.height };
  combinedCtx.clearRect(target.left, target.top, target.right - target.left, target.bottom - target.top);
  for (const candidate of state.candidates) {
    if (state.removedCandidateIds.has(candidate.id)) continue;
    if (candidate.enabled && candidate.role !== "exclude") drawMaskRoi(combinedCtx, candidateMaskImage(candidate.id), roi);
  }
  combinedCtx.globalCompositeOperation = "destination-out";
  drawMaskRoi(combinedCtx, effectiveExclusionCanvas, roi);
  combinedCtx.globalCompositeOperation = "source-over";
  if (state.manualEnabled) drawMaskRoi(combinedCtx, addCanvas, roi);
  combinedCtx.globalCompositeOperation = "destination-out";
  if (hasNonForcedExclusion) composeEnabledExclusionMask(true, "", roi);
  drawMaskRoi(combinedCtx, effectiveExclusionCanvas, roi);
  combinedCtx.globalCompositeOperation = "source-over";
  });
  // Restore the regular union for display when a temporary forced union was
  // required.  The common all-forced path already has the correct display.
  if (hasNonForcedExclusion) composeEnabledExclusionMask(false, "", roi);
  const overlay = state.blinkOverlay;
  if (overlay?.key) {
    if (roi) overlay.dirty = mergeMosaicPreviewRoi(overlay.dirty, roi);
    else overlay.key = null;
  }
  state.maskDirty = false;
}
function markDraftDirty(...layers) {
  state.draftDirty = true;
  layers.forEach((layer) => state.draftLayerDirty.add(layer));
}
function markDraftDirtyRoi(layer, roi) {
  markDraftDirty(layer);
  if (!roi) return;
  state.draftDirtyRois ||= new Map();
  const previous = state.draftDirtyRois.get(layer);
  state.draftDirtyRois.set(layer, previous ? {
    left: Math.min(previous.left, roi.left), top: Math.min(previous.top, roi.top),
    right: Math.max(previous.right, roi.right), bottom: Math.max(previous.bottom, roi.bottom),
  } : roi);
}
function invalidateMaskComposition() { state.maskDirty = true; }
function markMaskDirty() { invalidateMaskComposition(); markDraftDirty(); }
function flushMaskComposition() { if (state.maskDirty && !state.activeStroke) composeCurrentMask(); }

function hasEffectiveMask() {
  flushMaskComposition();
  return canvasHasPixels(combinedCtx, combinedCanvas);
}

function maskStatusWithoutCandidate(candidateId) {
  combinedCtx.clearRect(0, 0, combinedCanvas.width, combinedCanvas.height);
  for (const candidate of state.candidates) {
    if (state.removedCandidateIds.has(candidate.id)) continue;
    if (candidate.id !== candidateId && candidate.enabled && candidate.role !== "exclude") combinedCtx.drawImage(candidateMaskImage(candidate.id), 0, 0);
  }
  combinedCtx.globalCompositeOperation = "destination-out";
  drawEffectiveExclusions(combinedCtx, false, candidateId);
  combinedCtx.globalCompositeOperation = "source-over";
  if (state.manualEnabled) combinedCtx.drawImage(addCanvas, 0, 0);
  combinedCtx.globalCompositeOperation = "destination-out";
  drawEffectiveExclusions(combinedCtx, true, candidateId);
  combinedCtx.globalCompositeOperation = "source-over";
  const hasMask = canvasHasPixels(combinedCtx, combinedCanvas);
  markMaskDirty(); flushMaskComposition();
  return hasMask;
}

function refreshMaskStatus(renderGalleryAfter = false, additiveRoi = null) {
  if (!state.currentId || !state.currentImage) return;
  const record = currentRecord();
  const hadStatus = state.maskStatus.has(state.currentId);
  const previous = hadStatus ? state.maskStatus.get(state.currentId) : Boolean(record && Number(record.enabledCandidateCount || 0) > 0);
  // A brush can only add effective pixels.  With a known prior status, read
  // only its composed dirty area when the image was previously empty.
  const current = additiveRoi && hadStatus
    ? (previous || (flushMaskComposition(), canvasHasPixels(combinedCtx, combinedCanvas, additiveRoi)))
    : hasEffectiveMask();
  state.maskStatus.set(state.currentId, current);
  if (renderGalleryAfter && previous !== current) renderCatalogViews();
  else updateActionButtons();
  return previous !== current;
}

function paintMosaicPreview() {
  paintMosaicPreviewAt(0);
}

function paintMosaicPreviewAt(offset) {
  if (!state.currentImage) return;
  const width = stage.clientWidth; const height = stage.clientHeight;
  setCssTransform(layerCtx); layerCtx.clearRect(0, 0, width, height);
  layerCtx.save(); applyImageDrawTransform(layerCtx, offset);
  layerCtx.drawImage(mosaicCanvas, 0, 0);
  layerCtx.globalCompositeOperation = "destination-in";
  layerCtx.drawImage(combinedCanvas, 0, 0);
  layerCtx.restore(); setCssTransform(ctx); ctx.drawImage(layerCanvas, 0, 0, width, height);
}

function updateBrushCursor() {
  const cursor = $("#brushCursor");
  if (!state.hover || !state.currentImage || state.panning || isBusy() || state.importing || !["brush", "eraser", "exclude_eraser", "boundary_brush"].includes(state.tool)) { cursor.hidden = true; state.brushCursorGeometry = ""; return; }
  const radius = Math.max(1, Number($("#brushSize").value) * state.view.scale / 2);
  const point = transformImagePoint(state.hover);
  const x = compareSideOffset(state.hoverDisplaySide) + state.view.x + point.x * state.view.scale;
  const y = state.view.y + point.y * state.view.scale;
  const diameter = Math.max(2, radius * 2);
  const geometry = `${state.tool}:${diameter}`;
  cursor.hidden = false;
  if (state.brushCursorGeometry !== geometry) {
    state.brushCursorGeometry = geometry;
    cursor.classList.toggle("eraser", ["eraser", "exclude_eraser"].includes(state.tool));
    cursor.classList.toggle("boundary-brush", state.tool === "boundary_brush");
    cursor.style.width = `${diameter}px`; cursor.style.height = `${diameter}px`;
  }
  cursor.style.transform = `translate3d(${x - radius}px, ${y - radius}px, 0)`;
}
function roiFromPoints(start, end) {
  const left = Math.floor(Math.min(start.x, end.x)); const top = Math.floor(Math.min(start.y, end.y));
  const right = Math.ceil(Math.max(start.x, end.x)); const bottom = Math.ceil(Math.max(start.y, end.y));
  return right - left >= 2 && bottom - top >= 2 ? { left, top, right, bottom } : null;
}

function boundaryDraftRoi() {
  return state.boundaryDragging && state.boundaryStart && state.boundaryPoint
    ? roiFromPoints(state.boundaryStart, state.boundaryPoint)
    : state.boundaryRoi;
}

function boundaryDraftId() { state.boundaryDraftSequence += 1; return `boundary-${state.boundaryDraftSequence}`; }
function pointForRoi(roi) { return { x: Math.round((roi.left + roi.right) / 2), y: Math.round((roi.top + roi.bottom) / 2) }; }

function polygonRoi(points) {
  if (!points.length) return null;
  return {
    left: Math.floor(Math.min(...points.map((point) => point.x))), right: Math.ceil(Math.max(...points.map((point) => point.x))),
    top: Math.floor(Math.min(...points.map((point) => point.y))), bottom: Math.ceil(Math.max(...points.map((point) => point.y))),
  };
}

function boundaryDraftBounds(draft) { return draft?.roi || polygonRoi(draft?.points || []); }

function addBoundaryDraft(draft) {
  if (manualCanvasInputLocked()) return null;
  const item = { id: boundaryDraftId(), ...draft };
  state.boundaryDrafts.push(item);
  state.boundaryActiveId = item.id;
  updateHistoryButtons();
  return item;
}

function activeBoundaryShape() {
  const rectangle = boundaryDraftRoi();
  if (rectangle) return { type: "rectangle", roi: rectangle, point: state.boundaryPromptPoint || pointForRoi(rectangle), transient: true };
  if (state.polygonPoints.length) return { type: "polygon", points: state.polygonPoints, transient: true };
  if (state.boundaryBrushStroke) return { ...state.boundaryBrushStroke, transient: true };
  return null;
}

function boundaryShapes() { return [...state.boundaryDrafts, ...[activeBoundaryShape()].filter(Boolean)]; }

function strokeRoi(points, radius) {
  if (!points.length) return null;
  const padding = Math.max(1, radius / 2);
  const image = state.currentImage;
  const clampX = (value) => Math.max(0, Math.min(image.width, value));
  const clampY = (value) => Math.max(0, Math.min(image.height, value));
  const roi = {
    left: Math.floor(clampX(Math.min(...points.map((point) => point.x)) - padding)),
    top: Math.floor(clampY(Math.min(...points.map((point) => point.y)) - padding)),
    right: Math.ceil(clampX(Math.max(...points.map((point) => point.x)) + padding)),
    bottom: Math.ceil(clampY(Math.max(...points.map((point) => point.y)) + padding)),
  };
  return roiFromPoints({ x: roi.left, y: roi.top }, { x: roi.right, y: roi.bottom });
}

function appendBoundaryBrushPoint(point) {
  const stroke = state.boundaryBrushStroke;
  if (!stroke) return;
  const previous = stroke.points.at(-1);
  if (!previous || Math.hypot(previous.x - point.x, previous.y - point.y) >= 0.5) stroke.points.push(point);
  stroke.roi = strokeRoi(stroke.points, stroke.radius);
}

function beginBoundaryBrushStroke(point) {
  if (manualCanvasInputLocked()) return;
  state.boundaryBrushStroke = { type: "brush", points: [point], radius: Math.max(1, Number($("#brushSize").value)), roi: null };
  state.boundaryBrushStroke.roi = strokeRoi(state.boundaryBrushStroke.points, state.boundaryBrushStroke.radius);
}

function completeBoundaryBrushStroke() {
  const stroke = state.boundaryBrushStroke;
  state.boundaryBrushStroke = null;
  if (!stroke?.roi) return;
  addBoundaryDraft({ type: "brush", points: stroke.points.map((point) => ({ ...point })), radius: stroke.radius, roi: stroke.roi, point: pointForRoi(stroke.roi) });
}

function rectsTouch(first, second) {
  return first.left <= second.right + 1 && first.right + 1 >= second.left
    && first.top <= second.bottom + 1 && first.bottom + 1 >= second.top;
}

function joinRois(rois) {
  return {
    left: Math.min(...rois.map((roi) => roi.left)), right: Math.max(...rois.map((roi) => roi.right)),
    top: Math.min(...rois.map((roi) => roi.top)), bottom: Math.max(...rois.map((roi) => roi.bottom)),
  };
}

function boundaryRequests() {
  const requests = [];
  const brushGroups = [];
  state.boundaryDrafts.forEach((draft, index) => {
    if (draft.type !== "brush") {
      if (draft.type === "polygon" && !polygonPointsValid(draft.points || [])) return;
      requests.push({ firstIndex: index, draftIds: [draft.id], draft });
      return;
    }
    if (!draft.roi) return;
    let group = brushGroups.find((item) => rectsTouch(item.roi, draft.roi));
    if (!group) { brushGroups.push({ drafts: [draft], roi: { ...draft.roi }, firstIndex: index }); return; }
    group.drafts.push(draft); group.roi = joinRois(group.drafts.map((item) => item.roi));
    group.firstIndex = Math.min(group.firstIndex, index);
    for (let index = brushGroups.length - 1; index >= 0; index -= 1) {
      const other = brushGroups[index];
      if (other === group || !rectsTouch(group.roi, other.roi)) continue;
      group.drafts.push(...other.drafts); group.roi = joinRois(group.drafts.map((item) => item.roi)); group.firstIndex = Math.min(group.firstIndex, other.firstIndex); brushGroups.splice(index, 1);
    }
  });
  for (const group of brushGroups) requests.push({ firstIndex: group.firstIndex, draftIds: group.drafts.map((draft) => draft.id), draft: { type: "brush", roi: group.roi, point: pointForRoi(group.roi) } });
  return requests.sort((first, second) => first.firstIndex - second.firstIndex).map(({ draftIds, draft }) => ({ draftIds, draft }));
}

function boundaryPath(shape, context = ctx, offset = compareSideOffset(state.boundaryDisplaySide)) {
  const roi = boundaryDraftBounds(shape);
  if (shape.type === "polygon" && shape.points?.length) {
    shape.points.forEach((point, index) => {
      const transformed = transformImagePoint(point);
      const x = offset + state.view.x + transformed.x * state.view.scale; const y = state.view.y + transformed.y * state.view.scale;
      if (index) context.lineTo(x, y); else context.moveTo(x, y);
    });
    if (shape.points.length === 4) context.closePath();
    return;
  }
  if (shape.type === "brush" && shape.points?.length) {
    const points = shape.points;
    const first = transformImagePoint(points[0]);
    context.moveTo(offset + state.view.x + first.x * state.view.scale, state.view.y + first.y * state.view.scale);
    for (const point of points.slice(1)) { const transformed = transformImagePoint(point); context.lineTo(offset + state.view.x + transformed.x * state.view.scale, state.view.y + transformed.y * state.view.scale); }
    if (points.length === 1) context.lineTo(offset + state.view.x + first.x * state.view.scale + 0.01, state.view.y + first.y * state.view.scale + 0.01);
    return;
  }
  if (roi) {
    const start = transformImagePoint({ x: roi.left, y: roi.top }); const end = transformImagePoint({ x: roi.right, y: roi.bottom });
    context.rect(offset + state.view.x + Math.min(start.x, end.x) * state.view.scale, state.view.y + Math.min(start.y, end.y) * state.view.scale, Math.abs(end.x - start.x) * state.view.scale, Math.abs(end.y - start.y) * state.view.scale);
  }
}

function drawBoundaryScrim(shapes, offset = compareSideOffset(state.boundaryDisplaySide)) {
  if (!shapes.length || !state.currentImage) return;
  setCssTransform(boundaryOverlayCtx); boundaryOverlayCtx.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
  boundaryOverlayCtx.save();
  clipRenderPane(boundaryOverlayCtx, offset);
  boundaryOverlayCtx.beginPath(); boundaryOverlayCtx.rect(offset + state.view.x, state.view.y, state.currentImage.width * state.view.scale, state.currentImage.height * state.view.scale); boundaryOverlayCtx.clip();
  boundaryOverlayCtx.fillStyle = "rgba(8, 11, 14, 0.68)"; boundaryOverlayCtx.fillRect(offset + state.view.x, state.view.y, state.currentImage.width * state.view.scale, state.currentImage.height * state.view.scale);
  boundaryOverlayCtx.globalCompositeOperation = "destination-out";
  for (const shape of shapes) {
    boundaryOverlayCtx.beginPath();
    boundaryPath(shape, boundaryOverlayCtx, offset);
    if (shape.type === "brush") {
      boundaryOverlayCtx.lineWidth = Math.max(1, shape.radius * state.view.scale); boundaryOverlayCtx.lineCap = "round"; boundaryOverlayCtx.lineJoin = "round"; boundaryOverlayCtx.stroke();
    } else boundaryOverlayCtx.fill();
  }
  boundaryOverlayCtx.restore();
  setCssTransform(ctx); ctx.save(); clipRenderPane(ctx, offset); ctx.drawImage(boundaryOverlayCanvas, 0, 0, stage.clientWidth, stage.clientHeight); ctx.restore();
}

function drawBoundaryShape(shape, offset = compareSideOffset(state.boundaryDisplaySide)) {
  const ready = shape.type !== "polygon" || polygonPointsValid(shape.points || []);
  ctx.save(); clipRenderPane(ctx, offset); ctx.strokeStyle = ready ? "#50d589" : "#f0ba62"; ctx.lineWidth = 2;
  ctx.beginPath(); boundaryPath(shape, ctx, offset);
  if (shape.type === "brush") { ctx.lineWidth = Math.max(2, shape.radius * state.view.scale); ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke(); }
  else ctx.stroke();
  if (shape.type === "polygon") for (const point of shape.points) {
    const transformed = transformImagePoint(point);
    const x = offset + state.view.x + transformed.x * state.view.scale; const y = state.view.y + transformed.y * state.view.scale;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fillStyle = "#effff4"; ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

function drawBoundaryRoi() {
  const shapes = boundaryShapes();
  if (!shapes.length) return;
  const offsets = comparePaneBounds().map((pane) => pane.offset);
  for (const offset of offsets) {
    drawBoundaryScrim(shapes, offset);
    shapes.forEach((shape) => drawBoundaryShape(shape, offset));
  }
}

function polygonArea(points) {
  return Math.abs(points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.y - point.y * next.x;
  }, 0) / 2);
}

function polygonSegmentsIntersect(a, b, c, d) {
  const orient = (first, second, third) => (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x);
  const abC = orient(a, b, c); const abD = orient(a, b, d); const cdA = orient(c, d, a); const cdB = orient(c, d, b);
  return (abC > 0) !== (abD > 0) && (cdA > 0) !== (cdB > 0);
}

function polygonPointsValid(points) {
  return points.length === 4
    && polygonArea(points) >= 16
    && !polygonSegmentsIntersect(points[0], points[1], points[2], points[3])
    && !polygonSegmentsIntersect(points[1], points[2], points[3], points[0]);
}

function polygonIsValid() { return polygonPointsValid(state.polygonPoints); }

function canDetectBoundary() {
  const constructing = state.boundaryDragging || state.polygonPoints.length > 0 || Boolean(state.boundaryBrushStroke);
  return Boolean(state.currentId && state.currentImage && isProcessableImage(currentRecord()) && boundaryRequests().length)
    && !constructing && !state.pendingImageId && !state.boundaryPending && !isBusy() && !state.importing && !catalogStagingEditsActive();
}

function hasBoundaryDraft() {
  return Boolean(state.boundaryDrafts.length || activeBoundaryShape());
}

function boundaryActionAnchor() {
  const active = activeBoundaryShape() || state.boundaryDrafts.find((draft) => draft.id === state.boundaryActiveId) || state.boundaryDrafts.at(-1);
  const roi = boundaryDraftBounds(active);
  if (!roi) return null;
  const offset = compareSideOffset(state.boundaryDisplaySide);
  const start = transformImagePoint({ x: roi.left, y: roi.top }); const end = transformImagePoint({ x: roi.right, y: roi.bottom });
  return {
    left: offset + state.view.x + Math.min(start.x, end.x) * state.view.scale, right: offset + state.view.x + Math.max(start.x, end.x) * state.view.scale,
    top: state.view.y + Math.min(start.y, end.y) * state.view.scale, bottom: state.view.y + Math.max(start.y, end.y) * state.view.scale,
  };
}

function updateBoundaryActions() {
  const actions = $("#boundaryActions");
  if (!actions) return;
  const active = !state.boundaryPending && !state.pendingImageId && hasBoundaryDraft();
  const focusedAction = document.activeElement === $("#boundaryDetectButton") || document.activeElement === $("#boundaryCancelButton");
  actions.hidden = !active;
  $("#boundaryDetectButton").disabled = !canDetectBoundary();
  if (!active) {
    if (focusedAction) focusCanvas();
    return;
  }
  const anchor = boundaryActionAnchor();
  if (!anchor) return;
  const width = actions.offsetWidth || 142;
  const height = actions.offsetHeight || 38;
  const minLeft = 8; const maxLeft = Math.max(minLeft, stage.clientWidth - width - 8);
  const minTop = 8; const maxTop = Math.max(minTop, stage.clientHeight - height - 8);
  const horizontal = Math.max(minLeft, Math.min(maxLeft, anchor.left + (anchor.right - anchor.left - width) / 2));
  const below = anchor.bottom + 8;
  const vertical = Math.max(minTop, Math.min(maxTop, below + height <= stage.clientHeight - 8 ? below : anchor.top - height - 8));
  actions.style.left = `${Math.round(horizontal)}px`;
  actions.style.top = `${Math.round(vertical)}px`;
}

function drawPolygonBoundary() {
  // Polygon drawing is handled together with every selected boundary shape.
}

function clipRenderPane(target, offset = 0) {
  if (state.displayMode !== "compare") return;
  const pane = comparePaneBounds().find((item) => item.offset === offset);
  target.beginPath(); target.rect(offset, 0, pane.width, stage.clientHeight); target.clip();
}

function paintTintedLayer(color, opacity, offset, patch, paintMask) {
  const { target, rect } = patch;
  layerCtx.clearRect(...rect);
  layerCtx.save(); setCssTransform(layerCtx); clipRenderPane(layerCtx, offset); paintMask(layerCtx); layerCtx.restore();
  layerCtx.save(); layerCtx.globalCompositeOperation = "source-in"; layerCtx.fillStyle = color;
  layerCtx.fillRect(...rect); layerCtx.restore();
  target.globalAlpha = opacity;
  // The destination is already clipped. Keeping a common origin avoids
  // resampling the scratch layer at fractional viewport scales.
  target.drawImage(layerCanvas, 0, 0);
}

function paintTintedMask(group, color, opacity, offset, patch) {
  if (!group || !(group.normal.length || group.effective.length || group.erase)) return;
  paintTintedLayer(color, opacity, offset, patch, (target) => {
    target.save(); applyImageDrawTransform(target, offset);
    // Clip the effective union first so normal selections remain unrestricted.
    if (group.effective.length) {
      for (const mask of group.effective) target.drawImage(mask, 0, 0);
      target.globalCompositeOperation = "destination-in";
      target.drawImage(group.clip, 0, 0);
      target.globalCompositeOperation = "source-over";
    }
    for (const mask of group.normal) target.drawImage(mask, 0, 0);
    if (group.erase) {
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.drawImage(boundaryOverlayCanvas, 0, 0);
    }
    target.restore();
  });
}

function prepareEffectiveManualExclusionErase(offset, patch) {
  // The erase overlay is only meaningful where an enabled exclusion existed
  // before the erase.  Build that union in a viewport layer so the cached
  // post-erase exclusion canvas remains untouched.
  boundaryOverlayCtx.clearRect(...patch.rect);
  boundaryOverlayCtx.save(); setCssTransform(boundaryOverlayCtx); clipRenderPane(boundaryOverlayCtx, offset);
  applyImageDrawTransform(boundaryOverlayCtx, offset);
  for (const candidate of state.candidates) {
    if (!state.removedCandidateIds.has(candidate.id) && candidate.enabled && candidate.role === "exclude") boundaryOverlayCtx.drawImage(candidateMaskImage(candidate.id), 0, 0);
  }
  if (state.manualExclusionEnabled) boundaryOverlayCtx.drawImage(exclusionCanvas, 0, 0);
  boundaryOverlayCtx.globalCompositeOperation = "destination-in";
  boundaryOverlayCtx.drawImage(exclusionEraseCanvas, 0, 0);
  boundaryOverlayCtx.restore();
}

function selectedCandidateMask(id, role, enabled, mask, mode, exclusionMask) {
  if (!mask || mode !== "effective") return mask;
  if (!enabled) return null;
  return { mask, clip: role === "apply" ? combinedCanvas : exclusionMask };
}

function composeBlinkLayers(offset, settings, patch) {
  const configuredOpacity = Number(settings.overlay_opacity);
  const opacity = Number.isFinite(configuredOpacity) ? configuredOpacity : 0.78;
  const apply = { normal: [], effective: [] };
  const exclude = { normal: [], effective: [] };
  const collect = (id, role, enabled, mask) => {
    if (!state.blinkCandidateIds.has(id)) return;
    const selected = selectedCandidateMask(id, role, enabled, mask, state.blinkModes.get(id) || "normal", effectiveExclusionCanvas);
    if (!selected) return;
    const group = role === "apply" ? apply : exclude;
    if (selected.mask) {
      group.effective.push(selected.mask);
      group.clip = selected.clip;
    } else group.normal.push(selected);
  };
  collect("manual:apply", "apply", state.manualEnabled, addCanvas);
  collect("manual:exclude", "exclude", state.manualExclusionEnabled, exclusionCanvas);
  // Erasing an exclusion restores mosaic, so its review color follows APPLY.
  if (state.blinkCandidateIds.has("manual:excludeErase")) {
    const mode = state.blinkModes.get("manual:excludeErase") || "normal";
    if (mode === "effective") {
      if (state.manualExclusionEraseEnabled) {
        prepareEffectiveManualExclusionErase(offset, patch);
        apply.erase = true;
      }
    } else apply.normal.push(exclusionEraseCanvas);
  }
  for (const candidate of state.candidates) {
    if (state.removedCandidateIds.has(candidate.id)) continue;
    if (!state.blinkCandidateIds.has(candidate.id)) continue;
    collect(candidate.id, candidate.role === "exclude" ? "exclude" : "apply", candidate.enabled, candidateMaskImage(candidate.id));
  }
  paintTintedMask(apply, settings.apply_color, opacity, offset, patch);
  paintTintedMask(exclude, settings.exclude_color, opacity, offset, patch);
}

function blinkPatchRect(roi, offset, dpr) {
  if (!roi) return [0, 0, canvas.width, canvas.height];
  const a = transformImagePoint({ x: roi.left, y: roi.top });
  const b = transformImagePoint({ x: roi.right, y: roi.bottom });
  const scale = state.view.scale * dpr;
  const x = (offset + state.view.x) * dpr, y = state.view.y * dpr;
  // Include neighbouring source and destination pixels sampled by interpolation.
  const pad = scale + 2;
  const left = Math.max(0, Math.floor(x + Math.min(a.x, b.x) * scale - pad));
  const top = Math.max(0, Math.floor(y + Math.min(a.y, b.y) * scale - pad));
  const right = Math.min(canvas.width, Math.ceil(x + Math.max(a.x, b.x) * scale + pad));
  const bottom = Math.min(canvas.height, Math.ceil(y + Math.max(a.y, b.y) * scale + pad));
  return [left, top, right - left, bottom - top];
}

function repaintBlinkPatch(target, rect, offset, settings) {
  if (rect[2] <= 0 || rect[3] <= 0) return;
  // Clip in physical pixels before applying the image transform. In particular,
  // source-in and destination-in must not clear pixels outside the dirty area.
  const contexts = [target, layerCtx, boundaryOverlayCtx];
  for (const context of contexts) {
    context.save(); context.setTransform(1, 0, 0, 1, 0, 0);
    // Sample binary masks and their clips at the same source pixel. Interpolated
    // edges would accumulate opacity where several masks cover the same edge.
    context.imageSmoothingEnabled = false;
    context.beginPath(); context.rect(...rect); context.clip();
  }
  try {
    target.clearRect(...rect);
    composeBlinkLayers(offset, settings, { target, rect });
  } finally {
    for (const context of contexts) context.restore();
  }
}

function drawCandidateBlinkOverlay(offset = 0) {
  if (!state.blinkCandidateIds.size || !state.currentImage || !state.blinkPhase) return;
  const settings = state.settings?.display || { apply_color: "#ff3d4d", exclude_color: "#28d3ff", overlay_opacity: 0.78 };
  const dpr = window.devicePixelRatio || 1;
  if (!state.blinkOverlay) {
    const surface = document.createElement("canvas");
    state.blinkOverlay = {
      canvas: surface, target: surface.getContext("2d"),
      release() { surface.width = 1; state.blinkOverlay = null; },
    };
  }
  const overlay = state.blinkOverlay;
  const key = [state.currentImage, canvas.width, canvas.height, dpr, state.displayMode, offset, state.compareSplit,
    state.view.x, state.view.y, state.view.scale, desiredFlipHorizontal(), desiredFlipVertical(),
    settings.apply_color, settings.exclude_color, settings.overlay_opacity,
    state.manualEnabled, state.manualExclusionEnabled, state.manualExclusionEraseEnabled];
  const full = !overlay.key || key.some((value, i) => value !== overlay.key[i]);
  if (full || overlay.dirty) {
    if (overlay.canvas.width !== canvas.width) overlay.canvas.width = canvas.width;
    if (overlay.canvas.height !== canvas.height) overlay.canvas.height = canvas.height;
    repaintBlinkPatch(overlay.target, blinkPatchRect(full ? null : overlay.dirty, offset, dpr), offset, settings);
    overlay.key = key;
    overlay.dirty = null;
  }
  ctx.save(); setCssTransform(ctx); clipRenderPane(ctx, offset);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
  ctx.drawImage(overlay.canvas, 0, 0); ctx.restore();
}

function drawCompareRangeOverlay(offset) {
  if (state.blinkCandidateIds.size) { drawCandidateBlinkOverlay(offset); return; }
  const settings = state.settings?.display || { apply_color: "#ff3d4d", exclude_color: "#28d3ff", overlay_opacity: 0.78 };
  setCssTransform(layerCtx);
  const paint = (mask, color) => {
    layerCtx.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
    layerCtx.save(); applyImageDrawTransform(layerCtx, offset);
    layerCtx.drawImage(mask, 0, 0); layerCtx.globalCompositeOperation = "source-in"; layerCtx.fillStyle = color;
    layerCtx.fillRect(0, 0, originalCanvas.width, originalCanvas.height); layerCtx.restore();
  };
  ctx.save(); clipRenderPane(ctx, offset); ctx.globalAlpha = settings.overlay_opacity;
  paint(combinedCanvas, settings.apply_color); ctx.drawImage(layerCanvas, 0, 0, stage.clientWidth, stage.clientHeight);
  paint(effectiveExclusionCanvas, settings.exclude_color); ctx.drawImage(layerCanvas, 0, 0, stage.clientWidth, stage.clientHeight); ctx.restore();
}

function renderNow() {
  const width = stage.clientWidth; const height = stage.clientHeight;
  setCssTransform(ctx); ctx.clearRect(0, 0, width, height);
  if (!state.currentImage) { updateBrushCursor(); return; }
  ctx.save(); clipRenderPane(ctx); applyImageDrawTransform(ctx); ctx.drawImage(originalCanvas, 0, 0); ctx.restore();
  if (state.displayMode === "compare") {
    const [, rightPane] = comparePaneBounds(width); const offset = rightPane.offset;
    if (state.mosaicPreviewEnabled) paintMosaicPreview();
    ctx.save(); clipRenderPane(ctx, offset); ctx.beginPath(); ctx.rect(offset + state.view.x, state.view.y, state.currentImage.width * state.view.scale, state.currentImage.height * state.view.scale); ctx.clip(); ctx.fillStyle = "#000"; ctx.fillRect(offset + state.view.x, state.view.y, state.currentImage.width * state.view.scale, state.currentImage.height * state.view.scale); ctx.restore();
    drawCompareRangeOverlay(offset);
  } else {
    if (state.mosaicPreviewEnabled) paintMosaicPreview();
    drawCandidateBlinkOverlay();
  }
  drawBoundaryRoi();
  drawPolygonBoundary();
  drawAreaEnclosure();
  updateBrushCursor();
  updateBoundaryActions();
}
function render() {
  if (state.renderFrame) return;
  state.renderFrame = requestAnimationFrame(() => { state.renderFrame = 0; flushMaskComposition(); renderNow(); });
}
function flushRender() {
  if (state.renderFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(state.renderFrame);
  state.renderFrame = 0; flushMaskComposition(); renderNow();
}
