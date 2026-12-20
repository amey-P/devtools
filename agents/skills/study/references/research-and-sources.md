# Research, sources and reading packets

The researcher does the deep pass; the designer selects; the author packages. A source is usable only if it
was verified and its useful part can actually be put in front of the learner. Never rely on memory for a
citation, quote, URL, page number or timestamp.

## Research brief (input to researcher)

Include: topic, learner profile and priors, outcomes/success criteria, language and level, access constraints
(library, subscriptions, device), reading preferences (book/article/video mix), sitting length, and any
sources the learner already has. Ask for source-grounded depth, not a reading list.

## Search strategy

- **Canonical first**: standard textbooks and monographs, primary papers, authoritative documentation,
  university course reading lists, and respected lecture series.
- **Current where relevant**: recent reviews, official docs/versioned manuals, current developments. Prefer
  the original source over news summaries.
- **Mix formats deliberately**: books (depth/structure), papers/docs (primary claims and detail), videos
  (worked explanation/demonstration), numerical or hands-on sources where the outcome is a skill.
- **Fit the learner**: check the reading level, prerequisites, length and representation against their
  profile; reject sources that require a large untaught prerequisite or that duplicate a stronger source.
- **Access**: look for open-access versions, author preprints/manuscripts, publisher open chapters, library
  access, official captions/transcripts, and legitimate free alternatives. Record the access route.
- **Coverage**: map candidate sources to the planned KCs and likely misconceptions; note gaps that still need
  a source rather than filling them with invented content.

## Verification checklist (for every source)

- [ ] Title, author(s), year, edition/version are correct.
- [ ] Link resolves to the cited work (or an official/library record); DOI/ISBN matches.
- [ ] The useful section is locatable: page/chapter/section/paragraph, or video timestamp.
- [ ] The source is at the learner's level and actually supports the KC's outcome.
- [ ] Access route is usable for this learner; licence/open-access status is recorded.
- [ ] Any excerpt is copied verbatim from the source and checked against it; no paraphrase presented as quote.
- [ ] Timestamps correspond to official captions or a checked transcript; if no transcript exists, say so and
  do not invent one.
- [ ] Verified date and who/what was checked (link, edition, excerpt) are recorded in `sources.md`.
- [ ] No paywall bypass, pirated copy, shadow library, or link to one.

If a source fails verification, reject it and find another. If access cannot be established, mark the
candidate `blocked` in research notes and provide an alternative; never silently assume access.

## Source registry (`sources.md`)

Use the table in `references/state-format.md`. Each source gets an `S<n>` ID, citation, type, link,
locator of the useful part, access/licence, verified date and the lesson(s) it serves. Add short notes for
edition/page-number conventions and alternatives. Reuse one source across lessons rather than creating
duplicates. Keep a small core: one primary source per lesson plus at most one alternative, and optional or
wider reading clearly marked.

## Excerpts: providing the useful part lawfully

The learner must receive the important and useful part of each assigned source, not just a link. Stay within
the source's licence and ordinary quotation limits:

- **Public domain / open licence (CC, open access, author manuscript with permission)**: include the relevant
  section or a substantial excerpt with full attribution and licence note; still link to the original.
- **Paid books**: quote only the key passage(s) needed to orient and anchor the reading. Keep passages short
  (usually a few sentences; never a chapter or a long continuous dump), give exact page/chapter locators and
  a library/purchase/publisher link. The assignment points to the pages to read; the excerpt is not a
  substitute for the book. Do not reproduce figures/tables unless the licence allows.
- **Paywalled articles**: prefer the author manuscript or open version. Otherwise quote short key
  passages/abstract accurately, cite DOI/publisher and a library or author link, and assign the locatable
  section. No shadow PDFs.
- **Videos**: link to the official video at the exact timestamp range used. Transcribe only the spoken
  passage(s) needed (not the whole talk), with timestamps and attribution. Check against official captions
  where available; mark auto-caption uncertainty. Do not download or rehost video.
- **Docs/manuals**: quote the relevant versioned section, record the version and link; note if docs are
  paywalled or require an account.
- **No source = no content.** If the useful part cannot be provided legally or located, choose another
  source. Never invent a quotation, statistic, citation, page, section or timestamp.

A reading packet that only lists links is a defect. A packet that reproduces most of a paid book or article
is also a defect.

## Reading-packet format (inside a lesson)

```md
## Read — required
- S2 · Primary paper citation · <link> · read §3, pp. 4–6 (about 12 min)
  > "<exact short key passage>" — S2, §3, p. 5
  *Why this passage:* one line on what to hold onto while reading.
- S4 · Video title · <link at 02:10> · watch 02:10–07:30 (about 5 min)
  > "<exact transcript passage>" — S4, 03:05–03:40
  *Why this passage:* one line.
- Optional / wider: S1 ch. 1 or S3 pp. 80–96 (choose one if you have time).
```

Locator syntax should match what the source actually has: `pp. 41–46`, `ch. 3`, `§3.2`, `para. 4`, `02:10–07:30`,
`Q3 (quest 3)`. Include a short `*Why this passage:*` line, not a summary of the source. The lesson must not
retell the excerpt in its own paragraphs; orientation is for bridges and terms only.

## Handoff to designer/author

The researcher writes `build/research-<area>.md` with:

- candidate sources by KC, verified metadata, access, useful locators and why each fits;
- for each excerpt used: exact quote/transcript text, locator, licence/access note and verification note;
- expected misconceptions and prerequisite concepts;
- candidate quiz angles (retrieval and transfer) and card seeds (type, KC, source locator);
- rejected candidates and the reason (outdated, wrong level, inaccessible, duplicate, inaccessible licence);
- unresolved gaps.

The author must open and check the source again before publishing an excerpt. If the source or locator no
longer matches, fix the lesson or replace the source; record the fix in `build/NN-notes.md`.

## Source defects

If a learner or cold learner shows an excerpt, locator or claim is wrong: correct it, record the correction
and date, and check whether any card or quiz key reused the error. Never defend an unverified claim or blame
the learner.
