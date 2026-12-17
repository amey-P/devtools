// Fixture fleets for the Fleet headless harness.
// Each fixture returns the inputs Fleet reads from its host: terminals(), agents(), spaces(), etc.

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true, shell: false };
const PI = { key: "pi", name: "pi", icon: "icons/pi.svg", tint: false, agent: true, shell: false };
const SHELL = { key: "shell", name: "zsh", icon: "icons/shell.svg", tint: true, agent: false, shell: true };

/**
 * @param {string} address
 * @param {Record<string, any>} [o]
 */
export function makeTerm(address, o = {}) {
  const now = o.now ?? Date.now();
  const status = o.status ?? "idle";
  const program = o.program ?? CLAUDE;
  return {
    address,
    state: o.state ?? "live",
    argv: o.argv ?? [program.key, "--model", "opus", "--effort", "high"],
    labels: o.labels ?? {},
    parent: o.parent ?? null,
    name: o.name ?? null,
    template: o.template ?? null,
    status,
    report: o.report === null ? null : {
      app: program.key === "claude" ? "claude-code" : program.key,
      state: status,
      msg: o.msg ?? null,
      kind: o.kind ?? null,
      progress: o.progress ?? null,
      title: o.title ?? null,
    },
    program,
    reported: o.reported ?? true,
    turn: o.turn ?? 1,
    created_ms: o.created_ms ?? now - 600000,
    status_ms: o.status_ms ?? now - 300000,
    finished_ms: o.finished_ms ?? null,
    reason: o.reason ?? null,
    exit_code: o.exit_code ?? null,
    keep: Boolean(o.keep),
    notify: Boolean(o.notify),
    cwd: o.cwd ?? "/home/verify/app",
    title: o.title ?? "Work",
    foreground: o.foreground ?? { argv: [program.key], cwd: o.cwd ?? "/home/verify/app" },
    first_message: o.first_message ?? { sent: true },
    ...o,
  };
}

const space = (id, name, tabs, o = {}) => ({ id, name, machine: o.machine ?? null, branch: o.branch ?? null, active: Boolean(o.active), tabs });

function baseSpaces() {
  return [
    space("s1", "web", [{ id: "tab1", name: "1", index: 1 }], { branch: "main", active: true }),
    space("s2", "docs", [{ id: "tab2", name: "main", index: 1 }], { branch: "docs" }),
    space("s3", "scratch", [{ id: "tab3", name: "1", index: 1 }]),
  ];
}

function baseMachines() {
  return [{ name: null, layout: "ready" }];
}

/** No agents and no spaces: the empty state. */
export function empty() {
  return { terminals: [], agents: [], spaces: [], machines: baseMachines(), screens: {} };
}

/** A lead agent with a headless blocked worker, plus a second space with one idle agent and an empty space. */
export function overview() {
  const now = Date.now();
  const spaces = baseSpaces();
  const terminals = [
    makeTerm("t1", {
      now,
      status: "working",
      program: CLAUDE,
      argv: ["claude", "--model", "opus", "--effort", "high", "Implement the verification skill carefully"],
      msg: "Mapping the mod",
      title: "Fleet work",
      labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
      created_ms: now - 900000,
      status_ms: now - 120000,
    }),
    makeTerm("t2", {
      now,
      parent: "t1",
      status: "blocked",
      program: PI,
      argv: ["pi", "--model", "sonnet", "--effort", "low"],
      msg: "Waiting for approval",
      kind: "permission",
      title: "Sub-agent worker",
      created_ms: now - 600000,
      status_ms: now - 60000,
    }),
    makeTerm("t3", {
      now,
      status: "idle",
      program: CLAUDE,
      argv: ["claude", "--model", "haiku"],
      title: "Docs pass",
      labels: { "herdr.space": "s2", "herdr.tab": "tab2" },
      created_ms: now - 300000,
    }),
    makeTerm("t9", {
      now,
      status: null,
      program: SHELL,
      agent: false,
      reported: false,
      argv: ["zsh", "-l"],
      report: null,
      labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
    }),
  ];
  return {
    terminals,
    agents: [
      { address: "t1", space: "s1", tab: "tab1", pane: "p1", focused: true },
      { address: "t3", space: "s2", tab: "tab2", pane: "p2" },
    ],
    spaces,
    machines: baseMachines(),
    screens: {},
  };
}

/** Two agents that have exchanged a message and a note from hc. */
export function messages() {
  const now = Date.now();
  const f = overview();
  f.screens = {
    t1: "\n<hc>t2 pi is blocked (permission). See: hc read t2</hc>\n",
    t2: "\n<hc from=\"t1 Claude Code\" reach=\"hc send t1 when done\">Please check the login flow</hc>\n",
  };
  f.terminals = f.terminals.map((t) => (t.address === "t2" ? { ...t, turn: 2, now, status_ms: now - 30000 } : t));
  return f;
}

/** Messages that cross spaces: t1 (web) and t4 (docs). */
export function crossSpace() {
  const now = Date.now();
  const f = overview();
  f.terminals.push(makeTerm("t4", {
    now,
    status: "working",
    program: PI,
    argv: ["pi", "--model", "sonnet"],
    title: "Docs checker",
    labels: { "herdr.space": "s2", "herdr.tab": "tab2" },
  }));
  f.agents.push({ address: "t4", space: "s2", tab: "tab2", pane: "p3" });
  f.screens = {
    t4: "\n<hc from=\"t1 Claude Code\" reach=\"hc send t1 when done\">Cross-space status?</hc>\n",
  };
  return f;
}

/** A larger fleet that cannot fit a small window: forces automatic scoping. */
export function wide() {
  const now = Date.now();
  const spaces = baseSpaces();
  const terminals = [];
  const agents = [];
  for (let i = 0; i < 6; i++) {
    const addr = `t1${i}`;
    const sid = i < 3 ? "s1" : "s2";
    const tab = i < 3 ? "tab1" : "tab2";
    terminals.push(makeTerm(addr, {
      now,
      status: i === 0 ? "blocked" : i === 1 ? "working" : "idle",
      program: i % 2 ? PI : CLAUDE,
      argv: [i % 2 ? "pi" : "claude", "--model", "opus", `Task number ${i} should be long enough`],
      title: `Agent ${i}`,
      labels: { "herdr.space": sid, "herdr.tab": tab },
      created_ms: now - 900000 + i * 10000,
    }));
    agents.push({ address: addr, space: sid, tab, pane: `p${i}` });
  }
  return { terminals, agents, spaces, machines: baseMachines(), screens: {} };
}

/**
 * A finished terminal summary as `hc ls --all --json` returns it (no report or live status).
 * @param {string} address
 * @param {Record<string, any>} [o]
 */
export function finishedSummary(address, o = {}) {
  const agent = o.agent ?? "claude-code";
  return {
    address,
    state: "finished",
    agent,
    name: o.name ?? null,
    parent: o.parent ?? null,
    labels: o.labels ?? {},
    title: o.title ?? null,
    cwd: o.cwd ?? "/home/verify/app",
    argv: o.argv ?? [agent],
    reason: o.reason ?? "exited",
    exit_code: o.exit_code ?? 0,
    finished_ms: o.finished_ms ?? null,
    created_ms: o.created_ms ?? null,
    ...o,
  };
}

/**
 * Live agents for polling, ending and activity checks: t1 working with headless child t2, docs t3
 * idle, plus one older finished card (t8, not recently seen ending) from `hc ls --all --json`.
 */
export function liveUpdates() {
  const now = Date.now();
  const spaces = baseSpaces();
  const terminals = [
    makeTerm("t1", {
      now,
      status: "working",
      program: CLAUDE,
      argv: ["claude", "--model", "opus", "--effort", "high", "Keep live updates visible"],
      msg: "Watching agents",
      title: "Fleet live",
      labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
      created_ms: now - 900000,
      status_ms: now - 120000,
    }),
    makeTerm("t2", {
      now,
      parent: "t1",
      status: "blocked",
      program: PI,
      argv: ["pi", "--model", "sonnet", "--effort", "low"],
      msg: "Waiting for approval",
      kind: "permission",
      title: "Sub-agent worker",
      created_ms: now - 600000,
      status_ms: now - 60000,
    }),
    makeTerm("t3", {
      now,
      status: "idle",
      program: CLAUDE,
      argv: ["claude", "--model", "haiku"],
      title: "Docs pass",
      labels: { "herdr.space": "s2", "herdr.tab": "tab2" },
      created_ms: now - 300000,
      status_ms: now - 180000,
    }),
  ];
  return {
    terminals,
    agents: [
      { address: "t1", space: "s1", tab: "tab1", pane: "p1", focused: true },
      { address: "t3", space: "s2", tab: "tab2", pane: "p2" },
    ],
    spaces,
    machines: baseMachines(),
    finished: [
      finishedSummary("t8", {
        agent: "claude-code",
        name: "Old runner",
        title: "Old runner",
        labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
        reason: "exited",
        exit_code: 0,
      }),
    ],
    screens: {},
  };
}

/**
 * Dossier field fixture: t1 working with report progress and a permission mode, headless blocked
 * child t2 with a permission tag, plus a finished t4 in docs (shown after `f`) with reason/exit.
 */
export function dossierFields() {
  const now = Date.now();
  const spaces = baseSpaces();
  const terminals = [
    makeTerm("t1", {
      now,
      status: "working",
      program: CLAUDE,
      argv: ["claude", "--model", "opus", "--effort", "high", "--permission-mode", "acceptEdits", "Implement the verification skill carefully"],
      msg: "Mapping the mod",
      progress: 63,
      title: "Fleet work",
      labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
      created_ms: now - 900000,
      status_ms: now - 120000,
    }),
    makeTerm("t2", {
      now,
      parent: "t1",
      status: "blocked",
      program: PI,
      argv: ["pi", "--model", "sonnet", "--effort", "low"],
      msg: "Waiting for approval",
      kind: "permission",
      title: "Sub-agent worker",
      created_ms: now - 600000,
      status_ms: now - 60000,
    }),
  ];
  return {
    terminals,
    agents: [{ address: "t1", space: "s1", tab: "tab1", pane: "p1", focused: true }],
    spaces,
    machines: baseMachines(),
    finished: [
      finishedSummary("t4", {
        agent: "claude-code",
        name: "Ended worker",
        title: "Ended worker",
        labels: { "herdr.space": "s2", "herdr.tab": "tab2" },
        reason: "killed",
        exit_code: 137,
      }),
    ],
    screens: {},
  };
}

/**
 * Remote and unplaced topology: local web/docs/stray agents, remote machine pi with a space
 * (pi/t7 parent of headless pi/t8 via bare parent "t7") and a stray pi/t5, plus messages that
 * produce local inbound/outbound stubs and a remote-qualified stub.
 */
export function remoteUnplaced() {
  const now = Date.now();
  const spaces = [
    ...baseSpaces(),
    space("pi/s9", "box", [{ id: "pi/x1", name: "1", index: 1 }], { machine: "pi", branch: "remote-main" }),
  ];
  const terminals = [
    makeTerm("t1", {
      now,
      status: "working",
      program: CLAUDE,
      argv: ["claude", "--model", "opus", "--effort", "high", "Local lead"],
      msg: "Local work",
      title: "Local lead",
      labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
      created_ms: now - 900000,
      status_ms: now - 120000,
    }),
    makeTerm("t3", {
      now,
      status: "idle",
      program: CLAUDE,
      argv: ["claude", "--model", "haiku"],
      title: "Docs pass",
      labels: { "herdr.space": "s2", "herdr.tab": "tab2" },
      created_ms: now - 300000,
    }),
    makeTerm("t5", {
      now,
      status: "idle",
      program: PI,
      argv: ["pi", "--model", "sonnet"],
      title: "Local stray",
      created_ms: now - 200000,
    }),
    makeTerm("pi/t7", {
      now,
      status: "working",
      program: CLAUDE,
      argv: ["claude", "--model", "opus", "Remote parent"],
      msg: "Remote work",
      title: "Remote parent",
      labels: { "herdr.space": "pi/s9", "herdr.tab": "pi/x1" },
      created_ms: now - 800000,
      status_ms: now - 100000,
    }),
    makeTerm("pi/t8", {
      now,
      parent: "t7",
      status: "blocked",
      program: PI,
      argv: ["pi", "--model", "sonnet"],
      msg: "Remote wait",
      kind: "permission",
      title: "Remote kid",
      created_ms: now - 400000,
      status_ms: now - 50000,
    }),
    makeTerm("pi/t5", {
      now,
      status: "idle",
      program: PI,
      argv: ["pi", "--model", "haiku"],
      title: "Remote stray",
      created_ms: now - 100000,
    }),
  ];
  return {
    terminals,
    agents: [
      { address: "t1", space: "s1", tab: "tab1", pane: "p1", focused: true },
      { address: "t3", space: "s2", tab: "tab2", pane: "p2" },
      { address: "pi/t7", space: "pi/s9", tab: "pi/x1", pane: "p3" },
    ],
    spaces,
    machines: baseMachines(),
    finished: [],
    screens: {
      t1: '\n<hc from="pi/t7 Claude Code">Remote hello</hc>\n',
      t3: '\n<hc from="t1 Claude Code">Local handoff</hc>\n',
      "pi/t7": '\n<hc from="t5 Claude Code">From unplaced</hc>\n',
    },
  };
}

/**
 * Dense fan: parent p with nine headless children, more than MAX_FAN, so the layout wraps them
 * into three trunked columns in web (s1).
 */
export function denseFan() {
  const now = Date.now();
  const spaces = baseSpaces();
  const terminals = [
    makeTerm("p", {
      now,
      status: "working",
      program: CLAUDE,
      argv: ["claude", "--model", "opus", "Fan lead"],
      title: "Fan lead",
      labels: { "herdr.space": "s1", "herdr.tab": "tab1" },
      created_ms: now - 900000,
      status_ms: now - 120000,
    }),
  ];
  const agents = [{ address: "p", space: "s1", tab: "tab1", pane: "p0", focused: true }];
  for (let i = 0; i < 9; i++) {
    const addr = `k${i}`;
    terminals.push(makeTerm(addr, {
      now,
      parent: "p",
      status: i % 3 === 0 ? "blocked" : "idle",
      program: i % 2 ? PI : CLAUDE,
      argv: [i % 2 ? "pi" : "claude", "--model", "sonnet", `Kid ${i} task long enough`],
      title: `Fan kid ${i}`,
      created_ms: now - 700000 + i * 1000,
    }));
  }
  return { terminals, agents, spaces, machines: baseMachines(), screens: {} };
}

export const FIXTURES = { empty, overview, messages, crossSpace, wide, liveUpdates, dossierFields, remoteUnplaced, denseFan };
