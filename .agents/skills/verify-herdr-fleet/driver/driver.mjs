// Headless driver around the real Fleet mod.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as host from "./fakes/herdr.mjs";
import { byId, childrenOf, find, findHandler, invoke, nodeOf, snapshot, textOf } from "./element.mjs";

export const FLEET_MAIN = new URL("../../../herdr-fleet/fleet/main.js", import.meta.url).href;

/** @param {string} storageFile */
function makeStorage(storageFile) {
  /** @type {Record<string, string>} */
  let data = {};
  if (existsSync(storageFile)) {
    try { data = JSON.parse(readFileSync(storageFile, "utf8")); } catch { data = {}; }
  }
  return {
    data,
    api: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem(k, v) {
        data[k] = String(v);
        writeFileSync(storageFile, JSON.stringify(data, null, 2));
      },
      removeItem(k) {
        delete data[k];
        writeFileSync(storageFile, JSON.stringify(data, null, 2));
      },
      clear() { data = {}; writeFileSync(storageFile, "{}"); },
    },
  };
}

function makeCx() {
  return {
    notified: 0,
    stopped: false,
    spawned: [],
    timers: [],
    focus_handle() { return { focus() {}, blur() {}, release() {} }; },
    notify() { this.notified++; },
    stop_propagation() { this.stopped = true; },
    spawn(fn) { this.spawned.push(fn); },
    timer: {
      every(ms, fn) {
        const t = { ms, fn, cancelled: false };
        timersPush(t);
        return { cancel() { t.cancelled = true; } };
      },
    },
  };
}

/** @type {any[]} */
const TIMERS = [];
function timersPush(t) { TIMERS.push(t); }

function norm(s) {
  return s.replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
}

export class Run {
  /**
   * @param {{ fleet: any, outDir: string, workDir: string, fixtureName: string, fixture: any }} opts
   */
  constructor({ fleet, outDir, workDir, fixtureName, fixture }) {
    this.Fleet = fleet;
    this.outDir = outDir;
    this.workDir = workDir;
    this.fixtureName = fixtureName;
    this.fixture = fixture;
    this.storageFile = join(workDir, "storage.json");
    this.storage = makeStorage(this.storageFile);
    this.steps = [];
    this.actions = [];
    this.current = null;
    this.started = false;
  }

  async init() {
    mkdirSync(this.outDir, { recursive: true });
    mkdirSync(this.workDir, { recursive: true });
    await this.start();
  }

  async start() {
    host.reset(this.fixture);
    globalThis.localStorage = this.storage.api;
    TIMERS.length = 0;
    this.fleet = new this.Fleet();
    this.cx = makeCx();
    this.fleet.init(host.props(), this.cx);
    await this.flush();
    this.root = this.fleet.render(this.cx);
    await this.flush();
    this.root = this.fleet.render(this.cx);
    await this.flush();
    this.started = true;
  }

  async flush() {
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
      await new Promise((r) => setImmediate(r));
    }
  }

  async render() {
    this.cx.stopped = false;
    this.root = this.fleet.render(this.cx);
    await this.flush();
    this.root = this.fleet.render(this.cx);
    await this.flush();
  }

  get host() { return host.state; }
  get storageData() {
    try { return JSON.parse(readFileSync(this.storageFile, "utf8")); } catch { return {}; }
  }

  text() { return textOf(this.root); }
  textNorm() { return norm(this.text()); }
  hasText(s) { return this.textNorm().includes(norm(s)); }
  byId(id) { return byId(this.root, id); }
  snapshot() { return snapshot(this.root); }
  effects() {
    return {
      runs: [...this.host.runs],
      closed: [...this.host.closed],
      hcCalls: [...this.host.hcCalls],
      paintPaths: this.host.paintPaths.map((p) => ({ color: p.color, kind: p.path.kind, ops: p.path.ops.length })),
      storage: this.storageData,
    };
  }

  expect(text, cond, details) {
    const rec = { text, ok: Boolean(cond), details: details ?? null };
    if (this.current) this.current.assertions.push(rec);
    if (!rec.ok) {
      const err = new Error(`assertion failed: ${text}${details ? ` (${JSON.stringify(details)})` : ""}`);
      err.assertion = true;
      throw err;
    }
    return rec;
  }

  record(action, detail) {
    this.actions.push({ action, ...detail });
  }

  async step(name, fn) {
    this.current = { name, actions: [], assertions: [], effects: null, snapshot: null };
    this.actions = this.current.actions;
    let failure = null;
    try {
      await fn();
    } catch (e) {
      failure = e;
    }
    this.current.effects = this.effects();
    this.current.snapshot = this.snapshot();
    this.steps.push(this.current);
    this.current = null;
    if (failure) throw failure;
  }

  /** Click the nearest click handler at or under an id. */
  async click(id, { clickCount = 1 } = {}) {
    const target = this.byId(id);
    if (!target) throw new Error(`no element #${id}`);
    const hit = find(target, (e, n) => n.handlers.some((h) => h.event === "click")) ?? target;
    this.record("click", { id, clickCount });
    invoke(hit, "click", [{ position: { x: 10, y: 10 }, click_count: clickCount }, this.cx]);
    await this.render();
  }

  /** Click any element found by predicate (for elements without an id). */
  async clickWhere(label, pred, { clickCount = 1 } = {}) {
    const hit = find(this.root, pred);
    if (!hit) throw new Error(`no element for ${label}`);
    this.record("click", { label, clickCount });
    invoke(hit, "click", [{ position: { x: 10, y: 10 }, click_count: clickCount }, this.cx]);
    await this.render();
  }

  /** Press the mouse down on the nearest mouse_down left handler at or under an id (no release). */
  async mouseDown(id, { clickCount = 1, x = 0, y = 0 } = {}) {
    const target = this.byId(id);
    if (!target) throw new Error(`no element #${id}`);
    const hit = findHandler(target, "mouse_down", "left") ?? target;
    const handled = invoke(hit, "mouse_down", [{ position: { x, y }, click_count: clickCount }, this.cx], "left");
    if (!handled) throw new Error(`no left mouse_down handler near #${id}`);
    this.record("mouseDown", { id, clickCount, x, y });
  }

  async mouseMove(x, y) {
    const canvas = this.byId("fleet-canvas");
    if (!canvas) throw new Error("no #fleet-canvas");
    invoke(canvas, "mouse_move", [{ position: { x, y } }, this.cx]);
    this.record("mouseMove", { x, y });
  }

  async mouseUp() {
    const canvas = this.byId("fleet-canvas");
    if (!canvas) throw new Error("no #fleet-canvas");
    const handled = invoke(canvas, "window_mouse_up", [{ position: { x: 0, y: 0 } }, this.cx], "left");
    if (!handled) throw new Error("no window_mouse_up handler on #fleet-canvas");
    this.cx.stopped = false;
    this.record("mouseUp", {});
    await this.render();
  }

  /** A full card click: mouse down on the card's handler, then window mouse up on the canvas. */
  async clickCard(id, { clickCount = 1 } = {}) {
    await this.mouseDown(id, { clickCount });
    await this.mouseUp();
  }

  /** Click the empty canvas and release without movement. */
  async clickCanvas() {
    const canvas = this.byId("fleet-canvas");
    if (!canvas) throw new Error("no #fleet-canvas");
    invoke(canvas, "mouse_down", [{ position: { x: 2, y: 2 }, click_count: 1 }, this.cx], "left");
    this.record("canvasDown", {});
    await this.mouseUp();
  }

  async drag(id, dx, dy) {
    await this.mouseDown(id, { x: 0, y: 0 });
    await this.mouseMove(dx, dy);
    await this.mouseUp();
  }

  async dragCanvas(dx, dy) {
    const canvas = this.byId("fleet-canvas");
    if (!canvas) throw new Error("no #fleet-canvas");
    invoke(canvas, "mouse_down", [{ position: { x: 5, y: 5 }, click_count: 1 }, this.cx], "left");
    invoke(canvas, "mouse_move", [{ position: { x: 5 + dx, y: 5 + dy } }, this.cx]);
    this.record("dragCanvas", { dx, dy });
    await this.mouseUp();
  }

  async wheel(dx, dy) {
    const canvas = this.byId("fleet-canvas");
    if (!canvas) throw new Error("no #fleet-canvas");
    invoke(canvas, "scroll_wheel", [{ delta: { x: dx, y: dy } }, this.cx]);
    this.record("wheel", { dx, dy });
    await this.render();
  }

  async key(key, { keyChar, shift = false, control = false } = {}) {
    const root = this.root;
    const handled = invoke(root, "key_down", [{
      key,
      key_char: keyChar ?? (key.length === 1 ? key : undefined),
      modifiers: { shift, control, platform: false },
    }, this.cx]);
    if (!handled) throw new Error(`no key_down handler on root`);
    this.cx.stopped = false;
    this.record("key", { key, keyChar: keyChar ?? null, shift });
    await this.render();
  }

  async type(text) {
    for (const ch of text) await this.key(ch, { keyChar: ch });
  }

  async resize(width, height) {
    const root = this.root;
    if (!invoke(root, "size_change", [{ width, height }, this.cx])) throw new Error("no size_change handler on root");
    this.record("resize", { width, height });
    await this.render();
  }

  /** Create a fresh Fleet on the same host data and storage (a reload). */
  async reload() {
    this.record("reload", {});
    const saved = { ...this.host };
    const terminals = saved.terminals;
    const agents = saved.agents;
    const spaces = saved.spaces;
    const machines = saved.machines;
    const screens = saved.screens;
    const finished = saved.finished;
    const merged = { terminals, agents, spaces, machines, screens, finished };
    await this.startWith(merged);
  }

  async startWith(fixture) {
    const prev = this.fixture;
    this.fixture = fixture;
    await this.start();
    this.fixture = prev;
  }

  async writeArtifacts(meta) {
    const steps = this.steps;
    const last = steps[steps.length - 1];
    writeFileSync(join(this.outDir, "meta.json"), JSON.stringify(meta, null, 2));
    writeFileSync(join(this.outDir, "steps.json"), JSON.stringify(steps, null, 2));
    writeFileSync(join(this.outDir, "after.json"), JSON.stringify(last ? last.snapshot : null, null, 2));
    const lines = [];
    for (const s of steps) {
      lines.push(`## ${s.name}`);
      for (const a of s.assertions) lines.push(`${a.ok ? "PASS" : "FAIL"} ${a.text}${a.details ? ` ${JSON.stringify(a.details)}` : ""}`);
    }
    writeFileSync(join(this.outDir, "assertions.txt"), `${lines.join("\n")}\n`);
  }
}
