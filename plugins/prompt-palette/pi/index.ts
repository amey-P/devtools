// @ts-nocheck
// Pi adapter for the prompt palette. Keeps the stash in module scope so drafts survive
// session replacement (/new, /resume, /fork), where Pi re-runs the factory from the cached
// module. /reload clears the module and session_shutdown clears the stash. Each Pi process
// has its own copy.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  CURSOR_MARKER,
  decodePrintableKey,
  matchesKey,
  renderFakeCursor,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { createPromptPaletteExtension } from "./extension.mjs";
import { createDraftStash } from "./stash.mjs";

const stash = createDraftStash();

export default function promptPaletteExtension(pi: ExtensionAPI) {
  createPromptPaletteExtension(pi, {
    stash,
    ui: {
      truncateToWidth,
      visibleWidth,
      wrapTextWithAnsi,
      stripTerminalSequences,
      matchesKey,
      decodePrintableKey,
      CURSOR_MARKER,
      renderFakeCursor,
    },
  });
}
