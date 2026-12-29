// Invented shop repository and tricky-but-honest bead list for the bead+git preview and verification.
// Everything here is made up; no personal projects, paths, bead titles or commit messages.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const PREVIEW_FIXTURE = true;

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete gitEnv[name];
let clock = Math.floor(Date.now() / 1000) - 4 * 3600;

const PALETTES = {
  dark: { background: "#181818", chrome: "#1c1c1c", surface: "#212121", raised: "#292929", border: "#414141", hover: "#303030",
    selected: "#383838", foreground: "#eeeeee", muted: "#cacaca", dim: "#ababab", lane: "#878787", accent: "#96baff", ring: "#96baff",
    error: "#ff9999", added: "#87d9a3", blocked: "#f2c16f" },
  light: { background: "#fafafa", chrome: "#f5f5f5", surface: "#ffffff", raised: "#ededed", border: "#cdcdcd", hover: "#e9e9e9",
    selected: "#dedede", foreground: "#202020", muted: "#494949", dim: "#5d5d5d", lane: "#787878", accent: "#3459af", ring: "#3459af",
    error: "#a12331", added: "#176438", blocked: "#794700" },
};

/** One invented workspace per preview process, reused by scenes but never written by the mods. */
let shared = null;
function workspace() {
  if (shared) return shared;
  const root = realpathSync(mkdtempSync(join(tmpdir(), "herdr-beads-git-preview-")));
  const git = (dir, ...args) => execFileSync("git", args, { cwd: join(root, dir), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...gitEnv, GIT_AUTHOR_DATE: ++clock + " +0000", GIT_COMMITTER_DATE: clock + " +0000" } }).trim();
  const write = (path, text) => writeFileSync(join(root, path), text);
  const commit = (dir, file, message) => { write(join(dir, file), message + "\n"); git(dir, "add", file); git(dir, "commit", "-qm", message); return git(dir, "rev-parse", "HEAD"); };

  git(".", "init", "-q", "--bare", "hub.git");
  git(".", "init", "-q", "-b", "main", "shop");
  const first = commit("shop", "a.txt", "Open the shop");
  git("shop", "tag", "v1");
  git("shop", "switch", "-q", "-c", "cart");
  commit("shop", "cart.txt", "Add the cart");
  git("shop", "switch", "-q", "main");
  git("shop", "merge", "-q", "--no-ff", "-m", "Merge branch 'cart'", "cart");
  const merge = git("shop", "rev-parse", "HEAD");
  git("shop", "remote", "add", "origin", join(root, "hub.git"));
  git("shop", "push", "-q", "-u", "origin", "main");
  git("shop", "branch", "docs", first);
  git("shop", "switch", "-q", "-c", "bead/shop-1");
  const checkout = commit("shop", "checkout.txt", "Checkout the basket (shop-1)");
  git("shop", "switch", "-q", "main");
  git("shop", "worktree", "add", "-q", "-b", "search", "../search");
  const searchCommit = commit("search", "search.txt", "Index the shelves (shop-2)");
  write("search/search.txt", "Index the shelves\nby aisle\n");
  git("shop", "worktree", "add", "-q", "../docs", "docs");
  const local = commit("shop", "price.txt", "Round prices to the penny");
  write("shop/a.txt", "stashed\n");
  git("shop", "stash", "push", "-q", "-m", "half a banner");
  write("shop/a.txt", "Open the shop\nwith a banner\n");

  // A repository without beads, for the empty states.
  git(".", "init", "-q", "-b", "main", "plain");
  commit("plain", "notes.txt", "Start the plain project");

  shared = { root, shop: join(root, "shop"), search: join(root, "search"), docs: join(root, "docs"), plain: join(root, "plain"),
    first, merge, checkout, searchCommit, local, hub: join(root, "hub.git") };
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
  return shared;
}

const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
/** Invented beads: a goal with one running and two blocked children, one ready pair, closed work, a finished goal. */
function beads() {
  const day = 86400000, min = 60000;
  return [
    { id: "shop-e", title: "Launch the shop", status: "open", priority: 1, issue_type: "epic", labels: ["launch"], created_at: iso(5 * day), updated_at: iso(20 * min), description: "The first opening." },
    { id: "shop-1", title: "Checkout the basket", status: "in_progress", priority: 1, issue_type: "task", parent: "shop-e", labels: ["ui"], created_at: iso(4 * day), updated_at: iso(3 * min), started_at: iso(12 * min), comment_count: 2,
      description: "Let a gift arrive in the basket and walk through a purchase.\n\nKeep the steps short and say what went wrong.", design: "One form, server-rendered, with a clear total.", acceptance_criteria: "Total shows tax and delivery." },
    { id: "shop-2", title: "Index the shelves", status: "open", priority: 2, issue_type: "task", parent: "shop-e", labels: ["search"], created_at: iso(3 * day), updated_at: iso(40 * min),
      description: "Search finds an aisle by name." },
    { id: "shop-3", title: "Fix the checkout total", status: "open", priority: 0, issue_type: "bug", parent: "shop-e", labels: ["ui", "money"], created_at: iso(2 * day), updated_at: iso(35 * min),
      dependencies: [{ issue_id: "shop-3", depends_on_id: "shop-1", type: "blocks" }], description: "Tax was added twice when a discount applied." },
    { id: "shop-4", title: "Write the returns policy", status: "open", priority: 1, issue_type: "task", parent: "shop-e", created_at: iso(2 * day), updated_at: iso(50 * min),
      dependencies: [{ issue_id: "shop-4", depends_on_id: "shop-1", type: "blocks" }, { issue_id: "shop-4", depends_on_id: "shop-2", type: "blocks" }] },
    { id: "shop-9", title: "Announce the opening", status: "open", priority: 3, issue_type: "task", labels: ["launch"], created_at: iso(day), updated_at: iso(90 * min) },
    { id: "shop-5", title: "Set up the till", status: "closed", priority: 2, issue_type: "task", parent: "shop-e", created_at: iso(6 * day), updated_at: iso(day), closed_at: iso(day), close_reason: "Done" },
    { id: "shop-6", title: "Pick a shop name", status: "closed", priority: 2, issue_type: "task", parent: "shop-e", created_at: iso(6 * day), updated_at: iso(2 * day), closed_at: iso(2 * day), close_reason: "The sign is up" },
    { id: "shop-p", title: "Polish the storefront", status: "open", priority: 2, issue_type: "epic", labels: ["polish"], created_at: iso(8 * day), updated_at: iso(2 * day) },
    { id: "shop-p.1", title: "Paint the sign", status: "closed", priority: 2, issue_type: "task", parent: "shop-p", created_at: iso(7 * day), updated_at: iso(2 * day), closed_at: iso(2 * day), close_reason: "Painted" },
  ];
}

const ok = (value) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
const fail = (text) => ({ code: 1, stdout: "", stderr: text });

/** A made-up bd over one bead list, plus real git for a temp repository. */
function ioFor(ws, { error = null } = {}) {
  const list = beads();
  const isParent = (id) => list.some((b) => b.parent === id);
  const readyIds = () => list.filter((b) => b.status === "open" && !isParent(b.id) && (b.dependencies ?? []).every((d) => list.find((b2) => b2.id === d.depends_on_id)?.status === "closed")).map((b) => b.id);
  const inRepo = (cwd) => cwd === ws.shop || cwd.startsWith(ws.shop + "/") || cwd === ws.search || cwd.startsWith(ws.search + "/") || cwd === ws.docs || cwd.startsWith(ws.docs + "/");
  const bd = (args, cwd) => {
    if (args.includes("--version")) return ok("bd 1.3.4\n");
    if (args[0] === "where") return inRepo(cwd) ? ok({ path: join(ws.shop, ".beads"), prefix: "shop" }) : fail(JSON.stringify({ error: "no_beads_directory" }));
    if (error) return fail(error);
    if (args[0] === "list") {
      if (!inRepo(cwd)) return fail(JSON.stringify({ error: "no_beads_directory" }));
      const at = args.indexOf("--id");
      const rows = at >= 0 ? list.filter((b) => b.id === args[at + 1]) : list;
      return ok(rows);
    }
    if (args[0] === "ready") return ok(inRepo(cwd) ? readyIds().map((id) => ({ id })) : []);
    if (!inRepo(cwd)) return fail("not in the shop");
    const id = args[1], bead = list.find((b) => b.id === id);
    if (!bead) return fail(`no bead ${id}`);
    if (args[0] === "update" && args.includes("--claim")) { bead.status = "in_progress"; bead.started_at = new Date().toISOString(); return ok(""); }
    if (args[0] === "update" && args.includes("--priority")) { bead.priority = Number(args[args.indexOf("--priority") + 1]); return ok(""); }
    if (args[0] === "close") { bead.status = "closed"; bead.closed_at = new Date().toISOString(); bead.close_reason = (args.find((a) => a.startsWith("--reason=")) ?? "--reason=").slice(9); return ok(""); }
    if (args[0] === "reopen") { bead.status = "open"; bead.closed_at = null; bead.close_reason = null; return ok(""); }
    return ok("");
  };
  const exec = async (cmd, args, opts = {}) => {
    const cwd = opts.cwd ?? ws.shop;
    if (String(cmd).split("/").pop() === "git" || cmd === "git") {
      const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 26, env: gitEnv });
      return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    }
    return bd(args, cwd);
  };
  return { exec, list };
}

function panesFor(ws) {
  return [
    { terminal: "term1", pane: "p1", tab: "t1", cwd: ws.shop, status: "working", program: { agent: true, name: "Claude" }, title: "Claude Code", focused: true, space: "s1", tab_name: "shop", space_name: "shop" },
    { terminal: "term2", pane: "p2", tab: "t1", cwd: ws.search, status: "blocked", program: { agent: true, name: "Codex" }, title: "Codex blocked on a question", focused: false, space: "s1", tab_name: "shop", space_name: "shop" },
  ];
}
const spacesFor = (ws) => [{ id: "s1", name: "shop", active: true, folder: ws.shop, machine: null, tabs: [{ id: "t1", name: "shop" }] }];

async function mountMod(ctx, { mod, name, props, rootId, size, openBody = false, after = null, error = null, plainFolder = false, targetFolder = null }) {
  const ws = workspace();
  const { exec } = ioFor(ws, { error });
  const folder = plainFolder ? ws.plain : targetFolder ? ws[targetFolder] : ws.shop;
  const panes = panesFor(ws);
  const focused = { tab: "t1", pane: "p1", terminal: "term1", cwd: folder };
  const theme = (ctx.theme === "light" ? PALETTES.light : PALETTES.dark);
  const host = await ctx.load(resolve(REPO_ROOT, mod), {
    name,
    now: Date.now(),
    herdr: {
      exec,
      theme: () => theme,
      settings: () => ({ zoom: 1, font_family: "Geist Mono" }),
      window: () => ({ platform: "macos", visible: true, active: true, fullscreen: false }),
      panes: () => panes,
      terminals: () => panes,
      spaces: () => spacesFor(ws),
      focused: () => focused,
      layoutOptions: () => ({ reduce_motion: false }),
    },
  });
  host.state.viewport = size;
  const copy = await host.open({ ...(plainFolder || targetFolder ? { folder } : {}), ...props }, rootId ?? name);
  await copy.sendRoot("on_size_change", size);
  await host.settle();
  if (openBody) {
    await copy.click("git-strip");
    await host.settle();
  }
  if (after) await after({ host, copy, ws, size });
  await host.settle();
  if (copy.dirty) copy.draw();
  await host.settle();
  return { host, copy };
}

const SID = { width: 248, height: 620 };
const scene = (title, group, size, mod, name, props, more = {}) => ({
  title, group, size, modDir: resolve(REPO_ROOT, mod),
  mount: (ctx) => mountMod(ctx, { mod, name, props, size, ...more }),
});

export default {
  title: "Beads + Git · live preview",
  openTargets: { beads: "beads-board", git: "git-window" },
  scenes: {
    "beads-sidebar": scene("Beads sidebar · 248", "sidebar", SID, "herdr-beads", "beads", { sidebar: true, block: "board" }),
    "beads-sidebar-rail": scene("Beads rail · 44", "sidebar", { width: 44, height: 260 }, "herdr-beads", "beads", { sidebar: true, block: "board" }),
    "beads-sidebar-short": scene("Beads sidebar · short", "sidebar", { width: 248, height: 180 }, "herdr-beads", "beads", { sidebar: true, block: "board" }),
    "beads-sidebar-empty": scene("Beads sidebar · no beads", "sidebar", { width: 248, height: 180 }, "herdr-beads", "beads", { sidebar: true, block: "board" }, { plainFolder: true }),
    "beads-board": scene("Beads board · 1400", "window", { width: 1400, height: 900 }, "herdr-beads", "beads", { sel: "shop-1", overlay: "o1" }),
    "beads-board-narrow": scene("Beads board · narrow 1000", "window", { width: 1000, height: 900 }, "herdr-beads", "beads", { sel: "shop-1", overlay: "o1" }),
    "beads-board-error": scene("Beads board · bd refused", "window", { width: 1400, height: 900 }, "herdr-beads", "beads", { sel: "shop-1", overlay: "o1" }, { error: "Error: database is locked" }),
    "git-sidebar": scene("Git sidebar · 248 open", "sidebar", { width: 248, height: 620 }, "herdr-git", "git", { sidebar: true, open: true }, { openBody: true }),
    "git-sidebar-closed": scene("Git strip · closed", "sidebar", { width: 248, height: 160 }, "herdr-git", "git", { sidebar: true }),
    "git-sidebar-rail": scene("Git rail · 44", "sidebar", { width: 44, height: 260 }, "herdr-git", "git", { sidebar: true }),
    "git-window": scene("Git window · worktrees", "window", { width: 1200, height: 800 }, "herdr-git", "git", {}),
    "git-window-detail": scene("Git window · one checkout", "window", { width: 1200, height: 800 }, "herdr-git", "git", {}, { targetFolder: "search" }),
  },
};
