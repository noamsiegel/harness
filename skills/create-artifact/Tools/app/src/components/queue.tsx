// Queue sidebar: disagreements first, then the rest, with this reviewer's progress.
import { CircleAlert, CircleCheck, CircleDashed, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ItemStatus, ItemSummary } from "@/lib/api";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Text } from "@/components/ui/typography";
import { readableText } from "@/lib/values";

export function queueOrder(items: ItemSummary[]): string[] {
  const dis = items.filter((it) => it.flags?.disagreement).map((it) => it.key);
  const rest = items.filter((it) => !it.flags?.disagreement).map((it) => it.key);
  return [...dis, ...rest];
}

export type QueueFilter = "all" | "remaining" | "answered" | "agree" | "differ" | "flagged" | "gold_error" | "invalid_vote";
export function filterQueue(items: ItemSummary[], status: ItemStatus[], filter: QueueFilter): ItemSummary[] {
  if (filter === "all") return items;
  if (filter === "remaining" || filter === "answered") {
    const answered = new Set(status.filter((entry) => entry.mine).map((entry) => entry.key));
    return items.filter((item) => answered.has(item.key) === (filter === "answered"));
  }
  if (filter === "gold_error") return items.filter((item) => item.flags?.gold_error);
  if (filter === "invalid_vote") return items.filter((item) => item.flags?.invalid_vote);
  if (filter === "flagged") {
    const flagged = new Set(status.filter((entry) => entry.flags?.length).map((entry) => entry.key));
    return items.filter((item) => flagged.has(item.key));
  }
  return items.filter((item) => item.agents?.agree === (filter === "agree"));
}

function Row({ item, status, current, onOpen, detail }: { item: ItemSummary; status?: ItemStatus; current: boolean; onOpen: () => void; detail?: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton type="button" onClick={onOpen} isActive={current} size="review"
        aria-current={current ? "true" : undefined}>
        {status?.mine ? (
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-label="Answered" />
        ) : (
          <CircleDashed className="mt-0.5 size-4 shrink-0" aria-label="Not answered" />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <Text title={item.title ?? item.key} weight={current ? "medium" : "normal"}>{readableText(item.title ?? "Review item")}</Text>
          {(item.subtitle || (status && status.reviewers > 1)) && (
            <Text size="caption" tone={current ? "default" : "muted"} className="flex flex-wrap items-center gap-x-2 gap-y-1 leading-5">
              {item.subtitle && <span className="min-w-0">{readableText(item.subtitle)}</span>}
              {status && status.reviewers > 1 && (
                <Text size="caption" tone={status.agree === false ? "destructive" : "muted"} className="inline-flex shrink-0 items-center gap-1">
                  <Users className="size-3" />
                  {status.reviewers} {status.agree ? "agree" : "differ"}
                </Text>
              )}
            </Text>
          )}
          {status?.flags?.map((flag) => <Badge key={flag} variant="destructive" className="h-auto whitespace-normal"><CircleAlert aria-hidden="true" />{flag}</Badge>)}
          {detail && <Badge variant="secondary" className="h-auto whitespace-normal">{detail}</Badge>}
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function Queue({ items, status, current, onOpen, details, labels }: {
  items: ItemSummary[];
  status: ItemStatus[];
  current: string | null;
  onOpen: (key: string) => void;
  details?: Record<string, string>;
  labels?: { priority: string; other: string };
}) {
  const byKey = new Map(status.map((s) => [s.key, s]));
  const groups = [
    { title: labels?.priority ?? "Disagreements", items: items.filter((it) => it.flags?.disagreement) },
    { title: labels?.other ?? "Others", items: items.filter((it) => !it.flags?.disagreement) },
  ].filter((g) => g.items.length);

  return (
    <Sidebar collapsible="none" aria-label="Queue" className="min-h-0 w-full!">
      <SidebarContent className="overflow-hidden">
      <ScrollArea className="relative min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-3">
          {groups.map((g) => (
            <SidebarGroup key={g.title} className="gap-1 p-0">
              <SidebarGroupLabel><Text size="caption" tone="muted" weight="medium">
                <span className="tabular-nums">{`${g.title} (${g.items.length})`}</span>
              </Text></SidebarGroupLabel>
              <SidebarMenu>
                {g.items.map((it) => (
                  <Row key={it.key} item={it} status={byKey.get(it.key)} current={it.key === current} onOpen={() => onOpen(it.key)} detail={details?.[it.key]} />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </div>
      </ScrollArea>
      </SidebarContent>
    </Sidebar>
  );
}
