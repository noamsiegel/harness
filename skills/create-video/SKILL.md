---
name: create-video
description: "Create, narrate, edit and export local animated explainers with HyperFrames and Phonon. USE WHEN animated explanation, explainer video, diagram animation, or edit an explainer."
license: MIT
compatibility: "Requires Bun (CI: 1.4.5), Node.js 22, FFmpeg/FFprobe, Python 3.12 with NumPy, Phonon TTS (ptts 0.7.1), whisper.cpp 1.9.5 and local model assets. Setup downloads dependencies. Automatic watch playback requires macOS; manual audiovisual review works elsewhere."
---

# create-video

If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.

Teach one audience from producing sources with original diagrams and synthetic examples.

Rendering contracts follow [HyperFrames by HeyGen and its contributors, v0.9.96](https://github.com/heygen-com/hyperframes/tree/230e5cd5a64ef9ec250105edf1c3df27ac98b0c8) (Apache-2.0). The narration, teaching workflow and review tooling are original to this project. Bundled GSAP and Geist assets retain their separate licenses; see THIRD_PARTY_NOTICES.md.

## Commands

`Tools/create-video.ts` lives next to this skill's `SKILL.md`. Run it with `bun Tools/create-video.ts` from the skill directory. `create-video check` prints the symlink command for adding `create-video` to PATH. Commands: `new`, `check`, `capture [--only ID,...]`, `narrate`, `compose`, `lint`, `audit`, `storyboard`, `export`, `watch`, `review take|restore|done|status`, `cleanup [--dry-run]`, `feedback`.

Project-local `./node_modules/.bin/hyperframes`: `init`, `preview`, `lint`, `check`, `snapshot`, `render`. Consult installed `--help`. Agents use headless capture, never interactive playback.

## Route

1. **INTAKE:** read `Workflows/write-script.md`; use its two structured question rounds through the host's question tool if present, else one chat message per form. `check` installs nothing; setup is explicit. `new <slug>` defaults to `~/Videos/explainers/<slug>`.
2. **SCRIPT:** one script agent writes the brief, fact ledger, exact narration, a `subject` case file with one canonical lifecycle (other outcomes are labeled hypotheticals), and each beat's `shots` from the installed layout catalog at `Tools/templates/project/kit/README.md` (copied to `<project>/kit/README.md` by `new`); run `pronounce check` against the shared voice/model lexicon and use `pronounce test TOKEN --save` only for missing entries or project overrides. Reference `Tools/templates/examples/catalog.video.json` (`new demo --example`) for a complete worked script. No agent writes animation code for standard shots; `custom` is the rare exception.
   Chapter navigation uses duration-proportional segments. If rendered lint reports a clipped label, set a short optional `chapters[].nav`, keeping the approved `title` for chapter metadata and narration/captions; rerun narrate, compose and lint.
   **UI walkthroughs** (teaching a real app's screens): the script agent writes a project `capture.ts` on `kit/capture.ts` (worked example `Tools/templates/examples/capture.example.ts`) that drives the app headlessly, names each action with a `mark` and asserts spoken labels with `says`; run `capture`, then use `screen` shots whose `sync` cues land every click on its spoken word (`step` counter, `tone` mistake/correct badge, `beside` source document). After the steps, one `mistakes` beat and a `checklist` recap. When the script has any `screen` shot with `step`, a `mistakes` shot or a `checklist` shot, `export` also writes a one-page cheat sheet (`dist/<id>-cheatsheet.pdf`, `.md`, `.png` to inspect); otherwise export reports `cheatsheet: none`. Never hand-write a `<video>` custom fragment.
   Callout rectangles are snapshots, not tracked targets. Record a settled view mark after scrolling/loading and `sync` it at its spoken cue when needed; a callout alone does not retime the view. Use a callout's optional `until` narration cue to finish its fade before a save, scroll or navigation invalidates the rectangle. Prefer nearest explicit scrolling. Inspect every outline at its spoken cue and throughout the held frame, including the next synced segment.
3. **GATE:** ONE cold-reader wave using fresh isolated subagents with no tools when the host has them, otherwise the workflow's weaker inline review. Then run `narrate`, `compose`, `lint` and `audit` until clean, then `storyboard`. Capture refuses visible loading text, busy regions and progressbars before held boundaries; wait for the ready state in `capture.ts`, never a matching loading still. Inspect screen shots at start, midpoint and end for unlabelled spinners or blank document canvases, which the DOM gate cannot prove ready. Obtain ONE approval of brief + narration + stills together through the host's approval prompt or an explicit chat reply.
4. **EXPORT:** `export --profile drive|pr|master` re-renders only stale chapters, mixes narration, and writes captions, transcript, chapters and provenance. Edits are `video.json` changes followed by narrate/compose/lint/audit/export: captions are word-timed only from an `audit` of the current narration, and export reports `captions: word-timed N/M` with the fallback reason. Before replacing the previous MP4, export scans the delivered file for black frames, blank content, single-frame flashes and silence or dropouts inside narration (`EXPORT_CONTENT`); fix the source at the reported time, never loosen the scan. When `check` or `compose` reports `kit: stale`, run `kit refresh` (backs up replaced files) before editing an existing project, then re-storyboard and inspect.
5. **HAND OFF:** after every finished export (lint + audit clean), run `watch --profile PROFILE`: it writes a local review page that plays the MP4 over the chapter track and lets the reviewer mark moments and copy one instruction naming beat, sentence and time. On macOS it opens the page automatically; `--player quicktime` opens QuickTime instead, and optional `watchHosts` SSH aliases can select an active review Mac when the local Mac is idle. Elsewhere it prints absolute review-page and MP4 paths without launching anything. Export plus explicit manual audiovisual review is also a valid handoff: give the reviewer the absolute MP4 or review-page path and have them open it themselves. Never launch playback during capture or rendering, and never treat playback as agent review. Obtain the human's audiovisual verdict through the host's approval prompt or an explicit chat reply; a pasted review instruction maps each row to a `video.json` beat and narration entry. Preserve local versions while they iterate. Only after approval, run `cleanup --dry-run`, inspect the plan, then `cleanup`; this removes local snapshots/intermediates, never current `dist`.
   Uploading or sharing is out of scope for this skill.
   The local review URL offers explicit Send to `.review/outbox/`, with stable mark IDs, retry-safe drafts and per-item dispositions via `review take|restore|done|status`. Offline/remote copies retain copy instruction. Author-declared `review-changes.json` names changed beats/sentences for Previous/Next stepping; see [the CLI guide](Tools/README.md#export). Send is feedback, never approval.

Every report of a created or exported video names its absolute file path. Storyboard and review pages get their absolute path too.

Targets: approval to review copy under 10 minutes for six minutes of video; edits under two minutes. Judge look against WWDC and 3Blue1Brown clips, not render success.

## Feedback (required)

Before your final answer on any create-video task, run `create-video feedback "<problem> -> <fix>"` once, or `create-video feedback --kind none none`. Report each blocking problem when it happens. Subagents run it too; their Friction line does not reach the local log. Feedback stays local; fix or delegate skill friction before closing using the local feedback log.

## Hard rules

- Projects/exports stay local, outside git worktrees; never commit them. Execute trusted local code only.
- No personal or customer data or production screenshots unless the brief records the reviewer's `internal-real-data` opt-in. Record it in `video.json` as `privacy: {mode: "internal-real-data", optIn: "<the reviewer's words + date>", blur: true}`; blur defaults on. In this mode, capture only approved screens and blur sensitive regions. Never invent a blur guarantee from the flag: inspect the actual captures. Normal videos use invented data. `capture` refuses unless `privacy.mode` is `internal-real-data` or `synthetic` (the captured app holds only invented data). No credentials or voices; source-backed internal architecture needs destination-appropriate review.
- A captured clip shows only what the real app rendered plus the pointer and click ripple; callouts, zoom and the step counter belong to the `screen` layout. Headless Chromium omits native `<select>` popups; show the genuine selected-value change, never a fabricated menu.
- Never auto-publish, create accounts or broaden access. No global installs or voice cloning.
- Agents never play audio aloud for themselves, open media players for inspection or a visible browser. Inspect PNGs; paths/checks are not visual review. Image viewers in agent tools downscale and recompress large frames, which can blur or merge glyphs: before claiming a text or pixel defect, crop the region at native size (`ffmpeg -vf crop=W:H:X:Y`) and inspect the crop. `watch` is solely the human handoff after export.
- Never put production or meta labels on screen or in sidecars (synthetic narration/voice, AI-generated, internal briefing, etc.). Keep technical voice/model records in provenance.json only; preserve captions/transcript and source qualifiers. Never encode meaning by color alone.
- Every visible change animates through `VideoMotion`; nothing pops.
