// Hand-written types for the beads mod (dev-only: tsc reads it, the installers don't copy it).

/** What `exec` resolves with. */
export interface ExecResult { code: number; stdout: string; stderr: string }
/** Runs a program with these args in a folder. Rejects when the program can't start. */
export type Exec = (argv: string[], cwd: string) => Promise<ExecResult>;
/** Runs git in the repo's own folder. */
export type RunIn = (args: string[]) => Promise<ExecResult>;

/** The columns, in display order (COLUMNS in model.js). */
export type Column = "run" | "ready" | "blocked" | "closed";

/** One bead, from `bd list --all --brief --json`. Times are seconds since the epoch. Owner and author names are never kept. */
export interface Bead {
  id: string;
  title: string;
  /** bd's own word: open, in_progress, blocked, deferred, closed, … */
  status: string;
  /** 0 (highest) to 4. */
  priority: number;
  type: string;
  assignee: string | null;
  labels: string[];
  created: number;
  updated: number;
  started: number | null;
  closed: number | null;
  /** Parent bead's ID (a parent-child dependency). */
  parent: string | null;
  /** IDs this bead waits on (`blocks` and bd's other blocking types), open or closed. */
  waitsOn: string[];
  comments: number;
  closeReason: string | null;
}

/** Fields read only for the selected bead. */
export interface BeadDetail {
  id: string;
  description: string;
  design: string;
  acceptance: string;
  notes: string;
  closeReason: string | null;
}

/** Where a folder's beads live (`bd where --json`). */
export interface Where {
  /** The `.beads` folder, shared by linked worktrees. */
  path: string;
  /** ID prefix without the dash. */
  prefix: string;
}

/** One good read. */
export interface Snapshot {
  where: Where;
  beads: Bead[];
  /** IDs from `bd ready`. */
  ready: Set<string>;
  /** When it was read, ms. */
  at: number;
}

export type Failure = "no-bd" | "failed";
/** What the surfaces draw. `stale` keeps the last good snapshot next to the error. */
export type BeadsState =
  | { kind: "loading" }
  | { kind: "no-repo" }
  | { kind: "no-beads" }
  | { kind: "error"; why: Failure; error: string }
  | { kind: "ready"; snap: Snapshot }
  | { kind: "stale"; snap: Snapshot; why: Failure; error: string };

export interface Progress { closed: number; total: number }
export type Counts = Record<Column, number> & { total: number };
/** A bead with children, shown as a filter. */
export interface Epic { bead: Bead; progress: Progress; /** Open itself, with every descendant closed. */ finished: boolean }

/** Why a bead is in Blocked: open blockers, or bd's own reason when there are none (deferred, blocked by hand, blocked parent). */
export type Waiting =
  | { kind: "beads"; blockers: Bead[] }
  | { kind: "parent"; parent: Bead }
  | { kind: "status"; status: string };

export interface Dependent { bead: Bead; /** Other open blockers it has besides this bead. */ others: number }

/** Filters for `view()`. */
export interface Filter { epic: string | null; readyOnly: boolean; query: string }

/** The indexed model, built once per snapshot (buildModel). Every surface reads this; nothing else counts beads. */
export interface Model {
  snap: Snapshot;
  byId: ReadonlyMap<string, Bead>;
  /** Items only (no parents), sorted for display. */
  columns: Record<Column, Bead[]>;
  counts: Counts;
  epics: Epic[];
  isParent(id: string): boolean;
  /** null for a parent or an unknown ID. */
  columnOf(id: string): Column | null;
  waiting(id: string): Waiting | null;
  dependents(id: string): Dependent[];
  /** Dependents that become unblocked when this closes. */
  unblocks(id: string): Bead[];
  /** Direct children. */
  children(id: string): Bead[];
  /** The ID without the repo prefix. */
  short(id: string): string;
}

export interface View { columns: Record<Column, Bead[]>; counts: Counts; /** Any filter is on. */ filtered: boolean }

/** A commit that names a bead, newest first per bead. */
export interface CommitLink { hash: string; at: number; subject: string }
/** Bead ID → commits. */
export type CommitLinks = ReadonlyMap<string, readonly CommitLink[]>;
