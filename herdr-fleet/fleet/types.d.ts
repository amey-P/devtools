// Hand-written types for the fleet mod (dev-only: tsc reads it, the installers don't copy it).

/** theme(): color name → hex color. */
export type Theme = Record<string, import("gpui-kit").Color>;

/** One core terminal in Fleet's terms (tree.js normalize()). */
export interface Term {
  address: string;
  machine: string | null;
  parent: string | null;
  name: string | null;
  template: string | null;
  argv: string[];
  cwd: string | null;
  labels: Record<string, string>;
  live: boolean;
  /** The agent's word: idle, working, done, blocked, error; null if it never said or it ended. */
  status: string | null;
  report: { msg: string | null; kind: string | null; progress: number | null; title: string | null } | null;
  app: string | null;
  program: { key: string; name: string; icon: string | null; tint: boolean; agent: boolean; shell: boolean } | null;
  agent: boolean;
  shell: boolean;
  title: string | null;
  created: number | null;
  finished: number | null;
  statusAt: number | null;
  reason: string | null;
  exit: number | null;
  turn: number;
  keep: boolean;
  notify: boolean;
  foreground: string[] | null;
  where: string | null;
  firstMessage: { sent: boolean; reason?: string | null; started?: boolean | null } | null;
}

export interface Node {
  kind: "machine" | "space" | "tab" | "agent";
  id: string;
  label: string;
  /** Most urgent state in this subtree. */
  rollup: string | null;
  /** Agents in this subtree (an agent counts itself). */
  count: number;
  depth: number;
  children: Node[];
  // agent
  term?: Term;
  pane?: string | null;
  pinned?: boolean;
  focused?: boolean;
  headless?: boolean;
  status?: string | null;
  // space
  branch?: string | null;
  active?: boolean;
  unplaced?: boolean;
  /** The one tab its agents are in, when the tab level was folded away. */
  tab?: string | null;
}

export interface Row {
  node: Node;
  /** Group nesting: machine 0, space 1, … */
  level: number;
  /** Tree lines in front of a sub-agent: "├", "└", "│" or "". */
  lines: string[];
}

export interface MessageEdge { from: string; to: string; count: number; last: number; text: string; latest: Message; position: number }

/** One `<hc>` block seen on a receiver's screen (messages.js). */
export interface Message {
  id: string;
  /** Sender address (qualified like the receiver), or null for a note from hc itself. */
  from: string | null;
  fromName: string | null;
  to: string;
  text: string;
  kind: "message" | "note";
  /** The `reach` attribute: how the sender asked to be answered. */
  reach: string | null;
  /** For notes: the terminal the note is about. */
  about: string | null;
  /** When Fleet first saw it (ms). */
  at: number;
}

/** State changes per address: [ms, state] pairs, oldest first (activity.js). */
export type History = Record<string, [number, string][]>;

/** A card on the canvas (graph.js layoutCanvas). */
export interface CanvasNode { id: string; x: number; y: number; w: number; h: number; area: string; tab: string | null; folded: boolean; hidden: number }
/** A space's faint area. */
export interface CanvasArea { id: string; label: string; branch: string | null; x: number; y: number; w: number; h: number; count: number; blocked: number; error: number }
export interface GraphEdge { from: string; to: string; kind: "parent" | "message"; count: number; last: number; text: string | null; /** Wrapped children: the x of the trunk they hang off. */ trunk?: number | null }
/**
 * A message to or from an agent in another space (space-scoped mode): card side → a chip at x1,y1.
 * The chip rect is left = x1 + 4, top = y1 - 12, height 24, width up to maxW (default 190), kept
 * inside the viewport width; when the right-hand lane is too narrow the chip sits below the cards.
 */
export interface Stub { grouped: boolean; latest: Message; position: number; local: string; far: string; space: string; spaceLabel: string; out: boolean; count: number; last: number; text: string; x0: number; y0: number; x1: number; y1: number; maxW?: number }

/** The expanded dossier footprint requested for one open agent card (graph.js). */
export interface OpenFootprint { id: string; w?: number; h?: number; minH?: number; maxH?: number }
/** The final expanded dossier rect in plane coordinates (graph.js layoutCanvas/layoutSpace). */
export interface OpenRect { id: string; x: number; y: number; w: number; h: number }
