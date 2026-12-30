const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { startFixtureServer, closeServer } = require("../test_import_picker_e2e.cjs");

test("gallery sorts by edited numeric filename or addition order without losing filters and selection", async () => {
  const fixture = await startFixtureServer();
  const records = [
    ["ten", "a/page10.png"], ["first", "z/page99.png", "page2.png"],
    ["second", "b/page2.png"], ["cover", "d/cover.png"],
  ].map(([id, relativePath, editedFilename]) => ({ id, relativePath, editedFilename, sourceKind: "filesystem",
    width: 1, height: 1, candidateCount: 0, reviewed: id !== "second" }));
  fixture.setCatalog(records);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const requests = [];
    await page.route("**/api/catalog/reorder", async (route) => {
      const payload = route.request().postDataJSON();
      requests.push(payload);
      const images = payload.sortBy === "added" ? records : payload.imageIds.map(id => records.find(image => image.id === id));
      fixture.setCatalog(images);
      await route.fulfill({ json: await (await context.request.get(fixture.url + "/api/images")).json() });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => appStartup);
    const button = page.locator("#gallerySortButton");
    const splitter = page.locator("#gallerySplitter");
    const overview = page.locator("#overviewButton");
    const initialWidth = (await overview.boundingBox()).width;
    for (const key of ["Shift+ArrowRight", "Home"]) {
      await splitter.press(key);
      const pane = await page.locator("#galleryPaneContent").boundingBox();
      const filter = await page.locator("#galleryFilterButton").boundingBox();
      const list = await overview.boundingBox();
      const sort = await button.boundingBox();
      assert.equal(list.width, initialWidth);
      assert.ok(filter.x - pane.x < 10);
      if (key === "Home") {
        assert.ok(list.y >= filter.y + filter.height);
        assert.equal(list.x, filter.x);
      } else {
        assert.equal(list.y, filter.y);
        assert.ok(Math.abs(list.x - filter.x - filter.width - 4) < 1);
      }
      assert.equal(sort.y, list.y);
      assert.ok(Math.abs(sort.x - list.x - list.width - 4) < 1);
    }
    await splitter.dblclick();
    for (const flag of ["projectReadOnly", "saving"]) {
      await page.evaluate(key => { state[key] = true; updateActionButtons(); }, flag);
      assert.equal(await button.isDisabled(), true, flag);
      await page.evaluate(key => { state[key] = false; updateActionButtons(); }, flag);
    }
    await page.locator('.gallery-item[data-id="ten"]').click();
    await page.waitForFunction(() => state.currentId === "ten" && !currentImageActionPending());
    await page.locator("#galleryFilterButton").click();
    await page.locator('[data-gallery-filter="reviewed"]').check();
    await page.keyboard.press("Escape");
    await page.locator("#overviewButton").click();
    await page.locator("#reorderImagesButton").click();
    await page.locator("#reorderCancel").waitFor();
    assert.equal(await button.isDisabled(), true);
    await page.locator("#reorderCancel").click();
    await page.locator("#overviewQuery").fill("page");
    await page.locator("#closeOverviewButton").click();
    const ids = selector => page.locator(selector).evaluateAll(nodes => nodes.map(node => node.dataset.id));
    for (const [option, gallery, overview] of [
      ["#gallerySortName", ["cover", "first", "ten"], ["first", "second", "ten"]],
      ["#gallerySortAdded", ["ten", "first", "cover"], ["ten", "first", "second"]],
    ]) {
      await button.click();
      await page.locator(option).click();
      await page.waitForFunction(id => document.querySelector(".gallery-item")?.dataset.id === id, gallery[0]);
      assert.deepEqual(await ids(".gallery-item"), gallery);
      assert.deepEqual(await ids(".gallery-item.current"), ["ten"]);
      await page.locator("#overviewButton").click();
      assert.deepEqual(await ids(".overview-item"), overview);
      assert.equal(await page.locator("#overviewQuery").inputValue(), "page");
      await page.locator("#closeOverviewButton").click();
    }
    assert.deepEqual(requests[0].imageIds, ["cover", "first", "second", "ten"]);
    assert.equal(requests[1].sortBy, "added");
    assert.equal(requests.length, 2);
    await page.route("**/api/catalog/reorder", route => route.fulfill({ status: 500, json: { error_code: "internal_error" } }));
    await button.click();
    await page.locator("#gallerySortName").click();
    await page.locator("#errorDialog").waitFor();
    await page.locator("#errorDialogClose").click();
    assert.equal(await button.isEnabled(), true);
    assert.deepEqual(await ids(".gallery-item"), ["ten", "first", "cover"]);
    await page.locator("#saveAllButton").click();
    await page.locator("#applyNumbering").check();
    assert.deepEqual(await page.evaluate(() => state.applyTargetIds), records.map(image => image.id));
  } finally { await context.close(); await browser.close(); await closeServer(fixture.server); }
});

test("numbering digits follow loaded image count while modal edits stay independent of filters", { timeout: 60000 }, async () => {
  const fixture = await startFixtureServer();
  const catalog = (count) => Array.from({ length: count }, (_, index) => ({
    id: `automatic-${index}`, relativePath: `automatic-${index}.png`, sourceKind: "filesystem",
    width: 1, height: 1, candidateCount: 0, reviewed: index === 0, hidden: count > 1 && index === count - 1,
  }));
  fixture.setCatalog(catalog(1));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => appStartup);
    for (const [count, digits] of [[1, 2], [99, 2], [100, 3], [999, 3], [1000, 4], [9999, 4], [10000, 5], [100, 3]]) {
      fixture.setCatalog(catalog(count));
      await page.evaluate(() => syncCatalogOnReturn());
      await page.waitForFunction((count) => state.images.length === count, count);
      await page.locator("#saveAllButton").click();
      assert.equal(await page.locator("#applyNumberingDigits").inputValue(), String(digits), `${count} loaded images`);
      await page.locator("#applyCloseButton").click();
    }
    await page.locator("#saveAllButton").click();
    await page.locator("#applyNumbering").check();
    await page.locator("#applyNumberingDigits").fill("5");
    await page.locator("label:has(#applyFilterReviewed)").click();
    assert.equal(await page.evaluate(() => state.applyTargetIds.length), 1);
    await page.locator("#applyOutputFormat").selectOption("jpg");
    await page.locator("#applyNumbering").uncheck();
    await page.locator("#applyNumbering").check();
    await page.evaluate(() => pollJob());
    assert.equal(await page.locator("#applyNumberingDigits").inputValue(), "5");
    await page.locator("#applyCloseButton").click();
    await page.locator("#saveAllButton").click();
    assert.equal(await page.locator("#applyNumberingDigits").inputValue(), "3", "reopen uses all 100 loaded images despite one filtered save target");
    let payload;
    await page.route("**/api/save/prepare", async (route) => {
      payload = route.request().postDataJSON();
      await route.fulfill({ status: 400, json: { error_code: "input_invalid" } });
    });
    await page.locator("#applyStartButton").click();
    await page.locator("#errorDialog").waitFor({ state: "visible" });
    assert.equal(payload.imageIds.length, 1);
    assert.equal(payload.numbering.digits, 3);
  } finally { await context.close(); await browser.close(); await closeServer(fixture.server); }
});

test("per-directory numbering groups interleaved browser originals by actual parent identity", { timeout: 30000 }, async () => {
  const fixture = await startFixtureServer();
  const ids = ["alpha", "bravo", "charlie", "delta", "echo"];
  fixture.setCatalog(ids.map((id) => ({ id, relativePath: id + ".png", sourceKind: "session",
    width: 1, height: 1, candidateRevision: 0, hasEffectiveMask: true })));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => appStartup);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const album = async (branch) => (await root.getDirectoryHandle(branch, { create: true })).getDirectoryHandle("album", { create: true });
      const left = await album("left"); const right = await album("right");
      const parents = [left, right, await album("left"), right, left];
      for (const [index, image] of state.images.entries()) {
        const parentHandle = parents[index];
        const fileHandle = await parentHandle.getFileHandle(image.relativePath, { create: true });
        const file = await fileHandle.getFile();
        state.sourceAccess.set(image.id, { fileHandle, parentHandle, sourceKind: "browser-files", name: file.name,
          size: file.size, lastModified: file.lastModified, relativePath: file.name });
      }
    });
    await page.locator("#saveAllButton").click();
    const perDirectory = page.locator("#applyNumberingPerDirectory");
    assert.equal(await perDirectory.isChecked(), false);
    assert.equal(await perDirectory.isDisabled(), true);
    await page.locator("#applyOverwriteMode").check();
    await page.locator("#applyNumbering").check();
    assert.equal(await perDirectory.isEnabled(), true);
    await perDirectory.check();
    await page.locator("#applyNumbering").uncheck();
    assert.equal(await perDirectory.isDisabled(), true);
    await page.locator("#applyNumbering").check();
    await perDirectory.check();
    await page.route("**/api/save/prepare", (route) => route.fulfill({ status: 400, json: { error_code: "input_invalid" } }));
    const request = page.waitForRequest("**/api/save/prepare");
    await page.locator("#applyStartButton").click();
    const payload = (await request).postDataJSON();
    assert.deepEqual(payload.imageIds, ids);
    assert.equal(payload.copyToDefault, false);
    assert.equal(payload.numbering.perDirectory, true);
    assert.deepEqual(payload.numbering.directoryGroups, { alpha: 0, bravo: 1, charlie: 0, delta: 1, echo: 0 });
    await page.locator("#errorDialog").waitFor({ state: "visible" });
    assert.equal(await perDirectory.isEnabled(), true);
    assert.equal(await perDirectory.isChecked(), true);
  } finally { await context.close(); await browser.close(); await closeServer(fixture.server); }
});

test("overview review badges match the sidebar through review changes hiding and virtual scrolling", { timeout: 60000 }, async () => {
  const fixture = await startFixtureServer();
  fixture.setCatalog(Array.from({ length: 200 }, (_, index) => ({
    id: `badge-${index}`, relativePath: `badge-${index}.png`, sourceKind: "filesystem",
    width: 100, height: 80, candidateCount: 0, reviewed: index === 0 || index === 2, hidden: index === 2,
  })));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 200);
    const badge = (scope, index) => page.locator(`.${scope === "gallery" ? "gallery" : "overview"}-item[data-id="badge-${index}"] .${scope === "gallery" ? "gallery" : "overview"}-review-badge`);
    const appearance = (node) => node.evaluate((badge) => {
      const style = getComputedStyle(badge);
      return { text: badge.textContent, color: style.color, background: style.backgroundColor,
        border: style.borderColor, padding: style.padding };
    });
    const sidebar = await Promise.all([0, 1, 2].map((index) => appearance(badge("gallery", index))));
    assert.equal(sidebar[0].border, "rgb(58, 151, 128)");
    assert.notEqual(sidebar[1].background, sidebar[0].background);
    assert.equal(sidebar[2].background, sidebar[1].background);
    await page.locator("#overviewButton").click();
    for (const index of [0, 1, 2]) assert.deepEqual(await appearance(badge("overview", index)), sidebar[index]);
    await page.evaluate(() => setReviewed(state.images.find((image) => image.id === "badge-1"), true));
    assert.deepEqual(await appearance(badge("overview", 1)), sidebar[0]);
    await page.evaluate(() => setReviewed(state.images.find((image) => image.id === "badge-1"), false));
    assert.deepEqual(await appearance(badge("overview", 1)), sidebar[1]);
    await page.evaluate(() => setHidden(state.images.find((image) => image.id === "badge-0"), true));
    assert.deepEqual(await appearance(badge("overview", 0)), sidebar[2]);
    await page.evaluate(() => setHidden(state.images.find((image) => image.id === "badge-0"), false));
    assert.deepEqual(await appearance(badge("overview", 0)), sidebar[0]);
    await page.locator("#overviewGrid").evaluate((grid) => { grid.scrollTop = grid.scrollHeight; });
    await page.waitForFunction(() => !document.querySelector('.overview-item[data-id="badge-0"]'));
    await page.locator("#overviewGrid").evaluate((grid) => { grid.scrollTop = 0; });
    await badge("overview", 0).waitFor();
    assert.deepEqual(await appearance(badge("overview", 0)), sidebar[0]);
  } finally {
    await context.close(); await browser.close(); await closeServer(fixture.server);
  }
});

test("overview scrolling, native drag suppression, reorder drafts and numbering controls", async () => {
  const fixture = await startFixtureServer();
  const records = Array.from({ length: 104 }, (_, index) => ({
    id: "page-" + index, relativePath: "page-" + index + ".png", sourceKind: "filesystem",
    width: 100, height: 80, candidateCount: 0, reviewed: index === 0 || index === 3, hidden: false,
  }));
  fixture.setCatalog(records);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    const pageErrors = [];
    const imports = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/import/file") imports.push(request.url()); });
    let applyRequests = 0; let failApply = false; let staleApply = false;
    await page.route("**/api/catalog/reorder", async (route) => {
      applyRequests++;
      if (staleApply) return route.fulfill({ status: 409, json: { error_code: "stale_catalog", params: {} } });
      if (failApply) return route.fulfill({ status: 500, json: { error_code: "internal_error", params: {} } });
      const ids = route.request().postDataJSON().imageIds;
      const byId = new Map(records.map((record) => [record.id, record]));
      const data = await (await context.request.get(fixture.url + "/api/images")).json();
      data.images = ids.map((id) => byId.get(id)); fixture.setCatalog(data.images);
      await route.fulfill({ json: data });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 104);
    const nativeDrag = await page.locator(".gallery-item img").first().evaluate((image) => ({
      draggable: image.draggable, allowed: image.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true })),
    }));
    assert.deepEqual(nativeDrag, { draggable: false, allowed: false });
    await page.locator("#overviewButton").click();
    await page.locator("#overviewGrid").hover();
    await page.mouse.wheel(0, 900);
    await page.waitForFunction(() => document.querySelector("#overviewGrid").scrollTop > 300);
    const footer = await page.locator(".overview-item").first().evaluate((item) => {
      const card = item.getBoundingClientRect(), name = item.querySelector(".overview-item-name"), dimensions = item.querySelector(".overview-item-dimensions");
      return { name: name.textContent, dimensions: dimensions.textContent,
        visible: name.getBoundingClientRect().bottom <= card.bottom && dimensions.getBoundingClientRect().bottom <= card.bottom };
    });
    assert.ok(footer.name.endsWith(".png")); assert.equal(footer.dimensions, "100 × 80"); assert.equal(footer.visible, true);
    assert.ok(await page.locator(".overview-item").count() < records.length);
    await page.locator("#overviewGrid").evaluate((grid) => { grid.scrollTop = 0; });
    await page.locator(".overview-item").first().waitFor();

    const original = await page.evaluate(() => state.images.map((image) => image.id));
    await page.locator("#reorderImagesButton").click();
    await page.waitForFunction(() => state.reorder !== null);
    assert.equal(await page.locator("#overviewQuery").isDisabled(), true);
    await page.locator('.overview-item[data-id="page-0"]').click();
    assert.equal(await page.locator("#reorderPrevious").isDisabled(), true);
    await page.locator("#reorderNext").click();
    assert.deepEqual(await page.evaluate(() => state.reorder.ids.slice(0, 2)), ["page-1", "page-0"]);
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.id)), original);
    await page.locator("#reorderLast").click();
    assert.equal(await page.locator("#reorderNext").isDisabled(), true);
    await page.locator("#reorderFirst").click();
    await page.locator("#reorderNext").click();
    await page.locator("#reorderPrevious").click();

    const source = page.locator('.overview-item[data-id="page-0"]');
    const target = page.locator('.overview-item[data-id="page-3"]');
    const from = await source.boundingBox(), to = await target.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + 30); await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 8 });
    await page.waitForFunction(() => state.reorder.ids[3] === "page-0");
    const preview = await page.evaluate(() => {
      const ghost = document.querySelector(".reorder-ghost");
      const bounds = ghost.getBoundingClientRect();
      return { x: bounds.x, y: bounds.y, width: bounds.width,
        pointerEvents: getComputedStyle(ghost).pointerEvents,
        placeholder: document.querySelector('.overview-item[data-id="page-0"]').classList.contains("reorder-placeholder"),
        original: state.images[0].id,
        animations: [...state.reorder.drag.animations.values()].length };
    });
    assert.ok(Math.abs(preview.x - to.x) < 2);
    assert.ok(Math.abs(preview.y - to.y) < 2);
    assert.ok(Math.abs(preview.width - from.width) < 2);
    assert.equal(preview.pointerEvents, "none"); assert.equal(preview.placeholder, true);
    assert.equal(preview.original, "page-0"); assert.ok(preview.animations > 0);
    await page.mouse.up();
    await page.waitForFunction(() => state.reorder.ids[3] === "page-0");
    await page.waitForFunction(() => !document.querySelector(".reorder-ghost, .reorder-placeholder"));
    assert.equal(imports.length, 0);
    await page.locator("#reorderCancel").click();
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.id)), original);
    assert.equal(applyRequests, 0);

    await page.locator("#reorderImagesButton").click();
    await page.locator('.overview-item[data-id="page-0"]').click();
    await page.locator('.overview-item[data-id="page-0"]').press("Alt+ArrowRight");
    assert.equal(await page.evaluate(() => state.reorder.ids[1]), "page-0");
    failApply = true;
    await page.locator("#reorderApply").click();
    await page.waitForFunction(() => document.querySelector("#errorDialog").open && !state.reorder.pending);
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.id)), original);
    await page.locator("#errorDialogClose").click();
    failApply = false;
    await page.locator("#reorderApply").click();
    await page.waitForFunction(() => state.reorder === null);
    assert.deepEqual(await page.evaluate(() => state.images.slice(0, 2).map((image) => image.id)), ["page-1", "page-0"]);
    await page.locator("#overviewFilterButton").click();
    await page.locator('[data-overview-filter="reviewed"]').check();
    await page.locator("#reorderImagesButton").click();
    await page.locator('.overview-item[data-id="page-3"]').click();
    await page.locator("#reorderPrevious").click();
    assert.deepEqual(await page.evaluate(() => overviewImages().map((image) => image.id)), ["page-3", "page-0"]);
    await page.locator("#reorderNext").click();
    assert.deepEqual(await page.evaluate(() => overviewImages().map((image) => image.id)), ["page-0", "page-3"]);
    await page.locator('.overview-item[data-id="page-3"]').press("Alt+ArrowLeft");
    assert.deepEqual(await page.evaluate(() => overviewImages().map((image) => image.id)), ["page-3", "page-0"]);
    await page.locator("#reorderCancel").click();
    await page.locator("#overviewFilterButton").click();
    await page.locator('[data-overview-filter="reviewed"]').uncheck();
    await page.locator("#reorderImagesButton").click();
    await page.locator("#overviewGrid").evaluate((grid) => { grid.scrollTop = 0; });
    const dragSource = await page.locator('.overview-item[data-id="page-0"]').boundingBox();
    const viewport = await page.locator("#overviewGrid").boundingBox();
    await page.mouse.move(dragSource.x + dragSource.width / 2, dragSource.y + 30); await page.mouse.down();
    await page.mouse.move(dragSource.x + dragSource.width / 2, viewport.y + viewport.height - 15, { steps: 5 });
    await page.waitForFunction(() => document.querySelector("#overviewGrid").scrollTop > 250);
    await page.mouse.up();
    await page.waitForFunction(() => state.reorder.ids.indexOf("page-0") > 8);
    await page.locator("#reorderCancel").click();
    assert.equal(imports.length, 0);
    await page.locator("#reorderImagesButton").click();
    await page.locator('.overview-item[data-id="page-0"]').click();
    await page.locator("#reorderNext").click();
    staleApply = true;
    await page.route("**/api/images", (route) => route.abort());
    await page.locator("#reorderApply").click();
    await page.waitForFunction(() => state.reorder === null && document.querySelector("#errorDialog").open);
    assert.equal(await page.locator("#reorderImagesButton").isVisible(), true);
    assert.deepEqual(await page.evaluate(() => overviewImages().map((image) => image.id)), ["page-1", "page-0", ...original.slice(2)]);
    assert.deepEqual(pageErrors, []);
    await page.locator("#errorDialogClose").click();
    await page.unroute("**/api/images");
    staleApply = false;
    await page.locator("#closeOverviewButton").click();
    const galleryOrder = await page.locator(".gallery-item").evaluateAll((nodes) => nodes.map((node) => node.dataset.id));
    assert.deepEqual(galleryOrder, ["page-1", "page-0", ...original.slice(2)].slice(0, galleryOrder.length));

    await page.locator("#saveAllButton").click();
    assert.equal(await page.locator("#applyNumberingDigits").isDisabled(), true);
    assert.equal(await page.locator("#applyNumberingPlacement").isDisabled(), true);
    await page.locator("#applyNumbering").check();
    assert.equal(await page.locator("#applyNumberingDigits").isEnabled(), true);
    assert.equal(await page.locator("#applyNumberingPlacement").isEnabled(), true);
    assert.equal(await page.locator("#applySuffix").isEnabled(), true);
    await page.locator("#applySuffix").fill("_edited");
    for (const placement of ["only", "prefix", "suffix"]) await page.locator("#applyNumberingPlacement").selectOption(placement);
    await page.locator("#applyNumberingDigits").fill("3");
    await page.locator("#applyNumberingDigits").fill("2");
    let saveRequests = 0;
    page.on("request", (request) => { if (/\/api\/save\/(prepare|reserve|render)/.test(request.url())) saveRequests++; });
    await page.locator("#applyStartButton").click();
    await page.waitForFunction(() => document.querySelector("#errorDialog").open);
    assert.match(await page.locator("#errorDialogCause").textContent(), /104/);
    assert.match(await page.locator("#errorDialogAction").textContent(), /3/);
    assert.equal(saveRequests, 0);
    await page.locator("#errorDialogClose").click();
    await page.locator("#applyNumbering").uncheck();
    assert.equal(await page.locator("#applyNumberingDigits").isDisabled(), true);
    assert.equal(await page.locator("#applySuffix").isEnabled(), true);
    await page.locator("#applyCloseButton").click();
    await page.route("**/api/import/file", async (route) => {
      const record = { ...records[0], id: "external", relativePath: "external.png" };
      const byId = new Map(records.map((item) => [item.id, item]));
      fixture.setCatalog([...fixture.catalogImageIds().map((id) => byId.get(id)), record]);
      await route.fulfill({ json: { imported: [{ imageId: record.id,
        clientKey: decodeURIComponent(route.request().headers()["x-mozarie-client-key"]) }] } });
    });
    await page.locator("#gallery").evaluate(async (gallery) => {
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 2;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve));
      const transfer = new DataTransfer(); transfer.items.add(new File([blob], "external.png", { type: "image/png" }));
      gallery.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await page.waitForFunction(() => !state.importing && state.images.some((image) => image.relativePath === "external.png"));
    assert.equal(imports.length, 1);
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); await browser.close(); await closeServer(fixture.server); }
});

test("reorder drag follows across rows, rolls back cancellation and respects filtered reduced motion", async () => {
  const fixture = await startFixtureServer();
  const records = Array.from({ length: 160 }, (_, index) => ({
    id: `drag-${index}`, relativePath: `folder-${index}/image.png`, sourceKind: "filesystem",
    width: 100, height: 80, candidateCount: 0, reviewed: index % 2 === 0, hidden: false,
  }));
  fixture.setCatalog(records);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage(); const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 160);
    await page.locator("#overviewButton").click();
    await page.locator("#reorderImagesButton").click();
    const begin = async (id) => {
      const box = await page.locator(`.overview-item[data-id="${id}"]`).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + 30); await page.mouse.down();
      return box;
    };
    const move = async (id) => {
      const box = await page.locator(`.overview-item[data-id="${id}"]`).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + 30, { steps: 6 });
      return box;
    };
    await begin("drag-0");
    await page.evaluate(() => { window.folderOption = document.querySelector("#overviewFolder option"); });
    const destination = await move("drag-9");
    await page.waitForFunction(() => state.reorder.ids[9] === "drag-0");
    assert.equal(await page.evaluate(() => window.folderOption === document.querySelector("#overviewFolder option")), true,
      "slot changes retain folder controls instead of rebuilding all folder options");
    assert.equal(await page.locator(".reorder-placeholder").count(), 1);
    const ghostBefore = await page.locator(".reorder-ghost").boundingBox();
    await page.mouse.move(destination.x + destination.width / 2 + 8, destination.y + 34);
    await page.waitForFunction((x) => Math.abs(document.querySelector(".reorder-ghost").getBoundingClientRect().x - x) < 1, ghostBefore.x + 8);
    await page.locator("#overviewGrid").evaluate((grid) => grid.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 99 })));
    assert.equal(await page.locator(".reorder-ghost").count(), 1, "unrelated pointer does not cancel drag");
    await page.locator("#overviewGrid").evaluate((grid) => grid.dispatchEvent(new PointerEvent("pointercancel", { pointerId: state.reorder.drag.pointerId })));
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => state.reorder.ids), records.map((record) => record.id));
    assert.equal(await page.locator(".reorder-ghost, .reorder-placeholder").count(), 0);
    await begin("drag-0"); await move("drag-2");
    await page.waitForFunction(() => state.reorder.ids[2] === "drag-0");
    await page.locator("#overviewGrid").evaluate((grid) => grid.releasePointerCapture(state.reorder.drag.pointerId));
    await page.waitForFunction(() => !state.reorder.drag); await page.mouse.up();
    assert.equal(await page.evaluate(() => state.reorder.ids[0]), "drag-0");
    await begin("drag-0"); await move("drag-9");
    await page.waitForFunction(() => state.reorder.ids[9] === "drag-0");
    await page.mouse.up();
    await page.waitForFunction(() => !state.reorder.settle);
    assert.equal(await page.locator(".reorder-ghost, .reorder-placeholder").count(), 0);
    assert.equal(await page.evaluate(() => state.reorder.ids[9]), "drag-0");
    await page.locator("#reorderCancel").click();
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.id)), records.map((record) => record.id));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#overviewFilterButton").click();
    await page.locator('[data-overview-filter="reviewed"]').check();
    await page.locator("#reorderImagesButton").click();
    await begin("drag-0"); await move("drag-6");
    await page.waitForFunction(() => overviewImages()[3].id === "drag-0");
    assert.equal(await page.evaluate(() => state.reorder.drag.animations.size), 0);
    assert.equal(await page.evaluate(() => state.reorder.ids.indexOf("drag-1") < state.reorder.ids.indexOf("drag-3")), true);
    await page.mouse.up();
    assert.equal(await page.locator(".reorder-ghost, .reorder-placeholder").count(), 0);
    await page.locator("#reorderCancel").click();
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.id)), records.map((record) => record.id));
    assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); await closeServer(fixture.server); }
});

test("numbered copy saving keeps the suffix editable and sends its value", async () => {
  const fixture = await startFixtureServer();
  fixture.setCatalog([{ id: "suffix", relativePath: "source.png", sourceKind: "filesystem", width: 1, height: 1, candidateCount: 0 }]);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => appStartup);
    await page.locator("#saveAllButton").click();
    await page.locator("#applyCopyMode").check();
    await page.locator("#applyNumbering").check();
    await page.locator("#applySuffix").fill("_custom");
    let payload; let held; let reached;
    const requested = new Promise((resolve) => { reached = resolve; });
    await page.route("**/api/save/prepare", (route) => {
      payload = route.request().postDataJSON();
      held = route; reached();
    });
    await page.locator("#applyStartButton").click();
    await requested;
    assert.equal(await page.locator("#applySuffix").isDisabled(), true);
    await held.fulfill({ status: 400, json: { error_code: "input_invalid" } });
    await page.locator("#errorDialog").waitFor({ state: "visible" });
    assert.equal(payload.suffix, "_custom");
    assert.equal(payload.numbering.digits, 2);
    assert.equal(payload.copyToDefault, true);
    assert.equal(await page.locator("#applySuffix").inputValue(), "_custom");
    assert.equal(await page.locator("#applySuffix").isEnabled(), true);
  } finally { await context.close(); await browser.close(); await closeServer(fixture.server); }
});

function reorderApplyUnlockScenario(outcome) {
  return async () => {
    const fixture = await startFixtureServer();
    const records = Array.from({ length: 104 }, (_, index) => ({ id: `lock-${index}`,
      relativePath: `lock-${index}.png`, sourceKind: "filesystem", width: 1, height: 1,
      candidateCount: 0, candidateRevision: 0, reviewed: false, hidden: false }));
    fixture.setCatalog(records);
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let held; let reached;
      const requested = new Promise((resolve) => { reached = resolve; });
      await page.route("**/api/catalog/reorder", (route) => { held = route; reached(); });
      await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => state.images.length === 104);
      await page.evaluate(() => appStartup);
      await page.evaluate(async () => {
        clearTimeout(state.jobPollTimer);
        await state.pollInFlight;
        clearTimeout(state.jobPollTimer);
      });
      const snapshot = await (await context.request.get(fixture.url + "/api/images")).json();
      await page.locator("#overviewButton").click();
      await page.locator("#reorderImagesButton").click();
      const from = await page.locator('.overview-item[data-id="lock-0"]').boundingBox();
      const to = await page.locator('.overview-item[data-id="lock-3"]').boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + 30);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 8 });
      await page.waitForFunction(() => state.reorder.ids[3] === "lock-0");
      await page.mouse.up();
      await page.waitForFunction(() => !state.reorder.drag && !state.reorder.settle);
      await page.locator("#reorderApply").click();
      await requested;
      // Drive the real idle job response while the reorder request is held.
      await page.evaluate(() => pollJob());
      const cards = page.locator("#overviewGrid .overview-item");
      assert.ok(await cards.count() > 0);
      assert.equal(await cards.evaluateAll((items) => items.every((item) => item.disabled && getComputedStyle(item).opacity === "0.45")), true);
      if (outcome === "success") {
        const byId = new Map(records.map((image) => [image.id, image]));
        snapshot.images = held.request().postDataJSON().imageIds.map((id) => byId.get(id));
        fixture.setCatalog(snapshot.images);
        await held.fulfill({ json: snapshot });
        await page.waitForFunction(() => state.reorder === null);
        assert.deepEqual(await page.evaluate(() => state.images.slice(0, 4).map((image) => image.id)), ["lock-1", "lock-2", "lock-3", "lock-0"]);
      } else {
        await held.fulfill({ status: outcome === "stale" ? 409 : 500, json: { error_code: outcome === "stale" ? "stale_catalog" : "internal_error" } });
        await page.locator("#errorDialog").waitFor({ state: "visible" });
        await page.waitForFunction(() => !state.reorder?.pending);
        assert.equal(await page.evaluate(() => Boolean(state.reorder)), outcome === "failure");
        await page.locator("#errorDialogClose").click();
      }
      assert.equal(await page.locator("#overviewGrid").evaluate((grid) => grid.scrollTop), 0);
      assert.equal(await cards.evaluateAll((items) => items.every((item) => !item.disabled && getComputedStyle(item).opacity === "1" && !item.hasAttribute("data-disabled-by-lock"))), true,
        "existing visible cards recover immediately without scrolling");
      if (outcome === "failure") await page.locator("#reorderCancel").click();
      await page.locator('.overview-item[data-id="lock-0"]').click();
      await page.waitForFunction(() => state.currentId === "lock-0" && state.currentImage && !state.pendingImageId);
      assert.deepEqual(errors, []);
    } finally {
      await context.close(); await browser.close();
      fixture.server.closeAllConnections(); await closeServer(fixture.server);
    }
  };
}

test("reorder apply success restores visible cards after an idle poll without scrolling", { timeout: 60000 }, reorderApplyUnlockScenario("success"));

test("reorder apply failure restores visible cards after an idle poll without scrolling", { timeout: 60000 }, reorderApplyUnlockScenario("failure"));

test("reorder apply stale restores visible cards after an idle poll without scrolling", { timeout: 60000 }, reorderApplyUnlockScenario("stale"));
