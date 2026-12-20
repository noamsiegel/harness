import type * as Axe from "axe-core";
export type LayoutIssue = { gate: string; element?: { tag: string; label: string; id?: string; classes: string | null }; detail: unknown };
export async function measureLayout(surface: "review" | "document-host" | "document-page" | void = "review") {
  const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const describe = (el: Element) => ({
    tag: el.tagName.toLowerCase(),
    label: (el.getAttribute("aria-label") || el.getAttribute("name") || el.textContent || "").trim().slice(0, 160),
    id: el.id || undefined,
    classes: el.getAttribute("class"),
  });
  type Box = { left: number; right: number; top: number; bottom: number };
  const intersects = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const intersection = (a: Box, b: Box): Box => ({
    left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
  });
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const excluded = (el: Element) => !!el.closest(
    'script,style,noscript,[hidden],[aria-hidden="true"],.sr-only,.react-pdf__Page__textContent,.react-pdf__Page__annotations',
  );
  const shown = (el: Element) => {
    const style = getComputedStyle(el);
    return !excluded(el) && style.visibility !== "hidden" && style.display !== "none" &&
      Number(style.opacity) !== 0 && el.getClientRects().length > 0;
  };
  const coveredByStickySurface = (element: Element, box: Box) => {
    let hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    if (hit?.shadowRoot) hit = hit.shadowRoot.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    if (!hit || element.contains(hit) || hit.contains(element)) return false;
    let opaqueSurface = false;
    for (let ancestor: Element | null = hit; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.contains(element)) return false;
      const style = getComputedStyle(ancestor);
      if (Number(style.opacity) < 1) opaqueSurface = false;
      const bounds = ancestor.getBoundingClientRect();
      const coversBox = bounds.left <= box.left + 1 && bounds.right >= box.right - 1 &&
        bounds.top <= box.top + 1 && bounds.bottom >= box.bottom - 1;
      const color = style.backgroundColor;
      let alpha = 1;
      if (color === "transparent") alpha = 0;
      else if (color.startsWith("rgba(")) alpha = Number.parseFloat(color.slice(color.lastIndexOf(",") + 1));
      else if (color.includes("/")) {
        const value = color.slice(color.lastIndexOf("/") + 1);
        alpha = Number.parseFloat(value) / (value.includes("%") ? 100 : 1);
      }
      if (coversBox && alpha >= 1 && Number(style.opacity) === 1) opaqueSurface = true;
      // Only an independently painted sticky/fixed surface is intentional
      // occlusion. Sibling cells/labels in the same surface still fail.
      if (coversBox && opaqueSurface && (style.position === "sticky" || style.position === "fixed")) return true;
    }
    return false;
  };
  const issues: LayoutIssue[] = [];
  const intentionalTruncation: ReturnType<typeof describe>[] = [];
  let smallestFont: { px: number; element: ReturnType<typeof describe> } | null = null;
  let smallestControl: { width: number; height: number; element: ReturnType<typeof describe> } | null = null;
  const fragments: { element: Element; box: Box; text: string }[] = [];
  const clipped = new Set<Element>();
  const smallFonts = new Set<Element>();
  const textRoots = [document.body, ...[...document.querySelectorAll("*")].flatMap((el) => el.shadowRoot ? [el.shadowRoot] : [])];
  for (const root of textRoots) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (!el || !node.textContent?.trim() || !shown(el)) continue;
    const font = Number.parseFloat(getComputedStyle(el).fontSize);
    if (!smallestFont || font < smallestFont.px) smallestFont = { px: font, element: describe(el) };
    if (font < 12 && !smallFonts.has(el)) {
      smallFonts.add(el);
      issues.push({ gate: "font-size", element: describe(el), detail: { px: font, minimum: 12 } });
    }
    // Check character boxes, not a word's bounding box: a wrapped word's union
    // can look like a perfectly valid cell. Whitespace and punctuation are legal
    // word boundaries; underscores and apostrophes remain part of the word.
    const text = node.textContent;
    const words = text.matchAll(/https?:\/\/\S+|[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}\p{N}_]+)*/gu);
    for (const match of words) {
      const word = match[0];
      const characterBoxes: DOMRect[] = [];
      const characterRange = document.createRange();
      for (let offset = 0; offset < word.length;) {
        const length = word.codePointAt(offset)! > 0xffff ? 2 : 1;
        characterRange.setStart(node, match.index + offset);
        characterRange.setEnd(node, match.index + offset + length);
        characterBoxes.push(...[...characterRange.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
        offset += length;
      }
      const first = characterBoxes[0];
      if (!first || !characterBoxes.some((rect) => Math.min(first.bottom, rect.bottom) <= Math.max(first.top, rect.top) + 1)) continue;
      const cell = el.closest("td,th,[role=cell],[role=columnheader]");
      const titled = el.closest("[title]");
      const fullTextTitle = titled && cell?.contains(titled) &&
        titled.getAttribute("title")?.trim() === titled.textContent?.trim();
      const cellStyle = cell ? getComputedStyle(cell) : null;
      const availableWidth = cell && cellStyle
        ? (cell.clientWidth - Number.parseFloat(cellStyle.paddingLeft) - Number.parseFloat(cellStyle.paddingRight)) * zoom
        : Infinity;
      // Only an intrinsically oversized URL/hash in a cell with its exact full
      // text on hover may split. Ordinary prose, short IDs and untitled cells fail.
      const identifier = /^https?:\/\/\S+$/.test(word) || /^[a-f\d]{32,}$/i.test(word);
      if (identifier && fullTextTitle && characterBoxes.reduce((width, rect) => width + rect.width, 0) > availableWidth + 1) continue;
      issues.push({ gate: "split-word", element: describe(el), detail: { word, lines: characterBoxes.map(({ top, bottom }) => ({ top, bottom })) } });
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      let box: Box = rect;
      // Scroll containers may intentionally reveal only part of a line. Hidden/clip
      // ancestors may not, unless an ellipsis has a complete title/accessible label.
      for (let ancestor: Element | null = el; ancestor && box.right > box.left && box.bottom > box.top; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const bounds = ancestor.getBoundingClientRect();
        const clipsX = /^(hidden|clip|auto|scroll)$/.test(style.overflowX);
        const clipsY = /^(hidden|clip|auto|scroll)$/.test(style.overflowY);
        const clip = {
          left: clipsX ? bounds.left : -Infinity, right: clipsX ? bounds.right : Infinity,
          top: clipsY ? bounds.top : -Infinity, bottom: clipsY ? bounds.bottom : Infinity,
        };
        const outsideX = clipsX && (box.left < clip.left - 1 || box.right > clip.right + 1);
        const outsideY = clipsY && (box.top < clip.top - 1 || box.bottom > clip.bottom + 1);
        const hiddenClip = (outsideX && /^(hidden|clip)$/.test(style.overflowX)) ||
          (outsideY && /^(hidden|clip)$/.test(style.overflowY));
        if (hiddenClip && intersects(box, viewport) && !clipped.has(el)) {
          clipped.add(el);
          const fullText = ancestor.textContent?.trim() || "";
          const alternative = ancestor.getAttribute("title") || ancestor.getAttribute("aria-label") || "";
          const ellipsis = outsideX && !outsideY && style.textOverflow === "ellipsis";
          const lineClamp = Number.parseInt(style.webkitLineClamp, 10) > 0;
          if ((ellipsis || lineClamp) && alternative.includes(fullText)) {
            intentionalTruncation.push(describe(ancestor));
          } else {
            issues.push({ gate: "clipped-text", element: describe(el), detail: { text: node.textContent, clipper: describe(ancestor), outsideX, outsideY } });
          }
        }
        box = intersection(box, clip);
      }
      box = intersection(box, viewport);
      if (box.right > box.left && box.bottom > box.top) fragments.push({ element: el, box, text: node.textContent.trim().slice(0, 160) });
    }
  }
  }
  const overlaps = new Set<string>();
  for (let i = 0; i < fragments.length; i++) {
    const a = fragments[i]!;
    for (let j = i + 1; j < fragments.length; j++) {
      const b = fragments[j]!;
      if (a.element === b.element || a.element.contains(b.element) || b.element.contains(a.element) || !intersects(a.box, b.box)) continue;
      // Ordinary inline descendants are not separate labels/cells. Different cells,
      // controls, labels and sibling blocks are independent readable regions.
      const region = (el: Element) => el.closest("td,th,label,button,a,input,select,textarea,[role=button],p,li,legend") || el;
      const ar = region(a.element), br = region(b.element);
      if (ar === br || ar.contains(br) || br.contains(ar)) continue;
      const overlap = intersection(a.box, b.box);
      if (coveredByStickySurface(a.element, overlap) || coveredByStickySurface(b.element, overlap)) continue;
      const key = `${i}:${describe(br).label}`;
      if (overlaps.has(key)) continue;
      overlaps.add(key);
      issues.push({ gate: "text-overlap", element: describe(a.element), detail: { text: a.text, other: describe(b.element), otherText: b.text } });
    }
  }
  const controls = textRoots.flatMap((root) => [...root.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href],[role=button],[role=checkbox],[role=radio],[role=tab],[tabindex]:not([tabindex="-1"])')]);
  for (const el of controls) {
    if (!shown(el)) continue;
    const rect = el.getBoundingClientRect();
    const width = rect.width / zoom, height = rect.height / zoom;
    if (!smallestControl || height < smallestControl.height || (height === smallestControl.height && width < smallestControl.width))
      smallestControl = { width, height, element: describe(el) };
    if (width < 23.99 || height < 23.99)
      issues.push({ gate: "target-size", element: describe(el), detail: { width, height, minimum: 24 } });
    if (el.matches("input,select,textarea")) {
      const px = Number.parseFloat(getComputedStyle(el).fontSize);
      if (!smallestFont || px < smallestFont.px) smallestFont = { px, element: describe(el) };
      if (px < 12) issues.push({ gate: "font-size", element: describe(el), detail: { px, minimum: 12 } });
    }
    // Form values are rendered by the browser, not DOM text nodes. Catch sibling
    // labels overflowing into their control without mistaking its own text for overlap.
    // Only the part of the control its scroll/clip ancestors leave visible can cover text.
    let visible: Box = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    for (let ancestor = el.parentElement; ancestor && visible.right > visible.left && visible.bottom > visible.top; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const bounds = ancestor.getBoundingClientRect();
      if (/^(hidden|clip|auto|scroll)$/.test(style.overflowX)) visible = intersection(visible, { ...visible, left: bounds.left, right: bounds.right });
      if (/^(hidden|clip|auto|scroll)$/.test(style.overflowY)) visible = intersection(visible, { ...visible, top: bounds.top, bottom: bounds.bottom });
    }
    for (const fragment of fragments) {
      if (el.contains(fragment.element) || fragment.element.contains(el) || !intersects(visible, fragment.box)) continue;
      const overlap = intersection(visible, fragment.box);
      if (coveredByStickySurface(el, overlap) || coveredByStickySurface(fragment.element, overlap)) continue;
      if (fragment.element.closest("label,td,th"))
        issues.push({ gate: "label-control-overlap", element: describe(fragment.element), detail: { control: describe(el), text: fragment.text } });
    }
  }
  let decisionLayout: { ledgerHeight: number; fieldsHeight: number; footerHeight: number } | null = null;
  if (surface === "review") {
  const footer = document.querySelector("[data-review-footer]");
  const fields = document.querySelector("[data-review-fields]");
  if (!footer || !fields) {
    issues.push({ gate: "footer-boundary", detail: "Expected separate decision scroller and action footer" });
  } else {
    const footerBox = footer.getBoundingClientRect();
    const fieldsBox = fields.getBoundingClientRect();
    const main = footer.closest("main");
    const column = footer.closest("form");
    const columnBox = column?.getBoundingClientRect();
    if (!columnBox?.height || columnBox.bottom > footerBox.bottom + 1)
      issues.push({ gate: "decision-bottom-gap", detail: { columnBottom: columnBox?.bottom, footerBottom: footerBox.bottom } });
    const contentBox = fields.firstElementChild?.getBoundingClientRect();
    if (contentBox && fields.scrollHeight <= fields.clientHeight + 1 && fieldsBox.bottom > contentBox.bottom + 1)
      issues.push({ gate: "decision-field-gap", element: describe(fields), detail: { fieldsBottom: fieldsBox.bottom, contentBottom: contentBox.bottom } });
    const ledger = document.querySelector('[aria-label="Account ledger rows"]');
    // A card border is not spare ledger space; measure the inner edge at CSS zoom.
    const mainBottom = main ? main.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(main).borderBottomWidth) * zoom : 0;
    if (ledger && shown(ledger) && ledger.scrollHeight > ledger.clientHeight + 1 && main && mainBottom > footerBox.bottom + 1)
      issues.push({ gate: "ledger-spare-height", detail: { mainBottom, footerBottom: footerBox.bottom } });
    decisionLayout = {
      ledgerHeight: document.querySelector('[aria-label="Ledger context"]')?.getBoundingClientRect().height ?? 0,
      fieldsHeight: fieldsBox.height, footerHeight: footerBox.height,
    };
    if (fieldsBox.bottom > footerBox.top + 1 || !/^(auto|scroll)$/.test(getComputedStyle(fields).overflowY))
      issues.push({ gate: "footer-boundary", element: describe(fields), detail: { scrollerBottom: fieldsBox.bottom, footerTop: footerBox.top } });
    for (const fragment of fragments) {
      if (!main?.contains(fragment.element) || footer.contains(fragment.element)) continue;
      if (intersects(fragment.box, footerBox))
        issues.push({ gate: "footer-text-overlap", element: describe(fragment.element), detail: "Decision text intersects the action footer" });
      if (fragment.box.bottom > footerBox.bottom + 1)
        issues.push({ gate: "content-below-footer", element: describe(fragment.element), detail: "Decision text is painted below the action footer" });
    }
  }
  }
  if (surface === "document-host") {
    const frame = document.querySelector("iframe");
    const box = frame?.getBoundingClientRect();
    if (!box || box.height < innerHeight / 2 || frame?.getAttribute("sandbox") !== "allow-scripts")
      issues.push({ gate: "document-frame", detail: { height: box?.height, sandbox: frame?.getAttribute("sandbox") } });
  }
  // Root scrollWidth and clientWidth use different coordinate spaces under CSS zoom.
  // The body box and its scroll extent are converted to the visual CSS-pixel viewport.
  const bodyBox = document.body.getBoundingClientRect();
  const pageWidth = Math.max(bodyBox.right, bodyBox.left + document.body.scrollWidth * zoom);
  if (pageWidth > innerWidth + 1)
    issues.push({ gate: "horizontal-page-overflow", detail: { renderedWidth: pageWidth, viewportWidth: innerWidth } });
  // The review page scrolls only inside its own regions. If the document itself can scroll, the reviewer
  // finds a blank bar below the app (an absolutely positioned descendant escaping a non-positioned scroller).
  // Checked with every inner scroller at its start and again at its end.
  const root = document.scrollingElement ?? document.documentElement;
  const scrollers = [...document.querySelectorAll("*")].filter((el) => /^(auto|scroll)$/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1);
  for (const end of surface === "document-page" ? [] : [false, true]) {
    const saved = scrollers.map((el) => el.scrollTop);
    if (end) for (const el of scrollers) el.scrollTop = el.scrollHeight;
    // CSS zoom also scales the app's 100svh height: above 1 the page is exactly zoom x viewport tall under
    // emulation; below 1 it is shorter and the document stays viewport tall.
    if (root.scrollHeight > root.clientHeight * Math.max(1, zoom) + 1)
      issues.push({ gate: "vertical-page-overflow", detail: { scrollersAtEnd: end, documentHeight: root.scrollHeight, viewportHeight: root.clientHeight, zoom } });
    scrollers.forEach((el, index) => { el.scrollTop = saved[index]!; });
  }
  if (!smallestFont || !smallestControl)
    issues.push({ gate: "content-ready", detail: "Expected review text and controls, not an empty or failed page" });
  const axe = Reflect.get(window, "axe") as typeof Axe;
  const accessibility = await axe.run(document, { resultTypes: ["violations", "incomplete"] });
  for (const violation of accessibility.violations) {
    if (violation.impact === "serious" || violation.impact === "critical")
      issues.push({ gate: "axe", detail: violation });
  }
  return {
    pass: issues.length === 0, zoom, smallestFont, smallestControl, decisionLayout, issues, intentionalTruncation,
    axe: { version: accessibility.testEngine.version, violations: accessibility.violations, incomplete: accessibility.incomplete },
  };
}
