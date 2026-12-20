# HTML architecture report

Create one self-contained, offline HTML file. Prefer embedded CSS and hand-built HTML/SVG diagrams; do not load remote scripts, fonts, or styles by default. An installed diagram renderer may generate static SVG when available, but it is optional. Use boxes, arrows, and text when it is not.

## Structure

- Document language, UTF-8 encoding, viewport metadata, and a descriptive title.
- Header with repository name, date, reviewed scope, and evidence limitations.
- Legend: solid box = module, dashed line = seam, red arrow = leaked knowledge, thick dark box = deep module. Use labels or patterns as well as color.
- One semantic article per candidate, with a stable anchor.
- Top recommendation linked to its candidate.

## Candidate card

Keep the diagram central and the prose short:

- Title naming the deepening.
- Text badge: `Strong`, `Worth exploring`, or `Speculative`.
- Dependency category: in-process, local-substitutable, remote but owned, or true external.
- Files and source/caller evidence, with line references when available.
- Before and after diagrams, side by side on wide screens and stacked on narrow ones.
- Problem and proposed direction, one sentence each. Do not design the interface before selection.
- Benefits naming locality, leverage, or tests, not unsupported claims of cleaner code.
- ADR conflict and the evidence for reconsidering it, when relevant.

Keep diagrams readable without horizontal scrolling. Give SVGs an accessible title and description or provide equivalent nearby text. Do not rely on color alone for recommendation strength or leakage. Preserve visible keyboard focus for links and controls.

## Pick a diagram for the question

- **Call graph:** show which modules call which others and where knowledge leaks.
- **Cross-section:** show repeated thin handoffs becoming one deep module.
- **Interface/implementation blocks:** show a large caller learning burden shrinking as behavior moves behind the seam. Explain that size is conceptual, not a code-line metric.
- **Call-graph collapse:** keep existing calls visible but muted inside the new module so the relocation is explicit.
- **Sequence:** show repeated cross-seam calls consolidating, labeling round trips as observed or proposed rather than inventing measurements.

## Security and verification

Treat repository text, identifiers, filenames, and diagram labels as untrusted content. HTML-escape text and attribute values; do not interpolate source into scripts, event handlers, or raw markup. Do not enable permissive diagram execution or turn arbitrary repository strings into executable links. Never embed credentials or sensitive runtime data.

Keep the report static. If a local renderer is used, inspect its actual SVG output before embedding it. Do not claim the report rendered correctly from a successful file write alone.

When a browser is available, check a wide and a narrow viewport, diagram readability, and links. When unavailable, inspect the HTML structure and state that visual rendering is unverified. Report the absolute file path either way.
