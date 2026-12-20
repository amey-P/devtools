# Research, sources and reading packets

A source is usable only once it is verified and its useful part can lawfully be put in front of the learner.
Citations, quotes, URLs, pages and timestamps come from the source itself, checked at the time, never from
memory: a wrong locator wastes the learner's sitting and erodes trust in every other one.

## Finding sources

Canonical first (standard texts, primary papers, authoritative and versioned docs, university reading lists,
respected lecture series), current where the field moves. Mix formats for what each does best: books for
structure, papers and docs for primary claims, video for demonstration, hands-on material when the outcome is
a skill. Fit the learner's level, prerequisites, language and access; prefer open versions (author
manuscripts, open chapters, official transcripts, library access). One strong source beats several weak ones.
Map sources to KCs and likely misconceptions, and record gaps rather than filling them.

## Verifying

For every source record in its research notes: metadata (author, year, title, edition or version, DOI or ISBN)
matching the work the link resolves to; the useful part located in the source's own scheme (pages, chapter,
section, paragraph, timestamp, or whatever the source uses); level and fit for the KC; the access route and
licence for this learner; excerpts checked verbatim against the source (and timestamps against official
captions or a checked transcript, saying so when there is none); and the date checked. A candidate that fails,
or whose access can't be established, is rejected or marked `blocked` with an alternative. No pirated copies,
shadow libraries or paywall bypasses, and no links to them.

## Who writes what

- Researchers write only `build/research-<area>.md`: candidates by KC with the verification above, excerpts
  with locators, misconceptions, quiz and card seeds, rejected candidates with reasons, gaps, and where real
  alternatives exist, reading routes with their load for the learner to choose between. They assign no IDs, so
  parallel researchers can't collide.
- The coordinator merges accepted candidates into `sources.md`, deduplicating and assigning `S` IDs, and runs
  `check-sources.mjs`.
- The author re-opens each source before publishing an excerpt and fixes or replaces anything that no longer
  matches, noting it in `build/NN-notes.md`.

## Excerpts within licence

The learner gets the useful part, not just a link, and not a substitute for the work:
- open licence or public domain: the relevant section, attributed, with the licence and a link;
- paid books and paywalled articles: short key passages with exact locators and a library, publisher or
  author-manuscript route; figures and tables only if the licence allows;
- video: a link at the timestamp range and only the spoken passages needed, with timestamps, checked against
  captions where they exist;
- docs: the relevant versioned section, with the version recorded.

If the useful part can't be provided lawfully or located, choose another source. A packet that only lists
links is a defect; so is one that reproduces most of a paid work.

## Defects

When the learner or a cold learner shows an excerpt, locator or claim is wrong: correct it, record the
correction and date, and check whether any card or key reused it.
