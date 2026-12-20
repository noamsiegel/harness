import { createAnswerStore, installComments } from "../../app/sdk/document";

const store = createAnswerStore<{ choice: string }>();
async function tally(key: string) {
  const output = document.getElementById(`tally-${key}`)!;
  try {
    const result = await store.bridge.tally(key);
    output.textContent = "locked" in result ? "Tally locked: answer first." :
      `Tally\n${Object.entries(result.counts).map(([choice, count]) => `${choice}: ${count}`).join("\n")}\n\n${result.answers.map((answer) => `${answer.email}: ${answer.body.choice}`).join("\n")}`;
  } catch (error) { output.textContent = error instanceof Error ? error.message : "Could not load tally"; }
}
async function main() {
  const answers = await store.load();
  document.getElementById("connection")!.textContent = `Signed in as ${(await store.bridge.ready).me.email}. Answers are saved to the host, not this page.`;
  installComments(store.bridge);
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-key]")) {
    const key = form.dataset.key!;
    const select = form.querySelector("select")!, status = form.querySelector<HTMLElement>("[role=status]")!;
    if (answers[key]) { select.value = answers[key].choice; status.textContent = "Saved answer restored."; }
    form.querySelector<HTMLButtonElement>("[data-save]")!.onclick = async (event) => {
      event.preventDefault();
      const button = form.querySelector<HTMLButtonElement>("[data-save]")!;
      button.disabled = true; status.textContent = "Saving...";
      try { await store.save(key, { choice: select.value }); status.textContent = "Answer saved."; await tally(key); }
      catch (error) { status.textContent = error instanceof Error ? error.message : "Answer not saved"; }
      finally { button.disabled = false; }
    };
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-tally]")) button.onclick = () => { void tally(button.dataset.tally!); };
}
void main().catch((error) => { document.getElementById("connection")!.textContent = String(error); });
