# create-video CLI

- [Create and check](#create-and-check)
- [Feedback and triage](#feedback-and-triage)
- [Screen capture](#screen-capture)
- [Narration and composition](#narration-and-composition)
- [Declarative composition](#declarative-composition)
- [Rendered lint](#rendered-lint)
- [Storyboard gate](#storyboard-gate)
- [Export and review handoff](#export)
- [Cleanup after approval](#cleanup-after-approval)
- [Verification](#verification)

Run `bun path/to/create-video.ts` in a project, or add `--project DIR`. No arguments shows project state. Every command accepts `--help`. AXI JSON goes to stdout; subprocess diagnostics stay in `.cache/` logs. Usage errors exit 2; execution failures exit 1; success exits 0.

## Create and check

```sh
create-video new demo --voice trevor --title "One clear idea"
cd "$HOME/Videos/explainers/demo"
bun install --frozen-lockfile
./node_modules/.bin/hyperframes browser ensure
create-video check
```

`new <slug> [--dir PROJECT_DIR] [--voice NAME] [--title TEXT] [--example]` copies the project template without installing anything. `--example` replaces the minimal script with the worked catalog example, preserving its title unless `--title` overrides it. `CREATE_VIDEO_HOME` overrides the default `~/Videos/explainers` parent. `--dir` wins over both and names the project directory itself, not its parent. A nonempty destination is refused. Git work trees are refused before any files are created, including through symlinks and nonexistent parent directories. Video projects, source, narration and exports remain local and are never committed.

`kit [refresh]` compares the project's skill-owned files (`kit/`, `check-kit.mjs`, `prepare.mjs`, `hyperframes.sh`) byte for byte with the installed skill template. `new` copies them once, so skill fixes reach an existing project only through `kit refresh`, which replaces just the differing files and first copies the replaced versions to `.cache/kit-backup-<time>/`. It never touches `video.json`, `sections/`, `custom/`, `capture.ts` or `package.json`. `check` and `compose` print the kit status. A refresh can change an approved video's look: run `node check-kit.mjs`, then compose, lint and storyboard, and inspect the stills before re-export.

`check` inventories Bun, Node, FFmpeg, FFprobe, HyperFrames' own required doctor checks and Chrome executable path, the pinned Phonon runtime/model/voices, and shared Whisper: the `whisper-cli` binary plus the `small.en` model at `${HYPERFRAMES_CACHE_DIR:-~/.cache/hyperframes}/whisper/models/ggml-small.en.bin` (HyperFrames' own cache root, so `pronounce test`, the audio audit and HyperFrames `transcribe` share one file). Its model setup downloads the HyperFrames-pinned revision and checks its sha256 before moving it into place. HyperFrames and Chrome are pinned per project: outside a directory with `video.json`, `check` reports them as `per project` instead of an issue and writes nothing there. Optional Kokoro and music-generation dependencies are not required. It installs nothing. Missing prerequisites produce exact setup commands. `new` prints `bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure` rather than installing. Both commands list the selected voice's verified and missing common initialisms (HOA, HOAs, AI, ID, API, SQL, LLM).

Phonon lives once at `${XDG_DATA_HOME:-~/.local/share}/create-video/phonon/`, not in each project. Run the full explicit setup command printed by `check` to create a Python 3.12 environment with `ptts==0.7.1` and NumPy, then download the pinned 31M English q8 model and four stock embeddings. Downloads occur only in this explicit `--setup` action. Ordinary narration reads local assets and fails rather than silently installing. No account, hosted synthesis or 40M noncommercial weights are used.

Whisper is built once at `${XDG_DATA_HOME:-~/.local/share}/create-video/whisper/`, never per project. Run the explicit setup command from `check` or `audit` only when missing; it pins whisper.cpp v1.9.5 and runs CMake with `nice -n 10` and at most four build jobs (`-j 4`). Repeating setup skips an existing executable. `audit` automatically uses `build/bin/whisper-cli` there; `HYPERFRAMES_WHISPER_PATH` explicitly overrides that path. Neither command installs or builds anything.

## Feedback and triage

```sh
create-video feedback "A prerequisite was unclear -> print its setup command"
create-video feedback "A layout is missing -> add a timeline layout" --kind missing
create-video feedback --kind none none
create-video feedback --list --since 7d
create-video feedback --list --all
create-video feedback --resolve ID --note "Fixed the setup help"
```

Run feedback before the final answer on every create-video task, including subagent tasks. Report blocking friction immediately; fix or delegate it before closing using the local feedback log. `--kind` accepts `friction` (default), `missing`, `bug`, or `none`; a clean run uses exactly `--kind none none`. Text and resolution notes must be nonempty, single-line, at most 1000 characters, and contain no obvious secret patterns. Refusals exit 2; text is never silently redacted.

`feedback --list` shows the newest 20 matching open records with 120-character text previews. `--all` includes resolved records, all rows, original text and metadata.

The source of truth is the append-only JSONL log `${XDG_STATE_HOME:-~/.local/state}/create-video/feedback.jsonl`. Each record has a random `id`, ISO `ts`, `kind`, `text`, detected `harness`, `cwd`, `project` from `video.json` (or the cwd's last path segment outside a video project), and the skill's Git `skill_rev` (or `unknown`). The CLI has no last-command cache, so `last_command` is omitted. Harness detection prioritizes `OMPCODE`, then Codex's `CODEX_THREAD_ID`, `CODEX_CI`, `CODEX_SANDBOX`, or launcher-stamped `CODEX_MANAGED_PACKAGE_ROOT`, then `CLAUDECODE`; otherwise it records `unknown`. OMP can inherit `CLAUDECODE`, so OMP takes precedence.

Feedback is local only: it never posts to a session-channel group or wakes another agent. New records have no delivery receipts. `--list` still reads historical delivery outcomes, displaying historical `owner` deliveries as `queued` and preserving `owner-self` outcomes without rewriting the log or inventing a read receipt.

Other commands automatically record nonzero exits: exit 2 is `usage`, other exits are `error`. Intentional `PRONUNCIATION_APPROVAL_REQUIRED` pauses are not captured. Real failures include the command verb (not raw arguments), `exit_code`, `error_code`, and a single-line `message` truncated to 300 characters. Narration findings name the beat and authored sentence directly. Automatic capture stays local and writes no delivery acknowledgments, preserving machine-readable stdout; explicit `feedback` commands report the local path on stdout. A secret pattern in an automatic message refuses capture with an explicit stderr warning, leaving the original exit code unchanged. Feedback-command failures are not recursively captured.

`--list` prints open records newest first as an AXI table with per-kind counts and a joined `delivered` column. `--all` includes resolved records and adds the hub `message_id` column. A missing delivery record is shown as `not-recorded`, including older reports and kinds that do not attempt delivery. `--since` filters by age (`7d`, `24h`, or `30m`), with no age limit by default. `--resolve ID --note TEXT` appends `{resolves, note, ts}` without changing the original record. Missing or already resolved IDs are usage errors.

## Screen capture

`create-video capture [--only id,id]` runs the project's trusted `capture.ts` with `nice -n 10 bun`, without opening a browser window or playing media. Copy [`templates/examples/capture.example.ts`](templates/examples/capture.example.ts) to the project root for a local, invented-data example. Install the project's pinned Playwright with `bun install`, then `bunx playwright install chromium` explicitly if its headless browser is absent. Projects with `capture.ts` also get a Playwright Chromium readiness check from `create-video check`; it installs nothing.

```ts
import { capture } from "./kit/capture.ts";
await capture({
  origin: "https://app.example",
  auth: { cookie: "CF_Authorization", command: ["cloudflared", "access", "token", "--app=https://app.example"] },
  writes: [{ method: "POST", path: /^\/api\/demo\/answers$/ }],
  viewport: { width: 1920, height: 784 }, zoom: 1.25,
  blur: ["[data-pii]"],
  states: [{
    id: "choose", path: "/demo",
    prepare: async h => { await h.page.getByRole("heading").waitFor(); },
    act: async h => {
      await h.click(h.page.getByRole("button", { name: "Use Codex" }), { mark: "use-codex", says: "Codex" });
    },
  }],
});
```

Capture requires `video.json` privacy mode `synthetic` (the target contains invented data only) or `internal-real-data` with the reviewer's dated `optIn`. Real-data capture requires nonempty `blur` CSS selectors unless privacy explicitly sets `blur:false`. Every selector is parsed on a blank unrecorded page first; an invalid one refuses the run before any real page loads. Redaction installs before the document parses (an adopted stylesheet plus an important inline `filter:blur(12px)` kept by a mutation observer), so the first recorded frame is already blurred, even while deferred scripts delay DOMContentLoaded. A failure still is saved only when the failing page proves redaction is installed. Inspect the resulting pixels; selectors alone cannot prove redaction.

Before `act` starts the clip, capture waits (up to 10 seconds) until fonts are loaded and every finite animation or transition has finished. A separate DOM readiness gate refuses visible `Loading ...` text ending in `...` or `…`, `aria-busy="true"` regions and `role="progressbar"` elements inside the recorded crop at the first frame, before marked actions or bare marks, and before the final still. Errors name the capture id, referenced shot paths, boundary and matched text or indicator. Wait for the ready state in project `capture.ts` before marking/holding, then recapture. Retime holds those boundaries, so neither settled fonts nor a matching tail proves a usable document. Compose, lint and export refuse older, ungated captures: run `create-video kit refresh`, recapture, then compose again. This DOM gate does not detect an unlabelled spinner or a blank canvas; inspect snapshots at each shot's start, midpoint and end before export.

The API accepts `origin` (HTTPS, or HTTP only for localhost/127.0.0.1), optional `auth`, explicit `writes`, `viewport`, `zoom`, `crop`, `blur`, and ordered `states`. Each state has `id`, same-origin `path`, optional `prepare`, and `act`. Helpers expose `page`, `move(locator)`, `click(locator,{mark?,says?})`, `type(locator,text,{mark?,says?,delay?})`, `select(locator,value,{mark?,says?})`, `mark(name,locator?)`, and `pause(ms)`. `click`, `type` and `select` all begin as a person would: the pointer clicks the control's center, with a ripple. `type` then moves the caret to the end of the existing text and sends real sequential keystrokes. `says` must match captured DOM accessible-label or visible text case-insensitively. Native selects apply the genuine selected value; their marks have `nativeMenu:true`. Headless Chromium omits the native popup; never fabricate it.

Tokens are fetched by an argument-array command into memory only. Authentication uses an exact-host secure/httpOnly/SameSite=Lax cookie, never global headers, profiles, storageState, tracing or HAR. A fresh-context, locally intercepted cross-origin probe verifies isolation and writes only booleans to `capture/auth-scope-check.json`. Error messages scrub the token. Every non-GET/HEAD/OPTIONS request is aborted unless both the approved origin and an explicit method/path rule match; a violation fails the state. Navigation retries at most five times with exponential backoff. `prepare` and `act` are never replayed, so writes cannot be retried accidentally.

Every state records in a fresh context, with a counter-zoomed pointer, geometry assertion and click ripple. After actions and a 0.9-second settle, the clip's end is fixed; only then does capture take the still and close the context, so neither the screenshot nor teardown can paint into the clip. The raw WebM is trimmed to that interval with crop, 30 fps, H.264 CRF 17 and no audio. Before acceptance, every frame of the clip's last 0.2 seconds must match the final still (SSIM at least 0.95); otherwise the state fails and the previously accepted clip and still stay in place. The trim starts on the recording's own frame clock: just before `act`, a 24-pixel square in the viewport corner shows green for 0.2 seconds, then magenta for 0.2 seconds, and is removed in the same task that starts the mark clock. The clip begins at the first raw frame after the first green-to-magenta handoff that no longer shows magenta, so page colors seen during navigation or `prepare` cannot be taken for the marker, and the marker never appears in the clip. Raw duration (which includes a terminal hold) and the WebM `creation_time` (about 0.15 seconds ahead of the frames) are not used. Marks from `click`, `type` and `select` are then restamped from decoded pixels on the kit's own ripple: `t` becomes the first clip frame, from 0.12 seconds before to 0.3 seconds after the pointerdown, whose mean U−V (blueness) in the 48-pixel square around the click point rises at least 2 above the frame just before that window. The ripple is #0071e3 blue: measured +12.5 over white and +3.5 over a #1358c8 button, while hover styles, darkening text, carets and late page updates stay within 0.1, so they can no longer be taken for the click (kit 3 restamped on any change and once marked a label's hover 4 frames before the ripple). DOM event times alone drift up to about two frames from the screencast, and a typed glyph or a one-letter select change is too small to measure reliably, so the ripple is the evidence for every action. An action whose ripple does not show fails the state. Bare `mark` calls keep their DOM time. `capture/manifest.json` version 1 contains `states:[{id,clip,kit,still,duration,size,recordedAt,marks}]`. `kit` is the capture pipeline version that recorded the state (currently 4: settle wait, frame-clock trim, tail gate, action marks on the ripple's color); compose refuses any other value, so clips from an older kit must be recaptured after `kit refresh`. Each mark has `name`, time `t` in clip seconds, DOM-derived `target:{rect:[x,y,w,h],text}`, and `nativeMenu`. Coordinates include page zoom and subtract the crop origin. A marked target must lie fully inside the cropped clip or capture fails at once, naming the mark and its rect; `click`, `type` and `select` scroll their target into view first, while `mark(name, locator)` does not, so call `move(locator)` before it. An explicit `mark` without a locator records the whole clip rect and the body text. `--only` replaces named states while preserving other manifest entries. Files are mode 0600 and directories 0700.

Screen callouts accept `until` with the same narration cue shape as `at`, for example `{"mark":"save","at":{"sentence":0},"until":{"sentence":1,"phrase":"Save"}}`. The outline finishes fading by `until` (or the next callout if earlier), before the save, scroll or navigation invalidates its rectangle. The end must follow `at` and fall within the shot, including its end. Document-side `beside.callouts` accept it too. Without `until`, the existing next-callout/shot exit remains. A callout does not sync the source video: record a settled view mark after a scroll/load and sync it at the spoken cue when that view must land there. Rects are snapshots, not tracked geometry. Inspect every outline at its spoken cue and through the held frame and next synced segment; prefer nearest scrolling for explicit scrolls.

## Narration and composition

Edit `video.json`: `id`, `title`, `audience`, `voice`, ordered `chapters: [{id,title,nav?}]`, and `beats: [{id,chapter,narration:[sentence,...],storyboard}]`. IDs are unique lowercase identifiers. Every beat belongs to an existing chapter, chapter order cannot go backwards, and every chapter needs a beat. An empty narration array explicitly means silence, not a synthesis-error fallback. Optional `chapters[].nav` is nonempty single-line on-screen text for the duration-proportional navigation segment; it defaults to `title` without changing approved titles in chapter metadata or narration/captions. After editing it, rerun narrate, compose and lint.

Optional per-beat `hold` adds silence after the last sentence so the final shot has time to settle or be read, for example `"hold": 1.5` for a diagram completed at beat end. It must be a finite number of seconds with `0 < hold <= 8`; omit it for no extra pause. Never use it to pad runtime. The worker first applies the usual gaps, 30 fps frame alignment and four-second minimum, then appends `ceil(hold * 30) / 30` seconds of silence. A 1.5-second hold therefore turns a four-second beat into 5.5 seconds, not four seconds. Sentence cues and authored caption/transcript text are unchanged; subsequent beats shift with the measured audio. Changing only `hold` requires `narrate` to reassemble beat WAVs and the timeline but reuses unchanged sentence audio. Compose keeps the last shot through the longer beat; export uses the same measured duration.

Every authored narration entry is one sentence. Manifest validation rejects more than 35 whitespace-separated words containing letters or numbers, naming the beat, sentence and split fix (R7); this applies to every video before synthesis, including non-how-tos. There is no quotation-exemption flag. `narrate` prints advisory notes above 25 words under the existing `pacing` label alongside rushed-tail notes. See [the researched how-to reference](../references/howto-best-practices.md) for sources, defaults and semantic review questions.

`create-video script` checks narration length, visible meta labels, and the how-to opening/orientation/recovery/recap gates before any capture exists. It prints the same `pacing` advisories as `narrate`. Current narration records enable measured opening checks; absent or stale narration prints `timing: pending narrate` without failing. Missing capture states/clips or referenced `sync`, `callouts` and `zoom` marks appear as `pending` rows, not fake assets. Each row names the capture id, its `missing_marks`, and the recapture command; `pending_captures` counts each capture id once across shots. Real script violations exit 2; unresolved synthesis/capture work alone does not. Compose calls the same script-gate function and retains its full shot schema, capture provenance, geometry and rendering checks. Script approval is not final audiovisual approval.

```sh
create-video narrate
create-video storyboard
create-video storyboard --at start
create-video export --profile drive
```

`narrate` writes per-beat `audio/<id>.wav`, combined `audio/narration.wav`, and `timeline.json`. Native Phonon synthesis uses four CPU threads and a fixed seed. Presets:

| Voice | Native duration_delta | Calibration |
| --- | ---: | --- |
| Trevor (default), Micah, Easton | 0.176715 | Audition's reviewer-calibrated approximate 0.92 pace setting |
| Spencer | 0.119451 | Audition's own-voice aggregate approximate 0.92 pace setting |
| Harper | 0.176715 | Blind-audition preset; not own-voice calibrated |

These are native model conditions, not time-stretching or exact uniform percentage changes. `lexicon.json` is the shared, versioned pronunciation registry, scoped to the exact model, runtime, voice-catalog revision and tested voice. Each entry records its ASR model, date, three-context measurements and evidence source. HOA/HOAs/AI/ID preserve the supplied full-narration provenance as well as fresh Whisper `small.en` checks; the earlier report's unspecified ASR model is not invented. Project `pronounce` entries override shared entries, for example `"pronounce": {"HOA": "H-O-A"}`. Only synthesis text changes; authored narration remains unchanged in timelines, captions and transcripts. Matches are case-sensitive whole words/phrases, longest first, without cascading replacements or automatic pluralization. `HOA` does not cover `HOAs`; each needs a tested entry. Dotted, spaced and hyphenated letter sequences resolve to their canonical initialism, while explicit project phrase overrides stay exact. Use “an HOA” when speaking its letters.

`create-video pronounce check` is a read-only preflight. `narrate` runs it before synthesis and fails with `UNVERIFIED_ACRONYMS`, every missing all-caps token (including mixed plurals such as `APIs`) and test commands. Unverified voices never inherit another voice's evidence. A model/runtime revision mismatch also fails closed. Keep normal acronym spelling in scripts instead of rediscovering respellings per project.

```sh
create-video pronounce check
create-video pronounce test API
create-video pronounce test ID --candidates 'ID|I-D|eye-dee' --save
```

`pronounce test` synthesizes raw, hyphenated and spaced candidates by default, plus an existing registry/project entry. `--candidates` replaces that list with 1-12 `|`-separated respellings. The worker loads the pinned Phonon model once, using the narration voice, seed, pace and pause processing. Each candidate is measured in three fixed contexts: “The TOKEN result is ready.”, “We checked TOKEN before the release.” and “Please review TOKEN with the team.” Shared `whisper-cli` with cached `small.en`, temperature zero and no fallback supplies recognition and timestamps without a biased acronym prompt. The existing audit alignment, gap, break and voice-relative drag rules score them. Only 3/3 recognition with no findings qualifies. A current shared/project choice that still passes is retained because its broader narration evidence outranks a shorter synthetic probe; otherwise the shortest clean candidate wins, with spelling as the deterministic tie-break. JSON prints every transcript, WAV duration, maximum gap, finding and proposed registry entry. No passing candidate is an error, not a silent fallback.

Reports live in `.cache/pronunciation-tests/TOKEN.json`. `--save` writes only the passing winner to the project's `pronounce` map after checking the manifest did not change; it never edits the shared registry. Propose its printed JSON to the reviewer for shared adoption. ASR recognition is not proof of exact phonemes or a perceptual listening score, especially for ambiguous `SQL` (letters versus “sequel”); `audit` remains the final gate on actual full narration.

Capitalization does not always mean letter spelling. A reviewed registry entry can declare `kind: "word"` and `hear: ["atom"]` for a brand such as ATTOM; `hear` replaces the authored spelling as the case-insensitive ASR target in both the helper and final audit. It does not accept a different word such as “Adam.” Test a proposed interpretation with `pronounce test ATTOM --kind word --hear atom --candidates 'ATTOM|Attom|At-tom|atom'`. New `kind`/`hear` interpretations cannot be saved as a project-only respelling: propose the evidence to the reviewer for registry approval first. Existing approved word rules are inherited when testing or saving project respelling overrides. Unknown or unsuccessful all-caps brands stay blocked, never silently exempted.

**Why a normalization lexicon, not phoneme markup:** the installed `ptts==0.7.1` public bindings expose text, language and named built-in rewrites, not an IPA/ARPAbet input, SSML parser, Misaki markup or custom G2P lexicon callback. The [v0.7.1 Python binding](https://github.com/gradium-ai/xn-ptts/blob/v0.7.1/ptts-pyo3/src/lib.rs), [normalizer](https://github.com/gradium-ai/xn-ptts/blob/v0.7.1/ptts/src/preprocess.rs), [finite rewrite table](https://github.com/gradium-ai/xn-ptts/blob/v0.7.1/ptts/src/preprocess/rewrite.rs), and [pinned model README/config](https://huggingface.co/gradium/phonon-31m-en/tree/8f7a37c94a4c58b04c8287300c53f11d2e208eae) are the producing contracts. Direct `ptts.normalize` probes leave raw HOA/AI/ID/API/SQL/URL/CEO/LLM/FIPS/MLS unchanged, turn Misaki `[HOA](/eɪtʃ oʊ eɪ/)` into ordinary text, and leave `<say-as ...>` as literal text with `=` expanded to “equals.” Passing those strings is not phoneme support. If a future runtime adds a genuine phoneme API, reverify entries against that revision before changing the backend.

Established production pattern:
- Store grapheme-to-phoneme or grapheme-to-alias mappings separately from authored text: [W3C PLS 1.0](https://www.w3.org/TR/pronunciation-lexicon/).
- Apply a locale-specific shared lexicon and explicit per-request overrides: [Azure custom lexicons, aliases and phonemes](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-synthesis-markup-pronunciation).
- Select reusable lexicons at synthesis time, including acronym expansions: [Amazon Polly PLS lexicons](https://docs.aws.amazon.com/polly/latest/dg/managing-lexicons.html).
- Mark character spelling or expansions at normalization time rather than relying on capitalization: [Google SSML `say-as` and `sub`](https://cloud.google.com/text-to-speech/docs/ssml).
- Treat default text normalization as engine-specific, not a universal pronunciation contract: [Phonon language/rewrites API](https://github.com/gradium-ai/xn-ptts/blob/v0.7.1/ptts-pyo3/README.md); keep voice/model-specific regression evidence and audit real output.

Sentence PCM WAVs cache by exact text, voice, calibrated pace, model revision, voice-catalog revision, runtime version, seed and sentence-processing revision in `.cache/sentences/`. Before caching, sentence edge silence is reduced to 40 ms pads. Internal pauses below -40 dBFS RMS in 10 ms windows are capped at 300 ms by removing their middle with a 5 ms crossfade; speech samples outside those quiet regions are unchanged. The `pause-v1` cache revision excludes older unprocessed WAVs. WAV frame counts produce sentence intervals, never word-count estimates. Beats retain 350 ms leading/inter-sentence gaps (longer than the comma cap, so sentence breaks still read as breaks), an extra 350 ms trailing hold, frame-aligned padding and a four-second minimum. Cached WAVs are format/length checked. A nonblocking project lock rejects concurrent narrators; one local author per project is supported, not a multi-user service. Each invocation is one process with no daemon or stale socket.

The complete effective shared + project pronunciation map, sorted by key, and the `pronounce-v1` matching revision enter every sentence cache key. Changing an effective entry invalidates sentence audio even when authored text stays unchanged. The narration record also binds this map's hash, so an updated shared pronunciation requires `narrate` before export.

`timeline.json` contains 30 fps, 1920x1080, total duration, narration path, chapter boundaries and beats. All beat and sentence times are seconds from video start. Narration records bind the manifest, timeline and WAV hashes; after changing script/chapters/voice or modifying these outputs, rerun `narrate`.

`create-video audit` transcribes `audio/narration.wav` with the project's HyperFrames CLI and local Whisper `small.en`, then aligns returned words with measured timeline sentences. It receives the same merged shared + project pronunciation map as synthesis. JSON findings contain `{beat, sentence, time, word, issue}`; sentence numbers are one-based and times are global seconds. A within-clause word gap must exceed 0.35 seconds; at an authored comma, colon, semicolon or sentence break it must exceed 0.6 seconds. Unauthored ASR sentence breaks, clause breaks immediately before spelled acronyms, and recognition mismatches for pronunciation keys produce findings. Authored clause punctuation and periods between spelled letters are not inserted breaks.

Pacing is checked from the script text, deterministically: a sentence that ends with a colon or spaced dash followed by three words or fewer ("...community map: validated.") is a `pacing` note, printed by `narrate` before synthesis and listed under `pacing` in the audit report. Notes are advisory and never fail a command, because a quoted on-screen label ("Agents differ: check the source.") can be right as written. The voice's pause before such a verdict is capped at 0.3 seconds like every pause inside a sentence, so it lands rushed; a sentence break gives it the fixed 0.43-second beat. ASR word timings cannot catch this from audio: on a production video a third of word durations were implausible and the rushed verdict ranked as an ordinary sentence-final word.

Drag is voice-relative, not a fixed word-length limit: divide ASR duration by alphabetic characters for ordinary words or spoken letters for acronyms, then require a word longer than 0.6 seconds, a normalized rate above this narration's 99th percentile, and at least twice its median. The JSON `calibration` records the measured distribution. Durations are bounded to the measured sentence PCM so ASR timestamp drift cannot turn inter-sentence holds into dragged speech. A long word whose next word (four or more letters) runs under half the median rate is a late ASR boundary, not drag: a production video's unchanged "or master, association" gave "master," 1.39 s only by giving "association" 0.25 s. Numeric-only ASR tokens are not assigned a guessed spoken length. These are ASR review findings, not an independent perceptual listening score; audit never rewrites audio or captions.

Gap endpoints must both lie inside the measured sentence's speech interval. An ASR word assigned after that sentence's PCM has already ended is timestamp drift, not evidence of an intra-sentence pause.

Every global finding is confirmed by transcribing that sentence's exact PCM cut from the narration WAV. Only confirmed sentence-local findings gate the command; the whole-narration calibration remains fixed. This rejects global ASR word-boundary artifacts rather than pretending they are audible pauses. `global_findings` and `confirmed_sentences` expose this review step, and each checked sentence's audio and transcript are retained under `.cache/audio-audit/<beat>-<sentence>/`. No synthesis or retry is involved.

Reports and word timestamps live in `.cache/audio-audit/`. Audit also writes `word-times.json`: each authored sentence's exactly matched ASR words (character offsets into the sentence plus global start/end), keyed by the SHA-256 of the `audio/narration.wav` it transcribed. Export reads it to time captions. Exit 0 means no findings, 1 means findings or execution failure, and 2 means a missing transcriber, with the explicit shared-runtime setup command. Audit passes `--no-runtime-install`, never silently skips transcription and never installs global dependencies. HyperFrames can download the selected model into its normal cache. An existing custom runtime can be selected with `HYPERFRAMES_WHISPER_PATH=/path/to/whisper-cli`.

ASR word times can drift across timeline boundaries, so the audit aligns the complete authored word sequence before assigning words to sentences. Use the returned normalized `transcript.json`, not streaming progress events, for timing evidence. Recheck respellings in their full sentence context: letter spacing can introduce prosodic hesitation without measurable silence. A tested native reading can be declared explicitly with an identity entry such as `"AI": "AI"`; punctuation or phonetic spelling is not inherently better.

The immutable `kit/` provides the house style, fonts, GSAP, components and the `layouts.js` engine. `create-video compose` generates every `sections/<chapter-id>.html` from `video.json` shots; never hand-edit generated sections. `bun run prepare` generates the root composition from the measured timeline and chapter sections before storyboard/render. HyperFrames compositions do not include narration; they may include optional SFX/music.

## Declarative composition

Run `create-video compose` after narration. It validates `video.json` and its measured `timeline.json`, then generates `sections/<chapter>.html`. It replaces those chapter sections; edit `video.json`, not generated HTML. Obsolete `sections/*.html` are removed only if they carry compose's generated marker or exactly match the untouched starter section; any other non-chapter HTML blocks composition with its filename, preserving authored code. Move that code into `custom/` and reference a custom shot. `changed` counts written and removed sections. Repeating the command with identical inputs produces byte-identical sections and does not rewrite them.

On-screen text, including nested shot fields and cast copy, must not contain production/meta labels: synthetic narration/voice, AI-generated, text-to-speech, internal (operator) briefing, or narrator credits. Refusals name the field and instruct removal of production/meta labels from on-screen text. Content such as `Draft` and `Placeholder` remains valid. Keep source qualifiers and captions/transcripts; technical voice/model records belong only in export provenance, not transcript headers.

The opening title-only sequence must end by 6 seconds of measured narration time, using the next shot's cue (or the final title's end when no shot follows). Consecutive title shots do not restart the allowance. Show the subject itself, such as the real page or a diagram, and let narration explain over it; a title may overlay that subject.

How-tos are manifests with a `screen` shot carrying `step`, using the same predicate as cheat sheet step extraction. `compose` applies stricter gates: no standalone opening title card, first `screen` at or before 3 s of measured video time (R1); an earlier orientation `screen` without `step` or nonempty `sync`, with 2-4 callouts (R4); and both a `mistakes` shot and a `checklist` shot (R8). A title may overlay the app screen. Each refusal gives the fix and cites [the reference](../references/howto-best-practices.md). Checklist/mistakes layouts alone retain cheat sheet eligibility but do not activate these how-to gates. Spoken outcome, region meanings, canonical case/success, beat objectives and visual load need the cold-reader and storyboard approval in [write-script](../Workflows/write-script.md), not a new semantic lint.

Use [`templates/examples/catalog.video.json`](templates/examples/catalog.video.json) as the worked reference for every standard layout, phrase cues and a subject lifecycle; `create-video new demo --example` creates a runnable copy.

Every beat needs ordered `shots`. A shot has `layout`, optional `title`, `cast: ["home"]`, `at: {sentence, phrase, edge}`, `castUpdate`, and `hypothetical`. The first shot starts at the beat start and omits `at`. Every new list with 2+ rows (`items`, `steps`, board `options`, bars `rows`, code `lines`, and `notes`, not axis `ticks`) requires `at` on every row; one row may omit it and appear at shot start. Phrases must exactly match the indexed narration sentence. A list already shown in an earlier shot may return fully visible without cues when its layout and ordered identities match (`id`, otherwise `label`, `text` or `name`). Shots replace non-cast content with a 0.2-second fade. Omitted titles retain the previous heading.

Define persistent objects in optional top-level `cast` and name the subject with required `subject:"home"` whenever cast is nonempty. A member accepts `{name,label?,status?:{label,code},evidence?:[string|{text,kind?}]}`; the case-file header holds one name line and one label line, so other facts go in evidence. Evidence kinds are `support` (default), `against`, and `missing`. The subject's fixed left-column case file remains visible in every shot, with name/identity, plain-language status before its code, and ordered evidence. Support chips have no repeated prefix; against chips say "Against" with a warning-colored left border, and missing chips say "Missing" with a dashed border.

Update it with `castUpdate:[{cast:"home",at:Cue,status?:{label,code},add?:[string|{text,kind?}],remove?:[exactText],reset?:boolean}]`. Updates must be cue-ordered within the shot. `reset:true` clears status/evidence; then removals, additions and status changes apply. Duplicate evidence, missing removal targets and more than six cumulative items fail clearly. `compose` computes cumulative state through all shots and chapters: each chapter starts where the last ended. New evidence fades in with a brief accent tint; status changes crossfade. Use evidence text for stage, ID and enrichment facts instead of adding separate state fields.

Use `hypothetical:"If instead ..."` for an explicitly hypothetical alternative at the shot cue. The neutral-secondary banner never uses warning red. Hypothetical shots cannot update the subject; its case file dims to 45% opacity and returns to full strength afterwards. A hypothetical board starts unfocused until its first manual highlight. Its focus uses a dashed accent outline without fill, distinct from the solid outline/pale fill of the real status, which returns when the hypothetical ends. A listed secondary cast member can keep its own case file and updates, but a board plus secondary case file is rejected with guidance to use the banner. Boards accept only `{option,at}` highlights, not per-highlight evidence; subject status changes focus the matching board option code. The case file replaces the former board evidence/outcome panel.

Board options accept `{id,label,code?,rule?,at?}`. Fixed slots remain invisible, including their borders, until their cues. Label and code reveal together; a cued option's rule appears at its first manual highlight and persists, or stays hidden if never highlighted. A highlight cannot precede its option's cue. Repeat boards show all labels, codes and rules from shot start.

Standard layouts are `title`, `entities`, `pipeline`, `board`, `stat`, `bars`, `code`, `conflict`, `ranked`, `regions`, `compare`, `screen`, `mistakes`, and `checklist`; their fields and geometry are in `kit/README.md`. A pipeline is one straight left-to-right row, with at most five nodes including cast. Split longer sequences into two shots. Arrowheads and arrow characters are forbidden in visual copy, including code lines.

`custom` with `file: "custom/<beat>-<n>.html"` includes a trusted local HTML fragment, not an enclosing `<template>`. Fragment scripts receive `parent`, `tl`, `chapterId`, and `beatId`; schedule narration effects with `VideoKit.cue(chapterId, beatId, {...})`. Project escapes, including symlinks, are refused. No third-party HTML or scripts.


## Rendered lint

`create-video lint` prepares the project and checks the rendered DOM at every measured sentence start + 0.5 seconds and end - 0.2 seconds. It enforces title placement, 28px minimum text (chapter labels excepted), the reserved y=876..982 band, nonempty visible cards, cast-only holds over 1.5 seconds (sampled every 0.5 seconds), straight/no-short-jog connectors that do not cross cards, cue-based section positions, and plain labels alongside snake_case status/option codes. A status needs its own plain-language label, not an unrelated entity name. Consecutive collinear SVG segments count as one visual segment; endpoint contact is not a card crossing. Rule 9 forbids SVG markers, hand-made arrowheads attached to connector lines (kit shapes excepted), and visible arrow text (`→`, `⟶`, `➔`, `->`, `=>`, `←`). Direction comes from layout and connector draw-on motion.

Narration is mixed at export, not embedded in HyperFrames. After verifying the narration WAVs and timeline against the current narration journal's hashes, `lint` removes only upstream `film_silent` and `audio_none` findings and updates their counts. Missing, modified or stale narration keeps those findings visible; other audio warnings/errors are unchanged.
Known status translations come from `video.json` board options, initial cast statuses and `castUpdate` status declarations. Case-file codes require a visible plain label in their own status row, including non-snake codes such as `lead`. Without a declaration, the generic check requires adjacent plain text other than the card's entity/title line and skips code/preformatted identifiers. Arrow text remains forbidden in code.
Rule 10 checks every non-repeated cued list row in the same rendered DOM probe at cue - 0.05 seconds and cue + 0.25 seconds (bounded by the video/shot). Rows must be invisible before and visible after. Findings name the manifest row path and cue/sample times; missing rendered rows fail after the cue. Repeat lists are exempt.
Rule 13 refuses a chapter navigation label wider than its rendered segment, naming the chapter, width needed and width available. Set a shorter `chapters[].nav` (or shorten `title`), then rerun narrate, compose and lint; do not shrink the navigation type.

It reuses the project's pinned HyperFrames compiler, Puppeteer and installed headless Chrome, then runs `hyperframes check --json --no-cache` at the sentence samples. No browser window, playback, install or global dependency is needed. Stdout is JSON with `findings: [{rule,time,selector,message}]`, sample count, wall time and the upstream check report. Repeated static findings retain their first sample time; source-only findings have `time: null`. Any finding exits 1. The upstream report is also saved to `.cache/create-video-hyperframes-check.json`.

## Storyboard gate

`storyboard [--at settle|start]` invokes HyperFrames' headless `snapshot` once with deduplicated sample times. Each shot uses compose's cue timing against the beat's measured sentences (shot 0 without `at` starts at the beat boundary). Default settle samples add up to 1 second, capped at 0.1 seconds before the next shot or beat end; `start` samples the shot boundary itself. Each beat with shots also gets an end-state still 0.3 seconds before its end, unless that is within 0.2 seconds of the final shot sample. Short-beat samples never precede the beat. Beats without `shots` retain one still at `start + max(0, min(duration - 0.3, 2.5))`, or the beat boundary with `start`. Native PNGs are under `out/storyboard/`; `out/storyboard.html` shows each beat's intent and exact narration once, followed by its time-captioned shot/layout and end-state stills in order. Output rows include beat ID, zero-based shot index (or `end`), seconds and PNG path.

The page is an approval artifact, not a recording of approval. Open individual PNGs to inspect native legibility. Stills cannot establish motion, pronunciation, audible word completeness or listening. No command opens a browser or plays audio, except the explicitly requested `watch`.

## Export

`export --profile drive|pr|master` plans each measured chapter independently. Its cache key includes that chapter's section, the complete timeline, root/template/configuration, kit, fonts/assets, optional composition audio and package locks. Other chapters' section files are excluded, so a text edit in `sections/map.html` invalidates only `map`. Artifact SHA-256 is checked before reuse; shared-input changes invalidate every chapter. Generated/dependency directories and the timeline's generated narration WAVs are excluded from composition inputs. A symlink to a file counts by its target's content; a symlink to a directory or a dangling link fails export. `prepare` remains idempotent.

The pinned HyperFrames 0.9.96 supports frame-aligned MP4 `--start`/`--end`. Export renders those ranges from the normal `index.html`, preserving global progress and `VideoKit.cue` without alternative roots. At most four chapter jobs run concurrently, with two Chrome workers each. Only these jobs disable HyperFrames' account-wide render lock. They use an owned system temporary directory because the range renderer stages a project copy and cannot stage inside the source project. All subprocesses disable telemetry and update checks.

Verified chapter MP4s and records live in `.cache/chapters/`. Every newly rendered chapter must have exact decoded frame count/duration, local video start zero, and a first-packet keyframe. All chapters must have identical codec parameters, including codec initialization data. FFmpeg's concat demuxer stream-copies them into `out/render.mp4`; the concatenated frame count and duration are verified again. Failed checks refuse delivery. Removing a chapter artifact forces only that chapter to render again.

Export mixes narration with any audio in the render, then performs measured FFmpeg loudness normalization targeting -16 LUFS integrated (accepted within 0.5 LU) and no more than -1.5 dBTP. AAC is measured before muxing; bounded correction passes always start from the original mix. Final audio is copied, not lossy-encoded a second time.

- `drive` and `master`: 1920x1080 H.264/AAC, 30 fps. Chapters are encoded once at CRF 19; final video is stream-copied rather than encoded again.
- `pr`: 1280x720 H.264/AAC, 30 fps, mandatory 100 MB ceiling. CRF 19 first; only an oversized result triggers a two-pass bitrate budget.
- Omitted profile defaults to `master`.

MP4 chapter markers come from measured timeline chapters. FFprobe verifies output dimensions, codecs, audio, duration, size and chapter titles/times before delivery. HyperFrames finishes a render in best-effort mode even with `--strict`, so export and storyboard read each run's own log and refuse any `media_load_failed`, HTTP 4xx or "correctness warnings" line (`RENDER_INCOMPLETE`). Before the MP4 replaces the previous one, a frame check renders a HyperFrames snapshot at every `screen` shot sample and decodes the export at the same frame; each is reduced to a 48x27 grid of area means, and 6 or more tiles differing by more than 12 gray levels fail the export (`EXPORT_FRAMES`). A blank clip region differs in dozens of tiles; codec noise in none. The `dist/<id>-<profile>` bundle contains `.mp4`, `.srt`, `.vtt`, `-transcript.txt`, `-poster.png`, and `-provenance.json`. Provenance records source/audio/output hashes, measured loudness, versions, chapter boundaries, wall times, each chapter's `rendered`/`reused` status and frame count, `frame_check: {samples, passed}`, `content_scan`, `captions`, and `uploaded: false`.

Captions use exact sentence text within measured sentence intervals. Each cue holds at most two 40-character lines and the fewest cues that fit. Among splits that fit, a line or cue never ends on an article, preposition or conjunction when another split exists, and prefers to end after punctuation (ported from ffmpeg-skill's `--wrap phrase`). A cue starts at its first word's onset: the audit's aligned Whisper time when `.cache/audio-audit/word-times.json` matches the current narration SHA-256 and at least half the sentence's words aligned in order within 0.5 s of the sentence, otherwise character interpolation. Cues aim for at least 1.2 s on screen, in this order: lengthen into the next cue's slack or the hold before the next sentence (the last sentence may run to the end of the video); join a one-cue sentence with the cue before it when either is short and both fit two lines ("Measure. Learn. Ship.", "We measure progress. Ship."); otherwise show the short cue early, in the gap or the previous cue's tail, never taking that cue under 1.2 s. Only a short sentence wedged between two full, tightly timed cues can stay under the minimum. Export reports `captions: word-timed N/M sentences` and names the fallback reason (no audit, audit older than the narration, or too few aligned words). Run `audit` after the last `narrate` to get word timing.

Before the MP4 replaces the previous one, a content scan decodes the delivered file once for video (128x72 full-range gray) and once for audio (16 kHz mono, 10 ms peak windows), ported from ffmpeg-skill `check.py --content`. Any finding fails the export (`EXPORT_CONTENT`) with `.cache/export/content-scan.json` and the rejected file under `.cache/export/` for inspection; the previous MP4 stays. Findings: `black` (98% of a frame below 10% luma, any length), `blank` (the content area above the chapter bar within 8 gray levels for 0.5 s or more), `flash` (one frame that differs from both neighbours by at least 1 gray level on average while they differ from each other by at most a quarter of that), `silence` (0.5 s or more below -50 dBFS inside a measured sentence) and `dropout` (20 ms or more below -80 dBFS inside a sentence). Sentence edges (50 ms) and holds between sentences are not scanned. There is no freeze check: held stills are intentional. Thresholds were calibrated on two delivered explainers (blank runs at most 0.2 s at chapter boundaries, smooth motion never under 1.17x return ratio, the longest in-sentence pause 0.3 s); ffmpeg-skill's 12-level flash jump misses a stray frame on a light canvas, which moves only about 2.6 levels.

Frame checks send the exact sampled frame time (`frame / 30`) to HyperFrames. Only the PNG filename follows HyperFrames' three-decimal timestamp convention; rounding the seek time itself can select the previous source frame at a UI transition.

For how-to videos, export also derives `dist/<id>-cheatsheet.pdf`, `dist/<id>-cheatsheet.md` and `dist/<id>-cheatsheet.png` deterministically from `video.json`. These profile-independent files appear only when there is a `screen` shot with `step`, a `mistakes` row or a `checklist` row; otherwise export reports `cheatsheet: none (...)` and removes stale cheat sheet files. They contain the video title, ordered screen steps as "Step n: <shot title>" deduplicated by step number, mistake/fix pairs, recap checklist rows and a footer naming the video file. Edit the script, not these generated outputs.

The PDF is one light A4/Letter page using the kit's bundled Geist fonts. Export prints it headlessly with the project's HyperFrames Chrome or Playwright Chromium and refuses content that overflows one page; shorten rows and re-export rather than reducing type to fit. Inspect the page's PNG for legibility and clipping before handoff. The Markdown is a text companion. All outputs remain local.

`watch [--profile NAME] [--player page|quicktime]` prepares a verified export for human review. The default writes `dist/<id>-<profile>-review.html` beside the MP4, with captions, chapter track, beat ticks, storyboard text and exact beat/sentence/time labels from the export's verified timeline. Pause and press `M`, then type a note. Each mark has a stable visible ID (`N1`, etc.). Local watch also starts a server bound only to `127.0.0.1` on an ephemeral port and prints its URL. **Send unsent marks** atomically queues one batch under `<project>/.review/outbox/`; it does not upload, grant approval or prove an agent read it. The page shows Unsent/Queued counts. Failed sends and reloads retain drafts and the original batch UUID for safe retry, including an acknowledgement lost after persistence. Pending retries are immutable until acknowledged. Keep the same tab/URL while reviewing: browser storage is scoped to that local origin and the export SHA-256. Keys: Space play/pause, M mark, arrows 5 s, `,`/`.` one frame. Copy instruction remains the offline/remote fallback. Adapted from ffmpeg-skill's review page.

Declare round changes in project `review-changes.json` after export:

```json
{
  "export": "<current MP4 SHA-256>",
  "previousExport": "<previous reviewed MP4 SHA-256>",
  "changes": [
    {"beat": "intro", "sentence": 2, "summary": "Clarify the opening claim"},
    {"beat": "recap", "summary": "Replace the closing diagram"}
  ]
}
```

Use actual 64-character export hashes; sentence numbers are 1-based, or omit `sentence` for the beat start. The author owns this explicit registry. **Previous change / Next change** cycles through declarations and seeks to the exact beat/sentence. The page says author-declared, not a computed or rendered diff. Missing registry means changes unknown; stale hashes, unknown beats/sentences and duplicate targets are refused. Removing a beat has no seekable current target: declare the replacement beat and describe the removal in its summary.

Consume feedback with the harness-neutral outbox CLI:

```sh
create-video review take
# If delivery failed:
create-video review restore <batch-uuid>
# After taking and addressing every note:
create-video review done <batch-uuid> --item N1=applied --item 'N2=needs-evidence:Listen to the revised hold'
create-video review status
```

`take` atomically renames the oldest bounded batch from `outbox/` to `taken/` and prints it. Restore after failed delivery; retrying Send deduplicates IDs already in `outbox/`, `taken/` or `done/`. `done` records each ID as `applied`, `declined` or `needs-evidence`, with an optional `:reason`. `status` lists pending/taken batches and submitted items lacking dispositions, exiting nonzero while incomplete. Batches retain the export SHA and each mark's exact beat, sentence (or null for a hold) and time. `.review/` is the integration point for optional harness adapters, not an automatic delivery claim; it is gitignored in new projects. Add it to existing projects' ignores too. The loopback server serves only this review page and MP4, accepts same-origin JSON for its exact export, and stops after 30 minutes without tab heartbeats or activity. Rerun watch if needed; an offline file still offers copy.

Automatic playback is a macOS convenience: `watch` opens its loopback URL in the default browser; `--player quicktime` opens the MP4 instead without a server. Optional `watchHosts: ["review-laptop", "review-desktop"]` in `${XDG_CONFIG_HOME:-~/.config}/create-video/config.json` lists SSH aliases. When the local Mac is idle, watch may copy the verified MP4 and offline review page to an active configured Mac and open them there. Remote copies use copy instruction only; they never expose the loopback server or tunnel a write endpoint. The report names the host and remote path.

On other platforms, watch prints the loopback URL, absolute review-page path and absolute MP4 path without launching a player or probing SSH hosts. With `--player quicktime` it prints only the MP4 handoff. Manual audiovisual review remains valid on any platform. A missing export, missing passing frame/content checks, an MP4 hash mismatch or a changed timeline refuses handoff (`EXPORT_UNVERIFIED`). The reviewer must watch and listen, checking source accuracy, privacy, legibility, motion, pronunciation and captions. Opening, stepping, Send and copy are not approval: obtain a verdict through the host's approval prompt or an explicit chat reply. Uploads are always a separate explicit action.

## Cleanup after approval

Only after the reviewer says he is happy with the cut:

```sh
create-video cleanup --dry-run
create-video cleanup
```

`cleanup` requires a nonempty regular `dist/<id>-*.mp4` export. It removes `.cache/video.pre-*.json` and regular export intermediates under `.cache/export`, without following symlinks or touching `dist`, chapter caches or narration caches. Symlinked cache/export roots refuse with `CLEANUP_UNSAFE_PATH`. Output lists each removal and its bytes, plus total `freed_bytes`; dry-run lists `planned_bytes`, reports zero freed bytes and performs no cleanup writes.

A project with `.cache/share.json` refuses with `CLEANUP_SHARED`: the sharing tool that wrote that journal must clean it so remote revisions are cleaned too. Uploading and sharing are out of scope. Never clean up while the reviewer is still iterating.


## Verification

```sh
bun test skills/create-video
ffprobe -v error -show_chapters -show_format -of json dist/demo-drive.mp4
ffmpeg -hide_banner -i dist/demo-drive.mp4 -vn \
  -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null -
```

`input_i` and `input_tp` in the last command measure the delivered file, not an estimated target. Narration, storyboard and export AXI output includes wall times; export reports render wall time separately (zero when the existing render was reused).
