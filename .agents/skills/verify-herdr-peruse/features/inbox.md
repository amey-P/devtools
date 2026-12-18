# Review inbox

The inbox is Peruse's landing page at `/`: it shows everything waiting on the person under **Needs you**, and settled reviews (last 7 days) under **Resolved · last 7 days**, with each row naming the kind, title, asking agent/place, and state. Clicking a row opens that review.

## Sub-features

- `inbox-empty`: with no reviews, the page shows **Nothing waiting on you.** and no resolved group.
- `inbox-needs`: pending decision, open/draft send, and unanswered choice reviews appear under **Needs you** with their state tag.
- `inbox-open`: clicking a row opens that review at `/r/<id>`.
- `inbox-resolved`: after a review is decided/sent/read, it leaves **Needs you** and appears under **Resolved · last 7 days** with its settled state.
- `inbox-prepared`: the browser page is the same inbox the native Herdr inbox (ctrl-shift-i) shows; this skill verifies the browser page only.

## How to get to it (user POV)

- Open `http://127.0.0.1:<web.port>/` in a browser (the URL printed by `peruse.mjs web`).
- Click the `Peruse` brand or the `All reviews` link in a review's action bar to return to `/`.
- In the native Herdr app, press `ctrl-shift-i` or use the "Peruse inbox" command palette entry (native surface, not driven here).

## Driving it with peruse-verify

Preconditions:

- The run was just launched and `doctor` reports `doctor: ok`; no reviews have been published yet (for the empty check).
- `.agents/skills/verify-herdr-peruse/fixtures/release-plan.md` exists; browser commands use the isolated Chrome profile.

- **Empty inbox.** Open the landing page. Run `node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" browser open /` and then `browser text`. The text contains `Needs you`, `Nothing waiting on you.`, a short teaching line that plans, documents, and questions from agents wait here, and does not contain `Resolved · last 7 days`.
- **Proof of empty state.** Run `browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-empty.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-empty.png"`. The ARIA snapshot and image show `Peruse`, `Reviews`, `Needs you`, `Nothing waiting on you.`, and the teaching line aligned with the group label.
- **Needs-you row.** Publish a plan. Run `publish plan .agents/skills/verify-herdr-peruse/fixtures/release-plan.md`; it prints `review=<id> client=<key>`. Run `browser open /` and `browser wait --text "Release verification plan"`. The page shows `Implementation plan`, `Release verification plan`, `verify-agent · verify-space · tab verify-tab`, and the tag `Needs a decision` under `Needs you`.
- **Open from the row.** Click the row link. Run `browser click --role link --name "Release verification plan"` and `browser wait --text "Implementation plan"`. The URL becomes `/r/<id>` (confirm with `browser url`), the heading reads `Release verification plan`, and the actions include `Dismiss`, `Request changes`, and `Approve`.
- **Resolved row.** Approve with no notes from that review. Run `browser click --role button --name "Approve"` and `browser wait --text "Approved: the agent carries on."`. Run `browser click --role link --name "All reviews"` and `browser wait --text "Resolved · last 7 days"`. The page shows the `Release verification plan` row with tag `Approved` under `Resolved · last 7 days`. **Capture the resolved inbox state now, before reopening the review:** run `browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-resolved.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-resolved.png"` while on `/` with `Resolved · last 7 days` visible. Then run `browser click --role link --name "Release verification plan"` to reopen the read-only review showing `Approved` and the result banner. If you capture the reopened review, use separate names: `browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-reopened.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-reopened.png"` — never name the reopened page `inbox-resolved.*`.
- **Narrow metadata proof (320×700, both themes).** With needs-you and resolved rows present, drive the run's isolated headless Chrome at 320×700 and assert for every `.row .meta` that `meta.scrollWidth <= meta.clientWidth`, each `.meta-item` rect right ≤ row content right, `row.scrollWidth <= row.clientWidth`, and the metadata text includes the age (`just now`/`N min ago`/`h ago`/`d ago`). Capture the 320 inbox screenshot alongside the 1280 empty/resolved proof.
- **Proof of resolved state.** `inbox-resolved.aria.txt` and `inbox-resolved.png` are captured on `/` before reopening the review. They show `Peruse`, `Reviews`, `Nothing waiting on you.` (if no other needs-you review exists), `Resolved · last 7 days`, the `Implementation plan` / `Release verification plan` row, and its `Approved` tag — and not the reopened review URL `/r/...`. Also save the stored decision with `inspect <review-id> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-approve.json"` and the hook result with `client-result <key> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/inbox-approve-client.json"`. Both show an approve decision and the hook's `allow` output.
- **Unknown review is an alert with a way back.** Run `browser open /r/rv-unknown`; `browser text` shows `No such review: it may have been cleaned up.` and an `All reviews` link. The error banner has `role="alert"` (or `aria-live="assertive"`), the crumb reads `Reviews`, and clicking `All reviews` returns to `/`. Capture `browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/review-unknown.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/review-unknown.png"` as proof.

## Gotchas

- The inbox polls `/api/reviews` every 4 s while visible and skips polling while the tab is hidden. Use `browser open /` to refresh immediately instead of waiting.
- `Needs you` sorts pending decisions first, then oldest first by request creation; `Resolved · last 7 days` filters to `now - at < 7 days`, sorts newest decision/send time (`at`) first, then caps at 50 rows (matching the native inbox and the displayed `ago(at)`).
- Publishing another review from the same terminal and kind (for example a second `publish plan` in the same run) replaces an undecided earlier one (`cancelled: replaced`) and increments its version; rows show `· v2` and the earlier review's state becomes `Replaced by a newer version`. Use a fresh review id per journey and inspect the id printed by `publish`.
- The row's accessible name includes kind, title, who/where, and time. `--name "Release verification plan"` matches by visible substring; if another review has the same title, use `--index` or inspect the id.
- Reopening a resolved review shows the stored result card and plain document: browser-local unsent annotations are cleared when a decision is made, and choice-fence chips hydrate their recorded pick from stored `decision`/`sent` markdown (disabled/read-only, `aria-pressed="true"` for the pick) so the reopened page and a reload agree. Dropped or dismissed notes are not rendered.
- An unknown review id (`/r/rv-unknown`) renders an error banner with `role="alert"`, crumb `Reviews`, and an `All reviews` link back to `/` (never a blank page); the API still returns `404 {"error":"No such review."}` (see [Settings and web access](./settings-web.md)). The link inside `.banner.error` uses the `--link-error` token so `All reviews` on the tinted error background meets ≥4.5:1 in both light (5.27:1) and dark (5.73:1) themes.
- Inbox row metadata wraps as whole nowrap units (`.meta-item`) with leading separators: `.row .meta` is a flex-wrap container, so at 320×700 in both themes every unit fits inside the row's content box, `meta.scrollWidth <= meta.clientWidth`, each item's right edge stays within the row content right, `row.scrollWidth <= row.clientWidth`, and the age (`just now`, `N min ago`, `h ago`, `d ago`) is visible rather than clipped. The 1280 layout stays one line where it fits. At ≤1024px the `Peruse` brand header target and action-bar links/buttons are at least 44px tall (1280 stays compact).
- The native Herdr inbox has extra native-only actions (go to agent, discard, tab filter, live terminal state). Those are outside this isolated surface; do not claim them verified from the browser page.
