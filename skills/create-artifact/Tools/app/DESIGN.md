# Design contract

## Before building

Approve a brief or sketch with the user. Start with stock shadcn/ui and the existing app composition; use [upstream documentation](https://ui.shadcn.com/docs) rather than a vendored skill. The default palette is neutral and the font is the operating system's sans serif. Deployment-specific branding is not included.

## Readability

- Keep body text at least 14px and supporting text at least 12px. Use stock input, select and button sizes. Do not fit a task by shrinking it.
- Use fluid grid/flex sizing, `minmax`, wrapping and container queries. Verify 1280-2560 desktop widths and 90-150% zoom. Scrolling is preferable to clipped or cramped content.
- Show the actual excerpt or record, with source location, beside the decision. Keep explanatory prose secondary. Make recommendations clickable to adopt, not silently preselected as a human answer.
- Keep the current item and save action visible. Show saving, saved, unsaved and failure states. Never discard a draft after a failed save.
- Use conventional success/error/caution/information/neutral status meanings with text and icons, never color alone. Preserve keyboard navigation, labelled controls, visible focus and sufficient contrast in both themes.
- Render source HTML as untrusted content. Keep technical identities available on demand, not as unexplained reading copy. Display monetary values in the declared human unit without changing saved values.

## Gates

Run class/layout checks, geometry, font floors, target sizes and serious/critical axe checks. Exercise citations, field adoption, save-and-next, refresh persistence and document comments. Use invented fixtures only for automated screenshots. Capture local review candidates rather than silently approving a pixel baseline. Obtain explicit approval of the actual reviewed screenshots before reusing them as a visual reference or handing a production design to a publisher.
