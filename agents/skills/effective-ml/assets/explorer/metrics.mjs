// metrics.mjs: the numbers the explorer and facts.md show, computed from the model (and the S3 smells). Pure: no
// DOM and no imports, so graph.mjs runs it at build time and the page can embed the result. Definitions follow
// references/explorer-design.md ("Metrics").
//
//   computeMetrics(model, smells, {vendor})  → {types, crates, coupling, prims, dups}
//
// `model` is one crate's model.json or the workspace model graph.mjs combines (types with `crate` = package and
// `lib`; edges with `via` field|variant|alias|param|ret). Edges from a fn (via param|ret) have the fn's path as
// `from`; every other edge joins type ids.

// Bare primitives as lib.mjs has them (no char, no u8): the input to S4 and the prim rows.
const BARE = new Set(["bool", "str", "f32", "f64", "i8", "i16", "i32", "i64", "i128", "isize",
  "u16", "u32", "u64", "u128", "usize", "String"]);
const UNIT = /_(ms|s|secs|px|minutes|lots|paise|bps)$/;
const SOURCE_TRAITS = ["Display", "FromStr", "as_str", "Serialize", "ALL"];

export function computeMetrics(model, smells = [], { vendor = null } = {}) {
  const types = model.types;
  const byId = new Map(types.map((t) => [t.id, t]));
  const pkgOf = (t) => t.crate ?? model.package ?? model.crate;
  const libToPkg = new Map(types.map((t) => [t.lib ?? model.crate, pkgOf(t)]));
  const crateOf = (id) => (byId.has(id) ? pkgOf(byId.get(id)) : (libToPkg.get(id.split("::")[0]) ?? id.split("::")[0]));
  const aliasOf = (id) => (byId.get(id)?.kind === "alias" ? byId.get(id) : null);
  const aliasBare = (a) => !!a && BARE.has(a.target);
  const isError = (t) => /Error$/.test(t.name) || t.impls.includes("Error") || t.derives.includes("Error");
  const ctorsSelf = (t) => (t.ctors ?? []).some((c) => c.ret === "Self" || c.ret === t.name);
  const fallible = (t) => (t.ctors ?? []).some((c) => /^(Result|Option)</.test(c.ret));
  const inner = (f) => f.ty.match(/^Option<(.*)>$/)?.[1] ?? null;

  /** The field's category: bool · option · prim (bare primitive) · alias (alias of a primitive) · branded · other. */
  const fieldKind = (f) => {
    if (f.ty === "bool") return "bool";
    if (/^Option</.test(f.ty)) return "option";
    if (BARE.has(f.ty)) return "prim";
    const local = (f.refs ?? []).map((r) => byId.get(r)).filter(Boolean);
    if (local.length === 1 && local[0].kind === "alias") return aliasBare(local[0]) ? "alias" : "other";
    if (local.some((t) => t.kind !== "alias")) return "branded";
    return "other";
  };
  /** Unbranded: a bare primitive or bool field, or an Option of one. Aliases of primitives are `aliased`. */
  const unbrandedField = (f) => {
    const k = fieldKind(f);
    if (k === "bool" || k === "prim") return true;
    return k === "option" && BARE.has(inner(f));
  };
  /** Aliased: a field typed by an alias of a primitive, or an Option of one. */
  const aliasedField = (f) => {
    const k = fieldKind(f);
    return k === "alias" || (k === "option" && (f.refs ?? []).some((r) => aliasBare(aliasOf(r))));
  };
  /** Bits of state a field admits: bool and Option are one bit, a fieldless local enum is log2(variants). */
  const bits = (f) => {
    const k = fieldKind(f);
    if (k === "bool" || k === "option") return 1;
    const en = (f.refs ?? []).map((r) => byId.get(r)).filter((t) => t?.kind === "enum");
    if (k === "branded" && en.length === 1 && f.ty === en[0].name && en[0].variants.every((v) => v.fields.length === 0)) {
      return Math.log2(en[0].variants.length);
    }
    return 0;
  };

  /** Guard class (structs): open = every field pub; sealed = private fields and a fallible ctor; private =
   *  private fields and a ctor returning Self; mixed otherwise. */
  const guardOf = (t) => {
    if (t.kind !== "struct") return null;
    if (t.fields.every((f) => f.vis === "pub")) return "open";
    if (t.fields.every((f) => f.vis !== "pub")) {
      if (fallible(t)) return "sealed";
      if (ctorsSelf(t)) return "private";
    }
    return "mixed";
  };
  const openInvOf = (t) => (t.invariants?.length ?? 0) > 0
    && (t.fields.some((f) => f.vis === "pub") || ctorsSelf(t) || t.derives.includes("Default"));

  // ---- edges and reach --------------------------------------------------------------------------------------
  const into = new Map();
  for (const e of model.edges) (into.get(e.to) ?? into.set(e.to, []).get(e.to)).push(e.from);
  const reach = (id) => {
    const out = {};
    const seen = new Set([id]);
    let frontier = [id];
    for (const d of [1, 2, 3]) {
      const next = [];
      for (const n of frontier) for (const h of into.get(n) ?? []) if (!seen.has(h)) { seen.add(h); next.push(h); }
      frontier = next;
      const ts = [...seen].filter((x) => x !== id && byId.has(x));
      const fs = [...seen].filter((x) => !byId.has(x));
      out[`d${d}`] = { types: ts, fns: fs.length, crates: new Set([...ts, ...fs].map(crateOf)).size };
    }
    return out;
  };

  // ---- per type ---------------------------------------------------------------------------------------------
  const perType = {};
  for (const t of types) {
    const en = t.kind === "enum";
    perType[t.id] = {
      crate: pkgOf(t),
      guard: guardOf(t),
      openInv: openInvOf(t),
      tagBits: t.kind === "struct" ? t.fields.reduce((sum, f) => sum + bits(f), 0) : 0,
      fieldKinds: t.kind === "struct" ? t.fields.map((f) => ({ name: f.name, kind: fieldKind(f), pub: f.vis === "pub",
        cross: model.edges.some((e) => e.from === t.id && e.cross && e.via === "field" && e.label === f.name) })) : [],
      reach: reach(t.id),
      exhaust: en ? {
        variants: t.variants.length,
        wildcardSites: [...new Set(smells.filter((s) => s.id === "S3" && s.enum && s.enum.split("::").pop() === t.name)
          .map((s) => `${s.file}:${s.line}`))], // a site is counted once, however many leads name it
        nonExhaustive: !!t.nonExhaustive,
      } : null,
      lists: en ? SOURCE_TRAITS.filter((n) => (n === "ALL" ? (t.consts ?? []).includes("ALL")
        : n === "as_str" ? (t.methods ?? []).some((m) => (m.name ?? m) === "as_str")
          : t.impls.includes(n))) : null,
    };
  }

  // ---- per crate --------------------------------------------------------------------------------------------
  const crateNames = [...new Set(types.map(pkgOf))];
  const coupling = [];
  const pairs = new Map();
  for (const e of model.edges) {
    const from = crateOf(e.from), to = crateOf(e.to);
    if (from === to) continue;
    const k = `${from}\u0000${to}`;
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  }
  for (const [k, count] of pairs) {
    const [from, to] = k.split("\u0000");
    coupling.push({ from, to, count, vendor: vendor != null && to === vendor && from !== vendor });
  }
  const memo = new Map();
  const layerOf = (c, stack = new Set()) => {
    if (memo.has(c)) return memo.get(c);
    if (stack.has(c)) return 0; // a cycle: the back edge adds no layer
    stack.add(c);
    const deps = coupling.filter((p) => p.from === c).map((p) => p.to);
    const l = deps.length ? 1 + Math.max(...deps.map((d) => layerOf(d, stack))) : 0;
    stack.delete(c);
    memo.set(c, l);
    return l;
  };

  const dupNames = groupNames(types, pkgOf);
  const dupPairs = structPairs(types);
  const crates = {};
  for (const c of crateNames) {
    const ts = types.filter((t) => pkgOf(t) === c);
    const guardMix = { open: 0, mixed: 0, private: 0, sealed: 0 };
    for (const t of ts) if (perType[t.id].guard) guardMix[perType[t.id].guard]++;
    const withInv = ts.filter((t) => (t.invariants?.length ?? 0) > 0);
    const fields = ts.filter((t) => !isError(t)).flatMap((t) => t.fields);
    const enumNames = new Set(ts.filter((t) => t.kind === "enum").map((t) => t.name));
    crates[c] = {
      types: ts.length,
      guardMix,
      openInvShare: withInv.length ? withInv.filter((t) => perType[t.id].openInv).length / withInv.length : null,
      unbranded: fields.length ? fields.filter(unbrandedField).length / fields.length : null,
      aliased: fields.length ? fields.filter(aliasedField).length / fields.length : null,
      wildcards: smells.filter((s) => s.id === "S3" && s.enum && enumNames.has(s.enum.split("::").pop())).length,
      dupNames: dupNames.filter((d) => ts.some((t) => t.name === d.name)).length,
      errorTypes: ts.filter(isError).length,
      layer: layerOf(c),
    };
  }

  // ---- primitives -------------------------------------------------------------------------------------------
  const rows = new Map();
  const rowFor = (p) => { if (!rows.has(p)) rows.set(p, { prim: p, total: 0, byCrate: {}, units: {}, meanings: new Set() }); return rows.get(p); };
  for (const t of types) {
    if (t.kind === "alias" || isError(t)) continue;
    for (const f of t.fields) {
      const prims = new Set([...(f.prims ?? []), ...(f.refs ?? []).flatMap((r) => (aliasOf(r)?.prims ?? [aliasOf(r)?.target]))]
        .filter((p) => BARE.has(p)));
      const key = f.name.toLowerCase().replace(UNIT, "");
      const unit = f.name.toLowerCase().match(UNIT)?.[1];
      for (const p of prims) {
        const row = rowFor(p);
        const c = pkgOf(t);
        row.total++;
        row.byCrate[c] ??= { fields: 0, meanings: new Map() };
        row.byCrate[c].fields++;
        row.byCrate[c].meanings.set(key, unit ? `${key}_${unit}` : key); // the label carries the unit suffix
        row.meanings.add(key);
        if (unit) row.units[unit] = (row.units[unit] ?? 0) + 1;
      }
    }
  }
  const primRows = [...rows.values()].sort((a, b) => b.total - a.total || a.prim.localeCompare(b.prim)).map((r) => ({
    prim: r.prim, total: r.total, meanings: r.meanings.size, units: r.units,
    byCrate: Object.fromEntries(Object.entries(r.byCrate).map(([c, v]) => [c, { fields: v.fields, meanings: v.meanings.size,
      keys: [...v.meanings.values()].sort() }])),
  }));

  return {
    types: perType,
    crates,
    coupling: coupling.sort((a, b) => b.count - a.count || a.from.localeCompare(b.from)),
    prims: { rows: primRows },
    dups: { names: dupNames, pairs: dupPairs },
  };
}

/** Same type name in two or more crates: {name, ids}. */
function groupNames(types, pkgOf) {
  const m = new Map();
  for (const t of types) (m.get(t.name) ?? m.set(t.name, []).get(t.name)).push(t);
  return [...m].filter(([, ts]) => new Set(ts.map(pkgOf)).size >= 2)
    .map(([name, ts]) => ({ name, ids: ts.map((t) => t.id) }));
}

/** Structs with at least 4 fields whose field-name sets overlap at Jaccard ≥ 0.7: {a, b, jaccard}. */
function structPairs(types) {
  const sets = types.filter((t) => t.kind === "struct" && t.fields.length >= 4)
    .map((t) => ({ id: t.id, names: new Set(t.fields.map((f) => f.name)) }));
  const out = [];
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i].names, b = sets[j].names;
      const inter = [...a].filter((n) => b.has(n)).length;
      const jaccard = inter / (a.size + b.size - inter);
      if (jaccard >= 0.7) out.push({ a: sets[i].id, b: sets[j].id, jaccard });
    }
  }
  return out;
}
