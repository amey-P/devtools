# Style

Sentence-level rules for every draft. Adapted from pstack's `unslop` and `technical-writing` skills
(github.com/cursor/plugins, MIT, Lauren Tan), copied here because pstack skills can't be invoked by the
model and the plugin changes on its own schedule. When a rule makes a sentence worse, fix the sentence
another way or leave it alone. The reader profile wins over any rule here: an expert's jargon is not slop.

## Words

- Cut every word that does no work. "In order to" becomes "to". Delete "it is important to note that".
- Use the short, everyday word: "use", not "utilize" or "leverage". Say "is" or "has", not "serves as",
  "stands as", "boasts", "features".
- No AI vocabulary: additionally, crucial, delve, enhance, foster, landscape, pivotal, showcase, testament,
  underscore, vibrant.
- No abstract metaphor nouns (substrate, wedge, vector, nexus, primitive, harness, surface, scaffolding,
  paradigm, flywheel, north star) where a concrete word exists. No figurative verbs or personified code.
- Write the real symbol, file, flag or command name, not a description of it.
- One name per thing. Repeat it. Give each word one meaning.
- Cut adverbs or use a stronger verb. Give the number.
- Never "simply", "easy" or "quickly" in a procedure. No "please".

## Sentences

- One idea per sentence. Split a sentence the reader has to reread. Split instructions longer than about 20
  words and other sentences longer than about 25. Mix lengths otherwise.
- Active voice. Name the actor unless it is unknown or beside the point.
- Talk to the reader as "you", in the present tense. Instructions are commands, with the condition or warning
  before the step it guards and the common case first.
- Make every "it", "they" and "this" point at one obvious thing. Keep "only" and "not" next to the word they
  change. Keep "the", "a" and "that".
- Say what it does, not how it feels. Name the mechanism or the number. Cut a sentence that could appear
  unchanged in another project's docs.
- Be specific. Not "schema changes can cause issues" but "a column rename fails the build".
- No trailing "-ing" phrases that add no fact ("…, ensuring reliability").
- No "not just X, but Y", no mirror sentences, no forced triples, no "from X to Y" unless X and Y sit on a real
  scale.
- One hedge at most. No vague attributions ("experts believe"): name the source or delete.

## Punctuation and layout

- No em dashes, en dashes, or hyphens used as dashes. Use a period or a comma. Prefer periods to semicolons.
- A colon goes before a list or an example, never mid-sentence as a connector.
- Headings carry the point, in sentence case. One h1, no skipped levels.
- Numbered lists for sequences, bullets for parallel items, prose for reasoning. Introduce a list with a
  complete sentence and keep items parallel.
- Code in code font; UI elements in bold. Don't bold every term. No bold label that restates its line.
- Straight quotes. No decorative emoji. Link text says where the link goes.

## Openings and endings

- No praise or agreement openers, no pre-announcing ("In this section we will…"), no framing labels ("the key
  insight", "TL;DR", "at its core"), no flagging a part as hard or interesting. Just say it.
- No generic conclusion and no chatbot closer. End on the next step or the last fact.
