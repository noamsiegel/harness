import type { ElementTarget } from "./protocol";
const stable = (value: string | null | undefined): string | undefined => value && /^[A-Za-z0-9._:-]{1,200}$/.test(value) ? value : undefined;
const label = (element: Element) => (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 200);

// Identity is supplied by the document producer, never a DOM path or current row position.
export function elementTarget(clicked: Element): ElementTarget {
  const cell = clicked.closest<HTMLTableCellElement>("td,th");
  const element = cell ?? clicked.closest("[data-node],g[id]") ?? clicked;
  const block = stable(element.closest("[data-artifact-key]")?.getAttribute("data-artifact-key"));
  const target: ElementTarget = { type: "ElementSelector", tag: element.tagName.toLowerCase(), ...(block ? { block } : {}) };
  const ownKey = stable(element.getAttribute("data-artifact-key"));
  const nodeId = stable(element.getAttribute("data-node") || element.id);
  if (ownKey) target.elementKey = ownKey;
  if (nodeId) target.nodeId = nodeId;
  if (cell) {
    const table = cell.closest("table");
    const row = cell.closest("tr");
    const rowKey = stable(row?.getAttribute("data-row-key") || row?.getAttribute("data-artifact-key"));
    const columnKey = stable(cell.getAttribute("data-column-key") || cell.getAttribute("headers"));
    if (rowKey) target.rowKey = rowKey;
    if (columnKey) target.columnKey = columnKey;
    // A merged grid does not prove a unique readable row/column label.
    if (table && !table.querySelector('[rowspan]:not([rowspan="1"]),[colspan]:not([colspan="1"])') && rowKey && columnKey) {
      const headers = [...table.querySelectorAll("th")].filter(h => h.id === columnKey || h.getAttribute("data-column-key") === columnKey);
      if (headers.length === 1) target.label = `${rowKey} / ${label(headers[0])}`.slice(0, 200);
    }
  } else if (label(element)) target.label = label(element);
  return target;
}
export function findElement(target: ElementTarget, root: HTMLElement = document.body): Element | null {
  const blocks = target.block ? [root, ...root.querySelectorAll("[data-artifact-key]")].filter(el => el.getAttribute("data-artifact-key") === target.block) : [root];
  if (blocks.length !== 1) return null;
  if (!target.elementKey && !target.nodeId && !(target.rowKey && target.columnKey)) return null;
  const matches = [blocks[0], ...blocks[0].querySelectorAll("*")].filter(el => {
    if (el.tagName.toLowerCase() !== target.tag) return false;
    if (target.elementKey && el.getAttribute("data-artifact-key") !== target.elementKey) return false;
    if (target.nodeId && el.getAttribute("data-node") !== target.nodeId && el.id !== target.nodeId) return false;
    if (target.rowKey && el.closest("tr")?.getAttribute("data-row-key") !== target.rowKey && el.closest("tr")?.getAttribute("data-artifact-key") !== target.rowKey) return false;
    if (target.columnKey && el.getAttribute("data-column-key") !== target.columnKey && el.getAttribute("headers") !== target.columnKey) return false;
    return true;
  });
  return matches.length === 1 ? matches[0] : null;
}
