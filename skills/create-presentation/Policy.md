# create-presentation Policy

## Progressive Disclosure

Read only the sections needed for the current phase. Tools own deterministic checks; presenter judgment owns the story, accuracy and design approval. Use available file, browser and read-only source tools; no particular host integration is required.

## Interview

Group related questions into one round, with context, distinct options and the agent's recommendation visible. Use one form per round when the host has a form tool; plain chat is allowed only when it has none. Use the host's approval prompt or an explicit chat reply for approvals. Extract answers already supplied before asking again. Name the actor in every option.

- Round 1: audience, desired action, before-state and its cost, leading pain points, confidentiality, deliverable and duration.
- Round 2: hero numbers, cost and denominators, credit/attribution risk, hook story, vision, format.
- Round 3: design direction approval, title slide wording and presenter role, hook accuracy, likely audience questions and risky answers.

Do not turn a presenter's recollection into a measured fact. Mark it as attributed testimony until its producer is checked.

## Evidence

Maintain the script's `Facts used, with their producers` table. Each factual claim needs the component or record that produced it, source location, observation date/window, filters and denominator. Use authorized read-only queries, original messages and scoped Git records when relevant; follow those tools' permissions. Do not copy secrets or customer data into public materials.

Count only verified outcomes for success claims. An all-rows count measures attempts unless the producer's contract proves otherwise. Label attempts, verified records, distinct entities and withheld results separately. Keep attempts and verified outcomes visible rather than silently replacing one with the other.

Estimates stay labeled estimates. Derived arithmetic lists operands, units and time windows. Cost per run, monthly spend and cost per verified entity are different claims. Credit counts do not establish sole authorship: verify scope, platform contributions and attribution wording with the presenter.

Backup answers must be grounded in code, contracts or the actual producer, not plausible architecture. Flag unapproved legal, security or roadmap language as `draft`; exclude it from the spoken script until approved. Put source references in notes and the evidence slide, using audience-safe links or identifiers. If confidentiality prevents disclosure, omit or explicitly generalize the claim with approval.

## Script

Use `Templates/script.md`: producer table, derived arithmetic, numbered sections with cumulative time ranges, and spoken lines prefixed `> `. Count only those spoken lines. Runtime is words / 145 words per minute; five minutes is about 700-740 words, with space for pauses. Rehearsal wins over the estimate. Per-slide `data-budget` values are seconds and sum to the target main-talk time. Backup slides have `data-backup` and do not count toward that budget.

## Design

Show a short brief and get approval before building: audience, one-sentence thesis, palette/type, layout rhythm, motion moment and output format. The supplied template uses a dark editorial design: Instrument Serif, Geist, Geist Mono, warm accent, generous whitespace. Change it only with design approval. Maintain readable text, keyboard navigation, visible focus, sufficient contrast and reduced-motion support.

Craft floor: no eyebrows/kickers, no gradient text, no sketch-style illustrations. Use crisp SVG geometry for diagrams and charts, self-hosted fonts and clear hierarchy. The 1600x900 coordinate stage is a presentation canvas, scaled as a whole, not a web app breakpoint layout. Preserve absolute `left/top: 50%` plus `translate(-50%, -50%) scale(...)`; grid centering can clip a scaled stage on narrower viewports.

Motion uses the template's GSAP scene engine. Each slide's `data-scene` builds once on entry through `sequence()`: one step at a time in reading order (left to right, top to bottom), 0.45 s apart, with count-ups as numbers land. Anything that depicts a recurring process loops while the slide is up (a pipeline pulse, a nightly pulse, a chart that redraws) and starts once the build is done, unless the loop is itself the element's reveal. A slide with a loop keeps its build calm: fades only, no count-ups, so the loop is the one thing that keeps moving. Every scene is reverted on exit, so revisits replay cleanly. One-time builds finish within 4 seconds and never add clicks. The static markup is the final frame: builds only animate from a state back to the authored one, and reduced motion (or a build without GSAP) shows that frame with nothing moving.

Keep SVG node labels inside their boxes. Group each node's text with a direct child `rect`; the verifier uses the nearest such group as its label boundary. Other SVG labels must fit their SVG viewport. Prefer shorter labels or larger geometry, not smaller unreadable text.

## Build and Verification

Copy templates into the presentation's own directory, not the installed skill. Source keeps exactly one `/*FONTS*/` marker and at most one `<script>/*GSAP*/</script>`. The Bun builder fetches Latin subsets from Google Fonts with a Chrome user agent and GSAP from jsDelivr (pinned version and SHA-256), caches both outside Git and inlines them into a separate HTML output. Use inline images/SVG, CSS and JavaScript; the builder bundles only fonts and GSAP. First build needs internet; cached builds support `--offline`.

Run the verifier from `Tools/README.md`. It blocks HTTP(S), fails on runtime/console errors, slide overflow in any direction (including text ranges), stage clipping and SVG text escaping its node or viewport. It checks initial hash links, notes availability, positive main-slide budgets and speaker asides. Its static pass screenshots every slide and a notes overlay at 1600x900, 1440x900, 1024x768 and 1920x1200 with reduced motion, so screenshots show final frames. Its motion pass replays every slide at the first viewport with motion on, waits for builds, and fails on runtime errors, geometry and `motion-hidden` text (visible in the final frame, transparent after the builds). Machine geometry is not a visual review: inspect hierarchy, legibility, contrast, diagrams, chart labels, notes and the `-motion-` screenshots. Show representative screenshots to the presenter.

Exercise arrow/space/click navigation, `#N` deep links, N notes, T timer reset and fullscreen (F or the top-right button) in rehearsal. Home returns to the first slide; End goes to the last main slide. The timer starts on navigation or T. Arrow navigation can reach backups. Main-slide budgets exclude backups. Fullscreen may be denied inside an iframe that lacks `allow="fullscreen"`; the button then says to use browser fullscreen.

On verifier changes, mutation-check each failure category with a disposable copy, including text spilling outside a slide. Confirm a nonzero exit and the expected category, then discard the broken copy. Never mutate the presenter's original source. Preserve successful output and failure evidence outside the installed skill, not in Git.

## Sharing

Local single-file HTML is the default deliverable, with a separate source, timed script and verification screenshots. No hosting is required.

For restricted sharing, use a separately approved delivery mechanism that enforces the intended audience's access. If embedding, the document frame needs `allow="fullscreen"` for F to work. Present from the local file when the venue's network is uncertain. Do not add hosting automation as part of deck authoring.

Public hosting is a separate explicit decision naming audience, provider, confidentiality review and exact content. Never upload internal evidence, notes or backup answers by implication. Remember that hidden asides and backup slides are readable in the shared HTML.

## Output

Deliver the source, offline HTML, timed script, screenshot/report directory and a concise verification summary. Identify unverified or draft claims, estimated runtime and any hosting limitations. Do not claim the talk is ready while evidence, approval or visual failures remain unresolved.
