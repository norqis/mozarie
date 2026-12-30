const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");
const { closeServer, startFixtureServer } = require("../test_import_picker_e2e.cjs");

test("detection submit paints preparation before settings and start responses and restores controls on failure", { timeout: 60000 }, async () => {
  for (const failure of ["settings", "detect", null]) await withPage(async (page, fixture) => {
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.images.length === 2 && Boolean(state.settings));
    await page.locator("#detectAllButton").click();
    await page.waitForFunction(() => !state.detectionDialogPreparing);
    const previousJob = await page.evaluate(() => structuredClone(state.job));
    let settingsRoute; let detectRoute;
    let settingsSeen; let detectSeen;
    const settingsRequested = new Promise((resolve) => { settingsSeen = resolve; });
    const detectRequested = new Promise((resolve) => { detectSeen = resolve; });
    await page.route("**/api/settings?status=0", (route) => { settingsRoute = route; settingsSeen(); });
    await page.route("**/api/detect", (route) => { detectRoute = route; detectSeen(); });
    const assertPreparing = async () => {
      assert.equal(await page.locator("#processingDialog").isVisible(), true);
      assert.match(await page.locator("#processingCurrent").textContent(), /検出を準備中/);
      assert.equal(await page.locator("#processingPauseButton").isDisabled(), true);
      assert.equal(await page.locator("#processingCancelButton").isDisabled(), true);
      assert.equal(await page.evaluate(() => state.processing.phase), "preparing_request");
      assert.deepEqual(await page.evaluate(() => state.job), previousJob);
      assert.equal(fixture.detectRequests.length, 0);
    };
    await page.locator("#detectStartButton").click();
    await settingsRequested;
    await assertPreparing();
    await page.evaluate(() => { void startDetectionFromDialog({ preventDefault() {} }); });
    if (failure === "settings") {
      await settingsRoute.fulfill({ status: 400, json: { error_code: "input_invalid" } });
    } else {
      await settingsRoute.continue();
      await detectRequested;
      await assertPreparing();
      if (failure === "detect") await detectRoute.fulfill({ status: 400, json: { error_code: "input_invalid" } });
      else await detectRoute.continue();
    }
    await page.waitForFunction(() => !state.detectionStarting);
    if (failure) {
      assert.equal(await page.locator("#processingDialog").isVisible(), false);
      assert.equal(await page.locator("#errorDialog").isVisible(), true);
      assert.deepEqual(await page.evaluate(() => state.job), previousJob);
      if (failure === "settings") {
        await page.locator("#errorDialogClose").click();
        assert.equal(await page.locator("#detectStartButton").isEnabled(), true);
      }
    } else {
      assert.equal(fixture.detectRequests.length, 1);
      await page.waitForFunction(() => state.processing?.phase === "preparing_models" || state.job?.state === "complete");
    }
  });
});

async function withPage(body) {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await body(page, fixture);
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close();
    fixture.server.closeAllConnections(); await closeServer(fixture.server);
  }
}

test("same-folder warning ignores detached browser sources and resolves active aliases", async () => {
  await withPage(async (page, fixture) => {
    const projects = ["detached", "other", "current"].map(id => ({ id, name: id, status: "working", imageCount: 1 }));
    const sources = new Map([
      ["other", { id: "other-source", kind: "browser-directory", identity: "browser:original" }],
      ["current", { id: "canonical", kind: "browser-directory", identity: "browser:alias" }],
    ]);
    const snapshot = await (await page.request.get(fixture.url + "/api/images")).json();
    await page.route("**/api/images", route => route.fulfill({ json: { ...snapshot, project: projects[2], sources: [sources.get("current")] } }));
    await page.route("**/api/projects?*", route => route.fulfill({ json: { projects } }));
    await page.route("**/api/project/detail?*", route => {
      const id = new URL(route.request().url()).searchParams.get("projectId");
      return route.fulfill({ json: { project: projects.find(project => project.id === id), sources: sources.has(id) ? [sources.get(id)] : [] } });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => appStartup);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle("album", { create: true });
      const file = await folder.getFileHandle("page.png", { create: true });
      const writer = await file.createWritable();
      try { await writer.write(await (await fetch("/api/image/sample")).blob()); }
      finally { await writer.close(); }
      window.showDirectoryPicker = () => root.getDirectoryHandle("album");
      await rememberProjectSource("detached", folder, null, "old-source");
      await rememberProjectSource("other", folder, null, "other-source");
      await rememberProjectSource("current", folder, null, "alias");
    });
    await page.locator("#projectButton").click();
    await page.locator("#projectSourceAdd").click();
    await page.locator("#sameSourceDialog").waitFor();
    assert.equal(await page.getByRole("button", { name: "現在のプロジェクトに追加", exact: true }).count(), 1);
    assert.equal(await page.locator("#sameSourceWithoutProject").isVisible(), false);
    const choices = await page.locator("#sameSourceList button").allTextContents();
    assert.equal(choices.length, 1);
    assert.match(choices[0], /^other /);
    const imports = [];
    await page.route("**/api/import/file", route => {
      imports.push(route.request().headers()["x-mozarie-source-id"]);
      return route.fulfill({ json: { catalogId: "current" } });
    });
    await page.locator("#sameSourceSeparate").click();
    await page.waitForFunction(() => !state.projectOperationPending);
    assert.deepEqual(imports, ["canonical"]);
    sources.delete("other");
    await page.locator("#projectSourceAdd").click();
    await page.waitForFunction(() => !state.projectOperationPending);
    assert.equal(await page.locator("#sameSourceDialog").isVisible(), false);
    assert.equal(await page.locator("#errorDialog").isVisible(), false);
    assert.deepEqual(imports, ["canonical", "canonical"]);
    assert.equal(await page.evaluate(async () => (await rememberedProjectSources("current")).directories.length), 1);
    assert.equal(await page.evaluate(async () => (await rememberedProjectSources("detached")).directories.length), 0);
  });
});

test("project manager details keep the catalogue unchanged and expose resume downloads deletion and exact path copying", { timeout: 60000 }, async () => {
  await withPage(async (page, fixture) => {
    const path = `G:\\${"長いフォルダー名\\".repeat(18)}画像`;
    const project = { id: "ledger-project", name: "詳細のプロジェクト", status: "completed", imageCount: 2, createdAt: 1000000000, updatedAt: 2000000000, sourceRoot: path };
    const openRequests = [];
    let rejectDelete = true;
    await page.route("**/api/project/ledger-project", async (route) => {
      if (route.request().method() !== "DELETE") return route.continue();
      if (rejectDelete) { rejectDelete = false; return route.fulfill({ status: 500, json: { error_code: "internal_error" } }); }
      await route.fulfill({ json: { images: [], project: null, root: "" } });
    });
    await page.route("**/api/projects?*", (route) => route.fulfill({ json: { projects: [project] } }));
    await page.route("**/api/project/detail?*", (route) => route.fulfill({ json: {
      project, sources: [{ kind: "native-folder", displayName: "画像", nativePath: path }, { kind: "browser-files", displayName: "ブラウザーから追加", nativePath: null }],
    } }));
    await page.addInitScript(() => {
      window.__copiedPaths = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value) => {
        if (window.__rejectCopy) throw new DOMException("denied", "NotAllowedError");
        window.__copiedPaths.push(value);
      } } });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 2);
    await page.evaluate(() => { window.__catalogBeforeDetails = { images: state.images, epoch: state.catalogEpoch, project: state.project }; });
    await page.locator("#projectButton").click(); await page.locator("#projectOpenList").click();
    await page.locator("#projectListDialog").waitFor({ state: "visible" });
    assert.deepEqual(await page.locator("#projectList thead th").allTextContents().then((values) => values.map((value) => value.replace(/[▲▼]/g, "").trim())), ["プロジェクト名", "状態", "画像数", "作成日時", "更新日時"]);
    assert.ok(await page.locator("#projectListDialog").evaluate((dialog) => dialog.getBoundingClientRect().width) > 1200);
    assert.equal(await page.locator("#projectListBody .project-completed").evaluate((node) => getComputedStyle(node).color), "rgb(121, 219, 164)");
    await page.locator("#projectListBody tr td").first().click();
    await page.locator("#projectDetailContent").waitFor({ state: "visible" });
    assert.equal(await page.evaluate(() => state.images === window.__catalogBeforeDetails.images && state.catalogEpoch === window.__catalogBeforeDetails.epoch && state.project === window.__catalogBeforeDetails.project), true);
    assert.equal(await page.locator("#projectDetailSources [data-project-action=copy-path]").count(), 1);
    assert.equal(await page.locator(".project-detail-source span").first().textContent(), path);
    await page.locator('[data-project-action="copy-path"]').click();
    await page.waitForFunction(() => window.__copiedPaths.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__copiedPaths), [path]);
    await page.evaluate(() => { window.__rejectCopy = true; });
    await page.locator('[data-project-action="copy-path"]').click();
    await page.locator("#errorDialog").waitFor({ state: "visible" });
    await page.locator("#errorDialogClose").click();
    await page.locator("#projectDetailBack").click();
    assert.equal(await page.locator('#projectListBody [data-project-action="open"]').evaluate((node) => node === document.activeElement), true);
    await page.locator('#projectListBody [data-project-action="open"]').press("Enter");
    await page.locator("#projectDetailContent").waitFor({ state: "visible" });
    for (const [id, kind] of [["projectDetailMosaic", "mosaic"], ["projectDetailExclude", "exclude"]]) {
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator(`#${id}`).click()]);
      assert.equal(download.suggestedFilename(), `${project.name}-${kind}-masks.zip`);
      await page.waitForFunction(() => !document.querySelector("#projectDetailMosaic").disabled && !document.querySelector("#projectDetailExclude").disabled);
    }
    await page.locator("#projectDetailDelete").click();
    await page.locator("#projectDeleteConfirm").click();
    await page.locator("#errorDialog").waitFor({ state: "visible" });
    await page.locator("#errorDialogClose").click();
    assert.equal(await page.locator("#projectDeleteCancel").isEnabled(), true);
    await page.locator("#projectDeleteCancel").click();
    assert.equal(await page.locator("#projectDetailContent").isVisible(), true);
    assert.equal(await page.locator("#projectDetailDelete").evaluate((node) => node === document.activeElement), true);
    await page.route("**/api/project/open", async (route) => {
      openRequests.push(route.request().postDataJSON());
      await route.fulfill({ json: { project: { ...project, status: "working" }, images: [], root: path, sources: [], needsSource: false, readOnly: false } });
    });
    await page.locator("#projectDetailResume").click();
    await page.waitForFunction(() => state.project?.id === "ledger-project" && !state.projectReadOnly && !document.querySelector("#projectListDialog").open);
    assert.equal(openRequests.length, 1);
    assert.equal(openRequests[0].resume, true);
    await page.locator("#projectButton").click(); await page.locator("#projectOpenList").click();
    await page.locator('#projectListBody [data-project-action="open"]').click();
    await page.locator("#projectDetailDelete").click();
    await page.locator("#projectDeleteConfirm").click();
    await page.locator("#projectListEmpty").waitFor({ state: "visible" });
    assert.equal(await page.locator("#projectDetailPanel").isVisible(), false);
  });
});

test("project detail responses cannot reopen a cancelled or newer view and failures preserve current work", { timeout: 60000 }, async () => {
  await withPage(async (page, fixture) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let received;
    const requested = new Promise((resolve) => { received = resolve; });
    await page.route("**/api/project/detail?*", async (route) => {
      received(); await gate;
      await route.fulfill({ status: 500, json: { error_code: "internal_error" } });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 2);
    await page.evaluate(() => { window.__catalogBeforeDetails = [state.images, state.catalogEpoch, state.project]; });
    await page.locator("#projectButton").click(); await page.locator("#projectOpenList").click();
    await page.locator('#projectListBody [data-project-action="open"]').click();
    await requested;
    await page.locator("#projectDetailBack").click();
    release();
    await page.waitForResponse((response) => response.url().includes("/api/project/detail?"));
    assert.equal(await page.locator("#projectListPanel").isVisible(), true);
    await page.locator('#projectListBody [data-project-action="open"]').click();
    await page.locator("#projectDetailError").waitFor({ state: "visible" });
    assert.ok((await page.locator("#projectDetailError").textContent()).length > 0);
    assert.equal(await page.locator("#projectDetailBack").isEnabled(), true);
    assert.equal(await page.evaluate(() => state.images === window.__catalogBeforeDetails[0] && state.catalogEpoch === window.__catalogBeforeDetails[1] && state.project === window.__catalogBeforeDetails[2]), true);
  });
});

test("all-image detection opens before preparation and cancelled frame callbacks cannot initialize the dialog", { timeout: 60000 }, async () => {
  await withPage(async (page, fixture) => {
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 2);
    await page.locator('.gallery-item[data-id="sample"]').click();
    await page.waitForFunction(() => Boolean(state.currentImage));
    await page.locator("#detectionSettingsButton").click();
    assert.equal(await page.locator("#detectStartButton").textContent(), "保存");
    await page.locator("#detectCancelButton").click();
    await page.evaluate(() => {
      const nativeRaf = window.requestAnimationFrame.bind(window);
      window.__preparationFrames = [];
      window.requestAnimationFrame = (callback) => state.detectionDialogPreparing ? window.__preparationFrames.push(callback) : nativeRaf(callback);
      const targets = allImageDetectionTargets;
      window.__targetReads = 0;
      allImageDetectionTargets = (...args) => { if (state.detectionDialogPreparing) window.__targetReads++; return targets(...args); };
    });
    await page.locator("#detectAllButton").click();
    assert.equal(await page.locator("#detectDialog").evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator("#detectPreparationStatus").isVisible(), true);
    assert.equal(await page.locator("#detectStartButton").isDisabled(), true);
    assert.equal(await page.locator("#detectStartButton").textContent(), "検出を開始");
    assert.equal(await page.locator("#detectParallelismRow").isVisible(), true);
    assert.equal(await page.locator("#detectCancelButton").isEnabled(), true);
    assert.equal(await page.evaluate(() => window.__targetReads), 0);
    await page.evaluate(() => window.__preparationFrames.shift()(performance.now()));
    assert.equal(await page.evaluate(() => window.__targetReads), 0);
    await page.evaluate(() => { setDetectionDialogSubmitting(false); });
    assert.equal(await page.locator("#detectStartButton").isDisabled(), true);
    assert.equal(await page.locator("#detectConfidenceNumber").isDisabled(), true);
    await page.evaluate(() => window.__preparationFrames.shift()(performance.now()));
    assert.equal(await page.evaluate(() => window.__targetReads), 1);
    assert.equal(await page.locator("#detectPreparationStatus").isVisible(), false);
    assert.equal(await page.locator("#detectStartButton").isEnabled(), true);
    await page.locator("#detectCancelButton").click();
    await page.locator("#detectAllButton").click();
    await page.locator("#detectCancelButton").click();
    await page.evaluate(() => { while (window.__preparationFrames.length) window.__preparationFrames.shift()(performance.now()); });
    assert.equal(await page.locator("#detectDialog").evaluate((dialog) => dialog.open), false);
    assert.deepEqual(await page.evaluate(() => state.pendingDetectionTargetIds), []);
    await page.locator("#detectAllButton").click();
    await page.evaluate(() => { beginCatalogEpoch(); window.__preparationFrames.shift()(performance.now()); });
    assert.equal(await page.locator("#detectDialog").evaluate((dialog) => dialog.open), false);
    await page.locator("#detectAllButton").click();
    await page.evaluate(() => { while (window.__preparationFrames.length) window.__preparationFrames.shift()(performance.now()); });
    await page.evaluate(() => { state.project = { id: "another-project", status: "working" }; beginCatalogEpoch(); });
    await page.locator("#detectStartButton").click();
    assert.equal(await page.locator("#detectStartButton").isDisabled(), true);
    assert.ok((await page.locator("#detectPreparationStatus").textContent()).length > 0);
    assert.equal(fixture.detectRequests.length, 0);
    await page.locator("#detectCancelButton").click();
    await page.evaluate(() => {
      state.project = null;
      const targets = allImageDetectionTargets;
      allImageDetectionTargets = (...args) => { if (state.detectionDialogPreparing) throw codedError("internal_error"); return targets(...args); };
    });
    await page.locator("#detectAllButton").click();
    await page.evaluate(() => { while (window.__preparationFrames.length) window.__preparationFrames.shift()(performance.now()); });
    assert.equal(await page.locator("#detectStartButton").isDisabled(), true);
    assert.equal(await page.locator("#detectCancelButton").isEnabled(), true);
    assert.ok((await page.locator("#detectPreparationStatus").textContent()).length > 0);
  });
});

test("project deletion removes only opted-in original files after approval and retains handles for retry", { timeout: 60000 }, async () => {
  await withPage(async (page, fixture) => {
    const project = { id: "opt-in", name: "削除テスト", status: "completed", imageCount: 3 };
    const sources = [{ id: "folder", identity: "browser:remembered", kind: "browser-directory" }, { id: "single", kind: "browser-files" }];
    await page.route("**/api/projects?*", (route) => route.fulfill({ json: { projects: [project] } }));
    await page.route("**/api/project/detail?*", (route) => route.fulfill({ json: { project, sources } }));
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 2);
    const images = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const nested = await root.getDirectoryHandle("nested", { create: true });
      const make = async (parent, name) => {
        const handle = await parent.getFileHandle(name, { create: true });
        const writer = await handle.createWritable();
        await writer.write("image"); await writer.close();
        return handle;
      };
      const a = await make(nested, "a.png");
      const b = await make(root, "b.png");
      await make(nested, "not-registered.png");
      await rememberProjectSource("opt-in", root, null, "remembered");
      await rememberProjectSource("opt-in", b, "b", "single", null, "b.png");
      const image = async (handle, id, sourceId, sourceKind, relativePath) => {
        const file = await handle.getFile();
        return { id, sourceId, sourceKind, relativePath, sizeBytes: file.size, mtimeNs: file.lastModified * 1000000 };
      };
      return [await image(a, "a", "folder", "browser-directory", "nested/a.png"),
        await image(b, "b", "single", "browser-files", "b.png"), { id: "native", sourceKind: "filesystem" }];
    });
    const inspect = () => page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const nested = await root.getDirectoryHandle("nested");
      const handles = await rememberedProjectSources("opt-in");
      return { root: (await Array.fromAsync(root.keys())).sort(), nested: (await Array.fromAsync(nested.keys())).sort(),
        handles: handles.files.length + handles.directories.length };
    });
    const original = await inspect();
    const requests = [];
    let failure = "busy";
    await page.route("**/api/project/delete-images/*", async (route) => {
      const action = route.request().url().split("/").pop();
      requests.push({ action, ...route.request().postDataJSON() });
      if (action === "prepare") {
        if (failure === "busy") return route.fulfill({ status: 409, json: { error_code: "busy" } });
        const manifest = structuredClone(images);
        if (failure === "stale") manifest[1].sizeBytes++;
        return route.fulfill({ json: { images: manifest, sources } });
      }
      if (action === "commit" && failure === "lost") return route.fulfill({ status: 503, json: { error_code: "internal_error" } });
      await route.fulfill({ json: { deleted: action === "commit" } });
    });
    await page.locator("#projectButton").click(); await page.locator("#projectOpenList").click();
    await page.locator('#projectListBody [data-project-action="open"]').click();
    await page.locator("#projectDetailDelete").click();
    assert.equal(await page.evaluate(() => document.activeElement.id), "projectDeleteCancel");
    const choice = page.getByRole("checkbox", { name: "画像データも削除する" });
    const confirm = page.locator("#projectDeleteConfirm");
    assert.equal(await choice.isChecked(), false);
    assert.equal(await page.locator("#projectKeepOriginals").isVisible(), true);
    await choice.check();
    assert.equal(await page.locator("#projectKeepOriginals").isVisible(), false);
    assert.match(await page.locator("#projectRemoveOriginals").innerText(), /非表示.*ディスク.*他のプロジェクト/);
    assert.equal(await confirm.innerText(), "プロジェクトと元画像を削除");
    await page.locator("#projectDeleteCancel").click();
    await page.locator("#projectDetailDelete").click();
    assert.equal(await choice.isChecked(), false);
    assert.equal(await confirm.innerText(), "プロジェクトを削除");
    assert.deepEqual(requests, []);
    await choice.check();
    for (failure of ["busy", "stale", "lost"]) {
      await confirm.click();
      await page.locator("#errorDialogClose").click();
      assert.equal(await choice.isDisabled(), failure === "lost");
      if (failure !== "lost") assert.deepEqual(await inspect(), original);
    }
    assert.deepEqual(await inspect(), { root: ["nested"], nested: ["not-registered.png"], handles: 2 });
    failure = "";
    await confirm.click();
    await page.locator("#projectListEmpty").waitFor({ state: "visible" });
    assert.deepEqual(requests.map((entry) => entry.action), ["prepare", "prepare", "cancel", "prepare", "commit", "commit"]);
    assert.ok(requests.every((entry) => entry.projectId === project.id));
    assert.equal(requests[1].deleteToken, requests[2].deleteToken);
    assert.equal(requests[3].deleteToken, requests[4].deleteToken);
    assert.deepEqual(requests[4].deletedImageIds, ["a", "b"]);
    assert.deepEqual(requests[4], requests[5]);
    assert.deepEqual(await inspect(), { root: ["nested"], nested: ["not-registered.png"], handles: 0 });
  });
});
