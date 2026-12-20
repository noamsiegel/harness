# Presentation tools

## Contents

- [Setup](#setup)
- [Build](#build)
- [Verify](#verify)
- [Tool regression checks](#tool-regression-checks)
- [Controls](#controls)

## Setup

Requirements: Bun for building; uv/uvx and Playwright Chromium for verification. No project package install is needed. Commands work from any checkout; set `SKILL` to this skill directory and `DECK` to your deck directory.

```bash
set -e
SKILL="/path/to/create-presentation"
DECK="/path/to/your-deck"
mkdir -p "$DECK"
cp "$SKILL/Templates/deck.src.html" "$DECK/deck.src.html"
cp "$SKILL/Templates/script.md" "$DECK/script.md"
printf '\n.review/\n' >> "$DECK/.gitignore"
bun "$SKILL/Tools/build-deck.ts" --help
uvx --with playwright==1.58.0 python "$SKILL/Tools/verify-deck.py" --help
```

Replace the fabricated content in your copies. The ten layouts are title (budget 0, shown during the introduction), hook, big-number trio, before/after, SVG pipeline, if/then rows, ledger plus line chart, two-up closing with CTA, Q&A backup and evidence table. Main-slide budgets total 300 seconds. Script runtime is approximate; rehearse. Each main slide's `data-scene` names its motion in the `scenes` table; keep a renamed or new layout's scene next to it (Policy's Design section has the motion rules).

## Build

```bash
bun "$SKILL/Tools/build-deck.ts" "$DECK/deck.src.html" "$DECK/deck.html"
# After the first online build, prove cached builds work without font fetching:
bun "$SKILL/Tools/build-deck.ts" "$DECK/deck.src.html" "$DECK/deck.html" --offline
```

Build output is a separate single HTML file. Cache for fonts and GSAP: `${XDG_CACHE_HOME:-$HOME/.cache}/create-presentation/`. Existing files in the former `presentations/` cache remain readable when the corresponding new cache file is absent; downloads use the new directory. Latin subset only; choose a different approved font strategy for non-Latin talks. Source and output paths must differ. Missing/duplicate font markers, duplicate GSAP markers, incomplete caches, HTTP errors, invalid font data and a GSAP file that misses its pinned SHA-256 fail the build. To upgrade GSAP, change `gsapVersion` and `gsapSha256` together in `build-deck.ts`. No fonts, GSAP or generated decks belong in the skill's Git directory.

## Verify

Install the matching browser once, then run the matrix:

```bash
uvx --with playwright==1.58.0 playwright install chromium
uvx --with playwright==1.58.0 python "$SKILL/Tools/verify-deck.py" \
  "$DECK/deck.html" --output "$DECK/verification"
```

Default: 1600x900, 1440x900, 1024x768, 1920x1200. Narrow an affected check with `--viewports 1024x768`. The static pass runs with reduced motion: every slide, including backups, gets a final-frame PNG, and every viewport gets a notes-overlay PNG. The motion pass then replays every slide at the first viewport, waits `--motion-wait` seconds (default 5; 0 skips it) and saves `WxH-motion-slide-NN.png`; it adds `motion-hidden` failures for text the builds left transparent. `report.json` records errors and geometry failures per pass. Exit 0 means every pass passed; exit 1 means a deck failure; invalid arguments exit 2. Inspect the screenshots as well as the report. HTTP(S) requests are blocked and fail verification, so the deck cannot silently depend on Google Fonts, a GSAP CDN or other online resources.

SVG text is checked against its SVG viewport and the nearest ancestor group containing a direct child `rect`. Use that grouping for boxed diagram labels, including nested groups. HTML text ranges are checked separately from element boxes, catching unbroken text that escapes a fitting box. Checks are axis-aligned rendered bounds, not arbitrary SVG shape collision detection.

### Review rounds

After building a revised deck, the author can declare changes in `review-changes.json` beside it (or pass `--changes PATH`):

```json
{
  "export": "<current built HTML SHA-256>",
  "previousExport": "<previous reviewed HTML SHA-256>",
  "changes": [
    {"slide": 2, "summary": "Clarify the opening example"},
    {"slide": 5, "summary": "Replace the pipeline diagram"}
  ]
}
```

Use real 64-character hashes and current 1-based slide numbers, including backups. The verifier rejects stale exports and missing/duplicate slide targets. It prints each declaration and writes `round-changes.json` plus an offline `review.html` stepper in the verification output. Open that page: Previous/Next change cycles through the declared slides in the built deck. It is explicitly **author-declared**, not a computed or rendered diff. A missing registry means changes unknown, not unchanged. A removed slide can be described in the summary for its replacement slide.

Layout findings retain an advisory lifecycle in `<deck-directory>/.review/layout-<deck-filename>.json`: **open**, **queued**, **recurring**, **resolved**. Fingerprints bind rule, slide, rendered target and exact viewport/motion pass, not the changing rectangle. Queue work with repeatable `--queue FINDING_ID` arguments during verification. A finding seen again after queuing or resolution is recurring. Only a newer complete pass across every slide, including backups, without runtime errors at the **same viewport and motion mode** can resolve it. Narrow, failed or skipped passes leave other findings untouched; motion findings cannot be cleared by a static-only run. The normal report, nonzero exit gates, full viewport matrix and screenshot inspection remain mandatory regardless of lifecycle state.

Deck review stays offline and read-only: no Send/outbox is added, because the deck has no note composer or local serving lifecycle. The stepper and findings do not record approval. Obtain approval through the host's approval prompt or an explicit chat reply.


## Tool regression checks

After the one-time Chromium install above, prime the pinned Python environment with `uvx --with playwright==1.58.0 python --version`. Both checks below then run offline with invented data. The builder tests use disposable synthetic caches; the verifier blocks external HTTP(S), including its deliberate network-failure fixture.

```bash
bun test "$SKILL/Tools/build-deck.test.ts"
uvx --offline --with playwright==1.58.0 python "$SKILL/Tools/verify-deck.test.py"
```

The verifier regression check renders valid baselines (including text hidden by design) and deliberate failures for text overflow, all slide edges, SVG node/viewport labels, clipped stages, runtime errors, online dependencies, motion-only runtime errors and text a build leaves hidden. Every mutation must produce exit 1 and its expected category. It uses disposable files and leaves the original deck unchanged.

## Controls

- Right/space/Enter/PageDown or right-side click: next slide; left/PageUp/Backspace or left-third click: previous.
- Home: first; End: last main slide; `#N`: initial slide deep link.
- N: notes with slide and total timers; T: start/reset timers; F or the top-right Fullscreen button: fullscreen. The button hides in fullscreen and says so when the browser refuses.
- Backups are reachable by navigation but excluded from the total budget and main progress count.

In a document embed without `allow="fullscreen"`, use browser fullscreen if F is unavailable.
