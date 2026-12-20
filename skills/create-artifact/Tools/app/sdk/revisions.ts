import type { ArtifactBridge } from "./document";
export type RevisionRegistry = { schema: "artifact-revisions/1"; revision: string; changes: { key: string; kind: "added" | "updated" | "removed"; summary: string }[] };
export function validRevisions(value: unknown): value is RevisionRegistry {
  if (!value || typeof value !== "object") return false;
  const v = value as RevisionRegistry;
  return v.schema === "artifact-revisions/1" && typeof v.revision === "string" && v.revision.length > 0 && v.revision.length <= 200 &&
    Array.isArray(v.changes) && v.changes.length <= 200 && new Set(v.changes.map(c => c?.key)).size === v.changes.length &&
    v.changes.every(c => c && typeof c.key === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(c.key) && ["added", "updated", "removed"].includes(c.kind) && typeof c.summary === "string" && c.summary.length > 0 && c.summary.length <= 1000);
}
export async function installRevisions(bridge: ArtifactBridge, container: HTMLElement) {
  let raw: string;
  try { raw = await bridge.file("revisions.json"); }
  catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "file_refused") return () => {};
    throw error;
  }
  const registry: unknown = JSON.parse(raw);
  if (!validRevisions(registry)) throw new Error("Invalid revisions.json");
  const section = document.createElement("section");
  section.setAttribute("aria-label", "Round changes");
  const legend = document.createElement("p");
  legend.textContent = "Author-declared changes, not a computed diff. + Added (solid), ~ Updated (dashed), - Removed (double).";
  const current = document.createElement("p"); current.setAttribute("role", "status");
  const previous = document.createElement("button"), next = document.createElement("button");
  previous.type = next.type = "button"; previous.textContent = "Previous change"; next.textContent = "Next change";
  const style = document.createElement("style");
  style.textContent = '[data-artifacts-revision="added"]{outline:3px solid currentColor;outline-offset:4px}[data-artifacts-revision="updated"]{outline:3px dashed currentColor;outline-offset:4px}[data-artifacts-revision="removed"]{outline:5px double currentColor;outline-offset:4px}';
  document.head.append(style);
  const marked = new Set<Element>();
  for (const change of registry.changes) {
    const blocks = [...document.querySelectorAll("[data-artifact-change]")].filter(el => el.getAttribute("data-artifact-change") === change.key);
    if (blocks.length === 1) { blocks[0].setAttribute("data-artifacts-revision", change.kind); marked.add(blocks[0]); }
  }
  let index = -1, activation = 0;
  const step = async (direction: number) => {
    const token = ++activation;
    index = index < 0 && direction < 0 ? registry.changes.length - 1 : (index + direction + registry.changes.length) % registry.changes.length;
    const change = registry.changes[index];
    if (!change) { current.textContent = "No author-declared changes."; return; }
    window.dispatchEvent(new CustomEvent("artifacts-change", { detail: change }));
    const frame = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => frame.resolve()));
    await frame.promise;
    if (token !== activation) return;
    const blocks = [...document.querySelectorAll("[data-artifact-change]")].filter(el => el.getAttribute("data-artifact-change") === change.key);
    const available = blocks.length === 1 && !!blocks[0].getClientRects().length;
    current.textContent = `${index + 1}/${registry.changes.length}: ${change.kind} - ${change.summary}${available ? "" : " (marked block unavailable or ambiguous)"}`;
    if (available) {
      blocks[0].setAttribute("data-artifacts-revision", change.kind); marked.add(blocks[0]);
      blocks[0].scrollIntoView({ block: "center" });
    }
  };
  previous.onclick = () => { void step(-1); }; next.onclick = () => { void step(1); };
  previous.disabled = next.disabled = !registry.changes.length;
  current.textContent = `${registry.revision}: ${registry.changes.length} author-declared changes.`;
  section.append(legend, previous, next, current); container.append(section);
  return () => { activation++; section.remove(); style.remove(); for (const el of marked) el.removeAttribute("data-artifacts-revision"); };
}
