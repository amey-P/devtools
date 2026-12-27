// Hand-written types for the space-tree mod (dev-only: tsc reads it, the installers don't copy it).
// The shared fixes to Herdr's own types are in /types/herdr.d.ts.

/** theme(): color name → hex color. */
export type Theme = Record<string, import("gpui-kit").Color>;
