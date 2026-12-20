# Writing rules

Read the rules for the text being written. The examples are calibration, not a required response format.

## Meaning comes first

- Preserve every material fact, qualification and requested item. Do not turn a proposed check into a passed check or an observation into a cause.
- Keep identifiers, paths, commands, error strings, URLs, quotations and source links exact. Rewrite around them. Do not apply punctuation substitutions inside them.
- Keep warnings, approval requirements, conditions and irreversible consequences. Write security warnings and destructive-action confirmations in full sentences.
- Label an opinion as a recommendation and give its reason. Name uncertainty plainly rather than hiding it in repeated hedges.
- Never invent numbers, motives, authorities, test results or benefits to make a sentence sound stronger. If source text conflicts or lacks evidence, flag the gap instead of silently resolving it.

## Lead with the answer

Start with the result, decision, reason or required action. Put the supporting evidence next. Skip the recap of the question and the story of arriving at the answer unless that history is requested or necessary to explain it.

Keep required headings and their order. When a template fixes the opening, put the outcome first within the relevant section. A why question needs a reason, not an unrequested menu of options.

## Cut without losing information

- State each fact once. Remove a closing summary that repeats the opening.
- Use concrete nouns and active verbs. Name the actor when responsibility matters.
- Keep one name for each thing. Do not alternate between a button's label and several invented synonyms.
- Quote the shortest decisive evidence rather than a whole log. Keep enough context to avoid changing its meaning.
- Use bullets for distinct points and tables for genuinely tabular comparisons. Do not add headings or bold labels to every sentence.
- Follow the requested length. Brevity is not a word cap: a detailed explanation, procedure or safety warning keeps the detail its reader needs.

## Remove writing tells

These are editing cues, not an authorship detector. Keep a technical term when it names something precise; remove language used only for effect.

- No em dashes in authored prose. Use a period, comma, colon, parentheses or plain hyphen where appropriate.
- Cut puffery such as "groundbreaking" and "best-in-class". Describe what changed.
- Replace buzzwords such as "seamless experience" with the action or visible behavior they stand for.
- Remove forced rule-of-three lists, rhythmic fragments and "not just X, but Y" flourishes. Keep a real list of three facts when all three matter.
- Collapse hedging stacks such as "could perhaps potentially". Keep the actual limit: "The cause is unconfirmed."
- Remove unsupported consequence tails such as "ensuring success". An observed change does not prove its effect.
- Replace vague authority such as "research shows" with a source and its actual finding, or remove the unsupported claim.
- Cut setup phrases, flattery, sign-offs and closing offers: "Great question", "Here is a comprehensive overview", "I hope this helps".
- Prefer "is" to "serves as", "to" to "in order to", and "because" to "due to the fact that" when they mean the same thing.

Do not flatten natural sentence variation or remove a necessary transition. Do not change quoted material merely because it contains one of these patterns.

## Before and after

All names, facts and measurements below are invented for these examples. The rewrites preserve the supported information in each example; they are not evidence about a real product.

### Outcome before process

Before:
> I reviewed the parser and then ran `bun test test/parser.test.ts`. After looking through the output, I can confirm that all eight parser tests passed. In summary, the parser tests are passing.

After:
> All eight parser tests passed: `bun test test/parser.test.ts`.

### Concrete behavior instead of puffery

Before:
> The groundbreaking Cedar update creates a seamless, intuitive, delightful experience. Its new Save button keeps a draft on this device, elevating the experience.

After:
> Cedar's new Save button keeps a draft on this device.

### Uncertainty without a hedge stack

Before:
> The shorter form might perhaps potentially improve completion rates. The mockup reduces the form from nine fields to six, but completion rates have not been measured.

After:
> The mockup reduces the form from nine fields to six. Its effect on completion rates is unmeasured.

### A recommendation is not a finding

Before:
> Option B is clearly the best-in-class approach because it keeps the export button visible. Its effect on export use has not been tested.

After:
> I recommend B because it keeps the export button visible. Its effect on export use is untested.

### Keep the warning

Before:
> In order to proceed, please be aware that Delete permanently removes the archive. It cannot be recovered. Confirm that a restorable backup exists before selecting Delete.

After:
> Delete permanently removes the archive and cannot be undone. Confirm that a restorable backup exists before selecting Delete.

### Keep exact technical text

Before:
> Importantly, `parseRow` returns `ERR_EMPTY_ROW` for an empty input, which is the empty-input error. I hope this helps!

After:
> `parseRow` returns `ERR_EMPTY_ROW` for an empty input.

## Self-check

- [ ] The opening answers the reader's question within the required format.
- [ ] Every material fact appears once, with its evidence or qualification intact.
- [ ] Suggestions remain suggestions; unknowns and unrun checks remain explicit.
- [ ] Quotations, identifiers, links, commands and error strings are unchanged.
- [ ] Safety warnings, approval boundaries and required details survived the edit.
- [ ] No em dashes remain in authored prose; exact source and technical text are untouched.
- [ ] No puffery, forced triads, hedge stacks, vague authority or sign-off remains.
- [ ] The result follows the requested format and length without padding or missing content.
