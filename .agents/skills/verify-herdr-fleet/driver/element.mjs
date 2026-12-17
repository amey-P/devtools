// Recorded element tree for the Fleet headless harness.
// Every gpui-kit/gpui-base builder call returns one of these; chain calls are recorded, not laid out.

const STYLE_KEYS = new Set([
  "bg", "border_color", "text_color", "opacity", "left", "top", "right", "bottom", "w", "h", "rounded", "border",
  "size", "font_weight", "text_size", "gap", "px", "py", "pt", "pb", "pl", "pr", "max_w", "max_h", "min_w", "min_h", "flex_basis",
]);

/**
 * @param {string} tag
 * @returns {any}
 */
export function el(tag = "div") {
  /** @type {any} */
  const node = {
    tag,
    id: null,
    children: [],
    texts: [],
    styles: {},
    handlers: [],
    tooltip: null,
    calls: [],
  };
  /** @type {any} */
  let proxy;
  const api = {
    __node: () => node,
    id(/** @type {any} */ v) { node.id = String(v); return proxy; },
    child(/** @type {any} */ v) {
      if (v === null || v === undefined || v === false) return proxy;
      if (typeof v === "string" || typeof v === "number") { node.texts.push(String(v)); node.children.push(String(v)); }
      else if (v && v.__node) { node.children.push(v); }
      else node.calls.push(["child:unknown", String(v)]);
      return proxy;
    },
    children(/** @type {any[]} */ list) {
      for (const c of list ?? []) api.child(c);
      return proxy;
    },
    when(/** @type {any} */ cond, /** @type {(e: any) => any} */ fn) {
      if (cond) fn(proxy);
      return proxy;
    },
    tooltip(/** @type {any} */ v) { node.tooltip = String(v); return proxy; },
    hover(/** @type {(e: any) => any} */ fn) {
      // Evaluate against a throwaway element so a broken hover callback is still caught.
      try { fn(el("hover")); } catch (e) { node.calls.push(["hover:error", String(e)]); }
      return proxy;
    },
    on_click(/** @type {Function} */ fn) { node.handlers.push({ event: "click", fn }); return proxy; },
    on_mouse_down(/** @type {string} */ button, /** @type {Function} */ fn) {
      node.handlers.push({ event: "mouse_down", button, fn }); return proxy;
    },
    on_mouse_up(/** @type {string} */ button, /** @type {Function} */ fn) {
      node.handlers.push({ event: "mouse_up", button, fn }); return proxy;
    },
    on_window_mouse_up(/** @type {string} */ button, /** @type {Function} */ fn) {
      node.handlers.push({ event: "window_mouse_up", button, fn }); return proxy;
    },
    on_mouse_move(/** @type {Function} */ fn) { node.handlers.push({ event: "mouse_move", fn }); return proxy; },
    on_scroll_wheel(/** @type {Function} */ fn) { node.handlers.push({ event: "scroll_wheel", fn }); return proxy; },
    on_key_down(/** @type {Function} */ fn) { node.handlers.push({ event: "key_down", fn }); return proxy; },
    on_size_change(/** @type {Function} */ fn) { node.handlers.push({ event: "size_change", fn }); return proxy; },
  };
  proxy = new Proxy(api, {
    get(target, prop) {
      if (typeof prop === "string" && prop in target) return target[prop];
      return (...args) => {
        const name = String(prop);
        if (STYLE_KEYS.has(name)) node.styles[name] = args[0];
        node.calls.push([name, ...args]);
        return proxy;
      };
    },
  });
  node.proxy = proxy;
  return proxy;
}

export class PathBuilder {
  /** @param {"stroke" | "fill"} kind @param {number | null} width */
  constructor(kind, width = null) {
    this.kind = kind;
    this.width = width;
    this.ops = [];
  }
  static stroke(/** @type {number} */ width) { return new PathBuilder("stroke", width); }
  static fill() { return new PathBuilder("fill"); }
  dash_array(/** @type {number[]} */ d) { this.ops.push(["dash", d]); return this; }
  move_to(/** @type {number} */ x, /** @type {number} */ y) { this.ops.push(["move", x, y]); return this; }
  line_to(/** @type {number} */ x, /** @type {number} */ y) { this.ops.push(["line", x, y]); return this; }
  cubic_bezier_to(/** @type {number} */ x1, /** @type {number} */ y1, /** @type {number} */ x2, /** @type {number} */ y2, /** @type {number} */ x, /** @type {number} */ y) {
    this.ops.push(["cubic", x1, y1, x2, y2, x, y]); return this;
  }
  add_polygon(/** @type {number[][]} */ pts, /** @type {boolean} */ close = false) {
    this.ops.push(["polygon", pts, close]); return this;
  }
  close() { this.ops.push(["close"]); return this; }
  build() { return { kind: this.kind, width: this.width, ops: [...this.ops] }; }
}

/** @param {any} root expected proxy root */
export function nodeOf(root) { return root.__node(); }

export function childrenOf(/** @type {any} */ e) {
  return nodeOf(e).children.filter((c) => typeof c !== "string");
}

/** Depth-first search for an element by id. @param {any} root @param {string} id */
export function byId(root, id) {
  /** @type {any[]} */
  const stack = [root];
  while (stack.length) {
    const e = stack.pop();
    const n = nodeOf(e);
    if (n.id === id) return e;
    for (let i = n.children.length - 1; i >= 0; i--) {
      const c = n.children[i];
      if (typeof c !== "string") stack.push(c);
    }
  }
  return null;
}

/** Depth-first search for any element matching a predicate. @param {any} root @param {(e: any) => boolean} pred */
export function find(root, pred) {
  /** @type {any[]} */
  const stack = [root];
  while (stack.length) {
    const e = stack.pop();
    const n = nodeOf(e);
    if (pred(e, n)) return e;
    for (let i = n.children.length - 1; i >= 0; i--) {
      const c = n.children[i];
      if (typeof c !== "string") stack.push(c);
    }
  }
  return null;
}

/** First element inside root (or root itself) with a handler. @param {any} root @param {string} event @param {string} [button] */
export function findHandler(root, event, button) {
  return find(root, (_e, n) => n.handlers.some((h) => h.event === event && (button === undefined || h.button === button)));
}

export function invoke(/** @type {any} */ e, /** @type {string} */ event, /** @type {any} */ args, /** @type {string} */ button) {
  const n = nodeOf(e);
  const h = n.handlers.find((x) => x.event === event && (button === undefined || x.button === button));
  if (!h) return false;
  h.fn(...args);
  return true;
}

/** All text in a subtree, joined with " ". @param {any} root */
export function textOf(root) {
  /** @type {string[]} */
  const out = [];
  /** @param {any} e */
  const walk = (e) => {
    const n = nodeOf(e);
    for (const t of n.texts) out.push(t);
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(root);
  return out.join(" ");
}

/** Compact rendered view: visible element ids in tree order plus normalized text. @param {any} root */
export function compactView(root) {
  if (!root) return { ids: [], text: "" };
  /** @type {string[]} */
  const ids = [];
  const seen = new Set();
  /** @type {string[]} */
  const texts = [];
  /** @param {any} e */
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && !seen.has(n.id)) {
      seen.add(n.id);
      ids.push(n.id);
    }
    for (const t of n.texts) texts.push(t);
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(root);
  const text = texts.join(" ").replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
  return { ids, text };
}

/** Flatten the tree to a serializable snapshot. @param {any} root */
export function snapshot(root) {
  /** @param {any} e */
  const walk = (e) => {
    const n = nodeOf(e);
    /** @type {any} */
    const o = { tag: n.tag };
    if (n.id) o.id = n.id;
    if (n.texts.length) o.text = n.texts.join("");
    if (Object.keys(n.styles).length) o.styles = { ...n.styles };
    if (n.tooltip) o.tooltip = n.tooltip;
    if (n.handlers.length) o.handlers = n.handlers.map((h) => (h.button ? `${h.event}:${h.button}` : h.event));
    const kids = n.children.filter((c) => typeof c !== "string").map(walk);
    if (kids.length) o.children = kids;
    return o;
  };
  return walk(root);
}
