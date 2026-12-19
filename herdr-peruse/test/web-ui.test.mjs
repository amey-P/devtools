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

  // Deleted/replaced block text is dimmed with a muted ink token (no subtree opacity) and stays >= AA on paper and tints.
  const dimRule = /\.block\.deleted\s+\.content,\s*\.block\.k-replace\s+\.content\s*\{([^}]*)\}/.exec(html);
  assert.ok(dimRule, "deleted/replaced content rule present");
  assert.doesNotMatch(dimRule[1], /opacity\s*:/, "deleted/replaced dimming does not apply subtree opacity");
  assert.match(dimRule[1], /color:\s*var\(--ink2\)/);
  for (const [scheme, t] of schemes) {
    const backgrounds = [
      ["paper", t.paper],
      ["comment 10% tint", mix(t.comment, t.paper, 0.10)],
      ["remove 9% tint", mix(t.remove, t.paper, 0.09)],
      ["replace 9% tint", mix(t.replace, t.paper, 0.09)],
    ];
    for (const [name, bg] of backgrounds) {
      const r = contrast(t.ink2, bg);
      assert.ok(r >= 4.5, `${scheme}: deleted/replaced --ink2 on ${name} is ${r.toFixed(2)}:1`);
    }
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
  assert.match(html, /\.block:hover \.tools,\s*\.block:focus-visible \.tools,\s*\.block:has\(:focus-visible\) \.tools,\s*\.block\.open \.tools\s*\{[^}]*visibility:\s*visible/);
  assert.doesNotMatch(html, /\.block:focus-within \.tools/);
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
  assert.match(app, /Local link \(not followed in the browser; open in Herdr\)/);
  assert.doesNotMatch(app, /Local links open in Herdr/);
  assert.match(app, /local-link/);
  assert.match(html, /\.content \.local-link\s*\{[^}]*text-decoration:\s*underline dotted/);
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


// ---- Cycle 3 Task 4 contracts ---------------------------------------------------------------------------

test("table cells keep natural width and scroll inside the table; prose wrapping stays intact", () => {
  const content = /(?:^|\n)\s*\.content\s*\{([^}]*)\}/.exec(html);
  assert.ok(content && /overflow-wrap:\s*anywhere/.test(content[1]), "prose still wraps anywhere");
  const tableRule = /\.content table\s*\{([^}]*)\}/.exec(html);
  assert.ok(tableRule, "table rule present");
  assert.match(tableRule[1], /overflow-x:\s*auto/);
  assert.match(tableRule[1], /width:\s*max-content/);
  assert.match(tableRule[1], /min-width:\s*100%/);
  const cellRule = /\.content th,\s*\.content td\s*\{([^}]*)\}/.exec(html);
  assert.ok(cellRule, "table cell rule present");
  assert.match(cellRule[1], /overflow-wrap:\s*normal/);
  assert.match(cellRule[1], /font-variant-numeric:\s*tabular-nums/);
});

test("error-banner links meet AA contrast on the error tint in both themes", () => {
  const rule = /\.banner\.error a\s*\{([^}]*)\}/.exec(html);
  assert.ok(rule, "error banner link rule present");
  assert.match(rule[1], /color:\s*var\(--link-error\)/);
  for (const [scheme, t] of schemes) {
    assert.ok(t["link-error"], `${scheme}: --link-error token present`);
    const tint = mix(t.remove, t.surface, 0.10);
    const r = contrast(t["link-error"], tint);
    assert.ok(r >= 4.5, `${scheme}: --link-error on error tint is ${r.toFixed(2)}:1 (need 4.5)`);
  }
});

test("selected chip hover keeps a distinct selected treatment", () => {
  const hover = /\.chip:hover:not\(:disabled\):not\(\.on\),\s*\.opt:hover:not\(\.on\)\s*\{([^}]*)\}/.exec(html);
  assert.ok(hover, "unselected hover rule excludes .on");
  const onHover = /\.chip\.on:hover:not\(:disabled\)\s*\{([^}]*)\}/.exec(html);
  assert.ok(onHover, "selected chip hover variant present");
  assert.match(onHover[1], /background:\s*color-mix\(in srgb, var\(--ok\) 16%, var\(--surface\)\)/);
  // The base selected tint (10%) stays later/specific enough not to be wiped by plain hover.
  assert.match(html, /\.chip\.on, \.opt\.on\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--ok\) 10%, var\(--surface\)\)/);
});

test("touch targets are at least 44px through 1024px, including editor, general, chips and brand", () => {
  const media = /@media\s*\(max-width:\s*1024px\)\s*\{([\s\S]*?)\n  \}/.exec(html);
  assert.ok(media, "@media (max-width: 1024px) block present");
  const block = media[1];
  for (const sel of [
    ".actions button", ".actions a", ".tools button", ".note .head .small", ".choice .small",
    ".editor .bar button", ".general .outline", ".chip", "header.top .brand",
  ]) {
    assert.ok(block.includes(sel), `1024px touch rule includes ${sel}`);
  }
  assert.match(block, /min-height:\s*44px/);
});

test("heading levels step from H3 to H4", () => {
  const h3Rule = /\.content h3\s*\{([^}]*)\}/.exec(html);
  const h4Rule = /\.content h4\s*\{([^}]*font-size:[^}]*)\}/.exec(html);
  assert.ok(h3Rule && h4Rule, "H3 and H4 rules present");
  const h4Size = num(/font-size:\s*([\d.]+)em/.exec(h4Rule[1])?.[1] ?? "0");
  const h4Weight = num(/font-weight:\s*(\d+)/.exec(h4Rule[1])?.[1] ?? "0");
  assert.ok(h4Size > 0 && h4Size < 1, `H4 step below H3 is ${h4Size}em`);
  assert.ok(h4Weight > 0 && h4Weight <= 600, `H4 weight is ${h4Weight}`);
});

test("editor save/cancel clear the block's explicit open state", () => {
  const saveEdit = /function saveEdit\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  const cancelEdit = /function cancelEdit\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(saveEdit, /S\.open = null;/);
  assert.match(cancelEdit, /S\.open = null;/);
  assert.match(saveEdit, /focusAfterRender\(block\)/);
  assert.match(cancelEdit, /focusAfterRender\(block\)/);
});

test("selected chip wraps label and description beside the tick for a shared left edge", () => {
  assert.match(app, /class: "chip-body"/);
  assert.match(html, /\.chip\s*\{[^}]*display:\s*inline-flex/);
  assert.match(html, /\.chip-body\s*\{[^}]*display:\s*block/);
  assert.match(html, /\.chip\.on \.tick\s*\{[^}]*width:\s*1\.1em/);
});

test("sub metadata renders whole nowrap units with non-dangling separators", () => {
  assert.match(html, /\.meta-item\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(app, /const metaUnits = \(parts\) =>/);
  assert.match(app, /h\("div", \{ class: "sub" \}, metaUnits\(\[\.\.\.whoParts\(r\.parent\), r\.file && \{ text: r\.file \}, ago\(r\.created\), stateText\]\)\)/);
  assert.match(html, /\.sub \.meta-item\.meta-path\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(app, /const whoParts = \(p\) => \[p\?\.name \|\| p\?\.app \|\| "agent", p\?\.space_name/);
});

test("main bottom clearance follows the measured action-bar height", () => {
  const mainRule = /main\s*\{([^}]*)\}/.exec(html);
  assert.ok(mainRule, "main rule present");
  assert.match(mainRule[1], /padding:[^;]*calc\(var\(--actions-h,\s*\d+px\) \+ 2[0-9]px\)/);
  assert.match(app, /new ResizeObserver\(syncActionsHeight\)\.observe\(\$actions\)/);
});

// ---- Cycle 4 Task 5 contracts ---------------------------------------------------------------------------

test("inbox row metadata wraps as whole units inside the row", () => {
  const meta = /\.row \.meta\s*\{([^}]*)\}/.exec(html);
  assert.ok(meta, ".row .meta rule present");
  assert.match(meta[1], /display:\s*flex/);
  assert.match(meta[1], /flex-wrap:\s*wrap/);
  assert.match(html, /\.row \.meta-item\s*\{[^}]*white-space:\s*(?:pre|nowrap)/);
  assert.match(html, /\.meta-item\s*\{[^}]*white-space:\s*nowrap/);
});

test("bottom editor focus reveals the editor and bar above the fixed action bar", () => {
  assert.match(app, /function revealEditor\(el\)/);
  assert.match(app, /focus\(\{ preventScroll: true \}\)/);
  assert.match(app, /const limit = actions && actions\.height > 0 \? actions\.top - 8/);
  assert.match(app, /window\.scrollBy\(0, step\)/);
  const edit = /function edit\(block, type, ann = null\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(edit, /render\(\);\s*focusEditor\(\);/);
  const focusEditor = /function focusEditor\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(focusEditor, /focus\(\{ preventScroll: true \}\)/);
  assert.match(focusEditor, /revealEditor\(document\.querySelector\("\.editor"\)\)/);
});

test("sub path metadata keeps its separator with the wrapping path", () => {
  const sub = /\.sub\s*\{([^}]*)\}/.exec(html);
  assert.ok(sub, ".sub rule present");
  assert.match(sub[1], /display:\s*flex/);
  assert.match(sub[1], /flex-wrap:\s*wrap/);
  assert.match(html, /\.sub \.meta-item\.meta-path\s*\{[^}]*display:\s*inline-flex/);
  assert.match(html, /\.meta-sep\s*\{[^}]*white-space:\s*pre/);
  assert.match(html, /\.meta-path-text\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(app, /class: "meta-item meta-path"[\s\S]*?class: "meta-sep"[\s\S]*?class: "meta-path-text"/);
});

test("toolbar reveal is gated on keyboard focus-visible, not plain focus-within", () => {
  const reveal = /\.block:hover \.tools,\s*\.block:focus-visible \.tools,\s*\.block:has\(:focus-visible\) \.tools,\s*\.block\.open \.tools\s*\{([^}]*)\}/.exec(html);
  assert.ok(reveal, "focus-visible toolbar reveal rule present");
  assert.match(reveal[1], /visibility:\s*visible/);
  assert.doesNotMatch(html, /\.block:focus-within \.tools/);
  // Mouse save/cancel suppresses only hover reveal until the pointer moves again.
  assert.match(html, /html:not\(\.pointer-action\) \.block:hover \.tools/);
  assert.match(app, /classList\.add\("pointer-action"\)/);
  assert.match(app, /addEventListener\("mousemove", clearPointerAction, true\)/);
  const narrow = /@media\s*\(max-width:\s*1024px\)\s*\{([\s\S]*?)\n  \}/.exec(html)?.[1] ?? "";
  assert.match(narrow, /\.block:hover \.tools,\s*\.block:focus-visible \.tools,\s*\.block:has\(:focus-visible\) \.tools,\s*\.block\.open \.tools/);
});

// ---- Cycle 5 Task 6 contracts ---------------------------------------------------------------------------

test("long option descriptions shrink and wrap inside choice cards", () => {
  const chip = /\.chip\s*\{([^}]*)\}/.exec(html);
  assert.ok(chip, ".chip rule present");
  assert.match(chip[1], /max-width:\s*100%/);
  assert.match(chip[1], /min-width:\s*0/);
  const chipBody = /\.chip-body\s*\{([^}]*)\}/.exec(html);
  assert.ok(chipBody, ".chip-body rule present");
  assert.match(chipBody[1], /min-width:\s*0/);
  assert.match(chipBody[1], /overflow-wrap:\s*anywhere/);
  const chipD = /\.chip \.d\s*\{([^}]*)\}/.exec(html);
  assert.ok(chipD, ".chip .d rule present");
  assert.match(chipD[1], /overflow-wrap:\s*anywhere/);
  const opt = /(?:^|\n)\s*\.opt\s*\{([^}]*)\}/.exec(html);
  assert.ok(opt, ".opt rule present");
  assert.match(opt[1], /max-width:\s*100%/);
  assert.match(opt[1], /min-width:\s*0/);
  const optChild = /\.opt > div\s*\{([^}]*)\}/.exec(html);
  assert.ok(optChild, ".opt > div rule present");
  assert.match(optChild[1], /min-width:\s*0/);
  const optD = /\.opt \.d\s*\{([^}]*)\}/.exec(html);
  assert.ok(optD, ".opt .d rule present");
  assert.match(optD[1], /overflow-wrap:\s*anywhere/);
});

test("filled button hover uses explicit hover tokens without opacity", () => {
  for (const sel of ["primary", "ok"]) {
    const rule = new RegExp(`button\\.${sel}:hover:not\\(:disabled\\)\\s*\\{([^}]*)\\}`).exec(html);
    assert.ok(rule, `button.${sel} hover rule present`);
    assert.doesNotMatch(rule[1], /opacity\s*:/, `button.${sel} hover does not dim with opacity`);
    assert.match(rule[1], new RegExp(`background:\\s*var\\(--${sel}-hover\\)`));
  }
  for (const [scheme, t] of schemes) {
    for (const role of ["primary", "ok"]) {
      assert.ok(t[`${role}-hover`], `${scheme}: --${role}-hover token present`);
      assert.notDeepEqual(t[`${role}-hover`], t[role], `${scheme}: --${role}-hover differs from base`);
      const r = contrast(t["on-primary"], t[`${role}-hover`]);
      assert.ok(r >= 4.5, `${scheme}: --on-primary on --${role}-hover is ${r.toFixed(2)}:1 (need 4.5)`);
    }
  }
});

test("links in commented, deleted and replaced blocks meet AA on all tinted backgrounds", () => {
  const linkRule = /\.block\.noted > \.content a,[\s\S]*?\{([^}]*)\}/.exec(html);
  assert.ok(linkRule, "annotated-block anchor rule present");
  assert.match(linkRule[1], /color:\s*var\(--link-on-tint\)/);
  assert.match(html, /\.block\.noted > \.content \.local-link,[\s\S]*?\{[^}]*color:\s*var\(--ink2\)/);
  for (const [scheme, t] of schemes) {
    assert.ok(t["link-on-tint"], `${scheme}: --link-on-tint token present`);
    const tints = [
      ["comment 10%", mix(t.comment, t.paper, 0.10)],
      ["remove 9%", mix(t.remove, t.paper, 0.09)],
      ["replace 9%", mix(t.replace, t.paper, 0.09)],
    ];
    for (const [name, bg] of tints) {
      const link = contrast(t["link-on-tint"], bg);
      assert.ok(link >= 4.5, `${scheme}: --link-on-tint on ${name} is ${link.toFixed(2)}:1 (need 4.5)`);
      const local = contrast(t.ink2, bg);
      assert.ok(local >= 4.5, `${scheme}: local-link --ink2 on ${name} is ${local.toFixed(2)}:1 (need 4.5)`);
    }
  }
  const dimRule = /\.block\.deleted\s+\.content,\s*\.block\.k-replace\s+\.content\s*\{([^}]*)\}/.exec(html);
  assert.ok(dimRule && !/opacity\s*:/.test(dimRule[1]), "deleted/replaced content does not apply subtree opacity to links");
});

test("selected chip hover description meets AA in both themes", () => {
  const rule = /\.chip\.on:hover:not\(:disabled\) \.d\s*\{([^}]*)\}/.exec(html);
  assert.ok(rule, "selected chip hover description rule present");
  assert.match(rule[1], /color:\s*var\(--ink2\)/);
  for (const [scheme, t] of schemes) {
    const hoverTint = mix(t.ok, t.surface, 0.16);
    const r = contrast(t.ink2, hoverTint);
    assert.ok(r >= 4.5, `${scheme}: selected chip hover --ink2 on 16% ok tint is ${r.toFixed(2)}:1 (need 4.5)`);
  }
});

test("narrow inbox rows wrap long state tags without crushing the title column", () => {
  const blocks = [...html.matchAll(/@media\s*\(max-width:\s*640px\)\s*\{([\s\S]*?)\n  \}/g)].map((m) => m[1]);
  const rowNarrow = blocks.find((b) => /\.row\s*\{/.test(b));
  assert.ok(rowNarrow, "narrow inbox row media rule present");
  assert.match(rowNarrow, /\.row\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(rowNarrow, /\.row \.what\s*\{[^}]*flex:\s*1 1 /);
  assert.match(rowNarrow, /\.row \.tag\s*\{[^}]*white-space:\s*normal/);
  assert.match(rowNarrow, /\.row \.tag\s*\{[^}]*max-width:\s*100%/);
  assert.match(html, /\.tag\s*\{[^}]*flex-shrink:\s*0[^}]*white-space:\s*nowrap/);
});

test("general-note save/cancel restores visible focus to the outline button", () => {
  const fn = /function focusAfterRender\(block\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(fn, /document\.querySelector\("\.general \.outline"\)/);
  const outline = fn.indexOf('".general .outline"');
  const noteHead = fn.indexOf('".general .note .head button"');
  assert.ok(outline >= 0 && noteHead > outline, "outline button is preferred over the hover-hidden note Edit button");
  assert.match(fn, /\$app\.querySelectorAll\("\.block"\)\[block\]/);
});

test("dirty-draft guard clears a rejected block's open state before rendering", () => {
  const editFn = /function edit\(block, type, ann = null\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  const dirty = /if \(S\.editing && editorDirty\(S\.editing\)\) \{([\s\S]*?)\n  \}/.exec(editFn)?.[1] ?? "";
  assert.match(dirty, /S\.editing\.warn = "Save or cancel this note first\."/);
  assert.match(dirty, /S\.open = S\.editing\.block;/);
  assert.match(dirty, /render\(\);\s*focusEditor\(\);/);
});

test("banner recovery links meet the 44px touch target through 1024px", () => {
  const media = /@media\s*\(max-width:\s*1024px\)\s*\{([\s\S]*?)\n  \}/.exec(html);
  assert.ok(media, "@media (max-width: 1024px) block present");
  assert.ok(media[1].includes(".banner a") || media[1].includes(".banner.error a"), "1024px touch rule includes banner links");
  assert.match(media[1], /min-height:\s*44px/);
});
