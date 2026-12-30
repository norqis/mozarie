"use strict";

const assert = require("node:assert/strict");
const { after, afterEach, before, beforeEach, test } = require("node:test");
const { chromium } = require("playwright");
const { closeServer, startFixtureServer } = require("./test_import_picker_e2e.cjs");
const defaults = require("../config/defaults.json");

let fixture; let browser; let context; let page; let originalSettings;
before(async () => {
  fixture = await startFixtureServer();
  browser = await chromium.launch({ headless: true });
});
beforeEach(async () => {
  fixture.resetScenario();
  if (originalSettings) fixture.setSettings(originalSettings);
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => state.settings && state.images.length === 2);
  originalSettings ||= await page.evaluate(() => state.settings);
  await page.locator('.gallery-item[data-id="sample"]').click();
  await page.waitForFunction(() => state.currentId === "sample" && state.currentImage && !currentImageActionPending());
  await page.locator("#editorCanvas").focus();
});
afterEach(async () => { await context.close(); });
after(async () => { await browser.close(); await closeServer(fixture.server); });

const mosaicTools = [
  ["mosaicBrush", "brush", "brushTool"], ["mosaicFill", "bucket", "bucketTool"], ["mosaicAreaBucket", "area_bucket", "mosaicAreaBucketTool"], ["mosaicEnclose", "area_enclose", "mosaicEncloseTool"],
  ["boundaryRectangle", "boundary", "rectangleTool"], ["boundaryPolygon", "polygon", "polygonTool"], ["boundaryBrush", "boundary_brush", "boundaryBrushTool"],
];
const exclusionTools = [
  ["exclusionBrush", "eraser", "eraserTool"], ["exclusionFill", "exclude_bucket", "excludeBucketTool"], ["exclusionAreaBucket", "exclude_area_bucket", "excludeAreaBucketTool"], ["exclusionEnclose", "exclude_area_enclose", "excludeEncloseTool"], ["exclusionEraser", "exclude_eraser", "excludeEraserTool"],
];
const keyFor = (action) => defaults.shortcuts.bindings[action].replace(/^Ctrl\+/, "Control+");
async function pressTool(action, tool, id) {
  await page.keyboard.press(keyFor(action));
  await page.waitForFunction((expected) => state.tool === expected, tool);
  assert.equal(await page.locator(`#${id}`).getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => document.activeElement.id), "editorCanvas", "tool shortcuts keep canvas focus, including fill popovers");
}
async function cycleTool(action, [, tool, id]) {
  await pressTool(action, tool, id);
  const boundary = ["boundary", "polygon", "boundary_brush"].includes(tool);
  const fill = tool === "bucket" || tool === "exclude_bucket";
  const menu = page.locator("#boundaryModeMenu");
  const tolerance = page.locator("#bucketToleranceControl");
  assert.equal(await menu.isVisible(), boundary, tool + " boundary menu");
  assert.equal(await tolerance.isVisible(), fill, tool + " color tolerance");
  if (!boundary && !fill) return;
  const anchor = page.locator(boundary ? "#boundaryTool" : "#" + id);
  assert.equal(await anchor.getAttribute("aria-expanded"), "true");
  const button = await anchor.boundingBox();
  const panel = await (boundary ? menu : tolerance).boundingBox();
  assert.ok(panel.y >= button.y + button.height && Math.abs(panel.x - button.x) < 2, tool + " opens below its own button");
  if (boundary) {
    assert.deepEqual(await menu.locator('button[aria-pressed="true"]:visible').evaluateAll(items => items.map(item => item.id)), [id]);
    const selected = await menu.locator("#" + id).evaluate(item => {
      const rect = item.getBoundingClientRect();
      const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const other = item.parentElement.querySelector('button[aria-pressed="false"]');
      return item.contains(center) && getComputedStyle(item).backgroundColor !== getComputedStyle(other).backgroundColor;
    });
    assert.ok(selected, tool + " is unobstructed and highlighted");
  } else {
    assert.ok(await page.locator("#bucketTolerance").isVisible());
  }
}
async function closeSettings() {
  await page.locator("#settingsCloseButton").click();
  await page.waitForFunction(() => !document.querySelector("#settingsDialog").open && document.activeElement.id === "settingsButton");
  await page.locator("#editorCanvas").focus();
}

test("toolbar shortcuts select every drawing mode and cycle each group in visible order", { timeout: 60000 }, async () => {
  for (const entry of [...mosaicTools, ...exclusionTools]) {
    if (defaults.shortcuts.bindings[entry[0]]) await pressTool(...entry);
    else { await page.locator(`#${entry[2]}`).click(); assert.equal(await page.evaluate(() => state.tool), entry[1]); }
  }
  for (const entry of [...mosaicTools, mosaicTools[0]]) {
    await cycleTool("cycleMosaicTool", entry);
  }
  for (const entry of [...exclusionTools, exclusionTools[0]]) {
    await cycleTool("cycleExclusionTool", entry);
  }
  // Both cross-group directions always start at the first brush.
  await pressTool("mosaicEnclose", "area_enclose", "mosaicEncloseTool");
  await cycleTool("cycleMosaicTool", mosaicTools[4]);
  await cycleTool("cycleExclusionTool", exclusionTools[0]);
  await pressTool("exclusionEraser", "exclude_eraser", "excludeEraserTool");
  await pressTool("cycleMosaicTool", "brush", "brushTool");
  await page.locator("#excludeEraserTool").click(); await page.keyboard.press("Q");
  assert.equal(await page.evaluate(() => state.tool), "brush", "Q follows a mouse-selected exclusion tool");
  await page.locator("#mosaicEncloseTool").click(); await page.keyboard.press("W");
  assert.equal(await page.evaluate(() => state.tool), "eraser", "W follows a mouse-selected mosaic tool");
  await page.locator("#editorCanvas").focus(); await page.keyboard.press("B");
  await page.keyboard.press("T");
  assert.equal(await page.locator("#boundaryModeMenu").isVisible(), true);
  await page.keyboard.press("T");
  assert.equal(await page.locator("#boundaryModeMenu").isHidden(), true);
  await page.keyboard.down("q");
  assert.equal(await page.evaluate(() => state.tool), "bucket");
  await page.keyboard.down("q");
  assert.equal(await page.evaluate(() => state.tool), "bucket", "held Q never advances twice");
  await page.keyboard.up("q");
  await page.keyboard.down("w");
  assert.equal(await page.evaluate(() => state.tool), "eraser");
  assert.equal(await page.locator("#bucketToleranceControl").isVisible(), false);
  await page.keyboard.down("w");
  assert.equal(await page.evaluate(() => state.tool), "eraser", "held W never advances twice");
  await page.keyboard.up("w");
});

test("toolbar view fit flip preview and history shortcuts perform their visible actions", { timeout: 60000 }, async () => {
  await page.keyboard.press("2");
  assert.equal(await page.locator("#compareViewButton").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("1");
  assert.equal(await page.locator("#singleViewButton").getAttribute("aria-pressed"), "true");
  const fitScale = await page.evaluate(() => state.view.scale);
  const canvas = await page.locator("#editorCanvas").boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((scale) => state.view.scale !== scale, fitScale);
  await page.keyboard.press("F");
  await page.waitForFunction((scale) => state.view.scale === scale, fitScale);
  await page.keyboard.press("M");
  assert.equal(await page.locator("#mosaicPreviewButton").getAttribute("aria-pressed"), "false");
  await page.keyboard.press("M");
  assert.equal(await page.locator("#mosaicPreviewButton").getAttribute("aria-pressed"), "true");
  for (const [key, axis, button] of [["H", "flipH", "flipHorizontalButton"], ["V", "flipV", "flipVerticalButton"]]) {
    await page.keyboard.press(key);
    await page.waitForFunction((axis) => currentRecord()[axis] && !state.transformPending, axis);
    assert.equal(await page.locator(`#${button}`).getAttribute("aria-pressed"), "true");
    const historyIndex = await page.evaluate(() => state.historyIndex);
    await page.keyboard.press("Control+Z");
    await page.waitForFunction(({ axis, historyIndex }) => !state.historyRestoreBusy && !currentRecord()[axis] && state.historyIndex === historyIndex - 1, { axis, historyIndex });
    await page.keyboard.press("Control+Shift+Z");
    await page.waitForFunction(({ axis, historyIndex }) => !state.historyRestoreBusy && currentRecord()[axis] && state.historyIndex === historyIndex, { axis, historyIndex });
  }
});

test("toolbar shortcuts obey per-action global focus modal busy and disabled controls", { timeout: 60000 }, async () => {
  const allNew = Object.keys(defaults.shortcuts.bindings).filter((action) => !["previous", "next", "previousVisible", "nextVisible", "first", "last", "reviewAndNext", "removeImage", "toggleOverview", "undo", "redo", "renameImage"].includes(action));
  const snapshot = () => page.evaluate(() => ({ tool: state.tool, display: state.displayMode, preview: state.mosaicPreviewEnabled, flipH: currentRecord().flipH, flipV: currentRecord().flipV, menuHidden: document.querySelector("#boundaryModeMenu").hidden, view: { ...state.view } }));
  const unchanged = await snapshot();
  for (const action of allNew) {
    await page.evaluate((action) => { state.settings.shortcuts.actions[action] = false; }, action);
    if (defaults.shortcuts.bindings[action]) await page.keyboard.press(keyFor(action));
    assert.deepEqual(await snapshot(), unchanged, `${action} disabled`);
    await page.evaluate((action) => { state.settings.shortcuts.actions[action] = true; }, action);
  }
  const before = await page.evaluate(() => ({ tool: state.tool, display: state.displayMode, preview: state.mosaicPreviewEnabled }));
  for (const status of ["global", "importing", "processing", "readonly", "disabled", "overview", "pending", "gesture"]) {
    await page.evaluate((status) => {
      if (status === "global") state.navigationShortcutsEnabled = false;
      if (status === "importing") state.importing = true;
      if (status === "processing") state.processing = { kind: "detect" };
      if (status === "readonly") { state.projectReadOnly = true; updateActionButtons(); }
      if (status === "disabled") document.querySelector("#bucketTool").disabled = true;
      if (status === "overview") setViewMode("overview");
      if (status === "pending") state.pendingImageId = "sample-two";
      if (status === "gesture") state.drawing = true;
    }, status);
    await page.keyboard.press(status === "disabled" ? "K" : "Q");
    assert.equal(await page.evaluate(() => state.tool), before.tool, status);
    await page.evaluate(() => {
      state.navigationShortcutsEnabled = true; state.importing = false; state.processing = false; state.projectReadOnly = false;
      state.pendingImageId = null; state.drawing = false;
      document.querySelector("#bucketTool").disabled = false; setViewMode("edit"); updateActionButtons(); focusCanvas();
    });
  }
  await page.locator("#brushSize").focus(); await page.keyboard.press("Q");
  assert.equal(await page.evaluate(() => state.tool), before.tool, "focused editor input owns its keys");
  await page.locator("#settingsButton").click();
  await page.locator("#settingsPort").focus(); await page.keyboard.press("Q");
  assert.equal(await page.evaluate(() => state.tool), before.tool, "modal input owns its keys");
  await closeSettings();
  await pressTool("cycleMosaicTool", "bucket", "bucketTool");
});

test("shortcut switches align after key inputs and preserve remapped disabled bindings after reload", { timeout: 60000 }, async () => {
  await page.locator("#settingsButton").click(); await page.locator("#settingsTabShortcuts").click();
  assert.equal(await page.locator("[data-shortcut-action]").count(), Object.keys(defaults.shortcuts.bindings).length);
  const layout = await page.locator("#shortcutBindings > .form-row").evaluateAll((rows) => rows.map((row) => {
    const input = row.querySelector("[data-shortcut-action]"); const toggle = row.querySelector(".shortcut-switch");
    return { right: input.getBoundingClientRect().right, switchLeft: toggle.getBoundingClientRect().left, switchRight: toggle.getBoundingClientRect().right, border: getComputedStyle(row).borderBottomWidth, background: getComputedStyle(row).backgroundColor, role: toggle.querySelector("input").getAttribute("role") };
  }));
  assert.ok(layout.every((row) => row.right < row.switchLeft && row.switchRight === layout[0].switchRight && row.border === "1px" && row.role === "switch"));
  assert.notEqual(layout[0].background, layout[1].background);
  const input = page.locator('[data-shortcut-action="cycleMosaicTool"]');
  await input.press("Shift+Q");
  await input.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.shortcutEnabled), "cycleMosaicTool");
  await page.keyboard.press("Space");
  assert.equal(await page.locator('[data-shortcut-enabled="cycleMosaicTool"]').isChecked(), false);
  assert.equal(await page.locator('[data-shortcut-enabled="cycleMosaicTool"]').locator("..").locator("[data-switch-state]").textContent(), "OFF");
  await page.locator("#settingsShortcutsEnabled").uncheck();
  assert.equal(await page.locator("#settingsShortcutsEnabled").locator("..").locator("[data-switch-state]").textContent(), "OFF");
  await page.locator("#settingsShortcutsEnabled").check();
  await page.locator("#settingsSaveButton").click();
  await page.waitForFunction(() => state.settings.shortcuts.bindings.cycleMosaicTool === "Shift+Q" && !state.settings.shortcuts.actions.cycleMosaicTool);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => state.settings && state.images.length === 2);
  await page.locator('.gallery-item[data-id="sample"]').click();
  await page.waitForFunction(() => state.currentId === "sample" && state.currentImage && !currentImageActionPending());
  await page.locator("#editorCanvas").focus(); await page.keyboard.press("Shift+Q");
  assert.equal(await page.evaluate(() => state.tool), "brush");
  await page.locator("#settingsButton").click(); await page.locator("#settingsTabShortcuts").click();
  assert.equal(await input.inputValue(), "Shift+Q");
  await page.locator('[data-shortcut-enabled="cycleMosaicTool"]').check();
  await page.locator("#settingsSaveButton").click();
  await page.waitForFunction(() => state.settings.shortcuts.actions.cycleMosaicTool);
  await closeSettings();
  await page.keyboard.press("Q"); assert.equal(await page.evaluate(() => state.tool), "brush");
  await page.keyboard.press("Shift+Q"); await page.waitForFunction(() => state.tool === "bucket");
});

test("Space and Shift+Space survive shortcut registration and reload without capturing text input", { timeout: 60000 }, async () => {
  const bindings = [["compareView", "Space"], ["mosaicPreview", "Shift+Space"]];
  const input = action => page.locator(`[data-shortcut-action="${action}"]`);
  await page.locator("#settingsButton").click();
  await page.locator("#settingsTabShortcuts").click();
  for (const [action, key] of bindings) {
    await input(action).press(key);
    assert.equal(await input(action).inputValue(), key);
  }
  await page.locator("#settingsSaveButton").click();
  await page.waitForFunction(() => state.settings.shortcuts.bindings.compareView === "Space"
    && state.settings.shortcuts.bindings.mosaicPreview === "Shift+Space");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(() => appStartup);
  await page.locator('.gallery-item[data-id="sample"]').click();
  await page.waitForFunction(() => state.currentId === "sample" && state.currentImage && !currentImageActionPending());
  await page.locator("#settingsButton").click();
  await page.locator("#settingsTabShortcuts").click();
  for (const [action, key] of bindings) assert.equal(await input(action).inputValue(), key);
  await closeSettings();

  const compare = page.locator("#compareViewButton");
  const preview = page.locator("#mosaicPreviewButton");
  await page.locator("#pickFolder").click();
  const path = page.locator("#folderPath");
  await path.fill("A");
  await path.press("Space");
  await path.press("Shift+Space");
  assert.equal(await path.inputValue(), "A  ");
  assert.equal(await compare.getAttribute("aria-pressed"), "false");
  assert.equal(await preview.getAttribute("aria-pressed"), "true");
  await path.press("Escape");
  await page.locator("#editorCanvas").focus();
  await page.keyboard.press("Space");
  assert.equal(await compare.getAttribute("aria-pressed"), "true");
  assert.equal(await preview.getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Shift+Space");
  assert.equal(await preview.getAttribute("aria-pressed"), "false");
});

test("saved global shortcut switch disables and restores real tool keys after reload", { timeout: 60000 }, async () => {
  await page.locator("#settingsButton").click();
  await page.locator("#settingsTabShortcuts").click();
  await page.locator("#settingsShortcutsEnabled").uncheck();
  await page.locator("#settingsSaveButton").click();
  await page.waitForFunction(() => state.settings.shortcuts.enabled === false && state.navigationShortcutsEnabled === false);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => state.settings && state.images.length === 2);
  await page.locator('.gallery-item[data-id="sample"]').click();
  await page.waitForFunction(() => state.currentId === "sample" && state.currentImage && !currentImageActionPending());
  await page.locator("#editorCanvas").focus();
  await page.keyboard.press("Q");
  assert.equal(await page.evaluate(() => state.tool), "brush", "saved global OFF blocks the bound Q action");

  await page.locator("#settingsButton").click();
  await page.locator("#settingsTabShortcuts").click();
  assert.equal(await page.locator("#settingsShortcutsEnabled").isChecked(), false, "global OFF survives reload");
  await page.locator("#settingsShortcutsEnabled").check();
  await page.locator("#settingsSaveButton").click();
  await page.waitForFunction(() => state.settings.shortcuts.enabled === true && state.navigationShortcutsEnabled === true);
  await closeSettings();
  await page.keyboard.press("Q");
  await page.waitForFunction(() => state.tool === "bucket");
});
