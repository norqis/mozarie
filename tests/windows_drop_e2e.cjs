"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright");
const [origin, port, source] = process.argv.slice(2);
const name = path.basename(source);
const before = fs.readFileSync(source);

async function main() {
  const endpoint = "http://127.0.0.1:" + port;
  for (let i = 0; i < 150; i++) {
    const targets = await fetch(endpoint + "/json/list").then(r => r.json()).catch(() => []);
    if (targets.some(t => t.url.startsWith(origin + "/"))) break;
    await delay(100);
  }
  const browser = await chromium.connectOverCDP(endpoint);
  try {
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent("page", { timeout: 15000 });
    page.setDefaultTimeout(15000);
    await page.waitForURL(origin + "/**");
    await page.waitForFunction(() => state.settings && state.images.length && !state.projectOperationPending);
    let pickerRequests = 0;
    await page.route("**/api/output-directory/pick", route => {
      pickerRequests++;
      return route.abort();
    });
    await page.evaluate(() => {
      window.pickerCalls = 0;
      window.showDirectoryPicker = async () => { window.pickerCalls++; throw new Error("unexpected picker"); };
      window.addEventListener("drop", e => {
        window.originalHandle = e.dataTransfer.items[0].getAsFileSystemHandle();
      }, { capture: true, once: true });
    });
    const cdp = await context.newCDPSession(page);
    const box = await page.locator("#gallery").boundingBox();
    for (const type of ["dragEnter", "dragOver", "drop"]) {
      await cdp.send("Input.dispatchDragEvent", { type, x: box.x + box.width / 2, y: box.y + box.height / 2,
        data: { items: [], files: [source], dragOperationsMask: 1 } });
    }
    await cdp.detach();
    await page.waitForFunction(name => !state.importing && state.images.some(i => i.relativePath === name), name);
    await page.locator(".gallery-item[data-id]").filter({ hasText: name }).click();
    await page.waitForFunction(name => state.currentImage && state.currentId === state.images.find(i => i.relativePath === name)?.id, name);
    const same = await page.evaluate(async name => {
      const { parentHandle, fileHandle } = state.sourceAccess.get(state.currentId);
      if (!parentHandle) return false;
      const entry = await parentHandle.getFileHandle(name);
      return await entry.isSameEntry(await window.originalHandle) && await entry.isSameEntry(fileHandle);
    }, name);
    assert.equal(same, true, "the captured directory must resolve the first dropped handle");
    await page.locator("#flipHorizontalButton").click();
    await page.waitForFunction(() => state.images.find(i => i.id === state.currentId)?.flipH && !state.transformPending);
    await page.locator("#saveButton").click();
    await page.locator("#singleSaveOverwriteMode").check();
    await page.locator("#singleSaveOutputFormat").selectOption("png");
    async function save() {
      await page.locator("#singleSaveStartButton").click();
      if (await page.locator("#confirmDialog").evaluate(d => d.open)) await page.locator("#confirmAccept").click();
      await page.waitForFunction(() => !state.saving && !state.saveStarting && !document.querySelector("#confirmDialog").open);
      assert.equal(pickerRequests, 0);
      assert.equal(await page.evaluate(() => window.pickerCalls), 0);
    }
    const output = source.replace(/\.jpg$/, ".png");
    fs.writeFileSync(output, "existing target", { flag: "wx" });
    await save();
    await page.locator("#errorDialogClose").waitFor();
    assert.ok((await page.locator("#errorDialogCause").innerText()).includes(path.basename(output)));
    await page.locator("#errorDialogClose").click();
    assert.deepEqual(fs.readFileSync(source), before);
    assert.equal(fs.readFileSync(output, "utf8"), "existing target");
    console.log("conflict preserved both files");
    fs.unlinkSync(output);

    let beforeCommit;
    await page.route("**/api/save/commit", route => {
      beforeCommit = { source: fs.readFileSync(source), target: fs.readFileSync(output) };
      return route.continue();
    });
    await save();
    assert.deepEqual(beforeCommit.source, before);
    assert.deepEqual(beforeCommit.target, fs.readFileSync(output));
    assert.equal(await page.locator("#errorDialog").evaluate(d => d.open), false);
    console.log(await browser.version(), "first drop, same entry, no pickers");
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
