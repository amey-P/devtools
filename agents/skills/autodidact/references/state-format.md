# State layout and templates

Everything for a topic lives in `$NOTES/courses/<topic>/` (`NOTES` defaults to `~/Documents/Notes`).
Use plain markdown with no YAML front matter, so it reads cleanly in Obsidian and Herdr. Text in `«»` is
the learner's words: keep it verbatim. Create files from these templates on first use.

The scripts parse tables, cards and lessons, so: write a literal `|` inside a table cell as `\|`; keep
table headers as shown; and write locators in a form the checkers accept (`p. 17`, `pp. 41–46`, `ch. 3`,
`§3.2`, `para. 4`, `02:10–07:30`, `Q3 (quest 3)`).

```
courses/<topic>/
  contract.md          why, trigger, priors, outcomes, success criteria, graduation rule,
                       cadence, constraints, resources, history, graduation status
  course.md            approved map: outcomes, KCs, modules, lessons, sources, quiz/card blueprint
  sources.md           verified source registry
  cards.md             flashcard deck and per-card schedule
  lessons/NN-slug.md   reading packet + focus questions + task + quiz
  key/NN-slug.md       quiz answers, source locators, distractor rationales, open rubrics
  feedback/NN-slug.md  graded feedback for each attempt
  readings/NN-slug.md  only when a reading packet is too long to keep in the lesson
  progress.md          mastery, card stats, evidence status, attempts, next step
  reviews.md           spaced quiz queue (lesson items + learner-written prompts)
  log.md               one row per session: minutes, did, pretest, reflection
  questions.md         open and closed questions with source pointers
  notes/               learner's notes, never edited by the agent
  evidence/            learner artefacts + INDEX.md + graduation audit
  sessions/            Herdr documents: contract, map, drills, milestone, graduation
  build/               learner-profile.md, brief.md, research-*.md, NN-notes.md, cold reports,
                       design-notes.md
```

`NN` is the lesson number, two digits. Remedial lessons take the next free number and say which lesson they
remediate in their first line.

## contract.md

```md
# «Topic» learning contract
Status: draft · Started: YYYY-MM-DD · Session: 0 · Graduation status: not ready
Graduation bar: «learner's rule, or the agreed default» · Validator: «name / self with rubric»
Cadence: «minutes» per sitting, «n» per week, target «date»

## Why
«…»

## Trigger
«…»

## Priors
- P1 «what I know / can do / believe»

## Outcomes
| # | By the end I can… | Success criteria (what would prove it, and how well) | Evidence | Status |
|---|---|---|---|---|
| O1 | «observable can-do» | «criterion» | «artefact / performance» | open |

## Graduation rule
- Evidence: «what counts for each outcome»
- Retrieval: «quiz bar / card bar / transfer task»
- Defence: «who validates, what they review»
- Final call: «named validator / self against the rubric»

## Constraints
«time, access, language, hardware, subscriptions»

## Reading and retrieval preferences
«book/article/video mix, core vs optional, card volume, export tools»

## Resources
- «source the learner already has»

## History
(previous versions of edited sections, dated; append, never overwrite silently)
```

`Status`: `draft` until the learner approves, then `approved`. Outcome status: `open`, `learning`,
`evidence ready`, `validated`. Graduation status: `not ready`, `ready for review`, `graduated`; only the
learner's or validator's decision under `## Final decision` in `evidence/GRADUATION.md` sets `graduated`.

## course.md

```md
# <Course title>
For: <one line on the learner>. Sitting: <minutes>. Mastery bar: 80 % per KC, ≥ 2 items.
Card bar: 80 % of core cards mature after ≥ 3 spaced passes.

## Outcomes
| # | By the end you can… | Success criteria | Evidence | Proved by |
|---|---|---|---|---|
| O1 | … | … | … | quiz F1–F3 + evidence E1 |

## Knowledge components
| KC | What | Needs | Taught in | Quiz blueprint | Card target |
|---|---|---|---|---|---|
| K1 | … | — | L01 | 3 items incl. 1 transfer | 5 cards incl. 1 application |

## Lessons
| L | Module | Title | Teaches | Core source & locator | Optional / wider | Task → evidence | Quiz | Cards | Status |
|---|---|---|---|---|---|---|---|---|---|
| 01 | M1 | … | K1 | S1 pp. 41–46 | S2 ch. 2 | apply to project → E1 | Q1.1–Q1.5 | C01.1–C01.5 | planned |

Status: `planned`, `authored`, `validated`, `delivered`, `mastered`, `remediated by Lnn`.

## Modules and milestones
| Module | Lessons | Cumulative quiz | Evidence checkpoint |
|---|---|---|---|
| M1 | L01–L03 | C1 | E1 |

## Outcome assessments
F1–Fn: written before any lesson content; keys live in `key/final.md` and `evidence/INDEX.md`.
Each outcome needs a transfer item and a learner-produced evidence route.

## Approval and revisions
- YYYY-MM-DD · approved by the learner
- YYYY-MM-DD · «who asked for what» → «what changed» (kept brief; contract changes go in its History)
```

## sources.md

One table row per verified source. Every `Source` field in `cards.md` and every assigned source in a lesson
refers to an `S<n>` ID here. Details and rules are in `references/research-and-sources.md`.

```md
# Sources · <Topic>
Verified: YYYY-MM-DD. Access checked for the learner's stated constraints.

| ID | Type | Source (author, year, title, edition) | Link | Useful part (locator) | Access / licence | Verified | Used in |
|---|---|---|---|---|---|---|---|
| S1 | book | Wiggins & McTighe (2005), Understanding by Design, 2nd ed. | https://… | ch. 1, pp. 13–34 | library / purchase | 2026-12-16 | L01, L04 |
| S2 | paper | … | https://doi.org/… | §3, pp. 4–6 | open access CC-BY | 2026-12-16 | L02 |
| S3 | video | … | https://… | 02:10–07:30 | public captions | 2026-12-16 | L02 |

## Notes
- S1: which edition the page numbers refer to; library alternative.
- S2: quote verified against the published PDF on the date above.
```

## cards.md

The deck is learner-owned (`retrieval.md`). Starter cards are staged in `build/NN-cards.md` in the same format
and merged here when the lesson is delivered. Fields are one line each because the scripts parse them.

```md
# Cards · <Topic>
Deck owner: learner. Starter cards written by the author; learner edits kept verbatim.

## C01.1 · K1
- KC: K1
- Front: Why does …?
- Back: … (one concise answer; cite the locator in Source)
- Source: S1 · p. 17
- Author: agent
- State: new
- Interval: 0
- Due: s2
- History: —
```

Field rules:
- `ID`: `C<lesson>.<n>`, unique, never reused.
- `State`: `new`, `learning`, `mature`, `suspended`. A retired card stays for history with State `suspended`.
- `Author`: `agent` or `learner`.
- `Interval`: `0`, `1`, `3`, `7` or `milestone`.
- `Due`: `s<N>` (session number) or `milestone`.
- `History`: e.g. `s2 ✓`, `s3 ✗`, `s4 ✓`, comma-separated. A `✗` resets interval to 1.

## lessons/NN-slug.md

````md
# L03 · <title>
> Click an option in each Q box · comment on a block to answer an open Q or ask a question · Send when done.

**You'll be able to:** … **Proves towards:** O2 … **Needs:** L01, L02. **About 25 min.**

## Read — required
- S2 · <citation> · <link> · read §3, pp. 4–6 (about 12 min)
  > "<verbatim key passage>" — S2, §3, p. 5
  *Why this passage:* one line on what to hold onto while reading.
- Optional / wider: S1 ch. 1

## While you read
- Two to four focus questions or a prediction; no synopsis.

## Orientation
- Only bridging from mastered priors, undefined terms or a worked step the source alone would not supply.
  Cite the source; never restate it in place of reading.

## Cards
- Starter cards C03.1–C03.n are in `cards.md`; study them after reading and edit the deck as you see fit.

## Do
- One authentic task. Save output under `evidence/` when it can serve graduation.

## Quiz
```choice
Q3.1 Average price 100, 10,000 warrants at a strike of 60. How many incremental shares go into diluted EPS?
- 4,000
- 10,000
- 6,000
```

> **Q3.2 Answer by commenting here.** Why can't an anti-dilutive warrant raise EPS?
````

Each required source is one top-level list item under `## Read` with its `S` ID, a locator and a `>` excerpt;
an item starting `Optional` or `Wider` needs only the ID. Quiz items live only under `## Quiz`. Quiz IDs are
`Q<lesson>.<n>`, unique in the course and never reused; every one appears exactly once in the key's table,
with every column filled. A choice item's `Answer` is one of its option labels (several, separated by `;`, for
`choice multi`). Choice items use Herdr `choice` fences; open prompts are blockquotes/paragraphs starting
with the ID and **Answer**. See `references/herdr.md`.

## key/NN-slug.md

```md
# Key · L03
| ID | KC | Answer | Source locator | Why / rubric |
|---|---|---|---|---|
| Q3.1 | K2 | 4,000 | S2 §3 p. 5 | … |
| Q3.2 | K2 | it adds shares without lowering EPS below basic | S2 §3 p. 6 | rubric below |

## Distractors
- Q3.1 · 10,000 — misconception: counts every warrant; forgets the buy-back.
- Q3.1 · 6,000 — misconception: divides proceeds by strike instead of average price.

## Open prompts
- Q3.2 · model answer: … · rubric: 2 = names X and Y; 1 = names one; 0 = neither.
```

## feedback/NN-slug.md

````md
# L03 feedback · 4/5
| KC | Quiz score | Cards |
|---|---|---|
| K2 | 2/3 | 3/5 passed |

## Q3.1 — you picked 10,000; the answer is 4,000
<what the pick implies, why it fails, the right reasoning, citing the reading locator>

## Your questions
**"why the average price?"** — pointer to S2 §3 p. 5; short bridge only for a gap.

## Cards
- C03.2 missed: rewrite front (suggestion below) or reread S2 §3.

```choice
What next?
- Next lesson: L04 · <title>
- Drill weak cards
- Practise weak KC: K2
- Reread the source passage
- Stop here: pick up later
```
````

## progress.md

```md
# Progress · <Topic>
Learner: <profile summary, updated as you learn more>. Started YYYY-MM-DD.
Session: <n>. Next: L04 (or: drill due cards; remedial L07 for K2).
Graduation status: not ready · Validator: <name / self with rubric>

## Mastery
| KC | Fresh items | Credit | Transfer passed | Last seen | Status | Next review |
|---|---|---|---|---|---|---|
| K2 | 3 | 2.5/3 | yes | L03 | mastered | s5 |

## Cards
| KC | Cards | Mature | Learning | New | Avg spaced passes | Next due |
|---|---|---|---|---|---|---|
| K2 | 6 | 3 | 2 | 1 | 2.1 | s5 |

## Evidence
| Outcome | Criterion | Evidence | Status | Notes |
|---|---|---|---|---|
| O2 | … | evidence/E1-… | not started / draft / meets criteria / validated | … |

## Attempts
| Date | Sess | Lesson / kind | Result | Notes |
|---|---|---|---|---|
| YYYY-MM-DD | 2 | L03 quiz | 4/5 | Q3.1 forgot buy-back; card C03.2 missed |

## Misconceptions seen
- forgets the treasury buy-back (Q3.1, L03) — fixed in L04? yes/no

## Learner notes
- prefers numeric examples; fast on definitions
```

KC status: `new`, `learning`, `mastered`, `shaky`, by the mastery rule in `retrieval.md`. Each graded item
also goes in `## Attempts` with its kind and credit, so the table can be recomputed.

## reviews.md

```md
# Reviews · <Topic>

## Quiz items
| ID | KC | Kind | Prompt | Source | Interval | Due | History |
|---|---|---|---|---|---|---|---|
| Q1.3 | K2 | recall | … | S2 §3 p. 5 | 3 | s5 | s3 ✓ |
| R3.1 | K2 | transfer | «learner's own prompt, verbatim» | own notes / S2 | 1 | s6 | — |

- `Interval` and `Due` follow the schedule in `retrieval.md`; `Due` is `s<n>` or `milestone`.
- `History`: `s<n> ✓` / `s<n> ✗`; self-marked for `R` rows, graded against the key for `Q` rows.
- IDs are never reused. A replaced prompt is marked `retired` in History.
```

Cards have their schedule in `cards.md`; the drill script merges due cards with due rows from this file.

## log.md

```md
| # | Date | Min | Did | Pretest (learner's words) | Held? | Reflection: going / doing / next / change | Cards / items added |
|---|---|---|---|---|---|---|---|
```

## questions.md

```md
## Open
- Q1 (s3, K2) «question as asked» — rung reached: 4
  - pointer: «Title», Author/Site, <link> — locator: pp. 41–46 — why it fits: «one line»

## Closed
- Q0 (s1 → s2) «question» — closed by learner: «their words, optional»
```

## evidence/INDEX.md

```md
# Evidence index · <Topic>
| Outcome | Criterion | Artefact / performance (path or link) | Learner self-assessment | Agent audit | Validator |
|---|---|---|---|---|---|
| O1 | … | E1 — `evidence/E1-…` | «learner's words» | evidence present; meets / gap | pending / confirmed |
```

Artefacts are the learner's; the agent may refer to them and audit them but never write or edit them.
`evidence/GRADUATION.md` holds the graduation audit table and the learner's/validator's final decision.

## build/

- `learner-profile.md` — first-person profile the cold learners receive.
- `brief.md` — topic, learner, outcomes, constraints, what the course must achieve.
- `research-<area>.md` — researcher notes, without source IDs (`research-and-sources.md`).
- `design-notes.md` — designer's inferences, source trade-offs, cut content and why.
- `NN-cards.md` — staged starter cards, merged into `cards.md` on delivery.
- `NN-notes.md` — author's assumptions, key choices, sources, unverified claims left out, expected takeaways.
- `NN-rK-<role>.md` — untouched cold-learner reports.
