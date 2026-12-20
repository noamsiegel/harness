// What a first-time reviewer needs: the decision, the steps, the page's terms, field meanings and shortcuts.
// A non-modal side sheet, so the item stays readable and usable while the instructions are open.
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Heading, Text as BodyText } from "@/components/ui/typography";
import type { Definition } from "@/lib/api";
import { propertyLabel, readableText } from "@/lib/values";

const shortcuts: [string[], string][] = [
  [["J", "K"], "Next / previous item"],
  [["N"], "Next unanswered item"],
  [["1", "2", "3"], "Use all values from that agent column"],
  [["E"], "Jump to the first answer field"],
  [["S"], "Next source document"],
  [["Esc"], "Leave a text field so shortcuts work"],
  [["⌘/Ctrl", "Enter"], "Save and next"],
];

export function Instructions({ id, definition, advisory, ledger, open, onOpenChange }: {
  id: string; definition: Definition; advisory: string[]; ledger: boolean; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  // Field meanings come only from the producer's schema descriptions; undescribed fields are left out.
  // Repeated slots (event 1, event 2) share one entry.
  const meanings = new Map<string, string[]>();
  for (const field of definition.form.fields) for (const [key, property] of Object.entries(field.schema?.properties ?? {}))
    if (property.description) meanings.set(property.description, [...meanings.get(property.description) ?? [], propertyLabel(key, property)]);
  const glossary = [...meanings].map(([description, labels]) => ({ key: labels.join("|"), label: labels.join(" / "), description }));
  const rationale = definition.form.fields.some((field) => field.type === "textarea" && field.required);
  const choices = definition.form.fields.filter((field) => field.type === "select" && field.help);
  const nullable = definition.form.fields.some((field) => Object.values(field.schema?.properties ?? {})
    .some((property) => Array.isArray(property.type) && property.type.includes("null") && !property.enum));
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent id={id} className="data-[side=right]:sm:max-w-md" onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}>
        <SheetHeader className="border-b pr-12">
          <SheetTitle>How to review</SheetTitle>
          <SheetDescription>AI agents have each proposed an answer for every item. You decide the correct answer, using the source documents as the authority. Agents can be wrong even when they agree.</SheetDescription>
          {definition.description && <FieldDescription>{readableText(definition.description)}</FieldDescription>}
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1" viewportProps={{ role: "region", tabIndex: 0, "aria-label": "Review instructions" }}>
          <BodyText as="div" className="flex flex-col gap-4 px-4">
          <section>
            <Heading as="h3">Steps for each item</Heading>
            <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5">
              <li><BodyText weight="semibold">{ledger ? "Read the line and its source." : "Read the source."}</BodyText> {ledger ? "The ledger highlights the line under review; source documents open on the right." : "Source documents open on the right."} A book icon beside an agent value opens the passage that agent cited.</li>
              <li><BodyText weight="semibold">Compare the agent values.</BodyText> Each agent has a column. Shaded rows marked "Agents differ: check the source" need your judgement most.</li>
              <li><BodyText weight="semibold">Correct or adopt.</BodyText> Click an agent value to copy it into Your answer, or "Use" to copy one agent's whole answer. A check mark shows which agent values match your answer. When all recorded votes agree on the complete answer, Confirm saves it; Change opens the prefilled fields. Nothing saves until you confirm.</li>
              <li>{rationale ? <><BodyText weight="semibold">Add your rationale and save.</BodyText> Say what the source shows, then press Save and next.</> : <><BodyText weight="semibold">Save.</BodyText> Press Save and next.</>}</li>
              <li>Check each field against the source. * Required · Check the source before saving. After your first save, these reminders and the per-row difference captions disappear; shaded differing values remain. Add note opens an optional note.</li>
            </ol>
          </section>
          <section>
            <Heading as="h3">Terms on this page</Heading>
            <dl className="mt-1 flex flex-col gap-1">
              <div><BodyText as="dt" weight="medium" className="inline">Agent columns: </BodyText><BodyText as="dd" className="inline">one AI agent's proposed answer each. "No recorded vote" names agents that did not answer this item.</BodyText></div>
              <div><BodyText as="dt" weight="medium" className="inline">Agents agree / Agents differ: </BodyText><BodyText as="dd" className="inline">whether every agent that answered gives the same answer. An item with fewer than two answers shows neither.</BodyText></div>
              <div><BodyText as="dt" weight="medium" className="inline">Agreed: </BodyText><BodyText as="dd" className="inline">fields where every agent that answered (two or more) gives the same value. They are already filled into your answer. Optional ones are folded into the Agreed line ("Edit agreed fields" opens them); required ones stay as rows. Still check them against the source.</BodyText></div>
              {advisory.map((label) => (
                <div key={label}><BodyText as="dt" weight="medium" className="inline">{label}: </BodyText><BodyText as="dd" className="inline">an advisory column, for reference only. It never counts toward agreement and is not filled into your answer.</BodyText></div>
              ))}
              <div><BodyText as="dt" weight="medium" className="inline">Not supplied: </BodyText><BodyText as="dd" className="inline">the agent gave no value for that field.</BodyText></div>
              {nullable && <div><BodyText as="dt" weight="medium" className="inline">Not set and Null: </BodyText><BodyText as="dd" className="inline">"Not set" means the agent said there is no value. Press Null to answer that there is none. An empty input is not the same: a required field needs a value or Null.</BodyText></div>}
              {choices.map((field) => (
                <div key={field.key}><BodyText as="dt" weight="medium" className="inline">{field.label ?? field.key}: </BodyText><BodyText as="dd" className="inline">{field.help} It appears beside Save and next only on items that allow more than one choice; otherwise it is set for you.</BodyText></div>
              ))}
            </dl>
          </section>
          <section>
            <Heading as="h3">Keyboard</Heading>
            <ul className="mt-1 flex flex-col gap-1">
              {shortcuts.map(([keys, action]) => (
                <li key={action} className="flex items-center gap-1">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}<BodyText className="ml-1">{action}</BodyText></li>
              ))}
            </ul>
          </section>
          {glossary.length > 0 && (
            <section className="pb-2">
              <Heading as="h3">Field meanings</Heading>
              <FieldDescription>Also shown when you point at or tab to a field label with a dotted underline.</FieldDescription>
              <dl className="mt-1 flex flex-col gap-1">
                {glossary.map((entry) => <div key={entry.key}><BodyText as="dt" weight="medium" className="inline">{entry.label}: </BodyText><BodyText as="dd" className="inline">{readableText(entry.description)}</BodyText></div>)}
              </dl>
            </section>
          )}
          </BodyText>
        </ScrollArea>
        <SheetFooter className="flex-row flex-wrap items-center border-t">
          <SheetClose asChild><Button type="button" variant="outline">Hide instructions</Button></SheetClose>
          <FieldDescription className="min-w-0 flex-1">Opens by itself until your first save here; the Instructions button brings it back. Answers are recorded under your signed-in email; saving again replaces your earlier answer.</FieldDescription>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
