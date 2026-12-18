// @ts-nocheck
// Herdr peruse for pi: plan review (submit_plan), documents to read and annotate (peruse) and questions (ask_user).
//
// Plan mode: `/plan`, Ctrl+Alt+P, or `pi --plan` to start in it. While planning:
// - the active tools narrow to the read-only ones plus write/edit (pi/plan-tools.mjs), and write/edit are limited
//   to markdown files inside the working directory;
// - the footer shows `⏸ plan` (`👀 plan in peruse` while the review is open);
// - the model is told to write the plan to a file and call `submit_plan`, which opens it in the Herdr app (mods/peruse)
//   and waits: approve ends planning (the tools and footer go back to how they were, and the next turn gets the
//   plan-mode-off notice), feedback comes back as the tool result so the model revises and submits again.
// The state is saved in the session (appendEntry), so a resumed session is still planning.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Type } from "@earendil-works/pi-ai";
import { planTools, restoreTools } from "./plan-tools.mjs";
import { choosePlanPrompt, FULL_PLAN_PROMPT } from "./plan-prompt.mjs";

const APP_HOME = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const BRIDGE = join(APP_HOME, "mods", "peruse", "bin", "bridge.mjs");
const TOOL = "submit_plan";
const STATE = "herdr-plan";   // the footer status key, and the session entry the plan state is saved under

// Fallbacks: the text normally comes from the review settings (bridge.prompts(), config.json `prompts`); the full
// prompt's fallback lives in plan-prompt.mjs.
const PLAN_OFF = "Plan mode is over. You may now edit files and run commands normally.";

function insideCwd(path, cwd) {
  const full = resolve(cwd, path);
  const rel = relative(cwd, full);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}
/** The review settings' agent text (null when the Herdr review isn't installed). Read on each use, so edits apply. */
async function prompts() {
  try { return (await import(pathToFileURL(BRIDGE).href)).prompts?.({ tool: TOOL }) ?? null; } catch { return null; }
}
/** The plan prompting setting (minimal default; an old installed bridge lacks planPrompting). */
async function planPrompting() {
  try {
    const bridge = await import(pathToFileURL(BRIDGE).href);
    return typeof bridge.planPrompting === "function" ? bridge.planPrompting() : "minimal";
  } catch { return "minimal"; }
}
const isPlanFile = (path, cwd) => /\.mdx?$/i.test(path ?? "") && insideCwd(path, cwd);

export default function (pi) {
  let planning = false;          // plan mode is on
  let toolsBefore = undefined;   // the active tools when plan mode started, restored when it ends
  let reviewing = false;         // submit_plan is waiting on the review
  let framed = false;            // framing delivered for this planning phase
  let offNotice = false;         // tell the model planning ended, once

  const status = (ctx) => {
    const ui = ctx?.ui;
    if (!ui?.setStatus) return;
    const fg = (c, t) => ui.theme?.fg?.(c, t) ?? t;
    ui.setStatus(STATE, !planning ? undefined : reviewing ? fg("accent", "👀 plan in peruse") : fg("warning", "⏸ plan"));
  };
  const persist = () => pi.appendEntry(STATE, { planning, toolsBefore, framed });
  const applyPlanTools = () => pi.setActiveTools(planTools(toolsBefore ?? [], pi.getAllTools()));

  /** Plan mode on: save the tool set, narrow it, show the footer status. */
  const enter = (ctx) => {
    if (planning) return;
    planning = true; framed = false; offNotice = false;
    toolsBefore = pi.getActiveTools();
    applyPlanTools();
    status(ctx);
    persist();
  };
  /** Plan mode off (approved, or toggled off): the saved tools come back and the status clears. */
  const leave = (ctx, { notice = true } = {}) => {
    if (!planning) return;
    pi.setActiveTools(restoreTools(toolsBefore, pi.getActiveTools()));
    planning = false; reviewing = false; toolsBefore = undefined;
    offNotice = notice && framed; framed = false;
    status(ctx);
    persist();
  };
  const toggle = (ctx) => {
    if (planning) leave(ctx); else enter(ctx);
    ctx.ui?.notify?.(planning ? "Plan mode on: read-only tools, and the plan opens in Herdr for review." : "Plan mode off: all tools are back.", "info");
  };

  pi.registerFlag("plan", { description: "Start in plan mode (plans are reviewed in Herdr before implementing)", type: "boolean", default: false });

  pi.on("session_start", async (_e, ctx) => {
    // A resumed session picks up where it was: the last saved plan state wins.
    const saved = (ctx.sessionManager?.getEntries?.() ?? [])
      .filter((e) => e?.type === "custom" && e?.customType === STATE).pop()?.data;
    planning = false; reviewing = false; offNotice = false; toolsBefore = undefined; framed = false;
    if (saved?.planning) {
      planning = true;
      toolsBefore = Array.isArray(saved.toolsBefore) ? saved.toolsBefore : undefined;
      framed = saved.framed === true;
      applyPlanTools();
    }
    if (pi.getFlag("plan") === true && !planning) enter(ctx);
    status(ctx);
  });

  pi.registerCommand("plan", {
    description: "Toggle plan mode: read-only tools, and the plan is reviewed in Herdr before implementing",
    handler: async (_args, ctx) => toggle(ctx),
  });
  pi.registerShortcut("ctrl+alt+p", { description: "Toggle plan mode", handler: async (ctx) => toggle(ctx) });

  pi.on("tool_call", async (event, ctx) => {
    if (!planning) return;
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    const path = event.input?.path;
    if (!isPlanFile(path, ctx.cwd)) {
      return { block: true, reason: `Plan mode: writes and edits are limited to markdown files inside the working directory. Blocked: ${path}` };
    }
  });

  pi.on("before_agent_start", async () => {
    if (planning && !framed) {
      framed = true;
      persist();
      const content = choosePlanPrompt({
        prompting: await planPrompting(),
        full: (await prompts())?.planMode ?? FULL_PLAN_PROMPT,
        tool: TOOL,
      });
      return { message: { customType: "herdr-peruse", content, display: false, details: { planning: true } } };
    }
    if (!planning && offNotice) {
      offNotice = false;
      const content = (await prompts())?.planOff ?? PLAN_OFF;
      return { message: { customType: "herdr-peruse", content, display: false, details: { planning: false } } };
    }
  });

  // Remember the last reply, so the Herdr review pane can open it (ctrl-shift-r beside the agent).
  pi.on("agent_end", async (event) => {
    const terminal = process.env.HC_TERMINAL_ID;
    if (!terminal) return;
    const msgs = event?.messages ?? [];
    const parts = [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m?.role === "user") break;
      if (m?.role !== "assistant") continue;
      const c = m.content;
      const text = typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x?.type === "text").map((x) => x.text).join("\n\n") : "";
      if (text.trim()) parts.unshift(text.trim());
    }
    if (!parts.length) return;
    try { (await import(pathToFileURL(BRIDGE).href)).recordReply(terminal, "pi", parts.join("\n\n")); } catch {}
  });

  pi.registerTool({
    name: "peruse",
    label: "Peruse",
    executionMode: "sequential",
    description:
      "Show the user a markdown file to read and annotate in the Herdr app, instead of a wall of text in the terminal. " +
      "Use it on your own when an answer would run past ~40 lines or needs sections, tables or long code, when you have 3+ " +
      "open questions that need context (put them in the file as ```choice blocks: a question line, then `- label: description` " +
      "options), or when the user asks to read or annotate something. Not for plans (submit_plan) or 1-4 quick questions (ask_user). " +
      "With wait=false (the default), it opens and you continue; the user's notes arrive later as their next message. " +
      "With wait=true, blocks until the user sends notes and returns them (or LGTM).",
    promptSnippet: "peruse: show the user a long answer or a document with questions to read and annotate in Herdr",
    promptGuidelines: [
      "When an answer would run past ~40 lines, or you have 3+ questions that need context, write it to .peruse/<YYYY-MM-DD>-<slug>.md (questions as ```choice blocks beside their context) and call peruse on it; in the terminal, reply in 1-3 lines with the gist and the path. Keep .peruse/ out of git via .git/info/exclude if `git check-ignore -q .peruse` fails.",
      "Markdown is the default. Use a .html file only when the content is already HTML or needs structure markdown can't hold: Herdr draws headings, lists, tables, <pre>, quotes and links but no CSS or scripts, so use semantic tags. A decision in HTML is <pre class=\"choice\"> (class=\"choice multi\" for several picks) holding a question line, then `- label: description` options.",
    ],
    parameters: Type.Object({
      filePath: Type.String({ description: "Path to the markdown (or .html) file to show, relative to the working directory." }),
      title: Type.Optional(Type.String({ description: "A short title." })),
      wait: Type.Optional(Type.Boolean({ description: "Block until the user responds (default false)." })),
      place: Type.Optional(Type.Union(["float", "right", "down", "tab"].map((p) => Type.Literal(p)), {
        description: "Where it opens. Leave it out to use the user's setting (a floating window unless they changed it).",
      })),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const text = (t) => ({ content: [{ type: "text", text: t }], details: undefined });
      const path = String(params?.filePath ?? "").trim();
      const full = resolve(ctx.cwd, path);
      if (!path || !existsSync(full) || !statSync(full).isFile()) return text(`Error: ${path || "(nothing)"} does not exist.`);
      const content = readFileSync(full, "utf8");
      if (!content.trim()) return text(`Error: ${path} is empty.`);
      const wait = params?.wait === true;
      let bridge;
      try { bridge = await import(pathToFileURL(BRIDGE).href); }
      catch { return text("Herdr's peruse mod isn't installed here. Give the answer in chat instead."); }
      const open = bridge.openDoc ?? bridge.openReview;
      let r;
      try {
        r = await open({ kind: "doc", mode: wait ? "decision" : "send", agent: "pi", content, file: full,
          title: params?.title, place: params?.place, cwd: ctx.cwd, signal });
      } catch (e) {
        if (signal?.aborted) return text("Interrupted.");
        throw e;
      }
      if (!r) return text("Not running inside the Herdr app. Give the answer in chat instead.");
      if (!wait) return text("It's open in Herdr. Reply in 1-3 lines (the gist and the path) and stop; the user's notes will arrive as their next message.");
      if (r.decision === "approve") return text(r.notes?.trim() ? `The user approved, with notes:\n\n${r.notes.trim()}` : "LGTM: the user approved it without changes.");
      if (r.decision === "deny") return text(`The user's notes:\n\n${(r.feedback ?? "").trim()}\n\nAddress all of them.`);
      return text("The user closed it without responding. Ask them in chat how to proceed.");
    },
  });

  pi.registerTool({
    name: "ask_user",
    label: "Ask the user",
    executionMode: "sequential",
    description:
      "Ask the user one or more quick questions with options to pick, in the Herdr app (a decision between approaches, " +
      "a choice of library, which items to include). Blocks until they answer. They can always answer in their own words " +
      "(Other) and add a note, or press Explain first: then you get their doubts back and must explain the options in a document. " +
      "Use it instead of asking in prose when you have concrete options; keep options short and distinct, give each its consequences, " +
      "and mark your recommendation.",
    parameters: Type.Object({
      questions: Type.Array(Type.Object({
        question: Type.String({ description: "The full question, ending with a question mark." }),
        header: Type.Optional(Type.String({ description: "A very short label for it (max 12 chars), e.g. \"Database\"." })),
        context: Type.Optional(Type.String({ description: "What this decision is about and why it matters, in 1-2 plain sentences (shown under the question)." })),
        multiSelect: Type.Optional(Type.Boolean({ description: "Allow several options (default false)." })),
        options: Type.Array(Type.Object({
          label: Type.String({ description: "The option, 1-5 words." }),
          description: Type.Optional(Type.String({ description: "What changes if picked, what it costs, and what it rules out. Plain words, no ids." })),
          preview: Type.Optional(Type.String({ description: "Markdown shown beside the options while this one is focused: trade-off detail, code, a mockup." })),
          recommended: Type.Optional(Type.Boolean({ description: "Your pick (at most one per question); say why in its description." })),
        }), { minItems: 2, maxItems: 9 }),
      }), { minItems: 1, maxItems: 4 }),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const text = (t) => ({ content: [{ type: "text", text: t }], details: undefined });
      let bridge;
      try { bridge = await import(pathToFileURL(BRIDGE).href); }
      catch { return text("The Herdr review isn't installed here. Ask the user in chat."); }
      if (typeof bridge.askChoice !== "function") return text("The installed Herdr review is too old for questions. Ask the user in chat.");
      let r;
      try {
        r = await bridge.askChoice({ questions: params?.questions, agent: "pi", cwd: ctx.cwd,
          session: ctx.sessionManager?.getSessionFile?.() ?? null, signal });
      } catch (e) {
        if (signal?.aborted) return text("The question was interrupted.");
        throw e;
      }
      if (!r) return text("Not running inside the Herdr app (or no valid questions). Ask the user in chat.");
      if (r.decision === "clarify" && typeof bridge.clarifyText === "function")
        return text(bridge.clarifyText(bridge.normalizeQuestions(params?.questions), r.asks, r.picks, { tool: "ask_user" }));
      if (r.decision !== "answer") return text("The user dismissed the question without answering. Ask them in chat how to proceed.");
      return text(`The user answered:\n\n${bridge.answersText(bridge.normalizeQuestions(params?.questions), r.answers, r.notes)}`);
    },
  });

  pi.registerTool({
    name: TOOL,
    label: "Submit plan",
    executionMode: "sequential",
    defaultActive: false, // only while planning (plan mode activates it)
    description:
      "Submit your plan for the user's review in the Herdr app. Write the plan as a markdown file inside the working " +
      "directory first, then pass its path. Blocks until the user decides: approval means implement the plan now; " +
      "otherwise the result is their feedback: edit the same file to address all of it and call this again.",
    parameters: Type.Object({
      filePath: Type.String({ description: "Path to the markdown plan file, relative to the working directory (e.g. .plans/2026-11-14-worktree-overview/plan.md)." }),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const path = String(params?.filePath ?? "").trim();
      const text = (t) => ({ content: [{ type: "text", text: t }], details: undefined });
      if (!isPlanFile(path, ctx.cwd)) return text(`Error: the plan must be a .md file inside the working directory. Got: ${path || "(nothing)"}`);
      const full = resolve(ctx.cwd, path);
      if (!existsSync(full) || !statSync(full).isFile()) return text(`Error: ${path} does not exist. Write the plan first, then call ${TOOL} again.`);
      const plan = readFileSync(full, "utf8");
      if (!plan.trim()) return text(`Error: ${path} is empty.`);

      let bridge;
      try { bridge = await import(pathToFileURL(BRIDGE).href); }
      catch { return text("The Herdr plan review isn't installed here. Show the user the plan path and ask them to review it in chat before implementing."); }

      let result;
      reviewing = true;
      status(ctx);
      try {
        result = await bridge.requestReview({ agent: "pi", plan, cwd: ctx.cwd, session: ctx.sessionManager?.getSessionFile?.() ?? null, signal });
      } catch (e) {
        if (signal?.aborted) return text("The review was interrupted.");
        throw e;
      } finally {
        reviewing = false;
        status(ctx);
      }
      if (!result) return text("Not running inside the Herdr app, so no review pane opened. Ask the user to review the plan in chat before implementing.");
      if (result.decision === "approve") {
        // Plan mode ends here: the tools and the footer go back to how they were, and the next turn gets the
        // plan-mode-off notice (`offNotice`).
        leave(ctx, { notice: true });
        if (!result.notes?.trim()) return text("LGTM: the user approved it without changes.");
        const said = bridge.prompts?.({ tool: TOOL, path }) ?? { approvedWithNotes: bridge.NOTES_PREFIX };
        return text(`${said.approvedWithNotes}${result.notes.trim()}`);
      }
      if (result.decision === "deny") return text((bridge.prompts?.({ tool: TOOL })?.deny ?? bridge.DENY_PREFIX) + (result.feedback ?? "").trim() + `\n\nEdit ${path}, then call ${TOOL} again.`);
      return text("The user dismissed the review without deciding. Ask them in chat how to proceed.");
    },
  });
}
