const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { waitForAppStartup } = require("../helpers/app_startup.cjs");

async function verifyMixedOverwrite(page, orders, source, webview) {
  const bytes = [...fs.readFileSync(source)];
  const parent = path.dirname(source), folder = path.basename(parent), name = path.basename(source);
  // OPFS supplies writable handles in headless Chromium. The OS picker and
  // WebView2's File-to-parent lookup are supplied by the fixture.
  await page.evaluate(async ({ bytes, parent, folder, name, webview }) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    const handle = await dir.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    await stream.write(new Uint8Array(bytes)); await stream.close();
    const file = await handle.getFile();
    const dataTransfer = { types: ["Files"], files: [file],
      items: [{ kind: "file", getAsFile: () => file, getAsFileSystemHandle: async () => handle }] };
    if (webview) {
      window.__mozarieNativeDrop = true;
      window.chrome ??= {};
      window.chrome.webview = new EventTarget();
      window.chrome.webview.postMessageWithAdditionalObjects = ({ type, id }, [input]) => {
        // Only the original drop File carries a native path, not a later handle.getFile().
        if (type !== "mozarie-drop" || input !== file) throw new Error("unexpected native lookup");
        const reply = new MessageEvent("message", { data: { type, id, parent } });
        reply.additionalObjects = [dir];
        window.chrome.webview.dispatchEvent(reply);
      };
      return importDroppedFiles({ dataTransfer, isTrusted: true, preventDefault() {}, stopPropagation() {} });
    }
    window.showDirectoryPicker = async () => dir;
    const event = new DragEvent("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    document.querySelector("#gallery").dispatchEvent(event);
  }, { bytes, parent, folder, name, webview });
  await page.waitForFunction(() => !state.importing && state.images.length === 5);
  const droppedId = await page.evaluate(() => state.images.find((image) => image.sourceKind === "session").id);
  const contents = () => page.evaluate(async (folder) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const names = [];
    for await (const entry of dir.keys()) names.push(entry);
    return names.sort();
  }, folder);
  const observed = [];
  if (!webview) {
    await page.route("**/api/save/prepare", async (route) => {
      observed.push(await contents());
      if (observed.length !== 1) return route.continue();
      const request = route.request().postDataJSON();
      request.numbering.digits = 1; // Force a real validation error before retry.
      await route.continue({ postData: JSON.stringify(request) });
    });
  }
  await startDirectoryOverwrite(page);
  if (!webview) {
    await page.locator("#errorDialogClose").click();
    assert.deepEqual(await contents(), [name]);
    await page.locator("#applyStartButton").click();
  }
  await page.locator("#confirmAccept").click();
  await page.waitForFunction(() => !state.saveStarting && !state.applyRunning && !state.saving);
  assert.equal(await page.locator("#errorDialog").evaluate((dialog) => dialog.open), false,
    await page.locator("#errorDialogCause").textContent());
  const output = webview ? "05.png" : "01.png";
  assert.deepEqual(await contents(), [output]);
  assert.equal(orders.length, webview ? 1 : 2);
  for (const [index, { numbering }] of orders.entries()) {
    const group = numbering.directoryGroups[droppedId];
    if (webview) assert.equal(numbering.directoryParents?.[group], parent);
    else {
      const probe = numbering.directoryProbes[group];
      assert.equal(probe.name, folder);
      assert.deepEqual(observed[index], [".mozarie-" + probe.id, name]);
    }
  }
  assert.deepEqual(await page.evaluate(async ({ folder, output }) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const file = await (await dir.getFileHandle(output)).getFile();
    return [...new Uint8Array(await file.arrayBuffer())];
  }, { folder, output }), bytes);
}

async function startDirectoryOverwrite(page) {
  await page.locator("#saveAllButton").click();
  await page.locator("#applyOverwriteMode").check();
  await page.locator("#applyNumbering").check();
  await page.locator("#applyNumberingPerDirectory").check();
  await page.locator("#applyNumberingPlacement").selectOption("only");
  await page.locator("#applyStartButton").click();
}

async function verifyDirectoryOverwrite(page) {
  const sourceBytes = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const entries = [];
    const bytes = [];
    for (const [index, image] of state.images.entries()) {
      const parent = await root.getDirectoryHandle(index % 2 ? "right" : "left", { create: true });
      const parentHandle = await parent.getDirectoryHandle("album", { create: true });
      const fileHandle = await parentHandle.getFileHandle("source-" + index + ".png", { create: true });
      const data = await (await fetch("/api/image/" + image.id)).arrayBuffer();
      bytes.push([...new Uint8Array(data)]);
      const stream = await fileHandle.createWritable();
      await stream.write(data); await stream.close();
      entries.push({ parentHandle, fileHandle, file: await fileHandle.getFile(), relativePath: fileHandle.name });
    }
    await api("/api/catalog/remove", { method: "POST", body: JSON.stringify({ imageIds: state.images.map((image) => image.id) }) });
    await syncCatalogOnReturn();
    await importFiles(entries);
    const ids = new Map(state.images.map((image) => [image.relativePath, image.id]));
    const imageIds = [2, 3, 0, 1].map((index) => ids.get(entries[index].relativePath));
    await api("/api/catalog/reorder", { method: "POST", body: JSON.stringify({ imageIds }) });
    await syncCatalogOnReturn();
    return bytes;
  });
  await page.waitForFunction(() => !state.importing && state.images.length === 4);
  assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.relativePath)),
    ["source-2.png", "source-3.png", "source-0.png", "source-1.png"]);
  await startDirectoryOverwrite(page);
  await page.locator("#confirmAccept").click();
  await page.waitForFunction(() => !state.saveStarting && !state.applyRunning && !state.saving);
  assert.equal(await page.locator("#errorDialog").evaluate((dialog) => dialog.open), false,
    await page.locator("#errorDialogCause").textContent());
  const saved = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const outputs = {};
    for (const branch of ["left", "right"]) {
      const album = await (await root.getDirectoryHandle(branch)).getDirectoryHandle("album");
      for await (const [name, handle] of album.entries()) {
        outputs[branch + "/" + name] = [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
      }
    }
    return outputs;
  });
  assert.deepEqual(saved, {
    "left/01.png": sourceBytes[2], "right/01.png": sourceBytes[3],
    "left/02.png": sourceBytes[0], "right/02.png": sourceBytes[1],
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const errors = []; const preparedOrders = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/save/prepare") preparedOrders.push(request.postDataJSON());
    });
    await page.goto(process.argv[2], { waitUntil: "domcontentloaded" });
    await waitForAppStartup(page);
    await page.waitForFunction(() => state.settings && state.images.length === 4);
    if (process.argv[3] === "mixed-webview" || process.argv[3] === "mixed-browser") {
      await verifyMixedOverwrite(page, preparedOrders, process.argv[4], process.argv[3] === "mixed-webview");
      assert.deepEqual(errors, []);
      return;
    }
    if (process.argv[3] === "browser-directories") {
      await verifyDirectoryOverwrite(page);
      assert.deepEqual(errors, []);
      return;
    }
    const original = await page.evaluate(() => state.images.map((image) => ({ id: image.id, path: image.relativePath })));
    await page.locator("#overviewButton").click();
    await page.locator("#reorderImagesButton").click();
    await page.locator(".overview-item").first().click();
    await page.locator("#reorderLast").click();
    await page.locator("#reorderApply").click();
    await page.waitForFunction(() => !state.reorder);
    const expectedOrder = [...original.slice(1), original[0]];
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.id)), expectedOrder.map((image) => image.id));
    await page.locator("#closeOverviewButton").click();
    for (const placement of ["only", "prefix", "suffix"]) {
      await page.locator("#saveAllButton").click();
      await page.locator("#applyNumbering").check();
      await page.locator("#applySuffix").fill("_custom");
      await page.locator("#applyNumberingDigits").fill("2");
      await page.locator("#applyNumberingPlacement").selectOption(placement);
      await page.waitForFunction(() => !document.querySelector("#applyStartButton").disabled);
      await page.locator("#applyStartButton").click();
      await page.waitForFunction(() => !state.saveStarting && !state.applyRunning && !state.saving);
      assert.equal(await page.locator("#errorDialog").evaluate((dialog) => dialog.open), false,
        await page.locator("#errorDialogCause").textContent());
      await page.locator("#applyCloseButton").click();
    }
    await page.locator("#saveAllButton").click();
    await page.locator("label:has(#applyFilterReviewed)").click();
    await page.locator("#applyNumberingDigits").fill("3");
    await page.locator("#applyNumberingPlacement").selectOption("prefix");
    await page.locator("#applyStartButton").click();
    await page.waitForFunction(() => !state.saveStarting && !state.applyRunning && !state.saving);
    assert.equal(await page.locator("#errorDialog").evaluate((dialog) => dialog.open), false);
    await page.locator("#applyCloseButton").click();
    await page.locator("#saveAllButton").click();
    await page.locator("label:has(#applyFilterReviewed)").click();
    await page.locator("#applyNumberingDigits").fill("2");
    await page.locator("#applyNumberingPlacement").selectOption("only");
    await page.locator("#applyOverwriteMode").check();
    await page.locator("#applyStartButton").click();
    await page.locator("#confirmDialog").waitFor({ state: "visible" });
    await page.locator("#confirmAccept").click();
    await page.waitForFunction(() => !state.saveStarting && !state.applyRunning && !state.saving);
    assert.equal(await page.locator("#errorDialog").evaluate((dialog) => dialog.open), false,
      await page.locator("#errorDialogCause").textContent());
    assert.deepEqual(await page.evaluate(() => state.images.map((image) => image.relativePath)), ["01.png", "02.png", "03.png", "04.png"]);
    assert.equal(preparedOrders.length, 5);
    const reviewedIds = [original[1].id, original[3].id];
    for (const [index, request] of preparedOrders.entries()) {
      assert.deepEqual(request.imageIds, index === 3 ? reviewedIds : expectedOrder.map((image) => image.id));
      assert.equal(request.suffix, "_custom");
      assert.equal(request.numbering.digits, index === 3 ? 3 : 2);
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ order: expectedOrder.map((image) => image.path), saves: preparedOrders.length }));
  } finally { await context.close(); await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
