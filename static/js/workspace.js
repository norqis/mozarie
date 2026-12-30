// Durable edits live on the local server.  Keep this queue per image so a
// quick image switch never lets an earlier canvas snapshot overwrite a later one.
state.workspaceDraftChains = new Map();
state.workspaceDraftTimers = new Map();
state.workspaceDraftPending = new Map();
state.workspaceMutationErrors = new Map();
state.workspaceFlagPending = new Map();
// The catalogue can refresh without replacing the editor's pixels. Save against
// the revision of the draft actually loaded, not a newer catalogue description.
state.workspaceDraftRevisions = new Map();
// Metadata-only edits have no dirty PNG layers. Object provenance distinguishes
// those unsaved snapshots from server copies without retaining another payload.
const persistedWorkspaceDrafts = new WeakSet();

function workspaceDraftRevision(imageId) {
  const revision = state.workspaceDraftRevisions.get(imageId);
  if (revision === undefined) throw codedError("save_state_changed");
  return revision;
}

function hasPendingWorkspaceDraft(imageId) {
  const draft = state.drafts.get(imageId);
  return Boolean((state.currentId === imageId && state.draftDirty)
    || (draft && (!persistedWorkspaceDrafts.has(draft) || draft.dirtyLayers?.length))
    || state.workspaceDraftTimers.has(imageId) || state.draftSaveChains.has(imageId)
    || state.workspaceDraftChains.has(imageId) || state.workspaceMutationErrors.has(imageId));
}

function releaseInactiveWorkspaceDraft(imageId) {
  if (!hasDurableHistory() || state.currentId === imageId || state.pendingImageId === imageId || hasPendingWorkspaceDraft(imageId)) return;
  state.drafts.delete(imageId);
  state.workspaceDraftRevisions.delete(imageId);
  state.maskStatus.delete(imageId);
}

function queueWorkspaceMutation(imageId, send, rememberFailure = true) {
  const previous = state.workspaceDraftChains.get(imageId) || Promise.resolve();
  const next = previous.catch(() => {}).then(send);
  state.workspaceDraftChains.set(imageId, next);
  const clearSettledChain = () => {
    if (state.workspaceDraftChains.get(imageId) === next) state.workspaceDraftChains.delete(imageId);
  };
  next.then(clearSettledChain, clearSettledChain);
  if (rememberFailure) next.then(
    () => {
      state.workspaceMutationErrors.delete(imageId);
      if (state.workspaceUnsavedImageId === imageId) {
        delete state.workspaceUnsavedImageId;
        if (state.status?.key === "status.workspaceUnsaved") clearStatus();
      }
    },
    (error) => { state.workspaceMutationErrors.set(imageId, error); },
  );
  return next;
}
function queueWorkspaceFlags(imageId, payload) {
  if (!imageId) return Promise.resolve();
  return queueWorkspaceMutation(imageId, () => api(`/api/workspace/image/${encodeURIComponent(imageId)}`, {
    method: "POST", body: JSON.stringify(payload),
  }), false);
}

const DIRECTORY_DB = "mozarie-directory-catalogs";
const PROJECT_SOURCE_CLEANUP_KEY = "project-source-cleanup";
function projectSourceId() { return crypto.randomUUID(); }
async function directoryCatalogStore() {
  if (!window.indexedDB) return null;
  return new Promise((resolve) => {
    const request = indexedDB.open(DIRECTORY_DB, 5);
    request.onupgradeneeded = () => {
      const names = request.result.objectStoreNames;
      if (!names?.contains?.("directories")) request.result.createObjectStore("directories", { keyPath: "catalogId" });
      const sources = names?.contains?.("projectSources")
        ? request.transaction.objectStore("projectSources")
        : request.result.createObjectStore("projectSources", { keyPath: "key" });
      if (!sources.indexNames.contains("projectId")) sources.createIndex("projectId", "projectId", { unique: false });
      if (!names?.contains?.("sourceDeletes")) request.result.createObjectStore("sourceDeletes", { keyPath: "deleteToken" });
      if (!names?.contains?.("sourceOverwrites")) request.result.createObjectStore("sourceOverwrites", { keyPath: "saveToken" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function browserOverwriteStore(saveToken, payload) {
  const db = await directoryCatalogStore();
  if (!db) throw codedError("source_restore_failed");
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("sourceOverwrites", payload === undefined ? "readonly" : "readwrite");
      const store = transaction.objectStore("sourceOverwrites");
      const request = payload === undefined ? store.get(saveToken)
        : payload === null ? store.delete(saveToken) : store.put({ ...payload, saveToken });
      transaction.oncomplete = () => resolve(request.result || null);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch { throw codedError("source_restore_failed"); }
  finally { db.close(); }
}

async function numberedSaveBatches() {
  const db = await directoryCatalogStore();
  if (!db) throw codedError("source_restore_failed");
  try {
    const readPrefix = (prefix) => new Promise((resolve, reject) => {
      const transaction = db.transaction("sourceOverwrites", "readonly");
      const request = transaction.objectStore("sourceOverwrites").getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    const batches = await readPrefix("numbered:");
    for (const batch of batches) {
      batch.browser = await readPrefix(`numbered-member:${batch.id}:`);
      const members = new Map(batch.browser.map((member) => [member.entry.imageId, member]));
      batch.entries = batch.entries.map((entry) => members.get(entry.imageId)?.entry || entry);
    }
    return batches;
  } finally { db.close(); }
}

async function deleteNumberedSaveBatch(id) {
  const db = await directoryCatalogStore();
  if (!db) throw codedError("source_restore_failed");
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("sourceOverwrites", "readwrite");
      const store = transaction.objectStore("sourceOverwrites");
      store.delete(`numbered:${id}`);
      const prefix = `numbered-member:${id}:`;
      store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

async function rememberPendingSourceDelete(payload) {
  const db = await directoryCatalogStore(); if (!db) throw codedError("source_delete_recovery_unavailable");
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("sourceDeletes", "readwrite");
      transaction.objectStore("sourceDeletes").put({ ...payload, savedAt: Date.now() });
      transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error);
    });
  } catch { throw codedError("source_delete_recovery_unavailable"); }
  finally { db.close(); }
}

async function forgetPendingSourceDelete(deleteToken) {
  const db = await directoryCatalogStore(); if (!db || !deleteToken) return;
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("sourceDeletes", "readwrite"); transaction.objectStore("sourceDeletes").delete(deleteToken);
      transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

async function pendingSourceDeletes() {
  const db = await directoryCatalogStore(); if (!db) return [];
  try { return await new Promise((resolve) => { const request = db.transaction("sourceDeletes").objectStore("sourceDeletes").getAll(); request.onsuccess = () => resolve(request.result || []); request.onerror = () => resolve([]); }); }
  finally { db.close(); }
}

function projectSourceRows(db, projectId) {
  return new Promise((resolve) => {
    const request = db.transaction("projectSources").objectStore("projectSources").index("projectId").getAll(IDBKeyRange.only(projectId));
    request.onsuccess = () => resolve(request.result || []); request.onerror = () => resolve([]);
  });
}

async function rememberProjectSources(projectId, sources) {
  const prepared = sources.map((source) => ({ ...source, stableId: source.sourceId || projectSourceId() }));
  if (!prepared.length) return [];
  if (!projectId) return prepared.map((source) => source.stableId);
  if (prepared.some((source) => !source.handle)) throw codedError("project_source_unavailable");
  const db = await directoryCatalogStore();
  if (!db) throw codedError("project_source_unavailable");
  try {
    await new Promise((resolve, reject) => {
      let transaction;
      try {
        transaction = db.transaction("projectSources", "readwrite");
        const store = transaction.objectStore("projectSources");
        for (const source of prepared) {
          const keyPart = source.imageId || (source.clientKey ? `pending:${source.clientKey}` : "root");
          store.put({
            key: `${projectId}:${source.stableId}:${keyPart}`,
            projectId, imageId: source.imageId || null, sourceId: source.stableId, clientKey: source.clientKey || null, relativePath: source.relativePath || null, handle: source.handle, parentHandle: source.parentHandle || null,
          });
          if (source.imageId && source.clientKey) store.delete(`${projectId}:${source.stableId}:pending:${source.clientKey}`);
        }
      } catch (error) {
        reject(error); return;
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(codedError("project_source_unavailable"));
      transaction.onabort = () => reject(codedError("project_source_unavailable"));
    });
    return prepared.map((source) => source.stableId);
  } catch (error) {
    if (typeof error?.code === "string") throw error;
    throw codedError("project_source_unavailable");
  } finally { db.close(); }
}

async function rememberProjectSource(projectId, handle, imageId = null, sourceId = null, clientKey = null, relativePath = null, parentHandle = null) {
  return (await rememberProjectSources(projectId, [{ handle, imageId, sourceId, clientKey, relativePath, parentHandle }]))[0];
}

async function forgetPendingProjectSource(projectId, sourceId, clientKey) {
  const db = await directoryCatalogStore();
  if (!db) return;
  try {
    await new Promise((resolve, reject) => {
      let transaction;
      try {
        transaction = db.transaction("projectSources", "readwrite");
        transaction.objectStore("projectSources").delete(`${projectId}:${sourceId}:pending:${clientKey}`);
      } catch (error) { reject(error); return; }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

async function forgetProjectImageSources(projectId, imageIds, sources = null) {
  const removed = new Set(imageIds || []);
  if (!projectId || (!removed.size && !sources)) return;
  const db = await directoryCatalogStore();
  if (!db) return;
  const directoryIds = sources && new Set(sources.filter(source => source.kind === "browser-directory")
    .flatMap(source => [source.id, source.identity, source.identity?.replace(/^browser:/, "")]));
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("projectSources", "readwrite");
      const store = transaction.objectStore("projectSources");
      const request = store.index("projectId").getAll(IDBKeyRange.only(projectId));
      request.onsuccess = () => {
        for (const row of request.result || []) {
          if (removed.has(row.imageId) || (directoryIds && row.handle?.kind === "directory" && !directoryIds.has(row.sourceId))) store.delete(row.key);
        }
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return true;
  } catch {
    await Promise.all([...removed].map((imageId) => rememberProjectImageSourceCleanup(projectId, imageId)));
    return false;
  }
  finally { db.close(); }
}

async function rememberProjectlessPromotionSources(projectId) {
  const sources = [...state.projectlessDirectorySources.entries()].map(([sourceId, source]) => ({ handle: source.handle, sourceId }));
  const directoryImageIds = new Set([...state.projectlessDirectorySources.values()].flatMap((source) => [...source.imageIds]));
  for (const image of state.images) {
    if (image.sourceKind !== "session" || directoryImageIds.has(image.id)) continue;
    const access = state.sourceAccess.get(image.id);
    if (!access?.fileHandle || access.sourceKind !== "browser-files" || !access.sourceId) throw codedError("project_source_unavailable");
    sources.push({ handle: access.fileHandle, parentHandle: access.parentHandle || null, imageId: image.id, sourceId: access.sourceId, clientKey: access.clientKey, relativePath: access.relativePath });
  }
  await rememberProjectSources(projectId, sources);
}
async function rememberedProjectSource(projectId, sourceId = null, imageId = null) {
  const db = await directoryCatalogStore(); if (!db || !projectId) return null;
  const rows = await projectSourceRows(db, projectId);
  const value = rows.find((row) => row.projectId === projectId && (!sourceId || row.sourceId === sourceId) && (imageId == null ? !row.imageId : row.imageId === imageId));
  db.close(); return value?.handle || null;
}
async function rememberedProjectSources(projectId) {
  const db = await directoryCatalogStore(); if (!db || !projectId) return { files: [], directories: [] };
  const rows = await projectSourceRows(db, projectId);
  db.close();
  // Preserve the server source ID.  Recreating one on every reopen would
  // create a second source and duplicate every browser-imported image.
  return {
    files: rows.filter((row) => (row.imageId || row.clientKey) && row.handle?.kind === "file")
      .map((row) => ({ imageId: row.imageId || null, sourceId: row.sourceId, clientKey: row.clientKey || null, relativePath: row.relativePath || row.handle.name, handle: row.handle, parentHandle: row.parentHandle || null })),
    directories: rows.filter((row) => !row.imageId && row.handle?.kind === "directory")
      .map((row) => ({ sourceId: row.sourceId, handle: row.handle })),
  };
}
async function matchingProjectDirectorySources(handle) {
  const db = await directoryCatalogStore(); if (!db || !handle?.isSameEntry) return [];
  try {
    const rows = await new Promise((resolve) => {
      const request = db.transaction("projectSources").objectStore("projectSources").getAll();
      request.onsuccess = () => resolve(request.result || []); request.onerror = () => resolve([]);
    });
    const projects = new Map();
    for (const row of rows) {
      if (!row.imageId && row.handle?.kind === "directory" && await handle.isSameEntry(row.handle).catch(() => false)) {
        if (!projects.has(row.projectId)) projects.set(row.projectId, []);
        projects.get(row.projectId).push(row);
      }
    }
    const matches = [];
    for (const [projectId, directories] of projects) {
      const { sources } = await api(`/api/project/detail?projectId=${encodeURIComponent(projectId)}`).catch(error => {
        if (error.code === "project_not_found") return { sources: [] };
        throw error;
      });
      const active = canonicalRememberedProjectSources({ files: [], directories }, sources, []).directories;
      if (active.length < directories.length) await forgetProjectImageSources(projectId, [], sources);
      for (const { sourceId, rememberedSourceId } of active) matches.push({ projectId, sourceId, rememberedSourceId });
    }
    return matches;
  } finally { db.close(); }
}
async function rememberProjectSourceCleanup(projectId) {
  const intentId = projectSourceId();
  const db = await directoryCatalogStore(); if (!db || !projectId) return null;
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("directories", "readwrite");
      const store = transaction.objectStore("directories");
      const request = store.get(PROJECT_SOURCE_CLEANUP_KEY);
      request.onsuccess = () => {
        const intents = request.result?.intents || (request.result?.projectIds || []).map((id) => ({ projectId: id, intentId: `legacy:${id}` }));
        intents.push({ projectId, intentId });
        store.put({ ...request.result, catalogId: PROJECT_SOURCE_CLEANUP_KEY, intents });
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return intentId;
  } catch { return null; }
  finally { db.close(); }
}
async function rememberProjectImageSourceCleanup(projectId, imageId) {
  const intentId = projectSourceId();
  const db = await directoryCatalogStore(); if (!db || !projectId || !imageId) return null;
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("directories", "readwrite");
      const store = transaction.objectStore("directories");
      const request = store.get(PROJECT_SOURCE_CLEANUP_KEY);
      request.onsuccess = () => {
        const value = request.result || { catalogId: PROJECT_SOURCE_CLEANUP_KEY };
        const imageIntents = value.imageIntents || [];
        imageIntents.push({ projectId, imageId, intentId });
        store.put({ ...value, catalogId: PROJECT_SOURCE_CLEANUP_KEY, imageIntents });
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error);
    });
    return intentId;
  } catch { return null; }
  finally { db.close(); }
}
async function clearProjectSourceCleanup({ projectIds = [], intentIds = [] } = {}) {
  const removedProjects = new Set(projectIds);
  const removedIntents = new Set(intentIds);
  if (!removedProjects.size && !removedIntents.size) return;
  const db = await directoryCatalogStore(); if (!db) return;
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("directories", "readwrite");
      const store = transaction.objectStore("directories");
      const request = store.get(PROJECT_SOURCE_CLEANUP_KEY);
      request.onsuccess = () => {
        const intents = request.result?.intents || (request.result?.projectIds || []).map((projectId) => ({ projectId, intentId: `legacy:${projectId}` }));
        store.put({ ...request.result, catalogId: PROJECT_SOURCE_CLEANUP_KEY,
          intents: intents.filter((intent) => !removedProjects.has(intent.projectId) && !removedIntents.has(intent.intentId)),
          imageIntents: (request.result?.imageIntents || []).filter((intent) => !removedProjects.has(intent.projectId) && !removedIntents.has(intent.intentId)),
        });
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch { /* A later retry keeps the intent until it can be removed. */ }
  finally { db.close(); }
}
async function forgetProjectSources(projectId, { rememberFailure = true, clearIntent = true } = {}) {
  const db = await directoryCatalogStore(); if (!db || !projectId) return;
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("projectSources", "readwrite");
      const store = transaction.objectStore("projectSources");
      const request = store.index("projectId").getAll(IDBKeyRange.only(projectId));
      request.onsuccess = () => { for (const row of request.result || []) store.delete(row.key); };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    if (clearIntent) await clearProjectSourceCleanup({ projectIds: [projectId] });
    return true;
  } catch {
    if (rememberFailure) await rememberProjectSourceCleanup(projectId);
    return false;
  }
  finally { db.close(); }
}
async function retryProjectSourceCleanup(existingProjectIds) {
  if (!(existingProjectIds instanceof Set)) return;
  const db = await directoryCatalogStore();
  if (!db) return;
  try {
    const pending = await new Promise((resolve) => {
      const request = db.transaction("directories").objectStore("directories").get(PROJECT_SOURCE_CLEANUP_KEY);
      request.onsuccess = () => resolve(request.result || {}); request.onerror = () => resolve({});
    });
    const projectIntents = pending.intents || (pending.projectIds || []).map((projectId) => ({ projectId, intentId: `legacy:${projectId}` }));
    const resolved = [];
    for (const projectId of new Set(projectIntents.map((intent) => intent.projectId))) {
      if (!existingProjectIds.has(projectId) && await forgetProjectSources(projectId, { rememberFailure: false, clearIntent: false })) resolved.push(projectId);
    }
    await clearProjectSourceCleanup({ projectIds: resolved });
    for (const intent of pending.imageIntents || []) {
      try {
        const status = await api(`/api/project/source-status?projectId=${encodeURIComponent(intent.projectId)}&imageId=${encodeURIComponent(intent.imageId)}`, { resyncOnStale: false });
        if (!status.exists && await forgetProjectImageSources(intent.projectId, [intent.imageId])) {
          await clearProjectSourceCleanup({ intentIds: [intent.intentId] });
        }
      } catch { /* Keep ambiguous cleanup intents for the next startup. */ }
    }
  } finally { db.close(); }
}
async function ensureProjectSourcePermission(handle, request = false) {
  if (!handle?.queryPermission) return Boolean(handle);
  try {
    const mode = "read";
    const current = await handle.queryPermission({ mode });
    if (current === "granted") return true;
    if (!request || !handle.requestPermission) return false;
    return (await handle.requestPermission({ mode })) === "granted";
  } catch { return false; }
}
async function requestProjectSourcePermission(handle, mode = "read") {
  if (!handle?.requestPermission) return Boolean(handle);
  try { return (await handle.requestPermission({ mode })) === "granted"; }
  catch { return false; }
}
async function rememberedOutputDirectoryHandle() {
  const db = await directoryCatalogStore();
  if (!db) return null;
  const handle = await new Promise((resolve) => {
    const request = db.transaction("directories").objectStore("directories").get("output-directory");
    request.onsuccess = () => resolve(request.result?.handle || null); request.onerror = () => resolve(null);
  });
  db.close();
  return handle;
}
async function rememberOutputDirectoryHandle(handle) {
  const db = await directoryCatalogStore();
  if (!db) return;
  try { db.transaction("directories", "readwrite").objectStore("directories").put({ catalogId: "output-directory", handle }); }
  catch { /* Directory selection remains usable without persistence. */ }
  db.close();
}
async function catalogForDirectoryHandle(handle) {
  if (state.project?.id) {
    state.pendingDirectorySourceId = await rememberProjectSource(state.project.id, handle);
    return state.project.id;
  }
  // Importing is usable without a project.  Durable project creation is an
  // explicit project-save action, never an import side effect.
  state.pendingDirectorySourceId = null;
  return null;
}

function workspaceDraftPayload(draft) {
  if (!draft) return { add: "", exclusion: "", exclusionErase: "", hasEffectiveMask: false, removedCandidateIds: [], candidateRevision: 0 };
  const incremental = Array.isArray(draft.dirtyLayers);
  const dirtyLayers = incremental ? draft.dirtyLayers : ["add", "exclusion", "exclusionErase"];
  const payload = {
    add: draft.add || "", exclusion: draft.exclusion || "", exclusionErase: draft.exclusionErase || "",
    manualEnabled: draft.manualEnabled !== false, manualExclusionEnabled: draft.manualExclusionEnabled !== false,
    manualExclusionEraseEnabled: draft.manualExclusionEraseEnabled !== false, manualExclusionForced: draft.manualExclusionForced !== false,
    hasEffectiveMask: draft.hasEffectiveMask === true,
    removedCandidateIds: draft.removedCandidateIds || [], candidateRevision: Number(draft.candidateRevision || 0),
  };
  if (incremental) {
    delete payload.add; delete payload.exclusion; delete payload.exclusionErase;
    payload.dirtyLayers = dirtyLayers;
    if (dirtyLayers.includes("add")) payload.add = draft.add || "";
    if (dirtyLayers.includes("exclusion")) payload.exclusion = draft.exclusion || "";
    if (dirtyLayers.includes("exclusionErase")) payload.exclusionErase = draft.exclusionErase || "";
  }
  if (draft.dirtyRois) payload.dirtyRois = draft.dirtyRois;
  return payload;
}

async function uploadManualLayer(imageId, sessionId, layer, dataUrl) {
  const blob = await fetch(dataUrl).then((response) => response.blob());
  const response = await fetch(`/api/workspace/manual/${encodeURIComponent(imageId)}/layer/${encodeURIComponent(sessionId)}/${layer}`, {
    method: "POST",
    headers: catalogRequestHeaders({ "Content-Type": "application/octet-stream" }),
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw responseError(response, data);
  applyCatalogGeneration(data);
}

async function saveWorkspaceDraft(imageId, draft) {
  const epoch = state.catalogEpoch;
  const expectedManualRevision = workspaceDraftRevision(imageId);
  const acknowledge = (result) => {
    const image = state.images.find((entry) => entry.id === imageId);
    if (state.catalogEpoch === epoch && image && state.workspaceDraftRevisions.get(imageId) === expectedManualRevision
      && Number.isInteger(result.manualRevision)) {
      state.workspaceDraftRevisions.set(imageId, result.manualRevision);
      if (Number(image.manualRevision || 0) === expectedManualRevision) image.manualRevision = result.manualRevision;
    }
    return result;
  };
  if (!draft) return acknowledge(await api(`/api/workspace/manual/${encodeURIComponent(imageId)}`, { method: "DELETE", body: JSON.stringify({ expectedManualRevision }) }));
  const payload = workspaceDraftPayload(draft);
  payload.expectedManualRevision = expectedManualRevision;
  const dirtyLayers = Array.isArray(payload.dirtyLayers) ? payload.dirtyLayers : [];
  if (!dirtyLayers.length) return acknowledge(await api(`/api/workspace/manual/${encodeURIComponent(imageId)}`, { method: "POST", body: JSON.stringify(payload) }));
  const sessionId = crypto.randomUUID();
  await api(`/api/workspace/manual/${encodeURIComponent(imageId)}/begin`, { method: "POST", body: JSON.stringify({ sessionId, dirtyLayers }) });
  try {
    const emptyLayers = [];
    for (const layer of dirtyLayers) {
      const value = draft[layer] || "";
      if (!value) { emptyLayers.push(layer); continue; }
      await uploadManualLayer(imageId, sessionId, layer, value);
    }
    delete payload.add; delete payload.exclusion; delete payload.exclusionErase;
    payload.emptyLayers = emptyLayers;
    payload.sessionId = sessionId;
    return acknowledge(await api(`/api/workspace/manual/${encodeURIComponent(imageId)}/commit`, { method: "POST", body: JSON.stringify(payload) }));
  } catch (error) {
    await api(`/api/workspace/manual/${encodeURIComponent(imageId)}/cancel`, { method: "POST", body: JSON.stringify({ sessionId }) }).catch(() => {});
    throw error;
  }
}

function queueWorkspaceDraft(imageId, immediate = false, changes = null) {
  if (!imageId || !state.images.some((image) => image.id === imageId)) return Promise.resolve();
  state.workspaceDraftPending ??= new Map();
  const previousTimer = state.workspaceDraftTimers.get(imageId);
  if (previousTimer) clearTimeout(previousTimer);
  const write = () => {
    state.workspaceDraftTimers.delete(imageId);
    const draft = state.drafts.get(imageId);
    const persisted = queueWorkspaceMutation(imageId, () => saveWorkspaceDraft(imageId,
      draft && changes && !state.workspaceMutationErrors.has(imageId) ? { ...draft, ...changes } : draft));
    const completed = persisted.then((result) => {
      if (draft && state.drafts.get(imageId) === draft) {
        draft.dirtyLayers = [];
        draft.dirtyRois = {};
        persistedWorkspaceDrafts.add(draft);
      }
      if (state.drafts.get(imageId) === draft) {
        const image = state.images.find((entry) => entry.id === imageId);
        if (image) image.hasEffectiveMask = draft?.hasEffectiveMask === true;
      }
      if (hasDurableHistory() && state.currentId === imageId) void refreshProjectHistory(imageId);
      if (state.drafts.get(imageId) === draft) releaseInactiveWorkspaceDraft(imageId);
      return result;
    }).catch((error) => {
      state.workspaceUnsavedImageId = imageId;
      setStatusKey("status.workspaceUnsaved", {}, "warning");
      throw error;
    });
    const pending = state.workspaceDraftPending.get(imageId);
    if (pending) {
      state.workspaceDraftPending.delete(imageId);
      pending.resolve(completed.catch((error) => {
        // Retain the bitmap and dirty layers for retry, while making it explicit
        // that the displayed hand-drawn edit is not durable yet.
        showUserError(error);
      }));
    }
    return completed;
  };
  if (immediate) return write();
  let pending = state.workspaceDraftPending.get(imageId);
  if (!pending) {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    pending = { promise, resolve };
    state.workspaceDraftPending.set(imageId, pending);
  }
  state.workspaceDraftTimers.set(imageId, setTimeout(() => { void write(); }, 250));
  return pending.promise;
}

function draftSaveEntries(imageIds = null) {
  const wanted = imageIds == null ? null : new Set(imageIds);
  return [...state.draftSaveChains.entries()].filter(([imageId]) => !wanted || wanted.has(imageId));
}

async function flushDraftSaves(imageIds = null) {
  const wanted = imageIds == null ? null : new Set(imageIds);
  while (true) {
    if (state.currentId && state.draftDirty && (!wanted || wanted.has(state.currentId))) await saveDraft();
    const chains = draftSaveEntries(imageIds);
    const results = await Promise.allSettled(chains.map(([, chain]) => chain));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    const current = draftSaveEntries(imageIds);
    if (current.length === chains.length && current.every(([imageId, chain]) => chains.some(([knownId, known]) => knownId === imageId && known === chain))
      && !(state.currentId && state.draftDirty && (!wanted || wanted.has(state.currentId)))) return;
  }
}

async function flushWorkspaceDraft(imageId) {
  await flushDraftSaves([imageId]);
  while (true) {
    const timer = state.workspaceDraftTimers.get(imageId);
    if (timer) { clearTimeout(timer); state.workspaceDraftTimers.delete(imageId); await queueWorkspaceDraft(imageId, true); }
    const chain = state.workspaceDraftChains.get(imageId);
    await (chain || Promise.resolve());
    const failure = state.workspaceMutationErrors.get(imageId);
    if (failure) {
      // Metadata changes and draft deletion need the same retry as PNG layers.
      // Only a successful write clears the retained failure.
      if (!state.images.some((image) => image.id === imageId)) throw failure;
      await queueWorkspaceDraft(imageId, true);
      continue;
    }
    if (!state.workspaceDraftTimers.has(imageId) && state.workspaceDraftChains.get(imageId) === chain) return;
  }
}

async function flushAllWorkspaceMutations() {
  while (true) {
    await flushDraftSaves();
    const dirtyIds = [...state.workspaceDraftTimers.keys()];
    for (const imageId of dirtyIds) {
      clearTimeout(state.workspaceDraftTimers.get(imageId));
      state.workspaceDraftTimers.delete(imageId);
      await queueWorkspaceDraft(imageId, true);
    }
    const chains = [...state.workspaceDraftChains.entries()];
    const results = await Promise.allSettled(chains.map(([, chain]) => chain));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    const failedImageId = [...state.workspaceMutationErrors.keys()][0];
    if (failedImageId) {
      if (!state.images.some((image) => image.id === failedImageId)) throw state.workspaceMutationErrors.get(failedImageId);
      await queueWorkspaceDraft(failedImageId, true);
      continue;
    }
    const stable = [...state.workspaceDraftChains.entries()];
    if (!state.workspaceDraftTimers.size && stable.length === chains.length && stable.every(([imageId, chain]) => chains.some(([knownId, known]) => knownId === imageId && known === chain))) return;
  }
}

async function loadWorkspaceDraft(imageId) {
  const data = await api(`/api/workspace/manual/${encodeURIComponent(imageId)}`);
  // A compact server draft has no local operation log. Restore its PNGs as
  // the history base; fabricating an empty log would rebuild empty layers.
  const draft = data.draft || null;
  if (draft) persistedWorkspaceDrafts.add(draft);
  return { draft, manualRevision: Number(data.manualRevision || 0) };
}

function scheduleManualWorkspaceSave(effectiveMask = null) {
  const imageId = state.currentId;
  if (!imageId) return Promise.resolve();
  // Capture each completed stroke before a later stroke can change the canvas.
  if (hasDurableHistory()) return saveDraft(null, effectiveMask).catch(showUserError);
  const previous = state.draftSaveChains.get(imageId) || Promise.resolve();
  const next = previous.then(() => new Promise((resolve, reject) => setTimeout(() => {
    try { void saveDraft().catch(showUserError); resolve(); } catch (error) { reject(error); }
  }, 0)));
  state.draftSaveChains.set(imageId, next);
  next.finally(() => { if (state.draftSaveChains.get(imageId) === next) state.draftSaveChains.delete(imageId); }).catch(() => {});
  return next;
}
