"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function interaction() {
  const context = vm.createContext({
    window: new EventTarget(),
    state: { importSession: { paused: false, cancelled: false } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/js/interaction.js"), "utf8"), context);
  return context;
}

test("drop snapshots every File and handle request before the transfer becomes protected", async () => {
  const context = interaction(); const calls = []; let readable = true;
  const files = [new File(["first"], "one.png"), new File(["second"], "two.png")];
  const transfer = { files, items: files.map((file, index) => ({ kind: "file",
    getAsFile() { assert.equal(readable, true); calls.push(`file${index}`); return file; },
    getAsFileSystemHandle() { assert.equal(readable, true); calls.push(`handle${index}`); return index ? Promise.reject(new Error("denied")) : Promise.resolve(null); },
  })) };
  const pending = context.directFilesFromDrop(transfer, context.state.importSession); readable = false;
  const dropped = await pending;
  assert.deepEqual(calls, ["file0", "handle0", "file1", "handle1"]);
  assert.deepEqual(Array.from(dropped.handleEntries, (entry) => entry.file), files);
  assert.ok(dropped.handleEntries.every((entry) => entry.fileHandle === null));
});

test("drop accepts unsupported handle APIs and FileList-only transfers", async () => {
  const context = interaction(); const file = new File(["image"], "plain.png");
  for (const transfer of [
    { files: [file] },
    { items: [{ kind: "file", getAsFile: () => file }] },
    { items: [{ kind: "file", getAsFile: () => file, getAsFileSystemHandle() { throw new Error("unavailable"); } }] },
  ]) {
    const result = await context.directFilesFromDrop(transfer, context.state.importSession);
    assert.equal(result.handleEntries.length, 1);
    assert.equal(result.handleEntries[0].file, file);
    assert.equal(result.handleEntries[0].relativePath, "plain.png");
  }
});

test("drop keeps native handles, nested relative paths, and each immediate parent", async () => {
  const context = interaction(); const file = new File(["image"], "root.png");
  const direct = { kind: "file", name: file.name };
  const nested = { kind: "file", name: "deep.png" };
  const directory = { kind: "directory", name: "folder", async *values() { yield nested; } };
  const result = await context.directFilesFromDrop({ items: [
    { kind: "file", getAsFile: () => file, getAsFileSystemHandle: () => Promise.resolve(direct) },
    { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(directory) },
  ] }, context.state.importSession);
  assert.equal(result.handleEntries[0].handle, direct);
  assert.equal(result.handleEntries[0].file, file);
  assert.equal(result.handleEntries[1].handle, nested);
  assert.equal(result.handleEntries[1].relativePath, "folder/deep.png");
  assert.equal(result.handleEntries[1].parentHandle, directory);
});


test("drop cancellation discards snapshots while handle access is pending", async () => {
  const context = interaction(); const session = context.state.importSession;
  const file = new File(["image"], "cancelled.png");
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const pending = context.directFilesFromDrop({ items: [{ kind: "file", getAsFile: () => file, getAsFileSystemHandle: () => gate }] }, session);
  session.cancelled = true; release(null);
  assert.equal((await pending).handleEntries.length, 0);
});

test("trusted native drops use only verified parents and preserve picker fallback for other files", async () => {
  const context = interaction();
  Object.assign(context, { File, crypto: require("node:crypto").webcrypto, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/js/save.js"), "utf8"), context);
  const webview = new EventTarget();
  context.window.__mozarieNativeDrop = true;
  context.window.chrome = { webview };
  const files = ["one.png", "two.png", "three.png", "four.png", "notes.txt", "folder.png"].map((name) => new File(["image"], name));
  const handles = files.map((file) => ({ name: file.name, kind: "file" }));
  handles[5] = { kind: "directory", name: files[5].name, async *values() {} };
  const transfer = { items: files.map((file, i) => ({
    kind: "file", getAsFile: () => file, getAsFileSystemHandle: async () => handles[i],
  })) };
  const resolved = { name: files[0].name, kind: "file", isSameEntry: async (other) => other === handles[0] };
  const parent = { kind: "directory", async getFileHandle(name) {
    return name === files[0].name ? resolved : { name, isSameEntry: async () => false };
  } };
  const requests = [];
  webview.postMessageWithAdditionalObjects = (data, objects) => {
    requests.push({ data, objects });
    if (objects[0] === files[3]) throw new Error("unavailable");
  };
  const session = context.state.importSession;
  await context.directFilesFromDrop(transfer, session, false);
  assert.equal(requests.length, 0);
  const pending = context.directFilesFromDrop(transfer, session, true);
  await new Promise(setImmediate);
  assert.deepEqual(requests.map(({ objects }) => objects[0]), files.slice(0, 4));
  assert.equal(new Set(requests.map(({ data }) => data.id)).size, 4);
  for (const { data, objects } of requests.slice(0, 3).reverse()) {
    assert.equal(data.type, "mozarie-drop");
    webview.dispatchEvent(Object.assign(new Event("message"), { data, additionalObjects: objects[0] === files[2] ? [] : [parent] }));
  }
  const { handleEntries } = await pending;
  assert.equal(require("node:events").getEventListeners(webview, "message").length, 0);
  assert.equal(handleEntries[0].parentHandle, parent);
  assert.equal(handleEntries[0].handle, resolved);
  assert.equal(handleEntries[0].file, files[0]);
  for (let i = 1; i < 5; ++i) {
    assert.equal(handleEntries[i].parentHandle, null);
    assert.equal(handleEntries[i].handle, handles[i]);
  }
  let picks = 0;
  context.window.showDirectoryPicker = async () => { picks++; return parent; };
  context.state.images = [{ id: 0 }, { id: 1 }];
  context.state.sourceAccess = new Map(handleEntries.map(({ handle, parentHandle }, id) => [id, { fileHandle: handle, parentHandle }]));
  context.beginSaveSourcePreparation([0], "overwrite", false, "jpg");
  assert.equal(picks, 0);
  context.beginSaveSourcePreparation([1], "overwrite", false, "jpg");
  assert.equal(picks, 1);
});
