const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");
const { closeServer, startFixtureServer } = require("./test_import_picker_e2e.cjs");

async function measureBlink(page, geometry) {
  const viewport = await page.evaluate(() => {
    state.candidateImages = new Map();
    state.candidates = Array.from({ length: 8 }, (_, i) => {
      const id = "mask-" + i;
      const mask = document.createElement("canvas"); mask.width = 3840; mask.height = 2160;
      mask.getContext("2d").fillRect(240 + 420 * i, 500, 280, 360);
      state.candidateImages.set(id, mask);
      return { id, role: i < 4 ? "apply" : "exclude", enabled: true, forced: true, expandPx: 0 };
    });
    resetHistoryToCurrentManualMask(); markMaskDirty(); flushMaskComposition(); renderCandidates(); requestMosaicPreview();
    const overlay = drawCandidateBlinkOverlay;
    const tint = paintTintedLayer;
    const clear = layerCtx.clearRect.bind(layerCtx);
    let frame;
    paintTintedLayer = (...args) => { if (frame) frame.tints++; return tint(...args); };
    layerCtx.clearRect = (x, y, w, h) => {
      if (frame) frame.area += w * h;
      return clear(x, y, w, h);
    };
    drawCandidateBlinkOverlay = (...args) => {
      if (!state.activeStroke) return overlay(...args);
      frame = { at: performance.now(), visible: state.blinkPhase, tints: 0, area: 0 };
      overlay(...args);
      window.blinkFrames.push(frame);
      frame = null;
    };
    return layerCanvas.width * layerCanvas.height;
  });
  await page.waitForFunction(() => !state.mosaicWorkerBusy && !state.mosaicPreviewRequested);
  await page.locator("#brushTool").click();
  for (const blink of [false, true]) {
    if (blink) {
      for (const role of ["apply", "exclude"]) await page.locator('[data-candidate-effective-toggle="' + role + '"]').click();
      assert.equal(await page.evaluate(() => state.candidates.filter(({ id }) => candidateDisplayMode(id) === "effective").length), 8);
      await page.waitForFunction(() => !state.blinkPhase);
      await page.waitForFunction(() => state.blinkPhase);
    }
    await page.evaluate(() => { window.blinkFrames = []; });
    await page.mouse.move(geometry.x, geometry.y); await page.mouse.down();
    await page.mouse.move(geometry.endX, geometry.endY, { steps: 48 });
    const frames = await page.evaluate(() => window.blinkFrames);
    if (blink) {
      // Read pixels after sampling so GPU readback does not affect frame timing.
      const samples = await page.waitForFunction(() => {
        if (!state.blinkPhase) return false;
        flushRender();
        const pixel = (x, y) => ctx.getImageData(state.view.x + x * state.view.scale, state.view.y + y * state.view.scale, 1, 1).data;
        const apply = pixel(360, 640); const exclude = pixel(2460, 640); const brush = pixel(2040, 1080);
        return { apply: apply[0] > apply[2], exclude: exclude[2] > exclude[0], brush: brush[0] > brush[2] };
      });
      assert.deepEqual(await samples.jsonValue(), { apply: true, exclude: true, brush: true });
      await samples.dispose();
    }
    await page.mouse.up();
    const visible = frames.filter((f) => f.visible === blink);
    assert.ok(visible.length >= 2);
    const gaps = frames.slice(1).map((f, i) => f.at - frames[i].at).sort((a, b) => a - b);
    const tints = visible.reduce((sum, f) => sum + f.tints, 0);
    const passes = visible.reduce((sum, f) => sum + f.area, 0) / viewport;
    const p95 = gaps[Math.ceil(gaps.length * .95) - 1];
    const peak = Math.max(...visible.slice(1).map((f) => f.area / viewport));
    console.log(`4K blink=${blink} frames=${frames.length} measured=${visible.length} tints=${tints} passes=${passes.toFixed(3)} viewport=${viewport} peak=${peak.toFixed(3)} p95=${p95.toFixed(1)}ms`);
    assert.ok(peak < 1, "after the initial overlay, a short brush movement repaints less than one viewport across all candidates");
    await page.waitForFunction(() => !state.activeStroke && !state.mosaicWorkerBusy && !state.mosaicPending);
    await page.locator("#undoButton").click();
    await page.waitForFunction(() => !state.historyRestoreBusy && !state.manualMaskPresent);
  }
}

test("4K drag renders a preview before pointerup with one bounded worker", { timeout: 60000 }, async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch();
  let context; let page;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await context.newPage();
    page.setDefaultTimeout(25000);
    await page.addInitScript(() => {
      window.showOpenFilePicker = async () => [];
      window.showDirectoryPicker = async () => ({ async *values() {} });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.locator('.gallery-item[data-id="sample"]').click();
    await page.waitForFunction(() => state.currentId === "sample" && state.currentImage);
    const geometry = await page.evaluate(async () => {
      releaseMosaicPreview();
      const NativeWorker = window.Worker;
      window.__mosaicWorkerMetrics = { active: 0, maxActive: 0 };
      window.Worker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          const metrics = window.__mosaicWorkerMetrics;
          metrics.active += 1; metrics.maxActive = Math.max(metrics.maxActive, metrics.active);
        }
        terminate() {
          const metrics = window.__mosaicWorkerMetrics;
          metrics.active = Math.max(0, metrics.active - 1);
          return super.terminate();
        }
        postMessage(payload, transfer) {
          if (payload.type === "render" && window.__dragRoiMetrics?.watchFinal) window.__dragRoiMetrics.finalFullPreview += 1;
          return super.postMessage(payload, transfer);
        }
      };
      window.__dragRoiMetrics = { paint: [], patchStarts: [], patchLatency: [], fullCompose: 0, finalFullCompose: 0, finalFullPreview: 0, fullMaskBitmap: 0, patchMaskBitmap: 0, fullMaskRead: 0, finalFullMaskRead: 0, finalFullManualRead: 0, toBlob: 0, watchFinal: false };
      const nativePaint = paintPendingManualStroke;
      paintPendingManualStroke = () => {
        const started = performance.now(); const result = nativePaint();
        window.__dragRoiMetrics.paint.push(performance.now() - started);
        return result;
      };
      const nativeCompose = composeCurrentMask;
      composeCurrentMask = (roi) => {
        if (state.activeStroke && !roi) window.__dragRoiMetrics.fullCompose += 1;
        if (window.__dragRoiMetrics.watchFinal && !roi) window.__dragRoiMetrics.finalFullCompose += 1;
        return nativeCompose(roi);
      };
      const nativeCreateImageBitmap = window.createImageBitmap;
      window.createImageBitmap = (...args) => {
        if (args[0] === combinedCanvas) {
          if (args.length === 1) window.__dragRoiMetrics.fullMaskBitmap += 1;
          else { window.__dragRoiMetrics.patchMaskBitmap += 1; window.__dragRoiMetrics.patchStarts.push(performance.now()); }
        }
        return nativeCreateImageBitmap(...args);
      };
      const nativeMosaicDrawImage = mosaicCtx.drawImage.bind(mosaicCtx);
      mosaicCtx.drawImage = (image, ...args) => {
        const result = nativeMosaicDrawImage(image, ...args);
        if (state.activeStroke && image?.width < originalCanvas.width) {
          const started = window.__dragRoiMetrics.patchStarts.shift();
          if (started !== undefined) window.__dragRoiMetrics.patchLatency.push(performance.now() - started);
        }
        return result;
      };
      const nativeMaskRead = combinedCtx.getImageData.bind(combinedCtx);
      combinedCtx.getImageData = (...args) => {
        if (state.activeStroke && args[2] === combinedCanvas.width && args[3] === combinedCanvas.height) window.__dragRoiMetrics.fullMaskRead += 1;
        if (window.__dragRoiMetrics.watchFinal && args[2] === combinedCanvas.width && args[3] === combinedCanvas.height) window.__dragRoiMetrics.finalFullMaskRead += 1;
        return nativeMaskRead(...args);
      };
      const nativeManualRead = addCtx.getImageData.bind(addCtx);
      addCtx.getImageData = (...args) => {
        if (window.__dragRoiMetrics.watchFinal && args[2] === addCanvas.width && args[3] === addCanvas.height) window.__dragRoiMetrics.finalFullManualRead += 1;
        return nativeManualRead(...args);
      };
      const nativeToBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function(...args) {
        if (state.activeStroke) window.__dragRoiMetrics.toBlob += 1;
        return nativeToBlob.apply(this, args);
      };
      const source = document.createElement("canvas"); source.width = 3840; source.height = 2160;
      const sourceContext = source.getContext("2d");
      sourceContext.fillStyle = "#fff"; sourceContext.fillRect(0, 0, source.width, source.height);
      sourceContext.fillStyle = "#000";
      for (let x = 0; x < source.width; x += 4) sourceContext.fillRect(x, 0, 2, source.height);
      state.currentImage = await createImageBitmap(source);
      const record = currentRecord(); record.width = source.width; record.height = source.height;
      canvasSizeForImage(record); prepareOriginalImage(); resetCurrentDraft();
      // Share one full-size mask across eight enabled exclusions. This keeps
      // memory bounded while retaining the actual 4K drawImage source size.
      const exclusion = document.createElement("canvas"); exclusion.width = source.width; exclusion.height = source.height;
      exclusion.getContext("2d").fillRect(0, 0, 32, 32);
      state.candidates = Array.from({ length: 8 }, (_, index) => ({ id: `exclude-${index}`, role: "exclude", enabled: true, forced: true }));
      state.candidateImages = new Map(state.candidates.map((candidate) => [candidate.id, exclusion])); state.removedCandidateIds = new Set();
      state.maskStatus.set("sample", false);
      state.mosaicPreviewEnabled = true; fitImage(); requestMosaicPreview();
      const rect = canvas.getBoundingClientRect(); const logical = { x: 1840, y: 1080 };
      return {
        x: rect.left + state.view.x + logical.x * state.view.scale,
        y: rect.top + state.view.y + logical.y * state.view.scale,
        endX: rect.left + state.view.x + (logical.x + 300) * state.view.scale,
        endY: rect.top + state.view.y + logical.y * state.view.scale,
        logical,
      };
    });
    await page.waitForFunction(() => !state.mosaicWorkerBusy && state.mosaicSourceId && !state.mosaicPreviewRequested);
    await page.evaluate(() => { window.__dragRoiMetrics = { paint: [], patchStarts: [], patchLatency: [], fullCompose: 0, finalFullCompose: 0, finalFullPreview: 0, fullMaskBitmap: 0, patchMaskBitmap: 0, fullMaskRead: 0, finalFullMaskRead: 0, finalFullManualRead: 0, toBlob: 0, watchFinal: false }; });
    await page.locator("#brushTool").click();
    await page.mouse.move(geometry.x, geometry.y);
    await page.mouse.down();
    await page.mouse.move(geometry.endX, geometry.endY, { steps: 48 });
    await page.waitForFunction(({ logical }) => state.activeStroke?.points.length >= 2
      && combinedCtx.getImageData(logical.x, logical.y, 1, 1).data[3] > 0
      && [...mosaicCtx.getImageData(logical.x, logical.y, 1, 1).data].some((value, index) => value !== originalCtx.getImageData(logical.x, logical.y, 1, 1).data[index]), geometry);
    const dragMetrics = await page.evaluate(() => {
      const percentile = (samples) => {
        const sorted = samples.slice().sort((left, right) => left - right);
        return sorted[Math.max(0, Math.ceil(sorted.length * .95) - 1)] || 0;
      };
      return { ...window.__dragRoiMetrics, p95: percentile(window.__dragRoiMetrics.paint), patchP95: percentile(window.__dragRoiMetrics.patchLatency), samples: window.__dragRoiMetrics.paint.length, patchSamples: window.__dragRoiMetrics.patchLatency.length };
    });
    assert.ok(dragMetrics.samples >= 2, "the 4K gesture paints multiple coalesced frames");
    assert.ok(dragMetrics.p95 < 33.4, `4K ROI paint p95 stays under one 30fps frame (${dragMetrics.p95.toFixed(1)}ms)`);
    assert.equal(dragMetrics.fullCompose, 0, "dragging never performs a full mask composition");
    assert.equal(dragMetrics.fullMaskBitmap, 0, "dragging never captures a full-size mask bitmap");
    assert.ok(dragMetrics.patchMaskBitmap > 0, "dragging sends one or more cropped mask patches");
    assert.ok(dragMetrics.patchSamples >= 1, "a cropped preview patch reaches the mosaic canvas before pointerup");
    assert.ok(dragMetrics.patchP95 < 33.4, `4K preview patch p95 stays under one 30fps frame (${dragMetrics.patchP95.toFixed(1)}ms)`);
    assert.equal(dragMetrics.fullMaskRead, 0, "dragging never reads the complete combined mask");
    assert.equal(dragMetrics.toBlob, 0, "dragging never serializes a canvas");
    assert.equal(await page.evaluate(() => state.candidates.filter((candidate) => candidate.role === "exclude" && candidate.enabled).length), 8, "the drag stays within the 8-exclusion workload");
    const pointerUpAt = await page.evaluate(() => { window.__dragRoiMetrics.watchFinal = true; return performance.now(); });
    await page.mouse.up();
    await page.waitForFunction(() => !state.activeStroke && !state.mosaicWorkerBusy && !state.mosaicPending && !state.mosaicPreviewRequested);
    const metrics = await page.evaluate((started) => ({
      completionMs: performance.now() - started,
      workerMax: window.__mosaicWorkerMetrics.maxActive,
      active: window.__mosaicWorkerMetrics.active,
      pending: state.mosaicPending,
      busy: state.mosaicWorkerBusy,
      finalFullCompose: window.__dragRoiMetrics.finalFullCompose,
      finalFullPreview: window.__dragRoiMetrics.finalFullPreview,
      finalFullMaskRead: window.__dragRoiMetrics.finalFullMaskRead,
      finalFullManualRead: window.__dragRoiMetrics.finalFullManualRead,
    }), pointerUpAt);
    assert.ok(metrics.completionMs < 1500, `4K preview settles after pointerup within the explicit limit (${metrics.completionMs.toFixed(1)}ms)`);
    assert.equal(metrics.finalFullCompose, 0, "pointerup keeps the final composition inside the dirty ROI");
    assert.equal(metrics.finalFullPreview, 0, "pointerup keeps the final preview inside the dirty ROI");
    assert.ok(metrics.finalFullMaskRead <= 1, "brush completion leaves at most the one persistence snapshot as a full 4K mask read");
    assert.equal(metrics.finalFullManualRead, 0, "additive brush completion avoids a full 4K manual-layer read");
    assert.equal(metrics.workerMax, 1, "4K preview creates at most one mosaic worker");
    assert.equal(metrics.active, 1, "the reusable worker remains singular after the settled frame");
    assert.equal(metrics.pending, false, "4K preview has no retained pending frame after settling");
    assert.equal(metrics.busy, false, "4K preview does not keep CPU work running after settling");
    assert.equal(await page.evaluate(() => state.maskStatus.get("sample")), true, "the completed brush publishes its effective-mask status");
    await page.locator("#undoButton").click();
    await page.waitForFunction(() => !state.activeStroke && !state.manualMaskPresent && state.maskStatus.get("sample") === false);
    assert.equal(await page.evaluate(({ logical }) => combinedCtx.getImageData(logical.x, logical.y, 1, 1).data[3], geometry), 0,
      "undoing the last manual stroke still clears the effective mask and its status");
    await measureBlink(page, geometry);
    console.log(`4K focused preview: paintP95=${dragMetrics.p95.toFixed(1)}ms patchP95=${dragMetrics.patchP95.toFixed(1)}ms complete=${metrics.completionMs.toFixed(1)}ms workers=${metrics.workerMax}`);
  } finally {
    await context?.close();
    await browser.close();
    fixture.server.closeAllConnections();
    await closeServer(fixture.server);
  }
});

test("public preview re-enable restores its canvas and pointer cancellation restores a curved durable stroke", { timeout: 60000 }, async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch();
  let context; let page;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await context.newPage();
    page.setDefaultTimeout(25000);
    await page.addInitScript(() => {
      window.showOpenFilePicker = async () => [];
      window.showDirectoryPicker = async () => ({ async *values() {} });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.locator('.gallery-item[data-id="sample"]').click();
    await page.waitForFunction(() => state.currentId === "sample" && state.currentImage);
    const geometry = await page.evaluate(async () => {
      const source = document.createElement("canvas"); source.width = source.height = 64;
      const sourceContext = source.getContext("2d");
      for (let x = 0; x < source.width; x += 1) {
        sourceContext.fillStyle = x % 2 ? "#fff" : "#000";
        sourceContext.fillRect(x, 0, 1, source.height);
      }
      state.currentImage = await createImageBitmap(source);
      const record = currentRecord(); record.width = source.width; record.height = source.height;
      canvasSizeForImage(record); prepareOriginalImage(); resetCurrentDraft();
      addCtx.clearRect(0, 0, source.width, source.height); exclusionCtx.clearRect(0, 0, source.width, source.height); exclusionEraseCtx.clearRect(0, 0, source.width, source.height);
      addCtx.fillRect(8, 8, 8, 8);
      state.manualEnabled = true; state.manualExclusionEnabled = false; state.manualExclusionEraseEnabled = false;
      state.historyDurable = true; state.project = { id: "preview-cancel-fixture" };
      state.draftDirty = false; state.draftLayerDirty = new Set(); state.draftDirtyRois = new Map(); markMaskDirty();
      document.querySelector("#divisor").value = "16";
      state.mosaicPreviewEnabled = true;
      const previewButton = document.querySelector("#mosaicPreviewButton"); previewButton.classList.add("active"); previewButton.setAttribute("aria-pressed", "true");
      fitImage(); requestMosaicPreview();
      const rect = canvas.getBoundingClientRect();
      const point = (x, y) => ({ x: rect.left + state.view.x + x * state.view.scale, y: rect.top + state.view.y + y * state.view.scale });
      return { start: point(40, 40), corner: point(52, 40), end: point(40, 52) };
    });
    await page.waitForFunction(() => !state.mosaicWorkerBusy && state.mosaicSourceId && mosaicCanvas.width === 64 && mosaicCanvas.height === 64);
    assert.deepEqual(await page.evaluate(() => [...mosaicCtx.getImageData(10, 10, 1, 1).data]), [128, 128, 128, 255], "the live worker produces the masked mosaic pixel before toggling");

    await page.evaluate(() => releaseMosaicPreview());
    assert.deepEqual(await page.evaluate(() => [mosaicCanvas.width, mosaicCanvas.height]), [1, 1], "turning the preview off releases its full-size backing canvas");
    await page.locator("#mosaicPreviewButton").click();
    assert.equal(await page.evaluate(() => state.mosaicPreviewEnabled), false, "the public button turns the released preview off");
    await page.locator("#mosaicPreviewButton").click();
    await page.waitForFunction(() => state.mosaicPreviewEnabled && !state.mosaicWorkerBusy && mosaicCanvas.width === 64 && mosaicCanvas.height === 64);
    assert.deepEqual(await page.evaluate(() => [...mosaicCtx.getImageData(10, 10, 1, 1).data]), [128, 128, 128, 255], "the public re-enable repaints the full-size masked pixel rather than a clipped 1x1 canvas");

    await page.evaluate(() => {
      state.manualEnabled = false; state.manualExclusionEnabled = false; state.manualExclusionEraseEnabled = false;
      state.draftDirty = false; state.draftLayerDirty = new Set(); state.draftDirtyRois = new Map();
    });
    await page.locator("#brushTool").click();
    await page.evaluate(() => { document.querySelector("#brushSize").value = "4"; });
    await page.mouse.move(geometry.start.x, geometry.start.y); await page.mouse.down();
    await page.mouse.move(geometry.corner.x, geometry.corner.y, { steps: 8 });
    await page.mouse.move(geometry.end.x, geometry.end.y, { steps: 8 });
    await page.mouse.move(geometry.start.x, geometry.start.y, { steps: 8 });
    await page.waitForFunction(() => state.activeStroke?.points.length > 3 && addCtx.getImageData(40, 40, 1, 1).data[3] === 255);
    await page.evaluate(({ x, y }) => canvas.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 0 })), geometry.start);
    await page.waitForFunction(() => !state.activeStroke && !state.mosaicWorkerBusy && !state.mosaicPending);
    assert.deepEqual(await page.evaluate(() => ({
      prior: addCtx.getImageData(10, 10, 1, 1).data[3],
      cancelledStart: addCtx.getImageData(40, 40, 1, 1).data[3],
      cancelledCurve: addCtx.getImageData(52, 40, 1, 1).data[3],
      enabled: state.manualEnabled,
      draftDirty: state.draftDirty,
    })), { prior: 255, cancelledStart: 0, cancelledCurve: 0, enabled: false, draftDirty: false }, "a public pointer cancellation restores existing pixels and all durable-stroke state after a curved retraced gesture");
  } finally {
    await context?.close();
    await browser.close();
    fixture.server.closeAllConnections();
    await closeServer(fixture.server);
  }
});

test("4K durable brush keeps candidate masks, reads its dirty area, and cancels with bounded rollback tiles", { timeout: 60000 }, async () => {
  const fixture = await startFixtureServer();
  const browser = await chromium.launch();
  let context;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    await page.addInitScript(() => {
      window.showOpenFilePicker = async () => [];
      window.showDirectoryPicker = async () => ({ async *values() {} });
    });
    await page.goto(fixture.url, { waitUntil: "domcontentloaded" });
    await page.locator('.gallery-item[data-id="sample"]').click();
    await page.waitForFunction(() => state.currentId === "sample" && state.currentImage);
    const points = await page.evaluate(async () => {
      state.mosaicPreviewEnabled = false;
      releaseMosaicPreview();
      const image = document.createElement("canvas"); image.width = 3840; image.height = 2160;
      image.getContext("2d").fillRect(0, 0, image.width, image.height);
      state.currentImage = await createImageBitmap(image);
      const record = currentRecord(); record.width = image.width; record.height = image.height;
      canvasSizeForImage(record); prepareOriginalImage(); resetCurrentDraft();
      const candidateMask = (left, top) => {
        const mask = document.createElement("canvas"); mask.width = image.width; mask.height = image.height;
        mask.getContext("2d").fillRect(left, top, 20, 20);
        return mask;
      };
      state.candidates = [
        { id: "apply", role: "apply", enabled: true, forced: true },
        { id: "ordinary-exclusion", role: "exclude", enabled: true, forced: false },
        { id: "forced-exclusion", role: "exclude", enabled: true, forced: true },
      ];
      state.candidateImages = new Map([
        ["apply", candidateMask(100, 100)],
        ["ordinary-exclusion", candidateMask(100, 100)],
        ["forced-exclusion", candidateMask(600, 600)],
      ]);
      state.removedCandidateIds = new Set();
      state.manualExclusionForced = true;
      state.historyDurable = true; state.project = { id: "durable-4k-brush-fixture" };
      state.maskStatus.set("sample", false);
      markMaskDirty(); composeCurrentMask(); fitImage();
      const rect = canvas.getBoundingClientRect();
      const screen = (x, y) => ({ x: rect.left + state.view.x + x * state.view.scale, y: rect.top + state.view.y + y * state.view.scale });
      return { start: screen(950, 850), end: screen(990, 850), startPixel: { x: 950, y: 850 }, endPixel: { x: 990, y: 850 } };
    });
    await page.locator("#brushTool").click();
    await page.mouse.move(points.start.x, points.start.y);
    await page.mouse.down();
    await page.mouse.move(points.end.x, points.end.y, { steps: 8 });
    await page.waitForFunction(({ x, y }) => state.activeStroke?.points.length > 1 && addCtx.getImageData(x, y, 1, 1).data[3] > 0, points.startPixel);
    const during = await page.evaluate(() => {
      const stroke = state.activeStroke;
      return {
        tileCount: [...stroke.rollback.values()].reduce((total, tiles) => total + tiles.size, 0),
        changed: combinedCtx.getImageData(950, 850, 1, 1).data[3],
        coveredCandidate: combinedCtx.getImageData(110, 110, 1, 1).data[3],
        untouched: combinedCtx.getImageData(2500, 1500, 1, 1).data[3],
      };
    });
    assert.equal(during.changed, 255, "the live brush pixel reaches the composed 4K mask");
    assert.equal(during.coveredCandidate, 0, "the nonforced exclusion still removes its apply candidate");
    assert.equal(during.untouched, 0, "outside the stroke and candidate area stays clear");
    assert.ok(during.tileCount > 0 && during.tileCount <= 4, `short durable stroke stores only nearby rollback tiles (${during.tileCount})`);
    await page.evaluate(({ x, y }) => canvas.dispatchEvent(new PointerEvent("pointercancel", {
      pointerId: 1, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 0,
    })), points.end);
    await page.waitForFunction(() => !state.activeStroke);
    assert.deepEqual(await page.evaluate(() => ({
      stroke: addCtx.getImageData(950, 850, 1, 1).data[3],
      mask: combinedCtx.getImageData(950, 850, 1, 1).data[3],
      candidate: combinedCtx.getImageData(110, 110, 1, 1).data[3],
      manualPresent: state.manualMaskPresent,
      status: state.maskStatus.get("sample"),
    })), { stroke: 0, mask: 0, candidate: 0, manualPresent: false, status: false }, "cancellation restores pixels, candidate result, and durable editor state");
  } finally {
    await context?.close();
    await browser.close();
    fixture.server.closeAllConnections();
    await closeServer(fixture.server);
  }
});
