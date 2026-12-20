import { useEffect, type ReactNode } from "react";
import { CircleCheck, CircleDashed, CircleDot, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { decisionShortcut } from "../lib/decision-list";
import { Button } from "./ui/button";
import { Heading, Text } from "./ui/typography";
import { Sidebar, SidebarContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider } from "./ui/sidebar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { Card } from "./ui/card";

export type DecisionListItem = { key: string; title: string; result: string; comment?: string; recorded: boolean; unsaved?: boolean };
export function DecisionReadBack({ items }: { items: DecisionListItem[] }) {
  return <Card variant="work" asChild><section aria-label="Read back decisions" className="mx-auto max-w-5xl space-y-4 p-5">
    <Heading as="h1">Read back</Heading>
    <Text as="p">This is the confirmation. Export the recorded answers after the meeting; unsaved changes are not exported.</Text>
    <Table variant="comparison"><TableHeader><TableRow><TableHead variant="comparison">Decision</TableHead><TableHead variant="comparison">Recorded result and unsaved changes</TableHead><TableHead variant="comparison">Recorded comment</TableHead></TableRow></TableHeader>
      <TableBody>{items.map(item => <TableRow key={item.key}><TableHead variant="comparison" scope="row">{item.title}</TableHead><TableCell variant="comparison"><Text>{item.result}</Text></TableCell><TableCell variant="comparison"><Text>{item.comment || "No comment"}</Text></TableCell></TableRow>)}</TableBody>
    </Table>
  </section></Card>;
}

// The same controlled shell wraps documents and the existing adjudication flow.
// Persistence and evidence stay with each caller, never with the navigation shell.
export function DecisionListShell({ items, current, onOpen, sidebarOpen, onSidebarOpen, sidebar, children, mode = "solo", onYes, onNo, onSkip, onUndo, busy = false, readBack, toolbar, navigationLabel = "Review queue" }: {
  items: DecisionListItem[]; current: string | null; onOpen: (key: string | null) => void;
  sidebarOpen: boolean; onSidebarOpen: (open: boolean) => void; sidebar?: ReactNode; children: ReactNode;
  mode?: "solo" | "group"; onYes?: () => void; onNo?: () => void; onSkip?: () => void; onUndo?: () => void;
  busy?: boolean; readBack?: ReactNode; toolbar?: ReactNode; navigationLabel?: string;
}) {
  const index = items.findIndex(item => item.key === current);
  const done = items.filter(item => item.recorded).length;
  useEffect(() => {
    if (mode !== "solo" || busy) return;
    const listener = (event: KeyboardEvent) => {
      const target = event.target;
      const blocked = target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [role="tablist"], [role="menu"], [role="dialog"]');
      const action = decisionShortcut(event, blocked);
      if (current === null && action !== "undo") return;
      const handler = action === "yes" ? onYes : action === "no" ? onNo : action === "skip" ? onSkip : action === "undo" ? onUndo : undefined;
      if (handler) { event.preventDefault(); handler(); }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [mode, busy, current, onYes, onNo, onSkip, onUndo]);
  return <SidebarProvider open={sidebarOpen} onOpenChange={onSidebarOpen} className="min-h-0 flex-1">
    <aside aria-label={navigationLabel} className={sidebarOpen ? "flex w-72 shrink-0 flex-col border-r bg-sidebar" : "flex w-12 shrink-0 flex-col border-r bg-sidebar"}>
      <div className="flex min-h-14 shrink-0 items-center gap-2 border-b px-2">
        <Button type="button" variant="ghost" size="icon" aria-label={`${sidebarOpen ? "Collapse" : "Expand"} ${navigationLabel.toLowerCase()}`} aria-expanded={sidebarOpen} onClick={() => onSidebarOpen(!sidebarOpen)}>{sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}</Button>
        {sidebarOpen && <Text weight="medium">{navigationLabel}</Text>}
      </div>
      {sidebarOpen && <div className="min-h-0 flex-1 overflow-y-auto">{sidebar ?? <Sidebar collapsible="none" className="w-full!">
        <SidebarContent className="p-3">
          <nav aria-label="Decision items"><SidebarMenu>{items.map(item => <SidebarMenuItem key={item.key}>
            <SidebarMenuButton type="button" disabled={busy} size="review" isActive={current === item.key} aria-current={current === item.key ? "step" : undefined} onClick={() => onOpen(item.key)}>
              {item.unsaved ? <CircleDot className="mt-0.5" aria-label="Unsaved change" /> : item.recorded ? <CircleCheck className="mt-0.5" aria-label="Recorded" /> : <CircleDashed className="mt-0.5" aria-label="Not recorded" />}
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <Text weight={current === item.key ? "medium" : "normal"}>{item.title}</Text>
                <Text size="caption" tone={current === item.key ? "default" : "muted"}>{item.result}</Text>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>)}</SidebarMenu></nav>
        </SidebarContent>
      </Sidebar>}</div>}
      {sidebarOpen && <div className="space-y-3 border-t p-4"><Text as="p" size="caption" tone="muted" className="tabular-nums">{done} of {items.length} recorded</Text><div role="progressbar" aria-label="Recorded decisions" aria-valuemin={0} aria-valuemax={items.length || 1} aria-valuenow={done} className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${items.length ? done / items.length * 100 : 0}%` }} /></div><Button type="button" disabled={busy} variant={current === null ? "secondary" : "outline"} className="w-full" onClick={() => onOpen(null)}>Read back</Button></div>}
    </aside>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <nav aria-label="Decision navigation" className="flex shrink-0 flex-wrap items-center gap-2 border-b px-5 py-2">
        <Button type="button" variant="outline" aria-label="Previous item (K)" disabled={busy || (!current && !items.length) || (!!current && index <= 0)} onClick={() => onOpen(items[current === null ? items.length - 1 : index - 1]?.key ?? null)}>Previous</Button>
        <Button type="button" variant="outline" aria-label="Next item (J)" disabled={busy || current === null} onClick={() => onOpen(items[index + 1]?.key ?? null)}>Next</Button>
        <Button type="button" disabled={busy} variant={current === null ? "secondary" : "ghost"} onClick={() => onOpen(null)}>Read back</Button>
        <Text tone="muted">{mode === "group" ? "Group call: Next stays manual" : "Solo: Right yes / first option, Left no, S skip, Z undo"}</Text>
        {toolbar}
      </nav>
      {current === null ? <div role="region" aria-label="Read back scrolling area" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto p-5">{readBack ?? <DecisionReadBack items={items} />}</div> : children}
    </div>
  </SidebarProvider>;
}
