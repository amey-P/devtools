// Pi prompt-palette extension: Ctrl+Shift+S parks/restores drafts, Ctrl+Shift+R opens the picker.
// In memory only: no config files, no stash files, read-only session history.
import { createCommandDiscovery } from "./commands.mjs";
import { extractSessionPrompts, scanOlderSessionPrompts } from "./history.mjs";
import { PICKER_BLOCKED, PICKER_OVERLAY_OPTIONS, createPicker } from "./picker.mjs";
import { STATUS_KEY, createDraftStash } from "./stash.mjs";

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @typedef {{
 *   registerShortcut: (key: string, options: { description?: string, handler: (ctx: any) => void | Promise<void> }) => void,
 *   on: (event: string, handler: (event: any, ctx: any) => void | Promise<void>) => void,
 *   getCommands?: () => import("./commands.mjs").PiCommandInfo[],
 * }} PromptPalettePiApi
 *
 * @typedef {Partial<import("./picker.mjs").PickerPrimitives>} PromptPaletteUiPrimitives
 *
 * @typedef {{
 *   stash?: ReturnType<typeof createDraftStash>,
 *   ui?: PromptPaletteUiPrimitives,
 *   commandTimeoutMs?: number,
 *   commandDiscovery?: ReturnType<typeof createCommandDiscovery>,
 * }} PromptPaletteOptions
 */

/**
 * @param {PromptPalettePiApi} pi
 * @param {PromptPaletteOptions} [options]
 */
export function createPromptPaletteExtension(pi, options = {}) {
  const stash = options.stash ?? createDraftStash();
  const uiPrimitives = options.ui ?? {};
  const discovery =
    options.commandDiscovery ??
    createCommandDiscovery({
      timeoutMs: options.commandTimeoutMs,
      getCommands: () => (typeof pi.getCommands === "function" ? pi.getCommands() : []),
    });
  let busy = false;
  /** @type {{ cancel?: () => void } | null} */
  let activePicker = null;

  /** @param {any} ctx */
  function isTui(ctx) {
    return ctx?.mode === "tui";
  }

  /** @param {any} ctx */
  function cwdOf(ctx) {
    return typeof ctx?.cwd === "string" ? ctx.cwd : "";
  }

  /**
   * @param {any} ctx
   * @param {string} message
   * @param {"info" | "warning" | "error"} [type]
   */
  function notify(ctx, message, type = "info") {
    try {
      ctx?.ui?.notify?.(message, type);
    } catch {
      // A closed TUI can refuse notifications; the editor and stash stay consistent.
    }
  }

  /** @param {any} ctx */
  function updateStatus(ctx) {
    const count = stash.count(cwdOf(ctx));
    try {
      ctx?.ui?.setStatus?.(STATUS_KEY, count > 0 ? `parked ${count}` : undefined);
    } catch {
      // Status is cosmetic.
    }
  }

  /**
   * @param {any} ctx
   * @param {unknown} result
   */
  function refusalMessage(ctx, result) {
    if (result && typeof result === "object" && "reason" in result) {
      const refusal = /** @type {{ reason: string, maxDrafts?: number, maxBytes?: number }} */ (result);
      if (refusal.reason === "full") {
        const max = refusal.maxDrafts ?? 100;
        return `Draft not parked: stack is full (${max} drafts)`;
      }
      if (refusal.reason === "oversize") {
        const kib = Math.round((refusal.maxBytes ?? 256 * 1024) / 1024);
        return `Draft not parked: larger than ${kib} KiB`;
      }
      if (refusal.reason === "empty") return "Draft not parked: empty";
      return "Draft not parked: invalid text";
    }
    return `Draft not parked in ${cwdOf(ctx)}`;
  }

  /**
   * Park the current editor text and clear the editor. Any refusal leaves the editor untouched.
   * @param {any} ctx
   * @param {string} current
   * @returns {boolean}
   */
  function parkDraft(ctx, current) {
    const cwd = cwdOf(ctx);
    const result = stash.push(cwd, current);
    if (!result.ok) {
      notify(ctx, refusalMessage(ctx, result), "warning");
      updateStatus(ctx);
      return false;
    }

    let cleared = false;
    let clearError;
    try {
      cleared = ctx.ui.setEditorText("") !== false;
    } catch (error) {
      clearError = error;
    }
    if (!cleared) {
      // Keep the editor and the stack in agreement: undo the push we just made.
      const rolledBack = stash.take(cwd);
      if (rolledBack !== undefined && rolledBack !== current) stash.push(cwd, rolledBack);
      const detail = clearError === undefined ? "" : `: ${messageOf(clearError)}`;
      notify(ctx, `Could not clear the editor; draft left untouched${detail}`, "error");
      updateStatus(ctx);
      return false;
    }

    updateStatus(ctx);
    return true;
  }

  /**
   * Put the newest parked draft in the editor. The draft is removed only after the editor
   * accepts it, so a failed insert leaves it parked.
   * @param {any} ctx
   */
  function restoreDraft(ctx) {
    const cwd = cwdOf(ctx);
    const draft = stash.peek(cwd);
    if (draft === undefined) {
      notify(ctx, "No parked drafts", "info");
      return;
    }

    let inserted = false;
    let insertError;
    try {
      inserted = ctx.ui.setEditorText(draft) !== false;
    } catch (error) {
      insertError = error;
    }
    if (!inserted) {
      const detail = insertError === undefined ? "" : `: ${messageOf(insertError)}`;
      notify(ctx, `Could not restore draft${detail}`, "error");
      updateStatus(ctx);
      return;
    }

    stash.take(cwd);
    updateStatus(ctx);
  }

  /**
   * @param {any} ctx
   */
  async function handleCtrlS(ctx) {
    if (!isTui(ctx) || busy) return;
    busy = true;
    try {
      let current;
      try {
        current = ctx.ui.getEditorText();
      } catch (error) {
        notify(ctx, `Could not read the editor: ${messageOf(error)}`, "error");
        return;
      }
      const text = typeof current === "string" ? current : "";
      if (text.trim() === "") restoreDraft(ctx);
      else parkDraft(ctx, text);
    } finally {
      busy = false;
    }
  }

  /** @param {any} ctx */
  function readEditor(ctx) {
    try {
      const value = ctx?.ui?.getEditorText?.();
      return { ok: true, text: typeof value === "string" ? value : "" };
    } catch (error) {
      return { ok: false, error };
    }
  }

  /**
   * @param {any} ctx
   * @param {string} text
   */
  function pasteIntoEditor(ctx, text) {
    try {
      const result = ctx?.ui?.pasteToEditor?.(text);
      if (result === false) return { ok: false, error: undefined };
      return { ok: true, error: undefined };
    } catch (error) {
      return { ok: false, error };
    }
  }

  /**
   * Insert a parked draft at the cursor and remove it from the stack by id.
   * Verifies the id before touching the editor.
   * @param {any} ctx
   * @param {import("./rank.mjs").CandidateAction} action
   */
  function applyStashAction(ctx, action) {
    const cwd = cwdOf(ctx);
    const stashId = typeof action.stashId === "string" ? action.stashId : "";
    const draft = stash.getById(cwd, stashId);
    if (!draft) {
      notify(ctx, "Selected draft is no longer available", "warning");
      updateStatus(ctx);
      return;
    }
    const pasted = pasteIntoEditor(ctx, draft.text);
    if (!pasted.ok) {
      const detail = pasted.error === undefined ? "" : `: ${messageOf(pasted.error)}`;
      notify(ctx, `Could not insert draft${detail}`, "error");
      updateStatus(ctx);
      return;
    }
    const removed = stash.removeById(cwd, stashId);
    if (!removed) notify(ctx, "Draft was already removed", "warning");
    updateStatus(ctx);
  }

  /**
   * @param {any} ctx
   * @param {import("./rank.mjs").CandidateAction} action
   */
  function applyPromptAction(ctx, action) {
    const text = typeof action.text === "string" ? action.text : "";
    const pasted = pasteIntoEditor(ctx, text);
    if (!pasted.ok) {
      const detail = pasted.error === undefined ? "" : `: ${messageOf(pasted.error)}`;
      notify(ctx, `Could not insert prompt${detail}`, "error");
    }
  }

  /**
   * Stage a slash command as the whole editor message. A non-empty draft is parked first;
   * if parking is refused the editor is left unchanged and the command is not staged.
   * @param {any} ctx
   * @param {import("./rank.mjs").CandidateAction} action
   */
  function applyCommandAction(ctx, action) {
    const cwd = cwdOf(ctx);
    const commandName = typeof action.command === "string" ? action.command : "";
    const text =
      typeof action.text === "string" && action.text !== "" ? action.text : `/${commandName} `;

    const currentResult = readEditor(ctx);
    if (!currentResult.ok) {
      notify(ctx, `Could not read the editor: ${messageOf(currentResult.error)}`, "error");
      return;
    }
    const current = typeof currentResult.text === "string" ? currentResult.text : "";
    const needsPark = current.trim() !== "";
    let parked = false;
    let beforeTopId;
    if (needsPark) {
      beforeTopId = stash.entries(cwd)[0]?.id;
      parked = parkDraft(ctx, current);
      if (!parked) return;
    }

    let staged = false;
    let stageError;
    try {
      staged = ctx.ui.setEditorText(text) !== false;
    } catch (error) {
      stageError = error;
    }
    if (!staged) {
      if (parked) {
        let restored = false;
        try {
          restored = ctx.ui.setEditorText(current) !== false;
        } catch {
          restored = false;
        }
        if (restored) {
          const newest = stash.entries(cwd)[0];
          if (newest && newest.id !== beforeTopId) stash.removeById(cwd, newest.id);
          else stash.take(cwd);
          updateStatus(ctx);
        }
      }
      const detail = stageError === undefined ? "" : `: ${messageOf(stageError)}`;
      notify(ctx, `Could not stage command${detail}`, "error");
      return;
    }

    if (parked) {
      notify(ctx, "Draft parked · Ctrl+Shift+S brings it back", "info");
      updateStatus(ctx);
    }
  }

  /**
   * @param {any} ctx
   * @param {import("./rank.mjs").CandidateAction | undefined} action
   */
  async function applyPickerAction(ctx, action) {
    if (!action || typeof action !== "object") return;
    if (action.kind === "command") {
      applyCommandAction(ctx, action);
      return;
    }
    if (action.kind === "insert") {
      if (action.removeFromStash === true || typeof action.stashId === "string") {
        applyStashAction(ctx, action);
      } else {
        applyPromptAction(ctx, action);
      }
    }
  }

  /** @param {any} ctx */
  function sessionInfo(ctx) {
    const manager = ctx?.sessionManager;
    const read = (/** @type {() => unknown} */ readFn) => {
      try {
        const value = readFn();
        return typeof value === "string" ? value : undefined;
      } catch {
        return undefined;
      }
    };
    let entries = [];
    try {
      const raw = typeof manager?.getEntries === "function" ? manager.getEntries() : [];
      entries = Array.isArray(raw) ? raw : [];
    } catch {
      entries = [];
    }
    return {
      entries,
      sessionId: read(() => manager.getSessionId()),
      sessionDir: read(() => manager.getSessionDir()),
      currentSessionFile: read(() => manager.getSessionFile()),
    };
  }

  /**
   * @param {any} ctx
   * @returns {() => Promise<{ prompts: import("./rank.mjs").Candidate[], partial: boolean, filesScanned?: number, filesSkipped?: number, bytesRead?: number }>}
   */
  function makeOlderLoader(ctx) {
    const info = sessionInfo(ctx);
    return async (/** @type {{ signal?: AbortSignal }} */ loadOptions = {}) => {
      const signal = loadOptions.signal;
      if (!info.sessionDir) {
        return { prompts: [], partial: false, filesScanned: 0, filesSkipped: 0, bytesRead: 0 };
      }
      try {
        return await scanOlderSessionPrompts({
          sessionDir: info.sessionDir,
          cwd: cwdOf(ctx),
          currentSessionFile: info.currentSessionFile,
          currentSessionId: info.sessionId,
          signal,
        });
      } catch (error) {
        if (
          signal?.aborted ||
          (error && typeof error === "object" && /** @type {{ name?: unknown }} */ (error).name === "AbortError")
        ) {
          throw error;
        }
        return { prompts: [], partial: true, filesScanned: 0, filesSkipped: 0, bytesRead: 0 };
      }
    };
  }

  function cancelActivePicker() {
    const picker = activePicker;
    activePicker = null;
    if (!picker) return;
    try {
      picker.cancel?.();
    } catch {
      // The overlay may already be gone.
    }
  }

  /**
   * @param {any} ctx
   */
  async function handleCtrlR(ctx) {
    if (!isTui(ctx) || busy) return;
    if (typeof ctx?.ui?.custom !== "function") return;
    busy = true;
    try {
      const cwd = cwdOf(ctx);
      const info = sessionInfo(ctx);
      const currentPrompts = extractSessionPrompts(info.entries, {
        source: "here",
        sessionId: info.sessionId,
      });
      const commandPromise = discovery.discover();
      const olderLoader = makeOlderLoader(ctx);

      /** @type {any} */
      let component = null;
      const result = await ctx.ui.custom(
        (
          /** @type {any} */ tui,
          /** @type {any} */ theme,
          /** @type {any} */ _keybindings,
          /** @type {(result: import("./rank.mjs").CandidateAction | undefined) => void} */ done,
        ) => {
          component = createPicker({
            tui,
            theme,
            primitives: uiPrimitives,
            getStashes: () => stash.entries(cwd),
            deleteStash: (/** @type {string} */ id) => {
              const removed = stash.removeById(cwd, id);
              if (removed) updateStatus(ctx);
              return removed;
            },
            currentPrompts,
            loadCommands: () => commandPromise,
            loadOlderPrompts: olderLoader,
            done: (/** @type {import("./rank.mjs").CandidateAction | undefined} */ pickerResult) => {
              if (activePicker === component) activePicker = null;
              done(pickerResult);
            },
          });
          activePicker = component;
          return component;
        },
        {
          overlay: true,
          overlayOptions: PICKER_OVERLAY_OPTIONS,
          blocked: PICKER_BLOCKED,
        },
      );
      activePicker = null;
      if (!result) return;
      await applyPickerAction(ctx, result);
    } catch (error) {
      activePicker = null;
      notify(ctx, `Could not open the prompt palette: ${messageOf(error)}`, "error");
    } finally {
      busy = false;
    }
  }

  pi.registerShortcut("ctrl+shift+s", {
    description: "Park draft or restore newest parked draft",
    handler: handleCtrlS,
  });

  pi.registerShortcut("ctrl+shift+r", {
    description: "Open the prompt palette picker",
    handler: handleCtrlR,
  });

  /** @param {any} _event @param {any} ctx */
  async function handleSessionStart(_event, ctx) {
    if (!isTui(ctx)) return;
    busy = false;
    try {
      if (typeof ctx?.ui?.addAutocompleteProvider === "function") {
        ctx.ui.addAutocompleteProvider((/** @type {any} */ current) => discovery.captureProvider(current));
      }
    } catch {
      // Command discovery falls back to pi.getCommands() when no provider is captured.
    }
    updateStatus(ctx);
  }

  /** @param {any} event @param {any} ctx */
  async function handleSessionShutdown(event, ctx) {
    busy = false;
    cancelActivePicker();
    discovery.reset();
    const reason = event?.reason;
    if (reason === "reload" || reason === "quit") {
      stash.clear();
    }
    if (isTui(ctx)) {
      try {
        ctx.ui?.setStatus?.(STATUS_KEY, undefined);
      } catch {
        // The old UI may already be tearing down.
      }
    }
  }

  pi.on("session_start", handleSessionStart);
  pi.on("session_shutdown", handleSessionShutdown);
}
