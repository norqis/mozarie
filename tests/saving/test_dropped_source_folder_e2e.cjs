"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");
const { startFixtureServer, closeServer } = require("../test_import_picker_e2e.cjs");

test("single saves reuse a verified folder after removal and prompt for a different folder", { timeout: 30000 }, async () => {
  const fixture = await startFixtureServer();
  let browser;
  try {
    const images = ["a", "b", "c"].map((id) => ({
      id, relativePath: id + ".png", sourceKind: "session", width: 1, height: 1, candidateRevision: 0, hasEffectiveMask: true,
    }));
    fixture.setCatalog(images);
    browser = await chromium.launch();
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => state.settings && state.images.length === 3);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const first = await root.getDirectoryHandle("first", { create: true });
      const second = await root.getDirectoryHandle("second", { create: true });
      const bytes = await (await fetch("/api/image/a")).blob();
      for (const image of state.images) {
        const folder = image.id === "c" ? second : first;
        const fileHandle = await folder.getFileHandle(image.relativePath, { create: true });
        const stream = await fileHandle.createWritable();
        await stream.write(bytes); await stream.close();
        const file = await fileHandle.getFile();
        state.sourceAccess.set(image.id, { fileHandle, sourceKind: "browser-files", name: file.name,
          size: file.size, lastModified: file.lastModified, relativePath: file.name });
      }
      await first.getFileHandle("c.png", { create: true });
      state.settings.confirmations.overwriteSource = false;
      window.picks = [];
      window.showDirectoryPicker = async ({ startIn }) => {
        window.picks.push([startIn?.name, navigator.userActivation.isActive]);
        return state.currentId === "c" ? second : first;
      };
    });
    for (const { id } of images) {
      await page.locator('.gallery-item[data-id="' + id + '"]').click();
      await page.waitForFunction((id) => state.currentId === id && state.currentImage && !state.pendingImageId, id);
      await page.locator("#saveButton").click();
      await page.locator("#singleSaveOverwriteMode").check();
      await page.locator("#singleSaveOutputFormat").selectOption("jpg");
      await page.locator("#singleSaveRemoveSaved").check();
      await page.locator("#singleSaveStartButton").click();
      await page.waitForFunction((id) => !state.saving && !state.saveStarting && !state.sourceAccess.has(id), id);
      await page.locator("#singleSaveCloseButton").click();
    }
    assert.deepEqual(await page.evaluate(() => window.picks), [["a.png", true], ["c.png", true]]);
    assert.deepEqual(await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const names = [];
      for (const dir of ["first", "second"]) {
        for await (const name of (await root.getDirectoryHandle(dir)).keys()) names.push(dir + "/" + name);
      }
      return names.sort();
    }), ["first/a.jpg", "first/b.jpg", "first/c.png", "second/c.jpg"]);
  } finally {
    await browser?.close();
    await closeServer(fixture.server);
  }
});
