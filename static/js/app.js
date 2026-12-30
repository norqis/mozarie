const modalInvokers = new WeakMap();

$("#errorDialogClose").addEventListener("click", () => $("#errorDialog").close());
$("#importFailuresClose").addEventListener("click", () => $("#importFailuresDialog").close());

function showModalFromInvoker(dialog, invoker = document.activeElement) {
  if (dialog.open) return;
  if (invoker?.isConnected && !invoker.disabled) modalInvokers.set(dialog, invoker);
  else modalInvokers.delete(dialog);
  dialog.showModal();
}

function trapModalTab(event) {
  if (event.key !== "Tab") return;
  const dialog = event.currentTarget;
  const focusable = [...dialog.querySelectorAll('button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])')]
    .filter((element) => !element.matches(':disabled') && !element.closest('[inert]') && !element.hidden && element.offsetParent !== null);
  if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
  const first = focusable[0]; const last = focusable.at(-1);
  if (!dialog.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
    event.preventDefault(); focusElement(event.shiftKey ? last : first);
  }
}

function modelHelpInfo(key) {
  const source = (label, url) => ({ source: label, url });
  const conversionCommand = (model) => {
    const path = t(`modelHelp.${model}.conversionPath`);
    return `& ".\\.venv\\Scripts\\yolo.exe" export model="${path}" format=onnx imgsz=1024 batch=1 dynamic=False simplify=False opset=17 nms=False end2end=False device=cpu`;
  };
  const models = {
    target: { model: "01miku/anime-nsfw-segm-yolo26", file: ".onnx", ...source("Hugging Face", "https://huggingface.co/01miku/anime-nsfw-segm-yolo26") },
    ntd11: { model: "Anime NSFW Detection / ADetailer All-in-One", file: t("modelHelp.ntd11.file"), ...source("Civitai.com", "https://civitai.com/api/download/models/2350456?fileId=2240838"), command: conversionCommand("ntd11") },
    sensitive: { model: "sugarknight/sensitive-detect", file: ".pt → .onnx", ...source("Hugging Face", "https://huggingface.co/sugarknight/sensitive-detect"), command: conversionCommand("sensitive") },
    precision: { model: "Meta Segment Anything (SAM)", file: ".pth", ...source("Meta", "https://github.com/facebookresearch/segment-anything#model-checkpoints") },
    hand: { model: "deepghs/anime_hand_detection", file: ".onnx", ...source("Hugging Face", "https://huggingface.co/deepghs/anime_hand_detection") },
    handSegmentation: { model: "HandSegNet anime SDXL", file: ".safetensors", ...source("Hugging Face", "https://huggingface.co/Ov3rLoRd-MLEngineer/handsegnet-anime-sdxl") },
    fluid: { model: t("modelHelp.noAdditionalModel"), file: t("modelHelp.notRequired"), source: "", url: "" },
  };
  return models[key];
}

function openModelHelp(key) {
  const info = modelHelpInfo(key);
  $("#modelHelpDialog").dataset.modelHelpKey = key;
  $("#modelHelpTitle").textContent = t(`modelHelp.${key}.title`);
  $("#modelHelpText").hidden = false;
  $("#modelHelpText").textContent = t(`modelHelp.${key}.text`);
  $("#modelHelpModel").textContent = info.model;
  $("#modelHelpFile").textContent = info.file;
  const source = $("#modelHelpSource"); source.textContent = info.source; source.href = info.url || "#";
  $("#modelHelpDetails").hidden = !info;
  source.closest("dd").hidden = !info.url; $("#modelHelpSourceLabel").hidden = !info.url;
  $("#modelHelpCommandWrap").hidden = !info.command;
  $("#modelHelpCommand").textContent = info.command || "";
  $("#modelHelpCopyResult").textContent = "";
  $("#modelHelpSamTable").hidden = key !== "precision";
  showModalFromInvoker($("#modelHelpDialog"));
}

async function copyCommand(commandId, resultId) {
  const result = $(resultId); result.textContent = "";
  try {
    await navigator.clipboard.writeText($(commandId).textContent);
    result.textContent = t("command.copied");
  } catch (error) { showUserError(error); }
}

let projectNameMode = "name";
let projectDeleteBusy = false;
let sameSourceProjects = [];
let sameSourcePath = "";
let sameSourceSelectedProjectId = "";
let sameSourceDirectoryHandle = null;
let sameSourceCurrentSource = null;
let sameSourceDirectoryProjectId = null;
let sameSourceBusy = false;
let projectDeleteId = "";
let pendingProjectDelete = null;
let projectListProjects = new Map();
let projectExportBusy = new Set();
let projectListSort = { key: "updated", direction: "desc" };
let sourceMismatchPending = false;
let outputDirectorySaveClickInput = null;
let projectListSortPending = false;
const projectManagerView = { projectId: "", generation: 0, pending: false, listScrollTop: 0, returnFocusProjectId: "" };
let nativeRelinkSourceId = "";
let nativeRelinkBusy = false;
let pendingBrowserProjectSources = [];
const browserSourceRestoreBusy = new Set();
let browserSourceRestoreGeneration = 0;
function clearPendingBrowserProjectSources() { browserSourceRestoreGeneration += 1; pendingBrowserProjectSources = []; browserSourceRestoreBusy.clear(); }
function canonicalRememberedProjectSources(remembered, catalogSources, sourceImages) {
  const byId = new Map(catalogSources.map((source) => [source.id, source]));
  const aliases = new Map();
  for (const source of catalogSources) for (const alias of [source.identity, source.identity?.replace(/^browser:/, "")]) {
    if (!alias) continue;
    const ids = aliases.get(alias) || new Set(); ids.add(source.id); aliases.set(alias, ids);
  }
  const imagesById = new Map(sourceImages.map((image) => [image.id, image]));
  const canonicalIds = (row, kind) => byId.get(row.sourceId)?.kind === kind ? [row.sourceId]
    : [...(aliases.get(row.sourceId) || [])].filter((id) => byId.get(id)?.kind === kind);
  const files = new Map();
  for (const row of remembered.files) {
    const image = imagesById.get(row.imageId);
    const matched = image?.relativePath === row.relativePath && byId.get(image?.sourceId)?.kind === "browser-files";
    const ids = matched ? [image.sourceId] : canonicalIds(row, "browser-files");
    for (const sourceId of ids) {
      const priority = (matched ? 4 : 0) + (sourceId === row.sourceId ? 2 : 1);
      const key = `${sourceId}\0${row.relativePath}`;
      if (!files.has(key) || files.get(key).priority < priority) files.set(key, { priority, source: { ...row, sourceId, rememberedSourceId: row.sourceId } });
    }
  }
  const directories = new Map();
  for (const row of remembered.directories) for (const sourceId of canonicalIds(row, "browser-directory")) {
    if (!directories.has(sourceId) || row.sourceId === sourceId) directories.set(sourceId, { ...row, sourceId, rememberedSourceId: row.sourceId });
  }
  return { files: [...files.values()].map((entry) => entry.source), directories: [...directories.values()] };
}
async function restoreBrowserProjectSourcesForCurrentCatalog(catalogSources = []) {
  const projectId = state.project?.id; const epoch = state.catalogEpoch; const restoreGeneration = ++browserSourceRestoreGeneration;
  if (!projectId) return;
  const catalogGeneration = state.serverCatalogGeneration;
  const current = () => restoreGeneration === browserSourceRestoreGeneration && isCurrentCatalogEpoch(epoch)
    && state.project?.id === projectId && state.serverCatalogGeneration === catalogGeneration;
  // Saves update access objects in place while permission queries are pending.
  const initialAccess = new Map([...state.sourceAccess].map(([id, access]) => [id, { ...access }]));
  const unchangedAccess = (before, live) => {
    if (!before || !live) return before === live;
    const keys = Object.keys(before);
    return keys.length === Object.keys(live).length && keys.every((key) => Object.hasOwn(live, key) && before[key] === live[key]);
  };
  let remembered;
  try { remembered = await rememberedProjectSources(projectId); }
  catch { return; }
  if (!current()) return;
  const { files, directories } = canonicalRememberedProjectSources(remembered, catalogSources, state.images);
  const stagedAccess = new Map();
  const pending = [];
  const imagesById = new Map(state.images.map((image) => [image.id, image]));
  const imagesBySourcePath = new Map(state.images.map((image) => [`${image.sourceId}\0${image.relativePath}`, image]));
  const directorySourceIds = new Set(directories.map((source) => source.sourceId));
  const imagesByDirectorySource = new Map();
  for (const image of state.images) {
    if (!directorySourceIds.has(image.sourceId)) continue;
    const relativePath = image.relativePath;
    const imagesByPath = imagesByDirectorySource.get(image.sourceId) || new Map();
    const images = imagesByPath.get(relativePath) || [];
    images.push(image); imagesByPath.set(relativePath, images); imagesByDirectorySource.set(image.sourceId, imagesByPath);
  }
  for (const source of files) {
    const image = source.imageId ? imagesById.get(source.imageId)
      : imagesBySourcePath.get(`${source.sourceId}\0${source.relativePath}`);
    if (!image || image.relativePath !== source.relativePath) continue;
    const permitted = await ensureProjectSourcePermission(source.handle);
    if (!current()) return;
    if (permitted) {
      stagedAccess.set(image.id, {
        fileHandle: source.handle, parentHandle: source.parentHandle || null, sourceId: source.sourceId, rememberedSourceId: source.rememberedSourceId, clientKey: source.clientKey, relativePath: source.relativePath,
        sourceKind: "browser-files", size: image.sizeBytes, lastModified: Math.round(Number(image.mtimeNs) / 1000000),
      });
      continue;
    }
    pending.push({ ...source, imageId: image.id, projectId, kind: "file", key: `file:${source.sourceId}:${source.clientKey || source.relativePath}` });
  }
  for (const source of directories) {
    const permitted = await ensureProjectSourcePermission(source.handle);
    if (!current()) return;
    if (!permitted) { pending.push({ ...source, projectId, kind: "directory", key: `directory:${source.sourceId}` }); continue; }
    async function collect(handle, parent = "") {
      for await (const child of handle.values()) {
        if (!current()) return false;
        const relativePath = parent ? `${parent}/${child.name}` : child.name;
        if (child.kind === "file") {
          for (const image of imagesByDirectorySource.get(source.sourceId)?.get(relativePath) || []) {
            stagedAccess.set(image.id, {
              fileHandle: child, parentHandle: handle, rootHandle: source.handle, name: child.name, sourceId: image.sourceId, rememberedSourceId: source.rememberedSourceId, relativePath,
              sourceKind: "browser-directory", size: image.sizeBytes, lastModified: Math.round(Number(image.mtimeNs) / 1000000),
            });
          }
        } else if (!await collect(child, relativePath)) return false;
      }
      return current();
    }
    try { if (!await collect(source.handle)) return; }
    catch { pending.push({ ...source, projectId, kind: "directory", key: `directory:${source.sourceId}` }); }
  }
  if (current()) {
    const restoredAccess = new Map();
    for (const image of state.images) {
      const live = state.sourceAccess.get(image.id);
      const access = unchangedAccess(initialAccess.get(image.id), live) ? stagedAccess.get(image.id) : live;
      if (access && access.sourceId === image.sourceId && access.relativePath === image.relativePath) restoredAccess.set(image.id, access);
    }
    state.sourceAccess = restoredAccess;
    pendingBrowserProjectSources = pending.filter((source) => source.kind !== "file" || !restoredAccess.has(source.imageId));
    renderProjectCurrent();
  }
}

function syncFlipControls() {
  const record = currentRecord();
  const disabled = !isProcessableImage(record) || !state.currentImage || state.transformPending || state.projectReadOnly || isBusy() || state.importing || currentImageActionPending() || currentRecord()?.sourceDimensionsChanged;
  for (const [id, value] of [["#flipHorizontalButton", record?.flipH === true], ["#flipVerticalButton", record?.flipV === true]]) {
    const button = $(id); if (!button) continue;
    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(value));
    button.classList.toggle("active", value);
  }
}

async function toggleImageFlip(axis) {
  const record = currentRecord();
  const imageId = state.currentId;
  const generation = state.imageGeneration;
  if (!isProcessableImage(record) || !imageId || !state.currentImage || state.transformPending || state.projectReadOnly || isBusy() || state.importing || currentImageActionPending() || record.sourceDimensionsChanged) return;
  state.transformPending = true; updateActionButtons();
  try {
    await flushWorkspaceDraft(imageId);
    const flipH = axis === "horizontal" ? record.flipH !== true : record.flipH === true;
    const flipV = axis === "vertical" ? record.flipV !== true : record.flipV === true;
    const result = await api(`/api/images/${encodeURIComponent(imageId)}/transform`, { method: "POST", body: JSON.stringify({ flipH, flipV }) });
    if (state.currentId !== imageId || !isCurrentGeneration(generation)) return;
    const updated = result.image;
    if (!updated || updated.id !== imageId) throw codedError("response_invalid");
    const index = state.images.findIndex((image) => image.id === imageId);
    if (index >= 0) Object.assign(state.images[index], updated);
    if (hasDurableHistory()) {
      state.projectHistory.set(imageId, { canUndo: result.canUndo === true, canRedo: result.canRedo === true });
    } else {
      recordHistoryOperation({ kind: "transform", flipH: axis === "horizontal", flipV: axis === "vertical" });
      saveDraft();
    }
    renderCatalogViews(); updateHistoryButtons(); render();
  } catch (error) {
    showUserError(error, axis === "horizontal" ? $("#flipHorizontalButton") : $("#flipVerticalButton"));
  } finally {
    state.transformPending = false; renderCandidates(); updateActionButtons();
  }
}

function syncProjectNameDialogControls() {
  if (!$("#projectNameDialog").open) return;
  const disabled = state.projectOperationPending;
  $("#projectNameInput").disabled = disabled;
  $("#projectNameCancel").disabled = disabled;
  $("#projectNameForm").querySelector('[type="submit"]').disabled = disabled;
}
function beginProjectOperation() {
  if (state.projectOperationPending || state.catalogTransition) return false;
  state.projectOperationPending = true;
  state.catalogTransition = { epoch: beginCatalogEpoch(), controller: new AbortController() };
  updateActionButtons();
  renderProjectCurrent();
  syncProjectNameDialogControls();
  renderProjectSortHeaders();
  renderProjectTableControls();
  return true;
}
function endProjectOperation() {
  state.projectOperationPending = false;
  if (state.catalogTransition) state.catalogTransition = null;
  updateActionButtons();
  renderProjectCurrent();
  syncProjectNameDialogControls();
  renderProjectSortHeaders();
  renderProjectTableControls();
}

function projectTitle(project) { return project?.name || t("project.unnamed"); }
function projectDate(value) {
  const timestamp = Number(value || 0);
  if (!timestamp) return t("project.noDate");
  const language = state.settings?.general?.language === "en" ? "en" : "ja-JP";
  return new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short" }).format(new Date(Math.floor(timestamp / 1000000)));
}
function projectSource(project) { return project?.sourceRoot || t("project.noSource"); }
function renderProjectCurrent(remainingSources = null) {
  const project = state.project;
  if (remainingSources) {
    state.missingNativeSources = missingNativeSources(remainingSources);
    const ids = new Set(remainingSources.map(source => source.id));
    pendingBrowserProjectSources = pendingBrowserProjectSources.filter(source => ids.has(source.sourceId));
    if (project && projectListProjects.has(project.id)) projectListProjects.set(project.id, project);
  }
  const missingSource = state.missingNativeSources[0];
  $("#projectCurrent").textContent = project
    ? `${projectTitle(project)} · ${t(`project.${project.status}`)}${missingSource ? ` · ${t("project.sourceMissing")}: ${missingSource.displayName}` : ""}`
    : t("project.unnamed");
  $("#projectName").dataset.i18n = project ? "project.rename" : "project.saveCurrent";
  $("#projectName").textContent = t($("#projectName").dataset.i18n);
  const pending = state.projectOperationPending || Boolean(state.catalogTransition);
  $("#projectName").disabled = pending || state.projectReadOnly || (!project && state.images.length === 0);
  $("#projectNew").disabled = pending;
  $("#projectOpenList").disabled = pending;
  $("#projectClose").disabled = pending;
  $("#projectComplete").disabled = pending || !project || state.projectReadOnly;
  $("#projectResume").hidden = !state.projectReadOnly;
  $("#projectResume").disabled = pending || !project;
  $("#projectReadOnlyNotice").hidden = !state.projectReadOnly;
  $("#projectSourceAdd").disabled = pending || !project || state.projectReadOnly;
  $("#projectSourceRelink").hidden = !state.missingNativeSources.length;
  $("#projectSourceRelink").disabled = pending || !project || state.projectReadOnly;
  $("#projectCloseWorkspace").dataset.i18n = project ? "project.close" : "project.closeWork";
  $("#projectCloseWorkspace").textContent = t($("#projectCloseWorkspace").dataset.i18n);
  $("#projectCloseWorkspace").disabled = pending || (!project && state.images.length === 0);
  const browserRestore = $("#projectBrowserRestore");
  const list = $("#projectBrowserRestoreList");
  const sources = pendingBrowserProjectSources.filter((source) => source.projectId === project?.id);
  browserRestore.hidden = !project || !sources.length;
  list.replaceChildren(...sources.map((source) => {
    const item = document.createElement("div"); item.setAttribute("role", "listitem");
    const button = document.createElement("button"); button.type = "button";
    button.textContent = `${source.handle?.name || source.relativePath || t("project.noSource")} · ${t("project.sourceRestore")}`;
    button.disabled = pending || browserSourceRestoreBusy.has(source.key);
    button.addEventListener("click", () => { void restoreBrowserProjectSource(source); });
    item.append(button); return item;
  }));
}

async function restoreBrowserProjectSource(source) {
  if (!state.project?.id || source.projectId !== state.project.id || browserSourceRestoreBusy.has(source.key) || !beginProjectOperation()) return;
  browserSourceRestoreGeneration += 1;
  browserSourceRestoreBusy.add(source.key); renderProjectCurrent();
  try {
    // Call requestPermission directly from this click handler. A project open
    // has already awaited IndexedDB and cannot retain user activation.
    if (!await requestProjectSourcePermission(source.handle, source.kind === "directory" ? "readwrite" : "read")) return;
    if (source.kind === "directory") await importProjectDirectoryHandle(source.handle, state.project.id, source.sourceId, "restore", source.rememberedSourceId);
    else if ((await importProjectFileHandles([source], state.project.id)).length) throw codedError("project_source_unavailable");
    pendingBrowserProjectSources = pendingBrowserProjectSources.filter((item) => item.key !== source.key || item.projectId !== source.projectId);
    await showSourceMismatches();
  } catch (error) { showUserError(error); }
  finally {
    browserSourceRestoreBusy.delete(source.key);
    endProjectOperation(); renderProjectCurrent();
  }
}
function missingNativeSources(sources) {
  return (sources || []).filter((source) => source.kind === "native-folder" && !source.exists);
}
function selectedNativeRelinkSource() {
  return state.missingNativeSources.find((source) => source.id === nativeRelinkSourceId) || state.missingNativeSources[0] || null;
}
function renderNativeRelinkDialog() {
  const source = selectedNativeRelinkSource(); nativeRelinkSourceId = source?.id || "";
  const list = $("#nativeRelinkSources"); list.replaceChildren(...state.missingNativeSources.map((item) => {
    const wrapper = document.createElement("div"); wrapper.setAttribute("role", "listitem");
    const button = document.createElement("button"); button.type = "button";
    button.textContent = `${item.displayName} · ${item.nativePath || t("project.noSource")}`;
    button.setAttribute("aria-pressed", String(item.id === nativeRelinkSourceId));
    button.addEventListener("click", () => { nativeRelinkSourceId = item.id; renderNativeRelinkDialog(); });
    wrapper.append(button); return wrapper;
  }));
  $("#nativeRelinkOldPath").textContent = source ? `${t("project.sourceRelinkOldPath")}: ${source.nativePath || t("project.noSource")}` : "";
  $("#nativeRelinkPath").value = source?.nativePath || "";
}
function showNativeRelinkDialog() {
  if (!state.missingNativeSources.length) return;
  nativeRelinkSourceId = state.missingNativeSources[0].id;
  renderNativeRelinkDialog(); showModalFromInvoker($("#nativeRelinkDialog"), $("#projectSourceRelink")); focusElement($("#nativeRelinkPath"));
}
function openProjectNameDialog(mode, initialName = "") {
  projectNameMode = mode; $("#projectNameInput").value = mode === "import" ? importProjectSuggestion.name : mode === "name" ? (state.project?.name || "") : initialName;
  renderProjectNameDialogMode();
  $("#projectNameInput").disabled = false;
  $("#projectNameCancel").disabled = false;
  $("#projectNameForm").querySelector('[type="submit"]').disabled = false;
  updateActionButtons();
  showModalFromInvoker($("#projectNameDialog")); focusElement($("#projectNameInput"));
}
function projectTableRows() { return [...$("#projectListBody").querySelectorAll("tr[data-project-id]")]; }

function projectSortLabel(key) {
  return t({ name: "project.columnName", created: "project.columnCreated", updated: "project.columnUpdated" }[key]);
}

function renderProjectSortHeaders() {
  for (const button of document.querySelectorAll("[data-project-sort]")) {
    const active = button.dataset.projectSort === projectListSort.key;
    const direction = active ? projectListSort.direction : "none";
    const header = button.closest("th");
    if (direction === "none") header.removeAttribute("aria-sort");
    else header.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
    const indicator = button.querySelector(".project-sort-indicator");
    indicator.textContent = direction === "asc" ? "▲" : direction === "desc" ? "▼" : "▲▼";
    indicator.classList.toggle("inactive", direction === "none");
    const nextDirection = active && direction === "asc" ? "desc" : "asc";
    button.setAttribute("aria-label", `${projectSortLabel(button.dataset.projectSort)}: ${t(nextDirection === "asc" ? "project.sortAscending" : "project.sortDescending")}`);
    button.disabled = projectListSortPending || state.projectOperationPending;
  }
}

function renderProjectTableControls() {
  const blocked = isBusy() || state.importing || projectListSortPending || state.projectOperationPending || state.catalogTransition;
  $("#projectListClose").disabled = projectListSortPending || state.projectOperationPending || Boolean(state.catalogTransition);
  for (const row of projectTableRows()) {
    const project = projectListProjects.get(row.dataset.projectId);
    row.querySelector('[data-project-action="open"]').disabled = blocked || !project;
  }
  const selected = projectListProjects.get(projectManagerView.projectId);
  const detailBlocked = blocked || projectManagerView.pending || !selected;
  $("#projectDetailBack").disabled = state.projectOperationPending || Boolean(state.catalogTransition);
  $("#projectDetailResume").disabled = detailBlocked;
  $("#projectDetailDelete").disabled = detailBlocked;
  for (const button of [$("#projectDetailMosaic"), $("#projectDetailExclude")]) {
    button.disabled = detailBlocked || !(selected?.imageCount > 0) || projectExportBusy.has(selected?.id);
    button.setAttribute("aria-busy", String(projectExportBusy.has(selected?.id)));
  }
}

function projectTableCell(value, key, className = "") {
  const cell = document.createElement("td"); cell.dataset.label = t(key); cell.className = className;
  const content = document.createElement("span"); content.className = "project-cell-value"; content.textContent = value; content.title = value;
  cell.append(content); return cell;
}

function projectActionButton(project, action, key, className = "", ariaKey = "") {
  const button = document.createElement("button"); button.type = "button"; button.className = className;
  button.dataset.projectId = project.id; button.dataset.projectAction = action; button.textContent = t(key);
  if (ariaKey) button.setAttribute("aria-label", t(ariaKey, { name: projectTitle(project) }));
  return button;
}

function renderProjectTable() {
  const body = $("#projectListBody"); const fragment = document.createDocumentFragment();
  for (const project of projectListProjects.values()) {
    const row = document.createElement("tr"); row.dataset.projectId = project.id;
    const nameCell = document.createElement("th"); nameCell.scope = "row"; nameCell.dataset.label = t("project.columnName");
    const openButton = projectActionButton(project, "open", "project.openSelected", "project-name-button");
    openButton.textContent = projectTitle(project); openButton.title = projectTitle(project);
    openButton.setAttribute("aria-label", t("project.detailsFor", { name: projectTitle(project) }));
    nameCell.append(openButton);
    row.append(
      nameCell,
      projectTableCell(t(`project.${project.status}`), "project.columnStatus", project.status === "completed" ? "project-completed" : ""),
      projectTableCell(t("project.imageCount", { count: project.imageCount || 0 }), "project.columnImageCount"),
      projectTableCell(projectDate(project.createdAt), "project.columnCreated", "project-date-cell"),
      projectTableCell(projectDate(project.updatedAt), "project.columnUpdated", "project-date-cell"),
    );
    fragment.append(row);
  }
  body.replaceChildren(fragment);
  $("#projectList").hidden = !projectListProjects.size;
  $("#projectListEmpty").hidden = Boolean(projectListProjects.size);
  renderProjectSortHeaders(); renderProjectTableControls();
}

function showProjectManagerList({ restoreFocus = true } = {}) {
  projectManagerView.generation += 1;
  projectManagerView.projectId = ""; projectManagerView.pending = false;
  $("#projectDetailPanel").hidden = true;
  $("#projectListPanel").hidden = false;
  $("#projectListPanel .project-table-wrap").scrollTop = projectManagerView.listScrollTop;
  renderProjectTableControls();
  if (restoreFocus) focusElement($("#projectListBody").querySelector(`tr[data-project-id="${projectManagerView.returnFocusProjectId}"] [data-project-action="open"]`) || $("#projectListClose"));
}

async function showProjectDetails(project) {
  if (!project || state.projectOperationPending || state.catalogTransition) return;
  projectManagerView.listScrollTop = $("#projectListPanel .project-table-wrap").scrollTop;
  projectManagerView.returnFocusProjectId = project.id;
  projectManagerView.projectId = project.id; projectManagerView.pending = true;
  const generation = ++projectManagerView.generation;
  $("#projectListPanel").hidden = true; $("#projectDetailPanel").hidden = false;
  $("#projectDetailLoading").hidden = false; $("#projectDetailError").hidden = true; $("#projectDetailContent").hidden = true;
  renderProjectTableControls(); focusElement($("#projectDetailBack"));
  const current = () => $("#projectListDialog").open && projectManagerView.projectId === project.id && projectManagerView.generation === generation;
  try {
    const details = await api(`/api/project/detail?projectId=${encodeURIComponent(project.id)}`);
    if (!current()) return;
    projectListProjects.set(project.id, details.project);
    $("#projectDetailName").textContent = projectTitle(details.project);
    $("#projectDetailStatus").textContent = t(`project.${details.project.status}`);
    $("#projectDetailStatus").classList.toggle("project-completed", details.project.status === "completed");
    $("#projectDetailCount").textContent = t("project.imageCount", { count: details.project.imageCount || 0 });
    $("#projectDetailCreated").textContent = projectDate(details.project.createdAt);
    $("#projectDetailUpdated").textContent = projectDate(details.project.updatedAt);
    const sources = $("#projectDetailSources"); sources.replaceChildren();
    for (const source of details.sources || []) {
      const row = document.createElement("div"); row.className = "project-detail-source";
      const path = document.createElement("span"); path.textContent = source.nativePath || source.displayName;
      row.append(path);
      if (source.nativePath) {
        const copy = document.createElement("button"); copy.type = "button"; copy.textContent = t("project.copyPath");
        copy.dataset.projectAction = "copy-path"; copy.dataset.path = source.nativePath;
        row.append(copy);
      }
      sources.append(row);
    }
    if (!sources.childElementCount) sources.textContent = projectSource(details.project);
    for (const button of $("#projectDetailContent").querySelectorAll("[data-project-action]")) button.dataset.projectId = project.id;
    $("#projectDetailContent").hidden = false;
    focusElement($("#projectDetailName"));
  } catch (error) {
    if (!current()) return;
    $("#projectDetailError").textContent = t(`errorDialog.${userErrorCode(error)}.cause`, error?.params || {});
    $("#projectDetailError").hidden = false;
  } finally {
    if (current()) {
      projectManagerView.pending = false;
      $("#projectDetailLoading").hidden = true;
      renderProjectTableControls();
    }
  }
}

async function showProjectList({ focusProjectId = "", focusTarget = null, sort = projectListSort, keepClosed = false } = {}) {
  if (state.projectOperationPending || state.catalogTransition) return;
  const data = await api(`/api/projects?sort=${encodeURIComponent(`${sort.key}_${sort.direction}`)}`);
  projectListProjects = new Map((data.projects || []).map((project) => [project.id, project]));
  projectListSort = sort;
  renderProjectTable();
  showProjectManagerList({ restoreFocus: false });
  if (!$("#projectListDialog").open && !keepClosed) {
    if ($("#projectDialog").open) {
      modalInvokers.delete($("#projectDialog"));
      $("#projectDialog").close();
    }
    showModalFromInvoker($("#projectListDialog"), $("#projectButton"));
  }
  if (!$("#projectListDialog").open) return;
  const nextFocus = focusTarget?.isConnected ? focusTarget
    : (focusProjectId && $("#projectListBody").querySelector(`tr[data-project-id="${focusProjectId}"] [data-project-action="open"]`))
      || $('#projectListBody [data-project-action="open"]') || $("#projectListClose");
  focusElement(nextFocus);
}

async function sortProjectList(key, focusTarget) {
  if (state.projectOperationPending || state.catalogTransition || projectListSortPending) return;
  const previousSort = projectListSort;
  const direction = key === previousSort.key ? (previousSort.direction === "asc" ? "desc" : "asc") : "asc";
  projectListSortPending = true; renderProjectSortHeaders(); renderProjectTableControls();
  try {
    await showProjectList({ focusTarget, sort: { key, direction }, keepClosed: true });
  } finally {
    projectListSortPending = false; renderProjectSortHeaders(); renderProjectTableControls();
    if ($("#projectListDialog").open && focusTarget?.isConnected) focusElement(focusTarget);
  }
}
async function showSourceMismatches() {
  const data = await api("/api/project/mismatches"); const images = data.images || [];
  if (!images.length) return;
  const list = $("#sourceMismatchList"); list.replaceChildren();
  for (const image of images) {
    const item = document.createElement("li");
    const displayPath = imageDisplayPath(image);
    item.textContent = image.dimensionsChanged ? `${displayPath} · ${t("project.dimensionsChanged")}` : displayPath;
    list.append(item);
  }
  $("#sourceMismatchClear").checked = false;
  $("#sourceMismatchDimensionsNotice").hidden = !images.some((image) => image.dimensionsChanged);
  const dialog = $("#sourceMismatchDialog");
  dialog.dataset.imageIds = JSON.stringify(images.map((image) => image.id));
  showModalFromInvoker(dialog);
}
async function openProject(project, resume = false) {
  if (!beginProjectOperation()) return;
  try {
    await runCatalogTransition(async ({ epoch, signal }) => {
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
      const data = await catalogApi("/api/project/open", { projectId: project.id, resume }, { method: "POST", signal, resyncOnFailure: false });
      if (!isCurrentCatalogEpoch(epoch)) return;
      clearPendingBrowserProjectSources();
      state.project = data.project; state.projectReadOnly = data.project?.status === "completed";
      resetCatalog(data.images || [], data.root || data.project?.sourceRoot || "");
      applyProjectSnapshot(data);
      const restoreFailures = [];
      let files = [];
      let directories = [];
      if (data.needsSource) {
        ({ files, directories } = canonicalRememberedProjectSources(await rememberedProjectSources(project.id), data.sources || [], data.sourceImages || data.images || []));
        if (!isCurrentCatalogEpoch(epoch)) return;
        for (const source of directories) {
          if (!await ensureProjectSourcePermission(source.handle)) { restoreFailures.push({ ...source, projectId: project.id, kind: "directory", key: `directory:${source.sourceId}` }); continue; }
          try {
            await importProjectDirectoryHandle(source.handle, project.id, source.sourceId, "restore", source.rememberedSourceId);
          } catch (error) { restoreFailures.push({ ...source, projectId: project.id, kind: "directory", key: `directory:${source.sourceId}` }); }
          if (!isCurrentCatalogEpoch(epoch)) return;
        }
        const allowedFiles = [];
        for (const source of files) {
          if (await ensureProjectSourcePermission(source.handle)) allowedFiles.push(source);
          else restoreFailures.push({ ...source, projectId: project.id, kind: "file", key: `file:${source.sourceId}:${source.clientKey || source.relativePath}` });
        }
        const failedFiles = await importProjectFileHandles(allowedFiles, project.id);
        restoreFailures.push(...failedFiles.map((source) => ({ ...source, projectId: project.id, kind: "file", key: `file:${source.sourceId}:${source.clientKey || source.relativePath}` })));
        if (!isCurrentCatalogEpoch(epoch)) return;
      }
      pendingBrowserProjectSources = restoreFailures;
      state.missingNativeSources = missingNativeSources(data.sources);
      renderProjectCurrent();
      modalInvokers.delete($("#projectListDialog"));
      $("#projectListDialog").close();
      if (pendingBrowserProjectSources.length) {
        showModalFromInvoker($("#projectDialog"), $("#projectButton"));
        focusElement($("#projectBrowserRestoreList button"));
      } else {
        modalInvokers.delete($("#projectDialog"));
        $("#projectDialog").close(); focusElement($("#projectButton"));
      }
      await showSourceMismatches();
      if (typeof resumePendingSourceDeletes === "function") await resumePendingSourceDeletes();
    }, { allowNested: true });
  } catch (error) { showUserError(error); }
  finally { endProjectOperation(); }
}

async function downloadProjectArtifact(path, filename, expectedImageId = null, expectedGeneration = null) {
  try {
    if (expectedImageId && currentImageActionPending()) return;
    if (state.candidateUpdateChains?.size) await waitForCandidateMutations();
    await flushAllWorkspaceMutations();
    if (expectedImageId && (state.currentId !== expectedImageId || !isCurrentGeneration(expectedGeneration) || currentImageActionPending())) return;
    const response = await fetch(path, { headers: { "X-Mozarie-Token": document.querySelector('meta[name="mozarie-token"]')?.content || "" } });
    if (!response.ok) throw responseError(response, await response.json().catch(() => ({})));
    const link = document.createElement("a"); link.href = URL.createObjectURL(await response.blob()); link.download = filename;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 0);
  } catch (error) { showUserError(error); }
}

async function downloadProjectMasks(project, kind) {
  if (!project || projectExportBusy.has(project.id)) return;
  projectExportBusy.add(project.id); renderProjectTableControls();
  try {
    if (state.project?.id === project.id) {
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
    }
    const path = `/api/project/masks/${encodeURIComponent(project.id)}/${kind}`;
    const response = await fetch(path, { headers: { "X-Mozarie-Token": document.querySelector('meta[name="mozarie-token"]')?.content || "" } });
    if (!response.ok) throw responseError(response, await response.json().catch(() => ({})));
    const name = String(project.name || "").replace(/[\\/:*?"<>|]/g, "_").replace(/[ .]+$/g, "");
    const prefix = name || `${projectTitle(project).replace(/[\\/:*?"<>|]/g, "_").replace(/[ .]+$/g, "") || "project"}-${project.id.slice(0, 8)}`;
    const link = document.createElement("a"); link.href = URL.createObjectURL(await response.blob()); link.download = `${prefix}-${kind}-masks.zip`;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 0);
  } catch (error) { showUserError(error); }
  finally { projectExportBusy.delete(project.id); renderProjectTableControls(); }
}

async function resumeCurrentProject() {
  if (!state.project?.id) return;
  if (!beginProjectOperation()) return;
  try {
    await runCatalogTransition(async ({ epoch, signal }) => {
      const data = await catalogApi("/api/project/resume", { projectId: state.project.id }, { method: "POST", signal, resyncOnFailure: false });
      if (!isCurrentCatalogEpoch(epoch)) return;
      state.project = data.project; state.projectReadOnly = false; renderProjectCurrent(); renderCandidates(); updateActionButtons();
    }, { allowNested: true });
  } catch (error) { showUserError(error); }
  finally { endProjectOperation(); }
}

function renderProjectDeleteChoice() {
  const remove = $("#projectDeleteImages").checked;
  $("#projectKeepOriginals").hidden = remove;
  $("#projectRemoveOriginals").hidden = !remove;
  $("#projectDeleteConfirm").textContent = t(remove ? "project.deleteWithImages" : "project.deleteConfirm");
}

async function deleteProjectBrowserImages(projectId, manifest) {
  const images = manifest.images.filter((image) => image.sourceKind !== "filesystem");
  if (!images.length) return [];
  const remembered = canonicalRememberedProjectSources(await rememberedProjectSources(projectId), manifest.sources, images);
  const files = new Map(remembered.files.map((row) => [`${row.sourceId}\0${row.relativePath}`, row]));
  const roots = new Map(remembered.directories.map((row) => [row.sourceId, row.handle]));
  const parents = new Map();
  const ready = [];
  // Check the entire set before removing anything. Recheck each file at removal.
  for (const image of images) {
    const parts = image.relativePath.split("/");
    const entry = { name: parts.pop() };
    try {
      if (image.sourceKind === "browser-directory") {
        const key = `${image.sourceId}\0${parts.join("/")}`;
        if (!parents.has(key)) {
          let parent = roots.get(image.sourceId);
          if (!parent) throw codedError("source_action_unavailable");
          if (parts.length && !await requestProjectSourcePermission(parent, "readwrite")) throw codedError("source_permission_denied");
          for (const part of parts) parent = await parent.getDirectoryHandle(part);
          parents.set(key, parent);
        }
        entry.parentHandle = parents.get(key);
      } else {
        const row = files.get(`${image.sourceId}\0${image.relativePath}`);
        const live = state.project?.id === projectId ? sourceAccessFor(image.id) : null;
        entry.fileHandle = live?.fileHandle || row?.handle;
        entry.parentHandle = live?.fileHandle ? live.parentHandle : row?.parentHandle;
        if (!entry.fileHandle || entry.fileHandle.name !== entry.name) throw codedError("source_action_unavailable");
      }
      entry.fileHandle = await checkedBrowserDeleteFile(entry, image, true);
      ready.push({ entry, image });
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
    }
  }
  for (const { entry, image } of ready) {
    try { await browserDeleteHandle(entry, image); }
    catch (error) { if (error.name !== "NotFoundError") throw error; }
  }
  return images.map((image) => image.id);
}

function projectDeleteRequest(action, payload) {
  return catalogApi(`/api/project/delete-images/${action}`, payload, { method: "POST", resyncOnFailure: false });
}

async function deleteProjectWithImages(projectId) {
  pendingProjectDelete ??= { projectId, deleteToken: crypto.randomUUID() };
  const operation = pendingProjectDelete;
  try {
    if (!operation.deletedImageIds) {
      const manifest = await projectDeleteRequest("prepare", operation);
      try {
        operation.deletedImageIds = await deleteProjectBrowserImages(projectId, manifest);
      } catch (error) {
        await projectDeleteRequest("cancel", operation);
        pendingProjectDelete = null;
        throw typeof error.code === "string" ? error : codedError("source_delete_failed", {}, error);
      }
    }
    await projectDeleteRequest("commit", operation);
    pendingProjectDelete = null;
  } catch (error) {
    // An unanswered request may have succeeded. Keep the token for retry or explicit cancellation.
    if (Number.isInteger(error.status) && error.status < 500) pendingProjectDelete = null;
    throw error;
  }
}

async function cancelProjectDelete() {
  if (projectDeleteBusy) return;
  if (pendingProjectDelete) {
    projectDeleteBusy = true;
    try {
      await projectDeleteRequest("cancel", pendingProjectDelete);
      pendingProjectDelete = null;
    } catch (error) { showUserError(error); return; }
    finally { projectDeleteBusy = false; }
  }
  projectDeleteId = "";
  $("#projectDeleteDialog").close();
}

function openProjectDeleteDialog(projectId) {
  const project = projectListProjects.get(projectId) || (state.project?.id === projectId ? state.project : null);
  if (!project) return;
  projectDeleteId = projectId;
  $("#projectDeleteImages").checked = false;
  $("#projectDeleteImages").disabled = false;
  renderProjectDeleteChoice();
  $("#projectDeleteConfirm").disabled = false;
  $("#projectDeleteCancel").disabled = false;
  $("#projectDeleteTarget").textContent = `${t("project.deleteSelected")} ${projectTitle(project)}`;
  $("#projectDeleteDetails").textContent = `${t(`project.${project.status}`)} · ${t("project.imageCount", { count: project.imageCount || 0 })} · ${t("project.source")}: ${projectSource(project)}`;
  showModalFromInvoker($("#projectDeleteDialog"));
  focusElement($("#projectDeleteCancel"));
}

async function deleteProject(projectId) {
  if (!projectId || projectDeleteBusy || !beginProjectOperation()) return;
  projectDeleteBusy = true;
  let cleanupIntent = null;
  const deleteImages = $("#projectDeleteImages").checked;
  $("#projectDeleteImages").disabled = true;
  $("#projectDeleteConfirm").disabled = true;
  $("#projectDeleteCancel").disabled = true;
  try {
    const deletingCurrentProject = state.project?.id === projectId;
    const rows = projectTableRows();
    const deletedIndex = rows.findIndex((row) => row.dataset.projectId === projectId);
    const focusProjectId = rows[deletedIndex + 1]?.dataset.projectId || rows[deletedIndex - 1]?.dataset.projectId || "";
    if (deletingCurrentProject) {
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
    }
    cleanupIntent = await rememberProjectSourceCleanup(projectId);
    if (deleteImages) await deleteProjectWithImages(projectId);
    else await catalogApi(`/api/project/${encodeURIComponent(projectId)}`, {}, { method: "DELETE" });
    await forgetProjectSources(projectId);
    if (deletingCurrentProject) {
      resetCatalog([], ""); state.project = null; state.projectReadOnly = false; state.missingNativeSources = []; renderProjectCurrent(); updateActionButtons();
      $("#projectDialog").close();
    }
    projectDeleteId = "";
    modalInvokers.delete($("#projectDeleteDialog"));
    $("#projectDeleteDialog").close();
    if ($("#projectListDialog").open) {
      projectListProjects.delete(projectId);
      $("#projectListBody").querySelector(`tr[data-project-id="${projectId}"]`)?.remove();
      const empty = !projectListProjects.size;
      $("#projectList").hidden = empty;
      $("#projectListEmpty").hidden = !empty;
      renderProjectTableControls();
      if (projectManagerView.projectId === projectId) showProjectManagerList({ restoreFocus: false });
      if (empty) focusElement($("#projectListClose"));
      else if (focusProjectId) {
        focusElement($("#projectListBody").querySelector(`tr[data-project-id="${focusProjectId}"] [data-project-action="open"]`));
      }
    }
  } catch (error) {
    if (cleanupIntent && Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) await clearProjectSourceCleanup({ intentIds: [cleanupIntent] });
    showUserError(error);
  }
  finally {
    projectDeleteBusy = false;
    if ($("#projectDeleteDialog").open) {
      $("#projectDeleteImages").disabled = Boolean(pendingProjectDelete);
      $("#projectDeleteConfirm").disabled = false;
      $("#projectDeleteCancel").disabled = false;
    }
    endProjectOperation();
  }
}

function showSameSourceDialog(projects, { path = "", directoryHandle = null, currentSource = null, directoryProjectId = null } = {}) {
  sameSourceProjects = projects;
  sameSourcePath = path;
  sameSourceDirectoryHandle = directoryHandle;
  sameSourceCurrentSource = currentSource;
  sameSourceDirectoryProjectId = directoryProjectId;
  const separate = $("#sameSourceSeparate");
  separate.dataset.i18n = directoryHandle ? "project.sameSourceAddCurrent" : "project.sameSourceSeparate";
  separate.textContent = t(separate.dataset.i18n);
  const withoutProject = $("#sameSourceWithoutProject");
  withoutProject.hidden = Boolean(directoryHandle);
  withoutProject.dataset.i18n = state.project?.id ? "project.sameSourceAddCurrent" : "project.sameSourceWithoutProject";
  withoutProject.textContent = t(withoutProject.dataset.i18n);
  const list = $("#sameSourceList"); list.replaceChildren();
  for (const project of sameSourceProjects) {
    const item = document.createElement("li");
    const choose = document.createElement("button"); choose.type = "button";
    choose.textContent = `${projectTitle(project)} · ${t(`project.${project.status}`)} · ${t("project.imageCount", { count: project.imageCount || 0 })}`;
    choose.addEventListener("click", () => { sameSourceSelectedProjectId = project.id; });
    item.append(choose);
    list.append(item);
  }
  sameSourceSelectedProjectId = sameSourceProjects[0].id;
  showModalFromInvoker($("#sameSourceDialog"));
}

async function openSameSourceDialog(path) {
  const data = await api("/api/project/source-check", { method: "POST", body: JSON.stringify({ path }) });
  const projects = (data.projects || []).filter((project) => project.id !== state.project?.id);
  if (!projects.length) return false;
  showSameSourceDialog(projects, { path });
  return true;
}

function bindEvents() {
  window.addEventListener("pointerup", () => { outputDirectorySaveClickInput = null; });
  initCandidatePaddingPopover();
  document.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("keydown", trapModalTab));
  $("#projectButton").addEventListener("click", () => { renderProjectCurrent(); showModalFromInvoker($("#projectDialog")); });
  $("#projectClose").addEventListener("click", () => { if (!state.projectOperationPending) $("#projectDialog").close(); });
  $("#projectNew").addEventListener("click", () => openProjectNameDialog("new"));
  $("#projectName").addEventListener("click", () => openProjectNameDialog("name"));
  $("#projectNameDialog").addEventListener("close", () => { projectNameMode = "name"; importProjectSuggestion = null; renderProjectNameDialogMode(); updateActionButtons(); });
  $("#projectOpenList").addEventListener("click", () => { void showProjectList().catch(showUserError); });
  $("#projectListClose").addEventListener("click", () => { if (!projectListSortPending && !state.projectOperationPending) $("#projectListDialog").close(); });
  $("#projectListDialog").addEventListener("close", () => { projectManagerView.generation += 1; });
  $("#projectDetailBack").addEventListener("click", () => showProjectManagerList());
  $("#projectListDialog").addEventListener("cancel", (event) => { if (projectListSortPending || state.projectOperationPending) event.preventDefault(); });
  document.querySelectorAll("[data-project-sort]").forEach((button) => button.addEventListener("click", () => {
    void sortProjectList(button.dataset.projectSort, button).catch(showUserError);
  }));
  $("#projectListDialog").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-project-action]")
      || event.target.closest("tr[data-project-id]")?.querySelector('[data-project-action="open"]');
    if (!button || button.disabled || projectListSortPending || state.projectOperationPending) return;
    if (button.dataset.projectAction === "copy-path") {
      try { await navigator.clipboard.writeText(button.dataset.path); button.textContent = t("project.pathCopied"); }
      catch { showUserError(codedError("clipboard_write_failed"), button); }
      return;
    }
    const project = projectListProjects.get(button.dataset.projectId);
    if (!project) return;
    if (button.dataset.projectAction === "open") void showProjectDetails(project);
    else if (button.dataset.projectAction === "resume") void openProject(project, true);
    else if (button.dataset.projectAction === "mosaic") void downloadProjectMasks(project, "mosaic");
    else if (button.dataset.projectAction === "exclude") void downloadProjectMasks(project, "exclude");
    else if (button.dataset.projectAction === "delete") openProjectDeleteDialog(project.id);
  });
  $("#projectResume").addEventListener("click", () => { void resumeCurrentProject(); });
  $("#projectSourceAdd").addEventListener("click", () => { void (async () => {
    const projectId = state.project?.id;
    if (!projectId || !beginProjectOperation()) return;
    let held = true;
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "mozarie-project-source" });
      const matches = await matchingProjectDirectorySources(handle);
      const current = matches.find((source) => source.projectId === projectId);
      const others = new Set(matches.filter((source) => source.projectId !== projectId).map((source) => source.projectId));
      if (others.size) {
        const data = await api("/api/projects?sort=updated_desc");
        const projects = (data.projects || []).filter((project) => others.has(project.id));
        if (projects.length) {
          endProjectOperation(); held = false;
          showSameSourceDialog(projects, { directoryHandle: handle, currentSource: current, directoryProjectId: projectId });
          return;
        }
      }
      await importProjectDirectoryHandle(handle, projectId, current?.sourceId, "add", current?.rememberedSourceId);
      await showSourceMismatches();
    }
    catch (error) { if (error?.name !== "AbortError") showUserError(error); }
    finally { if (held) endProjectOperation(); }
  })(); });
  $("#projectSourceRelink").addEventListener("click", showNativeRelinkDialog);
  $("#nativeRelinkCancel").addEventListener("click", () => { if (!nativeRelinkBusy) $("#nativeRelinkDialog").close(); });
  $("#nativeRelinkDialog").addEventListener("cancel", (event) => { event.preventDefault(); if (!nativeRelinkBusy) $("#nativeRelinkDialog").close(); });
  $("#nativeRelinkForm").addEventListener("submit", (event) => { event.preventDefault(); void (async () => {
    const source = selectedNativeRelinkSource(); if (!source || !state.project?.id || nativeRelinkBusy) return;
    nativeRelinkBusy = true;
    const submit = $("#nativeRelinkConfirm"); const input = $("#nativeRelinkPath"); const cancel = $("#nativeRelinkCancel");
    submit.disabled = true; input.disabled = true; cancel.disabled = true;
    $("#nativeRelinkSources").querySelectorAll("button").forEach((button) => { button.disabled = true; });
    try {
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
      const imageIds = state.images.filter((image) => image.sourceId === source.id).map((image) => image.id);
      const snapshot = await catalogApi("/api/project/source/relink", { projectId: state.project.id, sourceId: source.id, path: input.value.trim() }, { method: "POST" });
      await refreshWorkspaceImages(snapshot, imageIds);
      state.missingNativeSources = missingNativeSources(snapshot.sources);
      renderProjectCurrent();
      if (!state.missingNativeSources.length) $("#nativeRelinkDialog").close(); else renderNativeRelinkDialog();
      await showSourceMismatches();
    } catch (error) { showUserError(error); }
    finally {
      nativeRelinkBusy = false;
      submit.disabled = false; input.disabled = false; cancel.disabled = false;
      $("#nativeRelinkSources").querySelectorAll("button").forEach((button) => { button.disabled = false; });
    }
  })(); });
  $("#projectCloseWorkspace").addEventListener("click", () => { void (async () => { if (!beginProjectOperation()) return; try { await flushAllImageMutations(); await flushAllWorkspaceMutations(); await catalogApi("/api/project/close", {}, { method: "POST" }); resetCatalog([], ""); state.project = null; state.projectReadOnly = false; state.missingNativeSources = []; $("#projectDialog").close(); } catch (error) { showUserError(error); } finally { endProjectOperation(); } })(); });
  $("#projectComplete").addEventListener("click", () => { void (async () => { if (state.projectOperationPending || !await confirmAction(t("project.complete"), t("project.completeConfirm")) || !beginProjectOperation()) return; try { await flushAllImageMutations(); await flushAllWorkspaceMutations(); await catalogApi("/api/project/complete", {}, { method: "POST" }); resetCatalog([], ""); state.project = null; state.projectReadOnly = false; state.missingNativeSources = []; $("#projectDialog").close(); } catch (error) { showUserError(error); } finally { endProjectOperation(); } })(); });
  $("#projectNameCancel").addEventListener("click", () => { if (!state.projectOperationPending) $("#projectNameDialog").close(); });
  $("#projectNameDialog").addEventListener("cancel", (event) => { if (state.projectOperationPending) event.preventDefault(); });
  $("#projectDeleteImages").addEventListener("change", renderProjectDeleteChoice);
  $("#projectDeleteCancel").addEventListener("click", cancelProjectDelete);
  $("#projectDeleteDialog").addEventListener("cancel", (event) => { event.preventDefault(); void cancelProjectDelete(); });
  $("#projectDeleteConfirm").addEventListener("click", () => { void deleteProject(projectDeleteId); });
  $("#projectNameForm").addEventListener("submit", (event) => { event.preventDefault(); void (async () => {
    if (projectNameMode === "import" && !currentImportProjectSuggestion()) { $("#projectNameDialog").close(); return; }
    if (!beginProjectOperation()) return; try {
    const name = $("#projectNameInput").value.trim(); const mode = projectNameMode;
    if (mode === "separate") {
      if (!name) throw codedError("project_name_invalid");
      const loaded = await loadFolder({ path: sameSourcePath, newProjectName: name, skipSameSourceWarning: true, allowDuringCatalogTransition: true });
      if (loaded) $("#projectNameDialog").close();
      return;
    }
    const projectlessSave = (mode === "name" || mode === "import") && !state.project?.id;
    if (mode === "new" || projectlessSave) { await flushAllImageMutations(); await flushAllWorkspaceMutations(); }
    const projectId = projectlessSave ? state.workspaceId : "";
    if (projectlessSave && !projectId) throw codedError("project_not_found");
    if (projectlessSave) await rememberProjectlessPromotionSources(projectId);
    let data;
    try {
      data = mode === "new"
      ? await catalogApi("/api/projects", { name }, { method: "POST" })
      : await catalogApi("/api/project/name", { name, projectId }, { method: "POST" });
    } catch (error) {
      if (projectlessSave && Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) await forgetProjectSources(projectId);
      throw error;
    }
    if (projectlessSave && data.project?.id !== projectId) throw codedError("response_invalid");
    state.project = data.project; state.projectReadOnly = false;
    if (projectlessSave) state.projectlessDirectorySources.clear();
    $("#projectNameDialog").close(); if (mode === "new") { resetCatalog([], ""); state.missingNativeSources = []; } renderProjectCurrent();
  } catch (error) {
    if (projectNameMode === "import" && matchesImportProjectImages(importProjectSuggestion)) importProjectSuggestion.epoch = state.catalogEpoch;
    showUserError(error);
  } finally { endProjectOperation(); } })(); });
  const syncSourceMismatchControls = () => {
    $("#sourceMismatchClear").disabled = sourceMismatchPending;
    $("#sourceMismatchCancel").disabled = sourceMismatchPending;
    $("#sourceMismatchConfirm").disabled = sourceMismatchPending;
  };
  $("#sourceMismatchCancel").addEventListener("click", () => { if (!sourceMismatchPending) $("#sourceMismatchDialog").close(); });
  $("#sourceMismatchDialog").addEventListener("cancel", (event) => { if (sourceMismatchPending) event.preventDefault(); });
  $("#sourceMismatchForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sourceMismatchPending) return;
    sourceMismatchPending = true; syncSourceMismatchControls();
    try {
      const ids = JSON.parse($("#sourceMismatchDialog").dataset.imageIds || "[]"); const clearWorkspace = $("#sourceMismatchClear").checked;
      await flushAllImageMutations(); await flushAllWorkspaceMutations();
      const snapshot = await catalogApi("/api/project/mismatches", { imageIds: ids, clearMasks: clearWorkspace }, { method: "POST" });
      await refreshWorkspaceImages(snapshot, ids, { clearWorkspace, resetWorkspace: true }); $("#sourceMismatchDialog").close();
    } catch (error) { showUserError(error); }
    finally { sourceMismatchPending = false; syncSourceMismatchControls(); }
  });
  $("#sameSourceCancel").addEventListener("click", () => { if (!sameSourceBusy) $("#sameSourceDialog").close(); });
  $("#sameSourceDialog").addEventListener("cancel", (event) => { if (sameSourceBusy) event.preventDefault(); });
  $("#sameSourceOpen").addEventListener("click", () => { const project = sameSourceProjects.find((item) => item.id === sameSourceSelectedProjectId) || sameSourceProjects[0]; $("#sameSourceDialog").close(); if (project) void openProject(project); });
  $("#sameSourceWithoutProject").addEventListener("click", () => {
    $("#sameSourceDialog").close();
    void loadFolder({ skipSameSourceWarning: true, path: sameSourcePath });
  });
  $("#sameSourceSeparate").addEventListener("click", () => { void (async () => {
    if (!sameSourceDirectoryHandle) {
      $("#sameSourceDialog").close();
      openProjectNameDialog("separate", sameSourcePath.replace(/[\\/]+$/, "").split(/[\\/]/).pop());
      return;
    }
    if (!beginProjectOperation()) return;
    sameSourceBusy = true;
    $("#sameSourceDialog").querySelectorAll("button").forEach((button) => { button.disabled = true; });
    try {
      const handle = sameSourceDirectoryHandle;
      const current = sameSourceCurrentSource;
      const projectId = sameSourceDirectoryProjectId;
      $("#sameSourceDialog").close();
      await flushAllImageMutations();
      await flushAllWorkspaceMutations();
      await importProjectDirectoryHandle(handle, projectId, current?.sourceId, "add", current?.rememberedSourceId);
      await showSourceMismatches();
    } catch (error) { showUserError(error); }
    finally {
      sameSourceBusy = false;
      $("#sameSourceDialog").querySelectorAll("button").forEach((button) => { button.disabled = false; });
      endProjectOperation();
    }
  })(); });
  document.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("close", () => {
    const invoker = modalInvokers.get(dialog);
    modalInvokers.delete(dialog);
    setTimeout(() => {
      if (dialog === $("#projectDialog") && $("#projectListDialog").open) return;
      const fallback = dialog === $("#projectListDialog") ? $("#projectButton") : invoker;
      if (fallback?.isConnected && !fallback.disabled && !dialog.open) focusElement(fallback);
    }, 0);
  }));
  const lightDismiss = (dialog, close) => {
    let backdropPointerId = null;
    const isBackdrop = (event) => {
      if (event.target !== dialog) return false;
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    };
    dialog.addEventListener("pointerdown", (event) => { backdropPointerId = event.isPrimary && event.button === 0 && isBackdrop(event) ? event.pointerId : null; });
    dialog.addEventListener("pointerup", (event) => {
      const shouldClose = backdropPointerId === event.pointerId && isBackdrop(event);
      backdropPointerId = null;
      if (shouldClose) close();
    });
    dialog.addEventListener("pointercancel", () => { backdropPointerId = null; });
  };
  $("#settingsButton").addEventListener("click", () => { void openSettings(); });
  $("#updateToast").addEventListener("click", () => { void openSettings("info", $("#settingsButton")); });
  $("#updateToastClose").addEventListener("click", () => {
    $("#updateToast").hidden = true;
    focusElement($("#settingsButton"));
  });
  $("#settingsCloseButton").addEventListener("click", () => $("#settingsDialog").close());
  $("#settingsDialog").addEventListener("cancel", (event) => { event.preventDefault(); $("#settingsDialog").close(); });
  lightDismiss($("#settingsDialog"), () => $("#settingsDialog").close());
  $("#settingsDialog").addEventListener("close", () => {
    const saved = state.settings;
    if (!saved?.models || !saved?.display || !saved?.detection) return;
    void (async () => {
      // Changing the select previews a language immediately.  Closing without
      // saving must restore both that language and the saved settings UI.
      await loadTranslations(saved.general.language);
      const focusBeforeRestore = document.activeElement;
      setSettingsForm(saved, state.settingsStatus);
      if (!$("#settingsDialog").open && focusBeforeRestore?.isConnected) focusElement(focusBeforeRestore);
      void refreshSettingsStatus();
    })();
  });
  $("#settingsForm").addEventListener("submit", saveSettings);
  $("#settingsResetButton").addEventListener("click", () => { void resetSettings(); });
  $("#settingsChooseOutputDirectory").addEventListener("click", () => { void chooseSettingsOutputDirectory(); });
  document.querySelectorAll("[data-model-picker]").forEach((button) => button.addEventListener("click", () => { void chooseSettingsModelFile(button); }));
  document.querySelectorAll("[data-model-download]").forEach((button) => button.addEventListener("click", () => { void startModelDownload(button.dataset.modelDownload); }));
  $("#modelDownloadCancel").addEventListener("click", () => { void cancelModelDownload(); });
  $("#modelDownloadStart").addEventListener("click", () => { void beginModelDownload(); });
  $("#modelDownloadCopy").addEventListener("click", () => { void copyCommand("#modelDownloadCommand", "#modelDownloadCopyResult"); });
  $("#modelDownloadClose").addEventListener("click", () => $("#modelDownloadDialog").close());
  $("#modelDownloadDialog").addEventListener("cancel", (event) => { if ($("#modelDownloadClose").disabled) event.preventDefault(); else $("#modelDownloadDialog").close(); });
  $("#settingsProvider").addEventListener("change", syncProviderSelection);
  document.querySelectorAll('[data-settings-panel="models"] input, [data-settings-panel="models"] select').forEach((control) => {
    control.addEventListener("input", markModelStatusDirty);
    control.addEventListener("change", markModelStatusDirty);
  });
  document.querySelectorAll('input[name="settingsSamVariant"]').forEach((radio) => radio.addEventListener("change", () => {
    if (radio.checked) selectSamVariant(radio.value, true);
  }));
  $("#checkUpdateButton").addEventListener("click", () => { void startUpdate(); });
  document.querySelectorAll("[data-model-help]").forEach((button) => button.addEventListener("click", () => openModelHelp(button.dataset.modelHelp)));
  $("#modelHelpCopy").addEventListener("click", () => { void copyCommand("#modelHelpCommand", "#modelHelpCopyResult"); });
  $("#modelHelpCloseButton").addEventListener("click", () => $("#modelHelpDialog").close());
  $("#modelHelpDialog").addEventListener("cancel", (event) => { event.preventDefault(); $("#modelHelpDialog").close(); });
  lightDismiss($("#modelHelpDialog"), () => $("#modelHelpDialog").close());
  toolRail.addEventListener("keydown", handleToolRailKeydown);
  $("#settingsShortcutsEnabled").addEventListener("change", (event) => syncShortcutSwitch(event.target));
  toolRailItems().forEach((item) => item.addEventListener("focus", () => setToolRailTabStop(item)));
  setToolRailTabStop();
  document.querySelectorAll(".settings-tab").forEach((button) => {
    button.addEventListener("click", () => selectSettingsTab(button.dataset.settingsTab));
    button.addEventListener("keydown", moveSettingsTab);
  });
  document.querySelectorAll("[data-model-toggle]").forEach((toggle) => {
    toggle.addEventListener("change", () => {
      setModelCardEnabled(toggle.dataset.modelToggle, toggle.checked);
      if (toggle.dataset.modelToggle === "hand_detection") setHandSegmentationAvailable(toggle.checked);
    });
  });
  $("#settingsPrecisionToggle").addEventListener("change", () => {
    setPrecisionDetectionEnabled($("#settingsPrecisionToggle").checked);
    void refreshSettingsStatus();
  });
  $("#settingsFluidToggle").addEventListener("change", () => setFluidExclusionEnabled($("#settingsFluidToggle").checked));
  $("#pickImages").addEventListener("click", () => { void pickImageFiles(); });
  $("#pickFolderFiles").addEventListener("click", () => { void pickImageDirectory(); });
  document.addEventListener("dragstart", (event) => { if (event.target.closest?.("img, .gallery-item, .overview-item")) event.preventDefault(); }, true);
  document.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types?.includes("Files")) event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    if (event.dataTransfer?.types?.includes("Files") || event.dataTransfer?.files?.length) {
      event.preventDefault();
      void importDroppedFiles(event);
    }
  });
  $("#folderPath").addEventListener("keydown", (event) => { if (event.key === "Enter") loadFolder(); });
  $("#loadFolderButton").addEventListener("click", loadFolder);
  const detectAll = () => {
    openAllDetectionDialog();
  };
  $("#detectAllButton").addEventListener("click", detectAll);
  $("#detectCurrentButton").addEventListener("click", () => { const image = currentRecord(); if (!currentImageActionPending() && isProcessableImage(image)) void runDetection([image.id], detectionConfidence(), 1, persistedDetectionTargets(), persistedFluidColorFill()); });
  $("#detectionSettingsButton").addEventListener("click", () => openDetectionDialog([], { settingsOnly: true }));
  $("#saveAllButton").addEventListener("click", saveAll); $("#saveButton").addEventListener("click", saveCurrent); $("#singleViewButton").addEventListener("click", () => setDisplayMode("single")); $("#compareViewButton").addEventListener("click", () => setDisplayMode("compare")); $("#fitButton").addEventListener("click", () => { if (!isBusy() && !state.importing) fitImage(); });
  $("#flipHorizontalButton").addEventListener("click", () => { void toggleImageFlip("horizontal"); });
  $("#flipVerticalButton").addEventListener("click", () => { void toggleImageFlip("vertical"); });
  $("#downloadCurrentMosaicMask").addEventListener("click", () => { const image = currentRecord(); if (!currentImageActionPending() && isProcessableImage(image)) void downloadProjectArtifact(`/api/project/mask/${encodeURIComponent(image.id)}/mosaic`, "mosaic-mask.png", image.id, state.imageGeneration); });
  $("#downloadCurrentExcludeMask").addEventListener("click", () => { const image = currentRecord(); if (!currentImageActionPending() && isProcessableImage(image)) void downloadProjectArtifact(`/api/project/mask/${encodeURIComponent(image.id)}/exclude`, "exclude-mask.png", image.id, state.imageGeneration); });
  $("#bucketTolerance").addEventListener("input", (event) => setFillColorTolerance(event.currentTarget.value));
  $("#bucketTolerance").addEventListener("change", () => { void saveFillColorTolerance(); });
  $("#bucketToleranceDecrease").addEventListener("click", () => { setFillColorTolerance(Number($("#bucketTolerance").value) - 1); void saveFillColorTolerance(); });
  $("#bucketToleranceIncrease").addEventListener("click", () => { setFillColorTolerance(Number($("#bucketTolerance").value) + 1); void saveFillColorTolerance(); });
  $("#bucketToleranceClose").addEventListener("click", () => closeFillToleranceControl({ focus: true }));
  $("#bucketToleranceControl").addEventListener("toggle", (event) => {
    if (event.newState === "open") return;
    fillToleranceSession = null;
    $("#bucketTool").setAttribute("aria-expanded", "false");
    $("#excludeBucketTool").setAttribute("aria-expanded", "false");
  });
  const splitter = $("#compareSplitter");
  let compareDrag = null;
  const setCompareSplit = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    state.compareSplit = clampCompareSplit(compareDrag.initial + (clientX - compareDrag.startX) / rect.width, rect.width);
    updateCompareSplitter(); render(); updateBrushCursor();
  };
  const flushCompareDrag = () => {
    if (!compareDrag) return;
    compareDrag.frame = 0;
    if (compareDrag.latestX !== null) { const latestX = compareDrag.latestX; compareDrag.latestX = null; setCompareSplit(latestX); }
  };
  const scheduleCompareDrag = (clientX) => {
    if (!compareDrag) return;
    if (!compareDrag.moved) {
      if (Math.abs(clientX - compareDrag.startX) <= 3) return;
      compareDrag.moved = true;
      splitter.classList.add("dragging");
    }
    compareDrag.latestX = clientX;
    if (!compareDrag.frame) compareDrag.frame = requestAnimationFrame(flushCompareDrag);
  };
  const finishCompareDrag = (event, commit) => {
    if (!compareDrag || compareDrag.pointerId !== event.pointerId) return;
    if (compareDrag.frame) cancelAnimationFrame(compareDrag.frame);
    const { initial, moved, latestX } = compareDrag;
    compareDrag.frame = 0;
    if (commit && moved && latestX !== null) setCompareSplit(latestX);
    else if (!commit && moved) { state.compareSplit = initial; updateCompareSplitter(); render(); updateBrushCursor(); }
    compareDrag = null; splitter.classList.remove("dragging");
    if (splitter.hasPointerCapture(event.pointerId)) splitter.releasePointerCapture(event.pointerId);
    if (commit && moved) persistCompareSplit();
  };
  splitter.addEventListener("pointerdown", (event) => {
    if (state.displayMode !== "compare" || event.button !== 0 || compareSplitLimits().fixed) return;
    event.preventDefault(); compareDrag = { pointerId: event.pointerId, initial: state.compareSplit, startX: event.clientX, moved: false, latestX: null, frame: 0 };
    splitter.setPointerCapture(event.pointerId);
  });
  splitter.addEventListener("pointermove", (event) => {
    if (compareDrag?.pointerId === event.pointerId && splitter.hasPointerCapture(event.pointerId)) scheduleCompareDrag(event.clientX);
  });
  splitter.addEventListener("pointerup", (event) => finishCompareDrag(event, true));
  splitter.addEventListener("pointercancel", (event) => finishCompareDrag(event, false));
  splitter.addEventListener("lostpointercapture", (event) => finishCompareDrag(event, false));
  splitter.addEventListener("dblclick", () => {
    if (compareSplitLimits().fixed) return;
    state.compareSplit = .5; updateCompareSplitter(); render(); updateBrushCursor(); persistCompareSplit();
  });
  splitter.addEventListener("keydown", (event) => {
    const limits = compareSplitLimits();
    if (limits.fixed) return;
    const step = event.shiftKey ? .05 : .01;
    if (event.key === "ArrowLeft") state.compareSplit = clampCompareSplit(state.compareSplit - step);
    else if (event.key === "ArrowRight") state.compareSplit = clampCompareSplit(state.compareSplit + step);
    else if (event.key === "Home") state.compareSplit = limits.minimum;
    else if (event.key === "End") state.compareSplit = limits.maximum;
    else return;
    event.preventDefault(); updateCompareSplitter(); render(); updateBrushCursor(); persistCompareSplit();
  });
  $("#removeCurrentImageButton").addEventListener("click", () => { const image = currentRecord(); if (!currentImageActionPending() && image) void setHidden(image, !isHidden(image)); });
  $("#clearCurrentMasksButton").addEventListener("click", () => { const image = currentRecord(); if (!currentImageActionPending() && isProcessableImage(image)) void clearMasks([image.id], "confirm.clearCurrent.title", "confirm.clearCurrent.message", image.id, state.imageGeneration); });
  $("#clearAllMasksButton").addEventListener("click", () => { closeBatchMoreMenus(); void clearMasks(processableImages().map((image) => image.id), "confirm.clearAllMasks.title", "confirm.clearAllMasks.message"); });
  $("#clearCatalogButton").addEventListener("click", () => { closeBatchMoreMenus(); void clearCatalog(); });
  const positionFilterPopover = (menu, button) => {
    const margin = 8;
    const trigger = button.getBoundingClientRect();
    const popover = menu.getBoundingClientRect();
    const left = Math.max(margin, Math.min(innerWidth - popover.width - margin, trigger.left));
    const below = trigger.bottom + 5;
    const top = below + popover.height <= innerHeight - margin ? below : Math.max(margin, trigger.top - popover.height - 5);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  };
  const filterMenus = [["#galleryFilterMenu", "#galleryFilterButton"], ["#overviewFilterMenu", "#overviewFilterButton"], ["#gallerySortMenu", "#gallerySortButton"]];
  for (const [menuId, buttonId] of [["#batchMoreMenu", "#batchMoreButton"], ["#selectionActionsMenu", "#selectionActionsButton"], ...filterMenus]) {
    const menu = $(menuId); const button = $(buttonId);
    menu.addEventListener("toggle", () => {
      const open = menu.matches(":popover-open");
      button.setAttribute("aria-expanded", String(open));
      if (open && filterMenus.some(([id]) => id === menuId)) positionFilterPopover(menu, button);
    });
  }
  window.addEventListener("resize", () => {
    for (const [menuId, buttonId] of filterMenus) {
      const menu = $(menuId);
      if (menu.matches(":popover-open")) positionFilterPopover(menu, $(buttonId));
    }
  });
  document.querySelectorAll("[data-gallery-filter]").forEach((input) => input.addEventListener("change", () => {
    if (isBusy() || state.importing) return;
    state.galleryFilter = new Set([...document.querySelectorAll("[data-gallery-filter]:checked")].map((item) => item.dataset.galleryFilter));
    syncResourceOwnership();
    renderGallery();
  }));
  $("#overviewButton").addEventListener("click", () => { if (!isBusy() && !state.importing) setViewMode("overview"); });
  $("#closeOverviewButton").addEventListener("click", () => { if (state.reorder?.pending) return; if (state.reorder) cancelCatalogReorder(); setViewMode("edit"); });
  initCatalogReorder();
  $("#overviewSmallerButton").addEventListener("click", () => resizeOverviewItems(1));
  $("#overviewLargerButton").addEventListener("click", () => resizeOverviewItems(-1));
  $("#previousImageButton").addEventListener("click", () => runNavigationAction(() => moveCurrentBy(-1)));
  $("#nextImageButton").addEventListener("click", () => runNavigationAction(() => moveCurrentBy(1)));
  $("#reviewAndNextButton").addEventListener("click", () => { void runNavigationAction(reviewAndMoveNext); });
  $("#removeAndNextButton").addEventListener("click", () => { void removeImageFromCatalog(state.currentId); });
  $("#removeFromListButton").addEventListener("click", () => { const image = currentRecord(); if (image) void removeImagesFromList([image]); });
  $("#hideAndNextButton").addEventListener("click", () => { void hideAndMoveNext(); });
  document.querySelectorAll("[data-selection-action]").forEach((button) => button.addEventListener("click", () => { void runSelectionAction(button.dataset.selectionAction); }));
  $("#selectionClearButton").addEventListener("click", () => { closeBatchMoreMenus(); state.batchMode = false; clearBatchSelection(); renderOverview(); updateSelectionActionBar(); });
  $("#batchModeButton").addEventListener("click", () => { state.batchMode = true; clearBatchSelection(); renderOverview(); });
  document.querySelectorAll("[data-candidate-batch]").forEach((button) => button.addEventListener("click", () => { void batchCandidateOperation(button.dataset.candidateBatch); }));
  document.querySelectorAll("[data-candidate-display-toggle]").forEach((button) => button.addEventListener("click", () => toggleCandidateDisplay(button.dataset.candidateDisplayToggle)));
  document.querySelectorAll("[data-candidate-effective-toggle]").forEach((button) => button.addEventListener("click", () => toggleCandidateEffective(button.dataset.candidateEffectiveToggle)));
  $("#settingsLanguage").addEventListener("change", async (event) => {
    const bindings = Object.fromEntries([...document.querySelectorAll("[data-shortcut-action]")].map((input) => [input.dataset.shortcutAction, input.value]));
    const actions = Object.fromEntries([...document.querySelectorAll("[data-shortcut-enabled]")].map((input) => [input.dataset.shortcutEnabled, input.checked]));
    await loadTranslations(event.target.value);
    renderShortcutBindings(bindings, actions);
  });
  const refreshOverviewFilter = () => renderOverview(false, { syncFolders: false });
  document.querySelectorAll("[data-overview-filter]").forEach((input) => input.addEventListener("change", () => {
    if (isBusy() || state.importing) return;
    state.overviewFilter = new Set([...document.querySelectorAll("[data-overview-filter]:checked")].map((item) => item.dataset.overviewFilter));
    refreshOverviewFilter();
  }));
  let overviewQueryTimer = null;
  $("#overviewQuery").addEventListener("input", (event) => {
    state.overviewQuery = event.target.value;
    clearTimeout(overviewQueryTimer);
    overviewQueryTimer = setTimeout(refreshOverviewFilter, 120);
  });
  $("#overviewFolder").addEventListener("change", (event) => { state.overviewFolder = event.target.value; refreshOverviewFilter(); });
  $("#brushTool").addEventListener("click", () => setTool("brush")); $("#eraserTool").addEventListener("click", () => setTool("eraser"));
  $("#excludeEraserTool").addEventListener("click", () => setTool("exclude_eraser"));
  $("#boundaryTool").addEventListener("click", () => {
    setBoundaryModeMenuOpen($("#boundaryModeMenu").hidden);
  });
  for (const [selector, tool] of [["#mosaicAreaBucketTool", "area_bucket"], ["#mosaicEncloseTool", "area_enclose"], ["#excludeAreaBucketTool", "exclude_area_bucket"], ["#excludeEncloseTool", "exclude_area_enclose"]]) $(selector).addEventListener("click", () => setTool(tool));
  $("#areaReplaceExisting").addEventListener("change", (event) => saveAreaFillPreference(event.target.checked));
  for (const [selector, tool] of [["#bucketTool", "bucket"], ["#excludeBucketTool", "exclude_bucket"]]) {
    $(selector).addEventListener("pointerdown", () => rememberFillToleranceTrigger(tool));
    $(selector).addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") rememberFillToleranceTrigger(tool); });
    $(selector).addEventListener("click", () => setTool(tool));
  }
  $("#rectangleTool").addEventListener("click", () => setTool("boundary"));
  $("#polygonTool").addEventListener("click", () => setTool("polygon"));
  $("#boundaryBrushTool").addEventListener("click", () => setTool("boundary_brush"));
  $("#boundaryDetectButton").addEventListener("click", () => {
    if (!canDetectBoundary()) return;
    void addBoundaryCandidate();
  });
  $("#boundaryCancelButton").addEventListener("click", cancelBoundary);
  $("#mosaicPreviewButton").addEventListener("click", () => setMosaicPreviewEnabled(!state.mosaicPreviewEnabled));
  $("#brushSize").addEventListener("input", () => updateBrushSize($("#brushSize").value));
  $("#divisor").addEventListener("input", () => {
    if (isBusy() || state.importing) return;
    const divisor = normaliseDivisor($("#divisor").value);
    $("#divisor").value = divisor;
    requestMosaicPreview(); updateBlockSizeDisplay(); render();
  });
  $("#applyDivisor").addEventListener("input", () => { if (!isBusy() && !state.importing) updateBlockSizeDisplay(); });
  $("#detectConfidenceRange").addEventListener("input", () => setDetectionConfidence($("#detectConfidenceRange").value));
  $("#detectConfidenceNumber").addEventListener("input", () => {
    const value = $("#detectConfidenceNumber").value;
    if (value !== "") $("#detectConfidenceRange").value = String(normaliseDetectionConfidence(value));
  });
  $("#detectConfidenceNumber").addEventListener("change", () => setDetectionConfidence($("#detectConfidenceNumber").value));
  $("#detectFluidColorFillEnabled").addEventListener("change", syncDetectionFluidColorFill);
  $("#detectFluidColorFillTolerance").addEventListener("input", validateDetectionFluidColorFill);
  document.querySelectorAll("#dialogTargetPenis, #dialogTargetPussy").forEach((input) => input.addEventListener("change", () => {
    syncDetectionTargetSwitch(input);
    syncDetectionDialog();
  }));
  document.querySelectorAll("[data-detection-image-filter]").forEach((input) => input.addEventListener("change", () => {
    syncDetectionTargetSwitch(input); syncDetectionDialog();
  }));
  $("#detectForm").addEventListener("submit", startDetectionFromDialog);
  $("#detectCancelButton").addEventListener("click", () => { if (!state.detectionDialogSubmitting) { $("#detectDialog").close(); resetDetectionDialogState(); } });
  $("#detectDialog").addEventListener("close", () => resetDetectionDialogState());
  $("#detectDialog").addEventListener("cancel", (event) => { event.preventDefault(); if (!state.detectionDialogSubmitting) { $("#detectDialog").close(); resetDetectionDialogState(); } });
  lightDismiss($("#detectDialog"), () => { if (!state.detectionDialogSubmitting) { $("#detectDialog").close(); resetDetectionDialogState(); } });
  $("#undoButton").addEventListener("click", () => { if (undoBoundaryDraft()) return; if (hasDurableHistory()) void restoreProjectHistory("undo"); else restoreSnapshot(state.historyIndex - 1); }); $("#redoButton").addEventListener("click", () => { if (hasDurableHistory()) void restoreProjectHistory("redo"); else restoreSnapshot(state.historyIndex + 1); });
  const grid = $(".studio-grid");
  const paneStorage = { gallery: "mozarie.galleryWidth", inspector: "mozarie.inspectorWidth" };
  const paneDefaultsForWidth = (width) => width >= 1600 ? { gallery: 260, inspector: 320 } : width >= 1280 ? { gallery: 216, inspector: 292 } : { gallery: 190, inspector: 270 };
  const paneDragThreshold = 3;
  const paneDefaults = paneDefaultsForWidth(window.innerWidth);
  const paneMinimums = { gallery: 144, inspector: 240 };
  const paneValues = { gallery: paneDefaults.gallery, inspector: paneDefaults.inspector };
  const paneStore = globalThis.localStorage;
  for (const side of Object.keys(paneValues)) {
    const stored = Number(paneStore?.getItem(paneStorage[side]));
    if (Number.isFinite(stored) && stored >= paneMinimums[side]) paneValues[side] = stored;
  }
  const paneWidth = (side) => state[side === "gallery" ? "galleryCollapsed" : "inspectorCollapsed"] ? 40 : paneValues[side];
  const paneMaximum = (side) => {
    const other = side === "gallery" ? paneWidth("inspector") : paneWidth("gallery");
    return Math.max(paneMinimums[side], Math.floor(grid.getBoundingClientRect().width - other - 16 - 320));
  };
  const applyPaneWidths = () => {
    grid.style.setProperty?.("--gallery-width", `${paneValues.gallery}px`);
    grid.style.setProperty?.("--inspector-width", `${paneValues.inspector}px`);
    $("#gallerySplitter").setAttribute("aria-valuenow", String(Math.round(paneValues.gallery)));
    $("#candidateSplitter").setAttribute("aria-valuenow", String(Math.round(paneValues.inspector)));
    $("#gallerySplitter").setAttribute("aria-valuemax", String(paneMaximum("gallery")));
    $("#candidateSplitter").setAttribute("aria-valuemax", String(paneMaximum("inspector")));
  };
  const updatePaneWidth = (side, requested, persist = true) => {
    const maximum = paneMaximum(side);
    paneValues[side] = Math.min(maximum, Math.max(paneMinimums[side], Math.round(requested)));
    applyPaneWidths();
    if (persist) paneStore?.setItem(paneStorage[side], String(paneValues[side]));
    requestAnimationFrame(() => { resizeRenderCanvas(); if (side === "gallery") renderGallery(); });
  };
  applyPaneWidths();
  const bindPaneSplitter = (element, side) => {
    let drag = null;
    const commit = (event, accepted) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (drag.frame) cancelAnimationFrame(drag.frame);
      if (accepted && drag.moved) {
        updatePaneWidth(side, drag.latest);
      } else if (!accepted && drag.moved) updatePaneWidth(side, drag.initial, false);
      element.classList.remove("dragging");
      drag = null;
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    };
    const request = (clientX) => {
      if (!drag) return;
      if (!drag.moved) {
        if (Math.abs(clientX - drag.startX) <= paneDragThreshold) return;
        drag.moved = true;
        element.classList.add("dragging");
      }
      const deltaX = clientX - drag.startX;
      drag.latest = drag.initial + (side === "gallery" ? deltaX : -deltaX);
      if (!drag.frame) drag.frame = requestAnimationFrame(() => { drag.frame = 0; if (drag?.latest !== null) updatePaneWidth(side, drag.latest, false); });
    };
    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || state[side === "gallery" ? "galleryCollapsed" : "inspectorCollapsed"]) return;
      event.preventDefault(); drag = { pointerId: event.pointerId, initial: paneValues[side], startX: event.clientX, moved: false, latest: null, frame: 0 };
      element.setPointerCapture(event.pointerId);
    });
    element.addEventListener("pointermove", (event) => { if (drag?.pointerId === event.pointerId && element.hasPointerCapture(event.pointerId)) request(event.clientX); });
    element.addEventListener("pointerup", (event) => commit(event, true));
    element.addEventListener("pointercancel", (event) => commit(event, false));
    element.addEventListener("lostpointercapture", (event) => commit(event, false));
    element.addEventListener("dblclick", () => updatePaneWidth(side, paneDefaultsForWidth(window.innerWidth)[side]));
    element.addEventListener("keydown", (event) => {
      const direction = side === "gallery" ? 1 : -1;
      const step = event.shiftKey ? 40 : 12;
      if (event.key === "ArrowLeft") updatePaneWidth(side, paneValues[side] - direction * step);
      else if (event.key === "ArrowRight") updatePaneWidth(side, paneValues[side] + direction * step);
      else if (event.key === "Home") updatePaneWidth(side, paneMinimums[side]);
      else if (event.key === "End") updatePaneWidth(side, Number.MAX_SAFE_INTEGER);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
  };
  bindPaneSplitter($("#gallerySplitter"), "gallery");
  bindPaneSplitter($("#candidateSplitter"), "inspector");
  if (typeof ResizeObserver === "function") new ResizeObserver(() => {
    for (const side of Object.keys(paneValues)) paneValues[side] = Math.min(paneValues[side], paneMaximum(side));
    applyPaneWidths(); requestAnimationFrame(() => { resizeRenderCanvas(); renderGallery(); });
  }).observe(grid);
  const setPaneCollapsed = (side, collapsed) => {
    const isGallery = side === "gallery";
    const content = $(isGallery ? "#galleryPaneContent" : "#candidatePaneContent");
    const button = $(isGallery ? "#collapseGalleryButton" : "#collapseInspectorButton");
    const className = isGallery ? "gallery-collapsed" : "inspector-collapsed";
    if (collapsed) closeFilterPopovers();
    state[isGallery ? "galleryCollapsed" : "inspectorCollapsed"] = collapsed;
    grid.classList.toggle(className, collapsed);
    content.inert = collapsed;
    content.setAttribute("aria-hidden", String(collapsed));
    button.setAttribute("aria-expanded", String(!collapsed));
    button.textContent = isGallery ? (collapsed ? "›" : "‹") : (collapsed ? "‹" : "›");
    const labelKey = isGallery
      ? (collapsed ? "workspace.expandGallery" : "workspace.collapseGallery")
      : (collapsed ? "workspace.expandInspector" : "workspace.collapseInspector");
    button.setAttribute("aria-label", t(labelKey));
    button.title = t(labelKey);
    $(isGallery ? "#gallerySplitter" : "#candidateSplitter").hidden = collapsed;
    requestAnimationFrame(() => { resizeRenderCanvas(); fitImage(); });
  };
  $("#collapseGalleryButton").addEventListener("click", () => setPaneCollapsed("gallery", !state.galleryCollapsed));
  $("#collapseInspectorButton").addEventListener("click", () => setPaneCollapsed("inspector", !state.inspectorCollapsed));
  setPaneCollapsed("gallery", false);
  setPaneCollapsed("inspector", false);
  $("#applyForm").addEventListener("submit", startApplyFromDialog);
  $("#applyNumbering").addEventListener("change", syncApplyMode);
  $("#chooseOutputDirectoryButton").addEventListener("click", chooseOutputDirectory);
  $("#applyOutputDirectoryStatus").addEventListener("change", () => { if (outputDirectorySaveClickInput !== $("#applyOutputDirectoryStatus")) void commitOutputDirectory($("#applyOutputDirectoryStatus")); });
  $("#applyOutputDirectoryStatus").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void commitOutputDirectory($("#applyOutputDirectoryStatus")); } });
  $("#applyStartButton").addEventListener("pointerdown", (event) => { if (event.button === 0 && document.activeElement === $("#applyOutputDirectoryStatus")) outputDirectorySaveClickInput = $("#applyOutputDirectoryStatus"); });
  $("#applyStartButton").addEventListener("pointercancel", () => { outputDirectorySaveClickInput = null; });
  $("#applyStartButton").addEventListener("click", () => { outputDirectorySaveClickInput = null; });
  document.querySelectorAll('input[name="batchSaveMode"]').forEach((input) => input.addEventListener("change", syncApplyMode));
  $("#applyPreserveDirectoryStructure").addEventListener("change", () => { void saveDirectoryStructurePreference($("#applyPreserveDirectoryStructure")); });
  document.querySelectorAll("[data-apply-image-filter]").forEach((input) => input.addEventListener("change", () => {
    syncDetectionTargetSwitch(input); refreshApplyTargets();
  }));
  $("#applyOutputFormat").addEventListener("change", syncApplyMode);
  $("#applyKeepMetadata").addEventListener("change", () => { if (!$("#applyKeepMetadata").disabled) applyKeepMetadataPreference = $("#applyKeepMetadata").checked; });
  $("#mosaicHelpButton").addEventListener("click", () => {
    showModalFromInvoker($("#mosaicHelpDialog"));
  });
  $("#mosaicHelpCloseButton").addEventListener("click", () => $("#mosaicHelpDialog").close());
  lightDismiss($("#mosaicHelpDialog"), () => $("#mosaicHelpDialog").close());
  $("#applyCloseButton").addEventListener("click", () => $("#applyDialog").close());
  $("#applyPauseButton").addEventListener("click", () => {
    const paused = state.browserSave ? state.browserSave.paused : state.job?.state === "paused";
    controlApply(paused ? "resume" : "pause");
  });
  $("#applyCancelButton").addEventListener("click", () => controlApply("cancel"));
  $("#applyDialog").addEventListener("cancel", (event) => { event.preventDefault(); if (!state.applyRunning) $("#applyDialog").close(); });
  lightDismiss($("#applyDialog"), () => { if (!state.applyRunning) $("#applyDialog").close(); });
  $("#singleSaveForm").addEventListener("submit", startSingleSave);
  $("#singleSaveChooseOutputDirectoryButton").addEventListener("click", () => { void chooseSingleOutputDirectory(); });
  $("#singleSaveOutputDirectoryStatus").addEventListener("change", () => { if (outputDirectorySaveClickInput !== $("#singleSaveOutputDirectoryStatus")) void commitOutputDirectory($("#singleSaveOutputDirectoryStatus")); });
  $("#singleSaveOutputDirectoryStatus").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void commitOutputDirectory($("#singleSaveOutputDirectoryStatus")); } });
  $("#singleSaveStartButton").addEventListener("pointerdown", (event) => { if (event.button === 0 && document.activeElement === $("#singleSaveOutputDirectoryStatus")) outputDirectorySaveClickInput = $("#singleSaveOutputDirectoryStatus"); });
  $("#singleSaveStartButton").addEventListener("pointercancel", () => { outputDirectorySaveClickInput = null; });
  $("#singleSaveStartButton").addEventListener("click", () => { outputDirectorySaveClickInput = null; });
  document.querySelectorAll('input[name="singleSaveMode"]').forEach((input) => input.addEventListener("change", syncSingleSaveMode));
  $("#singleSavePreserveDirectoryStructure").addEventListener("change", () => { void saveDirectoryStructurePreference($("#singleSavePreserveDirectoryStructure")); });
  $("#singleSaveOutputFormat").addEventListener("change", syncSingleSaveMode);
  $("#singleSaveKeepMetadata").addEventListener("change", () => { if (!$("#singleSaveKeepMetadata").disabled) singleKeepMetadataPreference = $("#singleSaveKeepMetadata").checked; });
  $("#singleSaveCloseButton").addEventListener("click", () => $("#singleSaveDialog").close());
  $("#singleSaveDialog").addEventListener("cancel", (event) => { event.preventDefault(); if (!state.saving) $("#singleSaveDialog").close(); });
  $("#singleSaveDialog").addEventListener("close", () => { if (!state.saving) state.singleSave = null; });
  lightDismiss($("#singleSaveDialog"), () => { if (!state.saving) $("#singleSaveDialog").close(); });
  $("#confirmDialog").addEventListener("cancel", (event) => { event.preventDefault(); $("#confirmDialog").close("cancel"); });
  lightDismiss($("#confirmDialog"), () => $("#confirmDialog").close("cancel"));
  $("#processingDialog").addEventListener("cancel", (event) => event.preventDefault());
  $("#processingPauseButton").addEventListener("click", async () => {
    const processing = state.processing;
    if (!processing || $("#processingPauseButton").disabled) return;
    if (processing.kind === "import") {
      const session = state.importSession; if (!session) return;
      session.paused = !session.paused;
      showProcessing({ ...processing, state: session.paused ? "paused" : "running" });
      return;
    }
    try {
      const job = await api(`/api/job/${processing.state === "paused" ? "resume" : "pause"}`, { method: "POST", body: JSON.stringify({}) });
      state.job = job; updateProgress(job); scheduleJobPoll(true);
    }
    catch (error) { showUserError(error, $("#processingPauseButton")); }
  });
  $("#processingCancelButton").addEventListener("click", async () => {
    const processing = state.processing;
    if (!processing || $("#processingCancelButton").disabled) return;
    $("#processingCancelButton").disabled = true;
    if (processing.kind === "import") { if (state.importSession) state.importSession.cancelled = true; return; }
    await cancelDetection();
  });
  $("#toggleReviewMenuItem").addEventListener("click", () => { void (async () => {
    const image = state.images.find((item) => item.id === state.contextMenuImageId);
    if (image) {
      const scroll = state.contextMenuScroll;
      const reviewedBefore = isReviewed(image);
      const changed = await queueImageMutation(image.id, () => saveWorkspaceFlagNow(image, "reviewed", !isReviewed(image), () => {
        if (state.images.some((item) => item.id === image.id)) refreshReviewViews(scroll);
      }), { lockCandidateControls: true });
      if (changed && !hasDurableHistory() && image.id === state.currentId) recordHistoryOperation({ kind: "workspaceFlag", reviewedBefore, reviewedAfter: isReviewed(image) });
    }
  })();
    closeCatalogContextMenu();
  });
  $("#copyImagePathMenuItem").addEventListener("click", () => { void copyContextMenuImagePath(); });
  $("#renameImageMenuItem").addEventListener("click", () => { openRenameImageDialog(); });
  $("#removeImageMenuItem").addEventListener("click", () => { const image = state.images.find((item) => item.id === state.contextMenuImageId); if (image) void setHidden(image, !isHidden(image)); closeCatalogContextMenu(); });
  $("#removeFromListMenuItem").addEventListener("click", () => { void removeContextImagesFromList(); });
  $("#renameImageForm").addEventListener("submit", submitRenameImage);
  $("#renameImageRestoreOriginal").addEventListener("click", () => {
    const image = state.images.find((entry) => entry.id === state.renameImage?.imageId);
    $("#renameImageFilename").value = String(image?.relativePath || "").split(/[\\/]/).pop() || "";
    $("#renameImageFilename").focus();
  });
  $("#renameImageCancel").addEventListener("click", () => $("#renameImageDialog").close());
  $("#renameImageDialog").addEventListener("cancel", (event) => { if (state.renamePending) event.preventDefault(); });
  $("#renameImageDialog").addEventListener("close", () => {
    const dialog = $("#renameImageDialog");
    if (state.renamePending || dialog.open) return;
    const invoker = state.renameImage?.invoker; state.renameImage = null; focusElement(invoker);
  });
  $("#gallery").addEventListener("dragenter", (event) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault(); setGalleryDropOverlay(true);
  });
  $("#gallery").addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault(); setGalleryDropOverlay(true);
  });
  $("#gallery").addEventListener("dragleave", (event) => {
    if (!$("#gallery").contains(event.relatedTarget)) setGalleryDropOverlay(false);
  });
  $("#gallery").addEventListener("drop", importDroppedFiles);

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  function insideImage(point) {
    return point.x >= 0 && point.x < state.currentImage.width && point.y >= 0 && point.y < state.currentImage.height;
  }
  function brushTouchesImage(from, to) {
    if (insideImage(to)) return true;
    const { width, height } = state.currentImage;
    const radius = Number($("#brushSize").value) / 2;
    const pixelCenter = (value, limit) => Math.max(0, Math.min(limit - 1, Math.floor(value))) + 0.5;
    if (Math.hypot(to.x - pixelCenter(to.x, width), to.y - pixelCenter(to.y, height)) <= radius) return true;
    const dx = to.x - from.x; const dy = to.y - from.y;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) return false;
    // Both samples may be outside. Check the nearest pixel on each border
    // against the segment without scanning the image.
    function touchesPixel(x, y) {
      const t = ((x - from.x) * dx + (y - from.y) * dy) / lengthSquared;
      return t > 0 && t < 1 && Math.hypot(from.x + dx * t - x, from.y + dy * t - y) <= radius;
    }
    if (touchesPixel(pixelCenter(from.x, width), pixelCenter(from.y, height))
        || touchesPixel(pixelCenter(to.x, width), pixelCenter(to.y, height))) return true;
    for (const x of [0.5, width - 0.5]) {
      if (dx && touchesPixel(x, pixelCenter(from.y + (x - from.x) * dy / dx, height))) return true;
    }
    for (const y of [0.5, height - 0.5]) {
      if (dy && touchesPixel(pixelCenter(from.x + (y - from.y) * dx / dy, width), y)) return true;
    }
    return false;
  }
  function advanceBrush(point) {
    const previous = state.pointer;
    state.pointer = point;
    const boundary = state.tool === "boundary_brush";
    if (!(boundary ? state.boundaryBrushStroke : state.activeStroke)) {
      if (!brushTouchesImage(previous, point)) return;
      if (boundary) beginBoundaryBrushStroke(previous);
      else beginManualStroke(previous);
    }
    if (previous.x === point.x && previous.y === point.y) return;
    if (boundary) appendBoundaryBrushPoint(point);
    else appendManualStrokePoint(point);
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (!state.currentImage || isBusy() || state.importing || currentImageActionPending()) return;
    if (event.button === 1) {
      canvas.setPointerCapture(event.pointerId); state.panning = true; state.pointer = { x: event.clientX, y: event.clientY }; canvas.style.cursor = "grabbing"; updateBrushCursor(); return;
    }
    if (event.button !== 0) return;
    if (manualCanvasInputLocked()) return;
    if (state.projectReadOnly || currentRecord()?.sourceDimensionsChanged) return;
    if (catalogStagingEditsActive() && ["boundary", "polygon", "boundary_brush"].includes(state.tool)) return;
    const point = pointFromEvent(event);
    if (!insideImage(point) && (state.tool === "polygon" || state.tool.endsWith("bucket"))) return;
    canvas.setPointerCapture(event.pointerId);
    state.gestureDisplaySide = compareEventSide(event);
    state.drawing = true; state.pointer = point; state.hover = point; state.hoverDisplaySide = state.gestureDisplaySide;
    if (["boundary", "polygon", "boundary_brush"].includes(state.tool)) state.boundaryDisplaySide = state.gestureDisplaySide;
    if (state.tool === "boundary") { state.boundaryStart = clampPoint(point); state.boundaryStartClient = { x: event.clientX, y: event.clientY }; state.boundaryPoint = state.boundaryStart; state.boundaryDragging = false; render(); return; }
    if (state.tool === "polygon") {
      const vertex = polygonVertexAt(point);
      if (vertex >= 0) {
        state.polygonDragIndex = vertex;
        state.drawing = true;
      } else {
        const completedVertex = completedPolygonVertexAt(point);
        if (completedVertex) {
          state.polygonDraftDrag = { id: completedVertex.draft.id, index: completedVertex.index };
        } else if (state.polygonPoints.length < 4) {
          state.polygonPoints.push(point);
          if (state.polygonPoints.length === 4 && polygonIsValid()) {
            addBoundaryDraft({ type: "polygon", points: state.polygonPoints.map((item) => ({ ...item })), roi: polygonRoi(state.polygonPoints) });
            state.polygonPoints = [];
          }
        }
        state.drawing = false;
      }
      updateBoundaryActions(); render(); return;
    }
    if (isAreaFillTool()) {
      if (state.tool.endsWith("area_bucket")) { state.drawing = false; state.gestureDisplaySide = null; void applyAreaFill({ point }); }
      else beginAreaEnclosure(point);
      render(); return;
    }
    if (["bucket", "exclude_bucket"].includes(state.tool)) { state.drawing = false; fillAt(point); return; }
    advanceBrush(point); render();
  });
  const processPointerMove = (event, rect) => {
    if (isBusy() || state.importing) return;
    if (state.panning) {
      state.view.x += event.clientX - state.pointer.x; state.view.y += event.clientY - state.pointer.y; state.pointer = { x: event.clientX, y: event.clientY }; return;
    }
    state.hover = pointFromEvent(event, rect);
    state.hoverDisplaySide = state.gestureDisplaySide ?? compareEventSide(event);
    if (state.drawing && (event.buttons & 1)) {
      const point = state.tool === "boundary" || state.tool === "polygon" ? clampPoint(state.hover) : state.hover;
      if (state.tool === "boundary") {
        state.boundaryPoint = point;
        state.boundaryDragging ||= boundaryDragStarted(event);
      } else if (state.tool === "polygon" && state.polygonDragIndex >= 0) {
        state.polygonPoints[state.polygonDragIndex] = point;
      } else if (state.tool === "polygon" && state.polygonDraftDrag) {
        const draft = state.boundaryDrafts.find((item) => item.id === state.polygonDraftDrag.id);
        if (draft) {
          draft.points[state.polygonDraftDrag.index] = point;
          draft.roi = polygonRoi(draft.points);
          state.boundaryActiveId = draft.id;
        }
      } else if (state.areaFill) appendAreaEnclosure(point);
      else if (state.tool !== "polygon") advanceBrush(point);
    }
  };
  canvas.addEventListener("pointermove", (event) => {
    const events = event.getCoalescedEvents?.() || [event];
    const rect = canvas.getBoundingClientRect();
    for (const pointEvent of events) processPointerMove(pointEvent, rect);
    updateBrushCursor();
    if (state.panning || state.drawing) render();
  });
  function finishCanvasGesture(event, cancelled = false) {
    const wasDrawing = state.drawing;
    const boundaryStarted = Boolean(state.boundaryStart);
    if (!cancelled && wasDrawing && !boundaryStarted && !state.areaFill && state.tool !== "polygon" && !isBusy() && !state.importing) {
      advanceBrush(pointFromEvent(event));
    }
    try { if (event && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* Pointer capture may already be released. */ }
    state.drawing = false; state.panning = false;
    if (state.areaFill) {
      if (!cancelled && event) appendAreaEnclosure(pointFromEvent(event));
      const points = state.areaFill.points; state.areaFill = null; state.gestureDisplaySide = null;
      if (!cancelled && points.length >= 3 && points.some(p => p.x > 0) && points.some(p => p.y > 0)
          && points.some(p => p.x < state.currentImage.width) && points.some(p => p.y < state.currentImage.height)) void applyAreaFill({ points });
      flushRender(); return;
    }
    if (state.tool === "polygon") {
      if (state.polygonPoints.length === 4 && polygonIsValid()) {
        addBoundaryDraft({ type: "polygon", points: state.polygonPoints.map((item) => ({ ...item })), roi: polygonRoi(state.polygonPoints) });
        state.polygonPoints = [];
      }
      state.polygonDragIndex = -1; state.polygonDraftDrag = null; state.gestureDisplaySide = null; updateBoundaryActions(); flushRender(); return;
    }
    const boundaryStart = state.boundaryStart;
    const boundaryDragging = state.boundaryDragging || (boundaryStarted && !cancelled && boundaryDragStarted(event));
    state.boundaryStart = null; state.boundaryStartClient = null; state.boundaryPoint = null; state.boundaryDragging = false;
    canvas.style.cursor = "default";
    if (state.activeStroke) {
      if (cancelled) cancelManualStroke();
      else if (wasDrawing) completeManualStroke();
    }
    if (!cancelled && wasDrawing && state.tool === "boundary_brush") completeBoundaryBrushStroke();
    if (cancelled && state.tool === "boundary_brush") state.boundaryBrushStroke = null;
    if (!cancelled && wasDrawing && boundaryStarted && !isBusy() && !state.importing && event?.button === 0) {
      const point = clampPoint(pointFromEvent(event));
      const roi = roiFromPoints(boundaryStart, point);
      if (boundaryDragging && roi) {
        addBoundaryDraft({ type: "rectangle", roi, point: pointForRoi(roi) });
        state.boundaryRoi = null;
      } else if (insideImage(state.pointer)) {
        const draft = rectangleDraftAt(point);
        if (draft) {
          draft.point = point;
          state.boundaryActiveId = draft.id;
        }
      }
    }
    state.gestureDisplaySide = null;
    flushRender();
  }
  canvas.addEventListener("pointerup", (event) => finishCanvasGesture(event));
  canvas.addEventListener("pointercancel", (event) => finishCanvasGesture(event, true));
  canvas.addEventListener("pointerleave", () => { if (!state.drawing) state.hover = null; render(); updateBrushCursor(); });
  canvas.addEventListener("wheel", (event) => {
    if (!state.currentImage || isBusy() || state.importing) return;
    event.preventDefault();
    if (event.shiftKey) {
      const current = Number($("#brushSize").value); const direction = event.deltaY < 0 ? 1 : -1;
      return updateBrushSize(Math.max(1, current + direction * Math.max(1, Math.round(current * 0.1))));
    }
    const rect = canvas.getBoundingClientRect(); const offset = compareEventOffset(event, rect); const mouseX = event.clientX - rect.left - offset; const mouseY = event.clientY - rect.top;
    const sourceX = (mouseX - state.view.x) / state.view.scale; const sourceY = (mouseY - state.view.y) / state.view.scale;
    state.view.scale = Math.max(0.03, state.view.scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12));
    state.view.x = mouseX - sourceX * state.view.scale; state.view.y = mouseY - sourceY * state.view.scale; render(); updateBrushCursor();
  }, { passive: false });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Tab") state.pointerShortcutFocus = false;
    if (event.defaultPrevented || hasOpenDialog()) return;
    const editable = isEditableTarget(event.target);
    if (!editable && event.key === "Escape" && (state.areaFill || state.areaFillOperation?.phase !== "committing" && state.areaFillOperation)) { event.preventDefault(); cancelAreaFill(); return; }
    if (!editable && event.key === "Escape" && state.fillWorker) { event.preventDefault(); cancelFillWork(); return; }
    if (event.key === "Escape" && !$("#boundaryModeMenu").hidden) {
      event.preventDefault(); closeBoundaryModeMenu(); focusElement($("#boundaryTool")); return;
    }
    if (!editable && hasBoundaryDraft()) {
      if (event.key === "Escape") { event.preventDefault(); cancelBoundary(); return; }
      if (event.key === "Enter") {
        event.preventDefault();
        if (canDetectBoundary()) void addBoundaryCandidate();
        return;
      }
    }
    const menu = $("#catalogContextMenu");
    if (menu.matches?.(":popover-open")) {
      const items = [...menu.querySelectorAll("button:not([disabled]):not([hidden])")];
      const currentIndex = items.indexOf(document.activeElement);
      if (event.key === "Escape") { event.preventDefault(); closeCatalogContextMenu(); return; }
      if (event.key === "Tab") { closeCatalogContextMenu({ restoreFocus: false }); return; }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && items.length) {
        event.preventDefault();
        const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : (currentIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        focusElement(items[nextIndex]); return;
      }
    }
    handleWindowKeydown(event);
  });
  window.addEventListener("beforeunload", (event) => {
    event.preventDefault();
    event.returnValue = true;
  });
  window.addEventListener("dragend", () => setGalleryDropOverlay(false));
  document.addEventListener("click", (event) => {
    if (!event.detail || state.viewMode !== "edit" || hasOpenDialog()) return;
    if (event.target.closest("dialog, [popover], input, textarea, select, label, [contenteditable], a")) return;
    const targetPopover = event.target.closest("button")?.popoverTargetElement;
    if (targetPopover && !targetPopover.matches(":popover-open")) return;
    if ([...document.querySelectorAll("[popover]:popover-open:not(#updateNotification)")].some((popover) => popover !== targetPopover) || !$("#boundaryModeMenu").hidden) return;
    focusCanvas();
  });
  document.addEventListener("pointerdown", (event) => {
    state.pointerShortcutFocus = true;
    const boundaryMenu = $("#boundaryModeMenu");
    if (!boundaryMenu.hidden && event.target !== $("#boundaryTool") && !boundaryMenu.contains?.(event.target)) closeBoundaryModeMenu();
    const menu = $("#catalogContextMenu");
    if (!menu.matches?.(":popover-open") || menu.contains(event.target)) return;
    closeCatalogContextMenu();
  });
}

async function initialise() {
  await loadTranslations();
  if (typeof window.showOpenFilePicker !== "function" || typeof window.showDirectoryPicker !== "function") {
    document.body.textContent = t("error.browserUnsupported");
    return;
  }
  try {
    const settings = await api("/api/settings?status=0");
    setSettingsForm(settings.settings, settings.status);
    $("#settingsVersion").textContent = settings.version;
  } catch (error) {
    showUserError(error);
    return;
  }
  await loadTranslations(); restoreCompareSplit(); bindEvents();
  renderOutputDirectory();
  setNavigationShortcutsEnabled(state.settings?.general?.shortcuts_enabled ?? true);
  new ResizeObserver(resizeRenderCanvas).observe(stage); scheduleJobPoll(true);
  document.addEventListener("visibilitychange", () => {
    scheduleJobPoll(document.visibilityState === "visible");
    if (document.visibilityState === "visible") void syncCatalogOnReturn();
  });
  window.addEventListener("pageshow", (event) => { if (event.persisted) void syncCatalogOnReturn(); });
  $("#sourceDeleteResume").addEventListener("click", () => { void resumePendingSourceDeletesFromUser().catch(showUserError); });
  updateBrushSize($("#brushSize").value); resizeRenderCanvas(); updateHistoryButtons(); updateNavigationControls(); updateActionButtons();
  try {
    const initialCatalogEpoch = state.catalogEpoch;
    const data = await api("/api/images");
    if (isCurrentCatalogEpoch(initialCatalogEpoch)) {
      catalogResponse(data);
      $("#folderPath").value = data.root || "";
      resetCatalog(data.images || [], data.root || "");
      applyProjectSnapshot(data);
    }
    const savesRecovered = typeof reconcilePendingBrowserSaves !== "function" || await reconcilePendingBrowserSaves();
    if (isCurrentCatalogEpoch(initialCatalogEpoch)) {
      state.missingNativeSources = typeof missingNativeSources === "function" ? missingNativeSources(data.sources) : [];
      if (typeof restoreBrowserProjectSourcesForCurrentCatalog === "function") void restoreBrowserProjectSourcesForCurrentCatalog(data.sources).catch(() => {});
      if (data.images.length && savesRecovered) {
        setStatusKey("status.imagesLoaded", { count: state.images.length });
      }
    }
    if (typeof resumePendingSourceDeletes === "function") void resumePendingSourceDeletes().catch(() => {});
    if (typeof flushPendingBrowserSaveAcks === "function") void flushPendingBrowserSaveAcks();
  } catch (error) { showUserError(error); }
  await api("/api/projects?sort=updated_desc")
    .then((data) => retryProjectSourceCleanup(new Set((data.projects || []).map((project) => project.id))))
    .catch(() => {});
  const checkWhenVisible = () => {
    if (document.visibilityState !== "visible") {
      document.addEventListener("visibilitychange", checkWhenVisible, { once: true });
      return;
    }
    void checkForUpdate({ silent: true });
  };
  setTimeout(checkWhenVisible, 1000);
  if (window.__mozarieNativeDrop) bindDesktopExit();
}

const appStartup = initialise();
