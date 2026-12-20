# Write the script and pass the storyboard gate

Load at INTAKE/SCRIPT. Read `../Structures.md` only to choose or change structure. Follow `../SKILL.md` safety rules before creating assets. One approval covers brief, exact narration and still storyboard together; no separate brief or outline approvals.

## 1. Intake: two structured question rounds

Pre-read sources; prefill explicit answers. Request editorial decisions, not source-answerable facts. Give materially different choices, a recommended default and its reason. Name the actor in each option: “I (the agent)” or “you (the human)”. Use the host's question tool if present; otherwise send one chat message per form, waiting for its answers before the next round. Obtain approvals through the host's approval prompt or an explicit chat reply; silence is not approval.

Form 1, six questions:
1. Purpose: quick intro; concept; how-it-works; problem/solution; real transformation; causal argument; comparison/decision; incident; what's new; research breakdown.
2. Viewer and prior knowledge: new engineer; user; maintainer; nontechnical stakeholder; other. Record known/unknown terms and language/access needs.
3. Concrete outcome: explain a model; predict behavior; perform a task safely; choose; respond to change.
4. Structure: recommend from purpose, or choose S1-S10 from `../Structures.md`; explain the trade-off rather than imposing a journey.
5. Depth: standalone overview plus optional chapters (default for system onboarding); continuous arc; independently useful short series.
6. Tone: Conversational (default for internal engineers); crisp briefing; curious explanation; dense skeptical research; fast concise orientation. Tone does not authorize rushed speech.

Form 2, five questions, informed by form 1:
1. Why evidence: numbers, concrete failure, affected workflow and source locations; “none yet” is valid. Prefill discovered evidence and uncertainty.
2. Length: 60-90 s; 2-3 min; 4-5 min; chapter budgets; outcome-led. Recommend a 60-90 s standalone core plus optional chapters when layered, not universally.
3. Use: record the local export directory, intended audience (team review, pull request, onboarding/docs or public) and privacy/context/access constraints. Uploading and sharing are outside this skill.
4. Voice preset: Trevor (default, calm); Micah (warm); Easton (brisk); Spencer (British); Harper (female, American). These are editorial choice labels, not verified acoustic guarantees. Store the lowercase preset in `video.json`.
5. Energy: calm conversational (default); warm engaged; brisk precise. Record in the brief; apply through phrasing, information density and visual rhythm, not invented TTS controls, volume changes or unapproved speedups.

For UI walkthroughs, offer real-screen capture first rather than assuming invented diagrams. No personal or customer data or production screenshots unless the brief records the reviewer's `internal-real-data` opt-in. Store `privacy: {mode: "internal-real-data", optIn: "<the reviewer's words + date>", blur: true}` in `video.json`; blur defaults on and means the capture author must declare `blur` selectors in `capture.ts` and inspect the result, not that the CLI finds sensitive pixels by itself. When the captured app holds only invented data, store `privacy: {mode: "synthetic"}` instead; `capture` refuses without one of the two. Write `capture.ts` on `kit/capture.ts` and use `screen` shots (catalog: `kit/README.md`), never hand-written `<video>` custom fragments. No credentials or voices.

For first-person videos (the reviewer explaining their own view, decision or story), the source is the reviewer's spoken words, never the agent's guess at them. In form 1, request a local voice memo file path (for example `.m4a`) or an existing transcript. Transcribe it locally with the shared Whisper the audio audit and `pronounce test` use, with nothing uploaded. If `create-video check` lists the Whisper binary or the small.en model as missing, run its printed setup first (the model download is pinned and sha256-checked):

```sh
M="${HYPERFRAMES_CACHE_DIR:-$HOME/.cache/hyperframes}/whisper/models/ggml-small.en.bin"
W="${HYPERFRAMES_WHISPER_PATH:-${XDG_DATA_HOME:-$HOME/.local/share}/create-video/whisper/build/bin/whisper-cli}"
T=$(mktemp -d)
ffmpeg -v error -i MEMO.m4a -ar 16000 -ac 1 -c:a pcm_s16le "$T/memo.wav" &&
  nice -n 10 "$W" -m "$M" -f "$T/memo.wav" -otxt -of "$T/memo" &&
  echo "$T/memo.txt"
```

The printed `memo.txt` is source material: each claim enters the fact ledger with the memo as its source, and narration keeps the reviewer's wording where it is clear. The fresh directory means a failed conversion can never transcribe an earlier memo; remove that directory (`rm -r "$T"`) after drafting. Narration is still a stock Phonon preset; never clone the reviewer's voice.

Default look: Apple Developer/WWDC clarity + 3Blue1Brown continuity, light canvas, Geist/Geist Mono, no kinetic typography. Include any requested departure in the combined approval.

## 2. Draft the brief, narration and visual intent

Record audience/prerequisites, concrete outcome, structure, depth, tone, voice/energy, duration, destination, required coverage and justified exclusions. Then write this five-line brief:

```text
Title: topic plus practical promise.
What: category, function and boundary.
Why: evidenced consequence, claim IDs and uncertainty.
Affects: named people/workflows and exclusions.
Chapters: ordered viewer questions, identifying the standalone core.
```

Choose one core model, concrete actors, initial state -> action -> consequence, a misconception and a changed-condition prediction. Define essential terms at first use; distinguish related concepts and analogy limits. End by answering the promised outcome and giving a first use, not a new rule.

Opening for every independently watchable video:
- 0-3 s: readable title; narration may start underneath, no branding-only pre-roll.
- By 6 s: show the subject itself (real page or diagram); the title may overlay it. Never hold a long static title while narration explains.
- By about 10 s: spoken topic and one-sentence what.
- By 30 s: evidenced reason to care and affected workflow, then a concise labeled map. Missing numerical evidence is unknown, not permission to invent scale.
- Mechanism follows orientation. Optional chapters need one-line re-orientation, not another full opening. A layered core concludes without optional material; each series episode stands alone.

For task-teaching (how-to) videos, use this five-part default from [the researched how-to reference](../references/howto-best-practices.md). Its timings are house choices informed by research, not universal learning thresholds:
1. **Outcome on the real screen, 0-8 s:** show the real starting page or completed result in 0-3 s, with the title overlaid rather than a standalone title card. Say the task outcome by 10 s and when to use it.
2. **Orientation, about 8-30 s:** before the first action, keep the relevant page visible and introduce only 2-4 needed regions. Speak each name, location and purpose as its callout highlights it. Use a `screen` shot without `step` or nonempty `sync`, with 2-4 cued callouts; do not mutate the task.
3. **One worked example:** follow one canonical case from input through visibly persisted success. Each beat teaches one objective and at most one decision: name the target, explain why, act, then show the consequence.
4. **1-2 common mistakes and recovery:** use `mistakes` for paired "Mistake" / "Instead" rows; captured `screen.tone:"mistake"` then `"correct"` states can illustrate the recovery but do not replace the required `mistakes` shot. Source each mistake and correction from real support questions or the fact ledger, recording its conditions. Label hypothetical branches distinctly. If no observed mistake is supported, make the gap explicit before approval; never fabricate an observed failure.
5. **Recap and next task:** show the successful end state and a `checklist` of 3-5 plain-text rows, then give one concrete independent task and link the companion reference. Introduce no new concept in the recap.

Put exhaustive fields, rare exceptions, policy tables and troubleshooting trees in the generated cheat sheet or a linked searchable companion, not narrated appendices. Preserve necessary safety warnings. Compose recognizes how-tos by a numbered `screen` shot (`step`), requires the opening/orientation and both `mistakes` and `checklist` shots, and cites the reference on refusal. Layouts retain the catalog's row cues and motion rules.

When a step copies information from a document into a form, use `screen.beside` for the source PNG on the left and captured form on the right. Read the catalog's project-containment and pixel-rectangle validation contract; use an authored `sources/*.png` or captured `capture/stills/*.png`, never an external image path. Keep document callouts distinct from the clip's mark-based callouts and zoom.

Run `create-video new <slug>` with the selected voice/title. Write exact sentences and visual intent in `video.json`: existing `id`, `title`, `audience`, `voice`, ordered `chapters: [{id,title}]`, and `beats: [{id,chapter,narration:[sentence,...],storyboard}]`. Use lowercase beat IDs such as `a01`; each beat belongs to one chapter, in chapter order. Keep the editorial brief and fact ledger alongside the project, not as invented manifest fields.

Read the installed layout catalog at `Tools/templates/project/kit/README.md` relative to the skill root, or the project's copy at `<project>/kit/README.md`.

Keep normal acronym spelling in authored narration so captions/transcripts remain readable. Run `create-video pronounce check`: the shared `Tools/lexicon.json` supplies previously tested spellings for the exact voice/model revision, and project `pronounce` entries override it. Unknown all-caps tokens and mixed plurals fail before synthesis; `HOA` does not implicitly cover `HOAs`. For a missing entry or override, run `create-video pronounce test TOKEN --candidates 'raw|hyphenated|respelling' --save` (or omit `--candidates` to compare the defaults). It synthesizes three standard contexts with the selected voice, scores local Whisper recognition plus the audit's hesitation rules, prints measurements and saves only a clean winner to the project map. Propose its printed evidence JSON to the reviewer before shared-lexicon adoption; the helper never changes shared entries. Use “an HOA,” not “a HOA,” when speaking the letters. Do not assume dots, spaces, hyphens or unimplemented phoneme/SSML markup force letter names. `audit` still gates the actual full narration after synthesis.

Plan around 130-150 spoken words/minute plus readable holds; count words and estimate speech/hold/runtime. This is a planning range, not a TTS rate guarantee. Run `create-video narrate` to produce per-beat audio, `audio/narration.wav` and measured `timeline.json`. Use the preset's audition-calibrated native pace; never speed speech to hide overload. Split or lengthen overloaded beats. A changed budget goes to the reviewer in the combined gate.

Use optional beat `hold` for a visual that needs settle or reading time after the last sentence, for example `"hold": 1.5` when a diagram finishes building at beat end. This adds silence to the beat WAV and keeps its final shot visible; it does not change sentence cues or caption/transcript text. Author a finite number of seconds with `0 < hold <= 8`, or omit the field. The hold is rounded up to a 30 fps frame and added after the usual padding/four-second minimum, so it is never swallowed by a short beat. Never add holds merely to pad runtime. Rerun `narrate` after changing a hold; unchanged sentences come from cache.

Pauses come from the script, not the voice. Each sentence break gets a fixed 0.43 s beat; the voice's own pauses inside a sentence are capped at 0.3 s so it never hesitates mid-phrase. So a payoff or verdict gets its own sentence: write "...through the system map." then "That's validated.", never "...system map: validated." `narrate` and `audit` print a `pacing` note for a colon or dash followed by three words or fewer at the sentence end; split it unless it quotes on-screen text.

Use one idea per narration sentence and expand unfamiliar acronyms on first use. Every `narration` entry is one sentence: `narrate` adds a `pacing` advisory above 25 words, and manifest validation refuses above 35 for every video (R7). Split longer wording; no quotation-exemption flag exists.

Run `create-video script` before requesting narration-first approval, even when no capture exists. Fix its real script violations and review its shared `pacing` notes. Missing captures are reported as `pending`; absent or stale measured narration says `timing: pending narrate`, not a pass on timing. Do not create placeholder clips. After narration, rerun it for measured opening checks, then capture/compose for full asset checks. If the reviewer approves narration before capture, explicitly mark stills and audiovisual approval as pending; this never authorizes final export in place of the combined gate.

Create coarse still layouts from kit components in the chapter sections, then `create-video storyboard --at settle` (or `--at start` when the initial state matters). Inspect individual native PNGs and `out/storyboard.html`: each beat's narration and visual intent appear once, followed by a time-captioned still for every shot and its late end state. Settle samples are up to 1 second after each measured shot cue, staying 0.1 seconds before the next shot; a shot shorter than 0.1 seconds is sampled on its last frame. The end state is 0.3 seconds before beat end, or the final frame when the final shot is shorter than that, and is skipped when it nearly coincides with the final shot sample. Beats without `shots` keep their single still. Draft synthesis/capture is allowed before approval; do not finish animation yet.

## 3. Fact gate

Maintain a ledger: `claim ID -> exact sentence/diagram relation -> producer file:line or URL/section -> observation date -> status/conditions`. Read the writer/implementer, not a convenient summary or downstream reconstruction. Distinguish observed fact, reported history, synthetic example, analogy and design inference. Historical measurements need window, sample, method and denominator; never promote them to current guarantees.

Verify, qualify or remove unsupported claims, including visuals, chart scales and implied relationships. Preserve authority/trust boundaries, errors and safety conditions. No invented improvement, deployment, latency guarantee or recipient acknowledgement. Keep visible source qualifiers; draft uncertainty must not survive as asserted fact.

Check audience/terms, coverage, opening orientation, causal connections, pacing/visual competition, truth/safety and transfer/ending. Repair the prerequisite or causal beat, not just the wording. Never cut safety or quietly narrow the outcome to fit.

## 4. One fresh cold-reader wave

Write questions and withheld answer keys first. When the host has subagents, use fresh isolated subagents in ONE parallel batch: an opening reader and a different full-script reader; add a separate core-only reader for layered depth. Disable tools and put each packet inline: “No tools. Answer only from the supplied narration. Quote the supporting sentence; otherwise say ‘not stated’.” Do not reuse a briefed critic. No particular model or tier is required.

- **Opening packet:** audience assumptions, exact first approximately 30 s narration, and three critical questions: What specifically is this about? Why should this viewer care, with what stated consequence/evidence? Who/what is affected in which workflow? Withhold title, storyboard, sources, later narration and key. Also request the first disconnected sentence, undefined term and overload.
- **Full packet:** audience assumptions, boundaries, exact narration and questions covering every promised outcome, causal sequence, misconception and changed-condition transfer. Withhold storyboard, sources, rationale, critiques and key. Mark outcome-defining, safety, authority, routing, state, money, authentication and reliability questions critical where relevant.
- **Core-only packet, if layered:** only core narration, assumptions and questions for every standalone core outcome and its ending. Optional chapters cannot rescue a missing explanation.
- **How-to task questions (R4/R5/R8):** Where are the 2-4 regions and what does each do? What is the single objective and at most one decision in each beat? For each action, what is its target, spoken cue and visible result? Can the viewer follow one canonical case to persisted success, recover from the demonstrated mistakes, then perform the next task from the recap? Treat missing causal/safety information as critical. These are semantic review questions, not lint rules.
- **Visual review questions (R9):** Inspect the storyboard alongside the reader findings: is there at most one primary highlight, and does any paragraph overlay merely duplicate speech? Flag unchanged, unannotated shots over 8 s; retain a useful reading hold with its reason instead of rejecting it automatically. A narration-only reader cannot establish visual load.

For subagents, inspect the host's transcript/context evidence to confirm fresh contexts and zero tool calls; a tools-using or previously briefed reader is invalid. If the host cannot establish isolation, use the inline procedure instead and disclose the limitation.

**Weaker inline review when isolated subagents are unavailable:** prepare separate opening/full/core packets and keep their keys out of the review view. Before reading any key, answer each packet's questions from only its narration, quote a supporting sentence for every answer, and write “not stated” when none exists. Record disconnected sentences, undefined terms and overload. Save those answers before opening the keys. This is a self-review, not an independent cold reader; disclose prior author context and do not claim isolation.

Score the recorded answers against the prewritten keys and exact narration support. All critical questions must pass; an invented critical guarantee fails. Record noncritical misses and clarity findings, fix the implicated beats and note the changes. Re-wave only when a critical question fails, using fresh readers for affected packets when available or repeating the labeled inline procedure; do not run iterative polish waves, coach readers, weaken keys or shrink coverage. Retain findings and untested revisions for the reviewer. These are script-sufficiency checks, not measured human learning.

## 5. ONE combined approval

Refresh narration/timing and storyboard when draft repairs change them. Present together through the host's approval prompt or an explicit chat reply:
- Five-line brief, contract, exclusions, style, voice/energy and measured runtime/holds.
- Exact `video.json` narration and the `out/storyboard.html` still storyboard.
- Fact ledger, reader results, fixes and remaining limitations.
- For how-tos, explicit R5/R9 review findings: each beat's one objective/decision and action target/cue/result; one primary highlight, no redundant paragraph overlay, and reasons for unannotated holds over 8 s. Include the companion link and any unmet semantic R1-R10 requirements from the reference. Passing deterministic gates is not comprehension evidence.
- The `create-video script` result, including pending narration timing/captures when approval is narration-first. Resolve those pending items and present measured stills before final audiovisual approval.

Offer “you (the human) approve this exact packet” or concrete revisions, with the recommended choice and reason. Stop until approved. No separate outline or brief gate. Material post-approval narration/scope/design changes need approval of the changed packet; timing-only fixes preserve meaning and the approved budget.

## 6. Produce and review

After approval there is no per-chapter agent wave: `sections/*.html` are generated by `create-video compose` from each beat's `shots`, and edits go back into `video.json`. Only a `custom` shot gets an agent, which owns exactly its fragment file and uses `VideoKit.cue` for every time. Keep `kit/` immutable. Narration stays outside HyperFrames; `export` mixes it later.

House rules:
- One large visual claim per shot; persistent named objects transform across beats. Show cause before effect, not a sequence of text slides.
- Nothing appears before it is spoken. Reveal new information into reserved, fixed slots, then keep it in place without replacement or layout shift. Every new compose list with 2+ rows needs an `at` cue on every row, including `mistakes.items` and `checklist.items` (axis ticks excepted); one row may default to shot start. Every `screen.beside.callouts` entry needs its own cue. A list already revealed in an earlier shot may return fully visible when its layout and ordered row identities match (`id`, otherwise `label`, `text` or `name`).
- Stack conflicting cards so the overlap communicates conflict while labels remain legible.
- Name entities/sessions; never replace group members with anonymous dots.
- Time uses a labeled axis or clock; comparisons share a baseline and labeled values.
- Connectors attach to card edges and never cross cards, labels or other connectors. Restage or route around obstacles.
- Keep the kit's chapter progress line on every frame. Never put a source or disclaimer line along the bottom of the frame. A measured fact gets one plain-words qualifier inside its evidence card or chart subtitle, never file names, document numbers or line references. Preserve non-color cues.
- No kinetic typography: no word-by-word pops, bouncing captions or animated word stacks. Split crowded shots; do not shrink below kit type limits.
- Option sets (statuses, outcomes, modes, any "one of N"): count the set, then name each option so its label and secondary code appear on the spoken word in a fixed, persistent slot. Explain and highlight each option in place; its one-line rule appears at its first highlight and stays. An unhighlighted new option has no visible rule. Never replace one option with another; end on the full board and classify the case against it. Repeated boards start with all options and rules visible. Plain-language label first, code name (`needs_agent`) small and secondary; narration says the meaning, never the snake_case. Use the `board` layout. Signaling, pre-training and spatial contiguity reduce working-memory load; see the researched how-to reference for sources.
- Step sequences are one straight left-to-right row (never a wrapped snake, which reads as a loop); each step and its connector appear as the narration names it. Use the `pipeline` layout; more than five nodes means two shots.
- No arrowheads or arrow characters (→, ->, =>) anywhere on screen. Direction comes from layout and connectors drawing on from source to target.

Integrate sections, run project-local HyperFrames `lint` and `check`, then `snapshot` for native PNGs at measured sentence starts/ends, settled holds and chapter transitions. Inspect the PNGs themselves for clipping, collisions, connector routes, readable labels and continuity; sampled checks are not proof of every frame. Compare representative frames/motion design to WWDC and 3Blue1Brown clips, not merely a passing renderer. Agents must not play media to make that comparison.

Measure approval-to-review-copy and edit round trips from timestamps. Targets: under 10 minutes for a six-minute video; edits under two minutes. Compose/reuse first rather than hand-positioning a new visual system. Never trade truth, safety or legibility for the target.

Run `create-video export --profile drive|pr|master`. Review captions, transcript, chapter markers and provenance. `pr` is 1280x720 and under 100 MB; narration is mixed to -16 LUFS integrated / -1.5 dBTP. Provenance must identify actual producing sources, synthetic voice/model/settings and retained revisions, not infer them from the final container. Follow `../SKILL.md` for `watch` or manual handoff and obtain the verdict through the host's approval prompt or an explicit chat reply. The reviewer must judge actual motion, pronunciation and audible completeness; PNGs and audio metadata cannot establish them.

When export emits a one-page cheat sheet, inspect `dist/<id>-cheatsheet.png` alongside `dist/<id>-cheatsheet.pdf` and its Markdown companion. The sheet comes from the script's steps, mistakes and checklist; fix its source rows and re-export if it overflows or reads poorly. It is not a substitute for the reviewer's audiovisual review.

Preserve local versions during iteration. After the human approves the cut, run `cleanup --dry-run`, inspect the plan, then `cleanup`. Report the absolute local export paths. Uploading and sharing are out of scope.
