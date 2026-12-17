// Headless driver around the real Fleet mod.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as host from "./fakes/herdr.mjs";
import { byId, childrenOf, compactView, find, findHandler, invoke, nodeOf, snapshot, textOf } from "./element.mjs";

const DEFAULT_FLEET_MAIN = new URL("../../../../herdr-fleet/fleet/main.js", import.meta.url).href;
const MOD_DIR = process.env.FLEET_MOD_DIR ? resolve(process.env.FLEET_MOD_DIR) : null;
export const FLEET_MAIN = MOD_DIR ? pathToFileURL(join(MOD_DIR, "main.js")).href : DEFAULT_FLEET_MAIN;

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

/** @template T @param {T} value @returns {T} */
function clone(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

/** @param {any} value */
function stable(value) { return JSON.stringify(value); }

/** True when `after` is `before` with only new entries appended. */
function isAppend(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || after.length < before.length) return false;
  for (let i = 0; i < before.length; i++) if (stable(before[i]) !== stable(after[i])) return false;
  return true;
}

const FIXTURE_KEYS = ["terminals", "agents", "spaces", "panes", "machines", "settings", "props", "home", "finished", "screens"];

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
    this.notifyBase = 0;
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
    if (this.cx) this.notifyBase += this.cx.notified;
    this.fleet = new this.Fleet();
    this.cx = makeCx();
    this.fleet.init(host.props(), this.cx);
    await this.flush();
    await this.frame();
    this.started = true;
  }

  notifyTotal() {
    return this.notifyBase + (this.cx ? this.cx.notified : 0);
  }

  async flush() {
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
      await new Promise((r) => setImmediate(r));
    }
  }

  /**
   * Render one frame, flush pending promises, then render a follow-up frame only when async work
   * requested a notify during the flush (for example an `hc read` result).
   */
  async frame() {
    host.beginFrame();
    this.cx.stopped = false;
    this.root = this.fleet.render(this.cx);
    const afterRenderNotify = this.cx.notified;
    // Deliver measured sizes to elements with on_size_change handlers (as the real layout would).
    // Fleet's open dossier measures its height this way; without it dossierShown never settles.
    const walk = (e) => {
      const n = nodeOf(e);
      const h = n.handlers.find((x) => x.event === "size_change");
      if (h) {
        const width = typeof n.styles.w === "number" ? n.styles.w : 0;
        const height = typeof n.styles.max_h === "number" ? n.styles.max_h : typeof n.styles.h === "number" ? n.styles.h : 0;
        if (height > 0) { this.cx.stopped = false; h.fn({ width, height }, this.cx); }
      }
      for (const c of n.children) if (typeof c !== "string") walk(c);
    };
    walk(this.root);
    await this.flush();
    if (this.cx.notified > afterRenderNotify) {
      host.beginFrame();
      this.root = this.fleet.render(this.cx);
      await this.flush();
    }
  }

  async render() {
    await this.frame();
  }

  get host() { return host.state; }
  get storageData() {
    try { return JSON.parse(readFileSync(this.storageFile, "utf8")); } catch { return {}; }
  }

  text() { return textOf(this.root); }
  textNorm() { return norm(this.text()); }
  hasText(s) { return this.textNorm().includes(norm(s)); }
  byId(id) { return byId(this.root, id); }
  isOpen(id) {
    const e = this.byId(`card-dossier-${id}`);
    return Boolean(e && nodeOf(e).styles.opacity === 1);
  }
  openIds() {
    const out = [];
    const walk = (e) => {
      const n = nodeOf(e);
      if (typeof n.id === "string" && n.id.startsWith("card-dossier-") && n.styles.opacity === 1) out.push(n.id.slice("card-dossier-".length));
      for (const c of n.children) if (typeof c !== "string") walk(c);
    };
    walk(this.root);
    return out.sort();
  }
  snapshot() { return snapshot(this.root); }
  view() { return compactView(this.root); }

  effects() {
    return {
      runs: clone(this.host.runs),
      closed: clone(this.host.closed),
      hcCalls: clone(this.host.hcCalls),
      paintPaths: this.host.paintPaths.map((p) => ({
        color: p.color,
        kind: p.path.kind,
        width: p.path.width ?? null,
        ops: clone(p.path.ops),
      })),
      paintTotals: clone(this.host.paintTotals),
      paintFrame: this.host.paintFrame,
      storage: clone(this.storageData),
    };
  }

  fixtureSnapshot() {
    const out = {};
    for (const key of FIXTURE_KEYS) out[key] = clone(this.host[key]);
    return out;
  }

  capture() {
    return { effects: this.effects(), fixture: this.fixtureSnapshot() };
  }

  diffCapture(before, after, forceReset = false) {
    const reset = forceReset
      || !isAppend(before.effects.runs, after.effects.runs)
      || !isAppend(before.effects.closed, after.effects.closed)
      || !isAppend(before.effects.hcCalls, after.effects.hcCalls);
    const fresh = (key) => (reset ? clone(after.effects[key]) : clone(after.effects[key].slice(before.effects[key].length)));
    const closed = fresh("closed");

    /** @type {Record<string, { before: any, after: any }>} */
    const fixtureChanges = {};
    for (const key of FIXTURE_KEYS) {
      if (stable(before.fixture[key]) !== stable(after.fixture[key])) {
        fixtureChanges[key] = { before: before.fixture[key], after: after.fixture[key] };
      }
    }

    /** @type {Record<string, { before: any, after: any }>} */
    const storageChanges = {};
    for (const key of new Set([...Object.keys(before.effects.storage), ...Object.keys(after.effects.storage)])) {
      if (stable(before.effects.storage[key]) !== stable(after.effects.storage[key])) {
        storageChanges[key] = { before: before.effects.storage[key], after: after.effects.storage[key] };
      }
    }

    return {
      reset,
      runs: fresh("runs"),
      closed,
      closedIds: closed.map((o) => (o && typeof o === "object" ? o.id ?? null : o ?? null)),
      hcCalls: fresh("hcCalls"),
      fixtureChanges,
      storageChanges,
      paint: {
        frame: after.effects.paintFrame,
        paths: clone(after.effects.paintPaths),
        totals: clone(after.effects.paintTotals),
      },
    };
  }

  expect(text, cond, details) {
    const observed = this.view();
    const rec = { text, ok: Boolean(cond), details: details ?? null, observed };
    if (this.current) this.current.assertions.push(rec);
    if (!rec.ok) {
      const action = this.activeAction ?? this.current?.actions.at(-1) ?? null;
      if (action) action.assertionObserved = observed;
      const err = new Error(`assertion failed: ${text}${details ? ` (${JSON.stringify(details)})` : ""}`);
      err.assertion = true;
      throw err;
    }
    return rec;
  }

  /**
   * Run one recorded action: capture effects/storage/fixture/paint before and after, record
   * cx.notify() counts, and store the ordered action→delta trail on the current step.
   */
  async act(action, detail, fn, opts = {}) {
    if (!this.current) {
      return await fn((invokeFn) => invokeFn());
    }
    const entry = { action, ...detail, notify: 0, handlerNotify: 0, delta: null, view: null };
    this.current.actions.push(entry);
    const before = this.capture();
    const notify0 = this.notifyTotal();
    const prevActive = this.activeAction ?? null;
    this.activeAction = entry;
    let failure = null;
    let result;
    try {
      result = await fn((invokeFn) => {
        const n0 = this.cx.notified;
        try { return invokeFn(); }
        finally { entry.handlerNotify += this.cx.notified - n0; }
      });
    } catch (e) {
      failure = e;
      entry.error = String(e?.message ?? e);
    } finally {
      this.activeAction = prevActive;
    }
    const after = this.capture();
    entry.notify = this.notifyTotal() - notify0;
    entry.delta = this.diffCapture(before, after, Boolean(opts.reset));
    entry.view = this.view();
    if (failure) throw failure;
    return result;
  }

  record(action, detail) {
    if (this.current) this.actions.push({ action, ...detail, view: this.view() });
  }

  async step(name, fn) {
    this.current = { name, actions: [], assertions: [], effectsBefore: null, effectsAfter: null, effects: null, notify: 0, snapshot: null };
    this.actions = this.current.actions;
    const before = this.capture();
    const notify0 = this.notifyTotal();
    let failure = null;
    try {
      await fn();
    } catch (e) {
      failure = e;
    }
    const after = this.capture();
    this.current.effectsBefore = before.effects;
    this.current.effectsAfter = after.effects;
    this.current.effects = after.effects;
    this.current.notify = this.notifyTotal() - notify0;
    this.current.snapshot = this.snapshot();
    this.steps.push(this.current);
    this.current = null;
    if (failure) throw failure;
  }

  /** Click the nearest click handler at or under an id. Throws when the control has no handler. */
  async click(id, { clickCount = 1 } = {}) {
    await this.act("click", { id, clickCount }, async (handler) => {
      const target = this.byId(id);
      if (!target) throw new Error(`no element #${id}`);
      const hit = find(target, (e, n) => n.handlers.some((h) => h.event === "click"));
      if (!hit) throw new Error(`#${id} has no click handler (missing or disabled control)`);
      const handled = handler(() => invoke(hit, "click", [{ position: { x: 10, y: 10 }, click_count: clickCount }, this.cx]));
      if (!handled) throw new Error(`#${id} click handler was not invoked`);
      await this.render();
    });
  }

  /** Click any element found by predicate (for elements without an id). Throws when it has no handler. */
  async clickWhere(label, pred, { clickCount = 1 } = {}) {
    await this.act("click", { label, clickCount }, async (handler) => {
      const target = find(this.root, pred);
      if (!target) throw new Error(`no element for ${label}`);
      const hit = find(target, (e, n) => n.handlers.some((h) => h.event === "click"));
      if (!hit) throw new Error(`${label} has no click handler (missing or disabled control)`);
      const handled = handler(() => invoke(hit, "click", [{ position: { x: 10, y: 10 }, click_count: clickCount }, this.cx]));
      if (!handled) throw new Error(`${label} click handler was not invoked`);
      await this.render();
    });
  }

  /** Press the mouse down on the nearest mouse_down left handler at or under an id (no release). */
  async mouseDown(id, { clickCount = 1, x = 0, y = 0 } = {}) {
    await this.act("mouseDown", { id, clickCount, x, y }, async (handler) => {
      const target = this.byId(id);
      if (!target) throw new Error(`no element #${id}`);
      const hit = findHandler(target, "mouse_down", "left");
      if (!hit) throw new Error(`no left mouse_down handler near #${id}`);
      const handled = handler(() => invoke(hit, "mouse_down", [{ position: { x, y }, click_count: clickCount }, this.cx], "left"));
      if (!handled) throw new Error(`no left mouse_down handler near #${id}`);
    });
  }

  async mouseMove(x, y) {
    await this.act("mouseMove", { x, y }, async (handler) => {
      const canvas = this.byId("fleet-canvas");
      if (!canvas) throw new Error("no #fleet-canvas");
      handler(() => invoke(canvas, "mouse_move", [{ position: { x, y } }, this.cx]));
    });
  }

  async mouseUp() {
    await this.act("mouseUp", {}, async (handler) => {
      const canvas = this.byId("fleet-canvas");
      if (!canvas) throw new Error("no #fleet-canvas");
      const handled = handler(() => invoke(canvas, "window_mouse_up", [{ position: { x: 0, y: 0 } }, this.cx], "left"));
      if (!handled) throw new Error("no window_mouse_up handler on #fleet-canvas");
      this.cx.stopped = false;
      await this.render();
    });
  }

  /** A full card click: mouse down on the card's handler, then window mouse up on the canvas. */
  async clickCard(id, { clickCount = 1 } = {}) {
    await this.mouseDown(id, { clickCount });
    await this.mouseUp();
  }

  /** Click the empty canvas and release without movement. */
  async clickCanvas() {
    await this.act("canvasDown", {}, async (handler) => {
      const canvas = this.byId("fleet-canvas");
      if (!canvas) throw new Error("no #fleet-canvas");
      const handled = handler(() => invoke(canvas, "mouse_down", [{ position: { x: 2, y: 2 }, click_count: 1 }, this.cx], "left"));
      if (!handled) throw new Error("no left mouse_down handler on #fleet-canvas");
    });
    await this.mouseUp();
  }

  async drag(id, dx, dy) {
    await this.mouseDown(id, { x: 0, y: 0 });
    await this.mouseMove(dx, dy);
    await this.mouseUp();
  }

  async dragCanvas(dx, dy) {
    await this.act("dragCanvas", { dx, dy }, async (handler) => {
      const canvas = this.byId("fleet-canvas");
      if (!canvas) throw new Error("no #fleet-canvas");
      handler(() => invoke(canvas, "mouse_down", [{ position: { x: 5, y: 5 }, click_count: 1 }, this.cx], "left"));
      handler(() => invoke(canvas, "mouse_move", [{ position: { x: 5 + dx, y: 5 + dy } }, this.cx]));
      await this.mouseUp();
    });
  }

  async wheel(dx, dy) {
    await this.act("wheel", { dx, dy }, async (handler) => {
      const canvas = this.byId("fleet-canvas");
      if (!canvas) throw new Error("no #fleet-canvas");
      handler(() => invoke(canvas, "scroll_wheel", [{ delta: { x: dx, y: dy } }, this.cx]));
      await this.render();
    });
  }

  /** Fire the canvas scroll handler with legacy line deltas (`delta_lines`, one line per unit). */
  async wheelLines(dx, dy) {
    await this.act("wheelLines", { dx, dy }, async (handler) => {
      const canvas = this.byId("fleet-canvas");
      if (!canvas) throw new Error("no #fleet-canvas");
      handler(() => invoke(canvas, "scroll_wheel", [{ delta_lines: { x: dx, y: dy } }, this.cx]));
      await this.render();
    });
  }

  async key(key, { keyChar, shift = false, control = false } = {}) {
    await this.act("key", { key, keyChar: keyChar ?? null, shift }, async (handler) => {
      const root = this.root;
      const handled = handler(() => invoke(root, "key_down", [{
        key,
        key_char: keyChar ?? (key.length === 1 ? key : undefined),
        modifiers: { shift, control, platform: false },
      }, this.cx]));
      if (!handled) throw new Error(`no key_down handler on root`);
      this.cx.stopped = false;
      await this.render();
    });
  }

  async type(text) {
    for (const ch of text) await this.key(ch, { keyChar: ch });
  }

  async resize(width, height) {
    await this.act("resize", { width, height }, async (handler) => {
      const root = this.root;
      const handled = handler(() => invoke(root, "size_change", [{ width, height }, this.cx]));
      if (!handled) throw new Error("no size_change handler on root");
      await this.render();
    });
  }

  /**
   * Warm reopen: create a fresh Fleet on the same fixture (including current screens) and the same
   * storage file; host call history resets. Use coldReopen() for persistence proof without screens.
   */
  async reload() {
    await this.act("reload", {}, async () => {
      const saved = this.host;
      const merged = {
        terminals: clone(saved.terminals),
        agents: clone(saved.agents),
        spaces: clone(saved.spaces),
        machines: clone(saved.machines),
        settings: clone(saved.settings),
        props: clone(saved.props),
        home: saved.home,
        screens: clone(saved.screens),
        finished: clone(saved.finished),
      };
      await this._startWith(merged);
    }, { reset: true });
  }

  /**
   * Cold reopen: create a fresh Run-equivalent state on the same storage file and fixture data,
   * with blank screens (`screens: {}`), a freshly read storage adapter, and a fresh host call log.
   */
  async coldReopen() {
    await this.act("coldReopen", {}, async () => {
      const saved = this.host;
      const frozen = {
        terminals: clone(saved.terminals),
        agents: clone(saved.agents),
        spaces: clone(saved.spaces),
        machines: clone(saved.machines),
        settings: clone(saved.settings),
        props: clone(saved.props),
        home: saved.home,
        finished: clone(saved.finished),
        screens: {},
      };
      this.storage = makeStorage(this.storageFile);
      await this._startWith(frozen);
    }, { reset: true });
  }

  /**
   * Start a fresh Fleet on the fixture while preserving this run's storage file. Use this when a
   * step deliberately carries storage from an earlier step; use startFresh() for an empty start.
   */
  async startWith(fixture) {
    await this.act("startWith", {}, async () => {
      await this._startWith(fixture);
    }, { reset: true });
  }

  /**
   * Start a fresh Fleet on the fixture with empty storage: clear this run's own storage file via
   * the documented storage.api.clear(), then start. Use this to declare a fresh precondition
   * instead of silently inheriting prior storage.
   */
  async startFresh(fixture) {
    await this.act("startFresh", {}, async () => {
      this.storage.api.clear();
      await this._startWith(fixture);
    }, { reset: true });
  }

  async _startWith(fixture) {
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
