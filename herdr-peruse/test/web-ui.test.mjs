// Static and contrast contracts for the browser review page (mod/web/index.html + app.js).
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../mod/web/index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../mod/web/app.js", import.meta.url), "utf8");

const hex = (h) => {
  const s = h.replace("#", "");
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};
const lum = (c) => {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const contrast = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] * t + b[i] * (1 - t)));
const over = (fg, alpha, bg) => [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha));

function parseTokens(block) {
  const out = {};
  for (const m of block.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\b/g)) out[m[1]] = hex(m[2]);
  return out;
}
const darkAt = html.indexOf("@media (prefers-color-scheme: dark)");
const lightTokens = parseTokens(/:root\s*\{([^}]*)\}/.exec(html.slice(0, darkAt))[1]);
const darkTokens = parseTokens(/:root\s*\{([^}]*)\}/.exec(html.slice(darkAt))[1]);

const schemes = [["light", lightTokens], ["dark", darkTokens]];
const num = (s) => Number.parseFloat(String(s).replace(/[^\d.]/g, ""));

/** Assert a foreground role keeps >= 4.5:1 against a set of backgrounds. */
function assertPair(tokens, scheme, fgName, bgNames, min = 4.5) {
  for (const bgName of bgNames) {
    const r = contrast(tokens[fgName], tokens[bgName]);
    assert.ok(r >= min, `${scheme}: --${fgName} on --${bgName} is ${r.toFixed(2)}:1 (need ${min}:1)`);
  }
}

test("theme tokens meet WCAG AA for normal text in light and dark", () => {
  for (const [scheme, t] of schemes) {
    assertPair(t, scheme, "ink3", ["paper", "surface", "sunken"]);
    assertPair(t, scheme, "ink2", ["paper", "surface", "sunken"]);
    // Semantic labels on cards, selected tints and warn buttons.
    assertPair(t, scheme, "comment", ["surface"]);
    assertPair(t, scheme, "replace", ["surface"]);
    assertPair(t, scheme, "ok", ["surface"]);
    const commentWarnPaper = mix(t.comment, t.paper, 0.10);
    const commentWarnSurface = mix(t.comment, t.surface, 0.10);
    assert.ok(contrast(t.comment, commentWarnPaper) >= 4.5, `${scheme}: comment on warn tint (paper) < 4.5`);
    assert.ok(contrast(t.comment, commentWarnSurface) >= 4.5, `${scheme}: comment on warn tint (surface) < 4.5`);
    // Selected option/chip tints keep descriptions and labels legible.
    for (const role of ["ok", "comment", "replace"]) {
      const tint = mix(t[role], t.surface, 0.10);
      for (const fg of ["ink2", "ink3"]) {
        const r = contrast(t[fg], tint);
        assert.ok(r >= 4.5, `${scheme}: --${fg} on --${role} 10% tint is ${r.toFixed(2)}:1`);
      }
    }
    // Filled buttons: primary and ok carry --on-primary text.
    assertPair(t, scheme, "on-primary", ["primary", "ok"]);
    // Focus ring against the page surfaces needs 3:1.
    assertPair(t, scheme, "primary", ["paper", "surface", "sunken"], 3);
  }
});

test("placeholder and dimmed/disabled states keep text legible", () => {
  const placeholderRule = /textarea::placeholder,\s*input\[type=text\]::placeholder\s*\{([^}]*)\}/.exec(html);
  assert.ok(placeholderRule, "placeholder theme rule present");
  assert.match(placeholderRule[1], /color:\s*var\(--ink3\)/);
  for (const [scheme, t] of schemes) {
    const r = contrast(t.ink3, t.sunken);
    assert.ok(r >= 4.5, `${scheme}: placeholder ink3 on sunken is ${r.toFixed(2)}:1`);
  }

  // Deleted/replaced block content is dimmed but not below AA: composite ink at the CSS opacity over paper.
  const dimRule = /\.block\.deleted\s+\.content,\s*\.block\.k-replace\s+\.content\s*\{([^}]*)\}/.exec(html);
  assert.ok(dimRule, "deleted/replaced content rule present");
  const dimOpacity = num(/opacity:\s*([.\d]+)/.exec(dimRule[1])?.[1] ?? "0");
  assert.ok(dimOpacity > 0, "deleted/replaced text opacity is visible");
  for (const [scheme, t] of schemes) {
    const fg = over(t.ink, dimOpacity, t.paper);
    const r = contrast(fg, t.paper);
    assert.ok(r >= 4.5, `${scheme}: deleted/replaced ink at ${dimOpacity} over paper is ${r.toFixed(2)}:1`);
  }

  // Closed inbox rows keep full contrast (no row opacity dimming).
  const closedRule = /\.row\.st-closed\s*\{([^}]*)\}/.exec(html);
  assert.ok(closedRule, "closed row rule present");
  assert.doesNotMatch(closedRule[1], /opacity\s*:/);
  for (const [scheme, t] of schemes) {
    assert.ok(contrast(t.ink3, t.surface) >= 4.5, `${scheme}: closed row meta on surface < 4.5`);
  }

  // Read-only chips stay fully legible instead of inheriting button:disabled's dim opacity.
  const chipDisabled = /\.chip:disabled\s*\{([^}]*)\}/.exec(html);
  assert.ok(chipDisabled, "read-only chip disabled rule present");
  assert.match(chipDisabled[1], /opacity:\s*1\b/);
  for (const [scheme, t] of schemes) {
    const selectedTint = mix(t.ok, t.surface, 0.10);
    assert.ok(contrast(t.ink2, t.surface) >= 4.5, `${scheme}: read-only unselected chip < 4.5`);
    assert.ok(contrast(t.ink, selectedTint) >= 4.5, `${scheme}: read-only selected chip < 4.5`);
  }
});

test("inputs have a visible focus indicator and no bare outline:none", () => {
  assert.doesNotMatch(html, /outline\s*:\s*none\b/);
  const focusRule = /textarea:focus,\s*input\[type=text\]:focus\s*\{([^}]*)\}/.exec(html);
  assert.ok(focusRule, "textarea/input focus rule present");
  assert.match(focusRule[1], /outline:\s*2px solid var\(--primary\)/);
  for (const [scheme, t] of schemes) {
    for (const bg of ["paper", "surface", "sunken"]) {
      const r = contrast(t.primary, t[bg]);
      assert.ok(r >= 3, `${scheme}: focus ring on ${bg} is ${r.toFixed(2)}:1`);
    }
  }
});

test("body H1 stays at or below the page title at both breakpoints", () => {
  const h1Rule = /\.content h1\s*\{([^}]*)\}/.exec(html);
  assert.ok(h1Rule, ".content h1 rule present");
  const em = num(/font-size:\s*([\d.]+)em/.exec(h1Rule[1])?.[1] ?? "0");
  assert.ok(em > 0 && em <= 1.4, `body H1 scale is ${em}em`);
  const narrow = /@media\s*\(max-width:\s*640px\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(html);
  assert.ok(narrow, "narrow token breakpoint present");
  const narrowTokens = /--fs-read:\s*([\d.]+)px/.exec(narrow[1]);
  const narrowTitle = /--fs-title:\s*([\d.]+)px/.exec(narrow[1]);
  assert.ok(narrowTokens && narrowTitle, "narrow fs-read and fs-title tokens present");
  const defaultRead = num(/--fs-read:\s*([\d.]+)px/.exec(/:root\s*\{([^}]*)\}/.exec(html.slice(0, darkAt))[1])?.[1] ?? "0");
  const defaultTitle = num(/--fs-title:\s*([\d.]+)px/.exec(/:root\s*\{([^}]*)\}/.exec(html.slice(0, darkAt))[1])?.[1] ?? "0");
  assert.ok(defaultRead * em <= defaultTitle + 0.01, `default body H1 ${defaultRead * em}px > title ${defaultTitle}px`);
  assert.ok(num(narrowTokens[1]) * em <= num(narrowTitle[1]) + 0.01, "narrow body H1 > narrow title");
});

test("markup contracts: hidden toolbars, quick-decision controls, chips, read-only state, inbox rules", () => {
  // Hidden block toolbars are removed from the AX tree/tab order until hover/focus/open.
  assert.match(html, /\.block \.tools\s*\{[^}]*visibility:\s*hidden/);
  assert.match(html, /\.block:hover \.tools,\s*\.block:focus-within \.tools,\s*\.block\.open \.tools\s*\{[^}]*visibility:\s*visible/);
  assert.match(app, /tabindex:\s*"0"/);
  assert.match(app, /"aria-label":\s*`Comment on: \$\{snip\}`/);

  // Quick decisions use native radios/checkboxes with names and grouping, no tabindex=-1 controls.
  assert.doesNotMatch(app, /tabindex:\s*"-1"/);
  assert.match(app, /role:\s*multi \? "group" : "radiogroup"/);
  assert.match(app, /"aria-labelledby":\s*qTitleId/);
  assert.match(app, /"aria-label":\s*`Add a note for: \$\{q\.question\}`/);

  // Chips expose selected state without the check glyph in their accessible name.
  assert.match(app, /"aria-pressed":\s*on \? "true" : "false"/);
  assert.match(app, /svg\.setAttribute\("aria-hidden",\s*"true"\)/);
  assert.doesNotMatch(html, /\.chip::before/);

  // Closed decisions render a read-only summary hydrated from data.decision (no live form controls).
  assert.match(app, /function renderChoiceSummary\(\)/);
  assert.match(app, /d\?\.decision === "answer" && d\.answers/);
  assert.match(app, /if \(!open\) return renderChoiceSummary\(\)/);

  // One confirmation on closed reviews, transient msg only while open.
  assert.match(app, /open && S\.msg && h\("div", \{ class: "banner" \}, S\.msg\)/);

  // Inbox ordering and real 7-day filter match the native rules.
  assert.match(app, /const WEEK = 7 \* 86400e3/);
  assert.match(app, /now - r\.at < WEEK/);
  assert.match(app, /sort\(\(a, b\) => b\.at - a\.at\)/);
  assert.match(app, /Nothing waiting on you\./);
  assert.match(app, /Plans, documents, and questions from your agents wait here\./);
});

// ---- Cycle 2 Task 3 contracts ---------------------------------------------------------------------------

const choiceHelpers = (() => {
  const start = app.indexOf("// --- choice hydration helpers");
  const end = app.indexOf("// --- end choice hydration helpers ---");
  assert.ok(start >= 0 && end > start, "choice hydration helper block present in app.js");
  return new Function(`${app.slice(start, end)}; return { clipText, parseChoicePicks, choicePickFromMarkdown };`)();
})();

test("read-only choice picks hydrate from stored decision/sent markdown", () => {
  const q = "Which storage backend should the verification fixture use?";
  const feedback = `# Plan Feedback\n\n## 1. Decision: "${q}"\n\n**Picked:** SQLite\n`;
  assert.deepEqual(choiceHelpers.parseChoicePicks(feedback).get(q), ["SQLite"]);
  assert.deepEqual(choiceHelpers.choicePickFromMarkdown(q, [null, "", feedback]), ["SQLite"]);
  // Approve-with-notes stores the same section in decision.notes; sends store it in sent.md.
  const notes = `# Implementation notes\n\n## 4. Decision: "${q}"\n\n**Picked:** Postgres, SQLite\n`;
  assert.deepEqual(choiceHelpers.choicePickFromMarkdown(q, [notes]), ["Postgres", "SQLite"]);
  // Long questions are clipped to 89 chars + ellipsis by feedback.js; hydration matches the clipped heading.
  const longQ = "Which storage backend should the verification fixture use when the question is deliberately longer than ninety characters?";
  const clipped = longQ.slice(0, 89) + "…";
  assert.deepEqual(choiceHelpers.choicePickFromMarkdown(longQ, [`## 2. Decision: "${clipped}"\n\n**Picked:** SQLite`]), ["SQLite"]);
  assert.deepEqual(choiceHelpers.choicePickFromMarkdown("Some other question", [feedback]), []);
  // Choice fences hydrate from stored data when no local choice annotation exists.
  assert.match(app, /choicePickFromMarkdown\(b\.question, \[S\.data\.decision\?\.feedback, S\.data\.decision\?\.notes, S\.data\.sent\?\.md\]\)/);
});

test("edge content wraps inside the reading column; pre and tables keep their own scroll", () => {
  const title = /h1\.doc-title\s*\{([^}]*)\}/.exec(html);
  assert.ok(title, "doc-title rule present");
  assert.match(title[1], /overflow-wrap:\s*(?:anywhere|break-word)/);
  const sub = /\.sub\s*\{([^}]*)\}/.exec(html);
  assert.ok(sub, "sub rule present");
  assert.match(sub[1], /overflow-wrap:\s*(?:anywhere|break-word)/);
  const content = /(?:^|\n)\s*\.content\s*\{([^}]*)\}/.exec(html);
  assert.ok(content, "content rule present");
  assert.match(content[1], /overflow-wrap:\s*(?:anywhere|break-word)/);
  assert.match(html, /\.content :not\(pre\) > code\s*\{[^}]*overflow-wrap:\s*(?:anywhere|break-word)/);
  assert.match(html, /\.content a\s*\{[^}]*overflow-wrap:\s*(?:anywhere|break-word)/);
  assert.match(html, /\.content pre\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(html, /\.content table\s*\{[^}]*overflow-x:\s*auto/);
});

test("closed decisions drop local annotations, reveal the result, and keep unsent send state honest", () => {
  // decide() and submitChoice() clear the local annotations/choice state once the decision is stored.
  assert.match(app, /store\.del\(S\.key\);\s*S\.anns = \[\];\s*S\.choice = null;\s*await reload\(\);/);
  assert.match(app, /S\.revealResult = true/);
  assert.match(app, /scrollIntoView\(\{ block: "center" \}\)/);
  // Open send-mode reviews with unsent browser notes show Unsent notes and drop the stale Sent banner.
  assert.match(app, /const unsent = open && r\.mode === "send" && S\.anns\.length > 0/);
  assert.match(app, /const stateText = unsent \? STATE\.draft/);
  // Local annotation changes clear the transient sent message.
  const saveEdit = /function saveEdit\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(saveEdit, /S\.msg = null;/);
  const remove = /function remove\(id\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(remove, /S\.msg = null;/);
  const pick = /function pick\(i, label\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(pick, /S\.msg = null;/);
});

test("editor save/cancel/remove restore focus and dirty drafts block silent editor switching", () => {
  assert.match(app, /function focusAfterRender\(block\)/);
  const saveEdit = /function saveEdit\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(saveEdit, /focusAfterRender\(block\)/);
  const cancelEdit = /function cancelEdit\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(cancelEdit, /focusAfterRender\(block\)/);
  const remove = /function remove\(id\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(remove, /focusAfterRender\(ann\?\.block \?\? null\)/);
  // A non-empty changed draft keeps the editor open and names the reason instead of discarding it.
  assert.match(app, /function editorDirty\(e\)/);
  assert.match(app, /if \(S\.editing && editorDirty\(S\.editing\)\)/);
  assert.match(app, /Save or cancel this note first\./);
  assert.match(app, /original: text/);
});

test("local markdown links render inert text; external links keep target/rel safety", () => {
  assert.match(app, /Local links open in Herdr/);
  assert.match(app, /const EXTERNAL_LINK = \/\^\(https\?:\|mailto:\|#\)\/i/);
  assert.match(app, /span\.append\(\.\.\.el\.childNodes\)/);
  assert.match(app, /el\.setAttribute\("target", "_blank"\)/);
  assert.match(app, /el\.setAttribute\("rel", "noopener noreferrer"\)/);
});

test("narrow toolbar clears the measured action bar and block spacing clears a preceding banner", () => {
  assert.match(app, /document\.documentElement\.style\.setProperty\("--actions-h"/);
  assert.match(html, /position:\s*sticky[^}]*bottom:\s*calc\(var\(--actions-h/);
  const block = /\.block\s*\{([^}]*)\}/.exec(html);
  assert.ok(block, ".block rule present");
  const bannerBlock = /\.banner \+ \.block\s*\{([^}]*)\}/.exec(html);
  assert.ok(bannerBlock, ".banner + .block rule present");
  const margin = /margin-top:\s*(\d+)px/.exec(bannerBlock[1]);
  assert.ok(margin, "block-after-banner top margin present");
  assert.ok(Number(margin[1]) >= 26, `block-after-banner margin ${margin[1]}px must clear the -26px toolbar offset`);
});

test("unknown-review error is an alert with an All reviews recovery link", () => {
  const start = app.indexOf("async function openReview");
  const end = app.indexOf("const key = `peruse:", start);
  const catchBlock = app.slice(start, end);
  assert.match(catchBlock, /No such review: it may have been cleaned up\./);
  assert.match(catchBlock, /role: "alert"/);
  assert.match(catchBlock, /href: "\/"/);
  assert.match(catchBlock, /All reviews/);
});
