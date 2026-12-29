// One artifact: queue | item, votes and answer | source documents.
import { ArrowUpRight, CircleAlert, HelpCircle, Minus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnswerForm, fieldDisplay } from "@/components/answer-form";
import { Instructions } from "@/components/instructions";
import { instructionsKey, instructionsOpenOnLoad } from "@/lib/onboarding";
import { type FormValues, confirmationValues, initialValues, parseAnswer, updateProperty } from "@/lib/answer-values";
import { Queue, queueOrder, filterQueue, type QueueFilter } from "@/components/queue";
import { LedgerContext } from "@/components/ledger-context";
import { SourceViewer } from "@/components/source-viewer";
import { TopBar } from "@/components/top-bar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Heading, Text } from "@/components/ui/typography";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { citedDocumentFiles, initialDocumentIndex, type Citation } from "@/lib/evidence";
import { useHotkeys } from "@/hooks/use-hotkeys";
import { api, type ArtifactView, type ItemView, type Item } from "@/lib/api";
import type { Theme } from "@/lib/theme";
import { formatValue, isObject, labelFor, pathGet, readableText } from "@/lib/values";
import { Document } from "./document";
import { DecisionListShell, DecisionReadBack } from "@/components/decision-list";
import { WhoVotedWhat } from "@/components/decision-items";
import { activeSchema } from "../../worker/definition";

const keyFromHash = () => new URLSearchParams(location.hash.slice(1)).get("item");
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked: the reviewer's saved answers still decide
  }
};

export function Review({ id, theme, onToggleTheme }: { id: string; theme: Theme; onToggleTheme: () => void }) {
  const [view, setView] = useState<ArtifactView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const activeKey = useRef(current);
  useLayoutEffect(() => { activeKey.current = current; }, [current]);
  const [itemView, setItemView] = useState<ItemView | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [sourceIdx, setSourceIdx] = useState<number | null>(null);
  const [citation, setCitation] = useState<Citation | null>(null);
  const [ledgerCitation, setLedgerCitation] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(() => window.innerWidth >= 1800);
  const [instructions, setInstructions] = useState(false);
  const [caseDataOpen, setCaseDataOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [reviewed, setReviewed] = useState(false);
  const [fullForm, setFullForm] = useState(false);
  const [expandedFacts, setExpandedFacts] = useState<Set<string>>(() => new Set());
  const filterChosen = useRef(false);
  const mainRef = useRef<HTMLElement>(null);
  const [readBack, setReadBack] = useState(false);
  const [recorded, setRecorded] = useState<Record<string, ItemView>>({});
  const undo = useRef<{ key: string; values: FormValues; chosen: string | null } | null>(null);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, { values: FormValues; chosen: string | null }>>({});
  const [edited, setEdited] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (current && itemView?.item.key === current) setDraftAnswers(previous => ({ ...previous, [current]: { values, chosen } }));
  }, [current, itemView, values, chosen]);

  const agreeing = filterQueue(view?.items ?? [], view?.status ?? [], "agree");
  const differing = filterQueue(view?.items ?? [], view?.status ?? [], "differ");
  const flagged = filterQueue(view?.items ?? [], view?.status ?? [], "flagged");
  const goldErrors = filterQueue(view?.items ?? [], view?.status ?? [], "gold_error");
  const invalidVotes = filterQueue(view?.items ?? [], view?.status ?? [], "invalid_vote");
  const shown = filterQueue(view?.items ?? [], view?.status ?? [], filter);
  const order = queueOrder(shown);
  const mineDone = (key: string) => !!view?.status.find((s) => s.key === key)?.mine;
  const changeFilter = (next: typeof filter) => {
    filterChosen.current = true;
    setFilter(next);
    const keys = queueOrder(filterQueue(view?.items ?? [], view?.status ?? [], next));
    if (current && keys.includes(current)) return;
    setCurrent(keys.find((k) => !mineDone(k)) ?? keys[0] ?? null);
  };

  useEffect(() => {
    api.artifact(id).then(
      (v) => {
        setView(v);
        const answered = v.status.filter((entry) => entry.mine).length;
        setReviewed(!instructionsOpenOnLoad(stored(instructionsKey(id, v.me.email)), answered));
        if (!filterChosen.current) setFilter(answered ? "remaining" : "all");
        document.title = v.artifact.title;
        if (v.artifact.kind === "document") return;
        const keys = queueOrder(v.items);
        const wanted = keyFromHash();
        setCurrent(wanted && keys.includes(wanted) ? wanted : keys.find((k) => !v.status.find((s) => s.key === k)?.mine) ?? keys[0] ?? null);
        setInstructions(!v.artifact.form.fields.some(field => Object.values(field.schema?.properties ?? {}).some(property => property.display?.choices)) && instructionsOpenOnLoad(stored(instructionsKey(id, v.me.email)), v.status.filter((s) => s.mine).length));
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);

  useEffect(() => {
    if (!current || !view) return;
    let live = true;
    setItemView(null);
    setError(null);
    api.item(id, current).then(
      (iv) => {
        if (!live) return;
        setItemView(iv);
        setRecorded((previous) => ({ ...previous, [iv.item.key]: iv }));
        const confirmation = iv.mine ? null : confirmationValues(view.artifact, iv.item);
        const draft = draftAnswers[iv.item.key];
        setChosen(draft ? draft.chosen : iv.mine?.body.choice ?? (confirmation && view.artifact.form.choose === "required" ? iv.item.options?.find((option) => !option.advisory && option.value != null)?.id ?? null : null));
        setValues(draft ? draft.values : confirmation ?? initialValues(view.artifact.form.fields, iv.item, iv.mine?.body.fields));
        setFullForm(!confirmation);
        setExpandedFacts(new Set());
        setErrors({});
        setStatus(iv.mine ? `You answered on ${when(iv.mine.created_at)}. A new answer replaces it.` : null);
        setSourceIdx(view.artifact.layout?.facts?.some(fact => fact.group) ? null : initialDocumentIndex(iv.item));
        setCitation(null);
        setLedgerCitation(null);
        history.replaceState(null, "", `#item=${encodeURIComponent(current)}`);
        mainRef.current?.scrollTo({ top: 0 });
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // `view` changes after each save; only a new item key should refetch.
  }, [id, current, reload]);

  const choose = useCallback(
    (optionId: string) => {
      if (!view?.artifact.form.choose || !itemView) return;
      const option = itemView.item.options?.find((o) => o.id === optionId);
      if (!option || option.value === null || option.value === undefined) return;
      setEdited(previous => new Set(previous).add(itemView.item.key));
      setChosen(optionId);
      setFullForm(true);
      setValues((vals) => {
        const next = { ...vals };
        for (const f of view.artifact.form.fields) {
          if (f.type !== "json" || f.from_choice === undefined) continue;
          const v = pathGet(option.value, f.from_choice);
          next[f.key] = v === undefined ? "" : JSON.stringify(v, null, 2);
        }
        setErrors((previous) => {
          const parsed = parseAnswer(view.artifact.form.fields, next, itemView.item).errors;
          const active = new Set(Object.keys(previous).map((key) => key.split(".")[0]));
          return Object.fromEntries(Object.entries(parsed).filter(([key]) => active.has(key.split(".")[0])));
        });
        return next;
      });
    },
    [view, itemView],
  );

  const move = (delta: number) => {
    if (saving) return;
    const i = current ? order.indexOf(current) : -1;
    const k = order[i + delta];
    if (k) setCurrent(k);
  };
  const nextOpen = () => order.find((k) => k !== current && (filter === "flagged" || !mineDone(k)));

  const submit = async () => {
    if (!view || !itemView || !current || itemView.item.key !== current || saving) return;
    const parsed = parseAnswer(view.artifact.form.fields, values, itemView.item);
    const choiceMissing = view.artifact.form.choose === "required" && !chosen;
    setErrors(parsed.errors);
    if (Object.keys(parsed.errors).length || choiceMissing) {
      setFullForm(true);
      setStatus(choiceMissing ? "Pick a vote first." : "Not saved: each marked field says what to enter.");
      return;
    }
    setSaving(true);
    setStatus("Saving...");
    try {
      const saved = await api.answer(id, current, { choice: chosen, fields: parsed.fields });
      setRecorded((previous) => ({ ...previous, [current]: { ...itemView, mine: saved } }));
      if (activeKey.current === current) {
        undo.current = { key: current, values: initialValues(view.artifact.form.fields, itemView.item, itemView.mine?.body.fields), chosen: itemView.mine?.body.choice ?? null };
        setItemView({ ...itemView, mine: saved });
        setFullForm(true);
      }
      setReviewed(true);
      const seenKey = instructionsKey(id, view.me.email);
      if (stored(seenKey) === null) {
        try {
          localStorage.setItem(seenKey, new Date().toISOString());
        } catch {
          // Storage blocked: the saved answer still keeps the panel closed on the next load.
        }
        setInstructions(false);
      }
      const fresh = await api.artifact(id);
      setView(fresh);
      if (activeKey.current !== current) return;
      const nextFilter = !filterChosen.current ? "remaining" : filter;
      if (nextFilter !== filter) setFilter(nextFilter);
      const next = queueOrder(filterQueue(fresh.items, fresh.status, nextFilter)).find((k) => k !== current &&
        (nextFilter === "flagged" || !fresh.status.find((s) => s.key === k)?.mine));
      if (next) setCurrent(next);
      else setStatus(filter === "all" ? "Saved. You have answered every item." : "Saved. You have answered every item in this filter.");
    } catch (e) {
      if (activeKey.current === current) setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const options = itemView?.item.options ?? [];
  const confirming = !fullForm && !!itemView && !itemView.mine;
  useHotkeys({
    ...Object.fromEntries(options.slice(0, 9).map((o, i) => [String(i + 1), () => choose(o.id)])),
    j: () => move(1),
    arrowdown: () => move(1),
    k: () => move(-1),
    arrowup: () => move(-1),
    n: () => {
      if (saving) return;
      const k = nextOpen();
      if (k) setCurrent(k);
    },
    e: () => document.querySelector<HTMLElement>("form [name]")?.focus(),
    t: onToggleTheme,
    escape: () => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    },
    "mod+enter": () => void submit(),
    enter: (event) => {
      if (confirming && !instructions && (event.target === document.body || event.target === document.documentElement)) void submit();
    },
  });
  if (view?.artifact.kind === "document") return <Document view={view} theme={theme} onToggleTheme={onToggleTheme} />;

  if (error && !view)
    return (
      <div className="flex h-svh flex-col">
        <TopBar theme={theme} onToggleTheme={onToggleTheme} />
        <Alert variant="destructive" className="m-6 max-w-xl">
          <CircleAlert />
          <AlertTitle>Could not open this artifact</AlertTitle>
          <AlertDescription>{error} Check the link and your access, then try again.</AlertDescription>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => location.reload()}>Try again</Button>
        </Alert>
      </div>
    );

  const multi = view?.status.filter((s) => s.reviewers >= 2) ?? [];
  const agree = multi.filter((s) => s.agree).length;
  const agents = view?.items.find((it) => it.key === current)?.agents;
  const item = itemView?.item;
  const primarySources = item?.sources?.filter((source) => source.label !== "Complete case evidence bundle (JSON text)") ?? [];
  const caseData = item?.sources?.find((source) => source.label === "Complete case evidence bundle (JSON text)");
  const groupedFacts = !!view?.artifact.layout?.facts?.some(fact => fact.group);
  const sourceVisible = primarySources.length > 0 && (!groupedFacts || sourceIdx !== null);

  const line = isObject(item?.data?.ledger_line) ? item.data.ledger_line : null;
  // Items without any ledger data (for example letter extraction) have no ledger panel to show.
  const ledger = !!item?.data && ["case_context", "subject", "ledger_line"].some((key) => Object.hasOwn(item.data!, key));
  const done = view?.status.filter((entry) => entry.mine).length ?? 0;
  const position = current ? order.indexOf(current) + 1 : 0;
  const answerLabel = (fields: Record<string, unknown>, sourceItem?: Item) => view?.artifact.form.fields.flatMap(field => {
    const value = fields[field.key];
    if (value === undefined) return [];
    return field.type === "json" && isObject(value) ? Object.entries(activeSchema(field, value, sourceItem).schema.properties ?? {}).filter(([key]) => key in value).map(([key, property]) => `${property.title ?? labelFor(key)}: ${fieldDisplay(property, value[key], sourceItem)}`) : [`${field.label ?? labelFor(field.key)}: ${readableText(formatValue(value))}`];
  }).join("; ") ?? "";
  const listItems = (view?.items ?? []).map((summary) => {
    const detail = recorded[summary.key];
    const draft = summary.key === current ? { values, chosen } : draftAnswers[summary.key];
    const parsed = draft && detail && view ? parseAnswer(view.artifact.form.fields, draft.values, detail.item) : undefined;
    const saved = detail?.mine?.body;
    const changed = !!parsed && (!!saved || edited.has(summary.key)) && (JSON.stringify(parsed.fields) !== JSON.stringify(saved?.fields ?? {}) || draft?.chosen !== (saved?.choice ?? null));
    const recordedText = saved ? answerLabel(saved.fields, detail?.item) : "Not recorded";
    return {
      key: summary.key, title: readableText(summary.title ?? "Review item"), recorded: mineDone(summary.key), unsaved: changed,
      result: changed ? `Unsaved change: ${answerLabel(parsed!.fields, detail?.item) || "Incomplete answer"}. Recorded: ${recordedText}` : saved ? recordedText : mineDone(summary.key) ? "Recorded; open Read back to load the answer" : "Not recorded",
      comment: typeof saved?.fields.rationale === "string" ? saved.fields.rationale : undefined,
    };
  });
  const draftLabel = listItems.find(entry => entry.key === current && entry.unsaved)?.result;
  const navigationItems = new Map(listItems.map(item => [item.key, item]));
  const openListItem = (key: string | null) => {
    if (saving) return;
    if (key !== null) { setReadBack(false); setCurrent(key); return; }
    setReadBack(true);
    if (!view) return;
    setStatus("Loading recorded answers...");
    Promise.all(view.items.filter(summary => mineDone(summary.key)).map(summary => api.item(id, summary.key))).then(items => {
      setRecorded(previous => ({ ...previous, ...Object.fromEntries(items.map(value => [value.item.key, value])) }));
      setStatus(null);
    }).catch(error => setStatus(`Could not load Read back. Open Read back to retry. ${String(error)}`));
  };
  const openCitation = (next: Citation) => {
    if (next.lineKey) {
      setLedgerCitation(next.lineKey);
      return;
    }
    const index = item?.sources?.findIndex((source) => source.file === next.file) ?? -1;
    if (index < 0) return;
    setLedgerCitation(null);
    setSourceIdx(index);
    setCitation({ ...next });
  };
  const changeValue = (key: string, value: string) => {
    if (!view || !item) return;
    setEdited(previous => new Set(previous).add(item.key));
    if (view.artifact.form.choose !== "required") setChosen(null);
    setValues((previous) => {
      const next = { ...previous, [key]: value };
      const parsed = parseAnswer(view.artifact.form.fields, next, item).errors;
      setErrors((existing) => ({
        ...Object.fromEntries(Object.entries(existing).filter(([path]) => path !== key && !path.startsWith(`${key}.`))),
        ...Object.fromEntries(Object.entries(parsed).filter(([path]) => (path === key || path.startsWith(`${key}.`)) && Object.hasOwn(existing, path))),
      }));
      return next;
    });
  };
  const chooseDecision = (index: number) => {
    const field = view?.artifact.form.fields.find(field => Object.values(field.schema?.properties ?? {}).some(property => property.display?.choices));
    const entry = field && Object.entries(field.schema!.properties).find(([, property]) => property.display?.choices);
    if (field && entry) {
      const choice = entry[1].display!.choices![index];
      if (choice) changeValue(field.key, updateProperty(values[field.key] ?? "", entry[0], choice.value));
    } else if (options[index]) choose(options[index].id);
  };
  const renderFact = (fact: NonNullable<NonNullable<ArtifactView["artifact"]["layout"]>["facts"]>[number]) => {
    const value = pathGet(item?.data, fact.path);
    if (value === undefined) return null;
    const text = readableText(formatValue(value));
    const expanded = expandedFacts.has(fact.path);
    const href = fact.href && pathGet(item?.data, fact.href);
    const citation = fact.citation && pathGet(item?.data, fact.citation);
    const badge = fact.badge && pathGet(item?.data, fact.badge);
    const badges = typeof badge === "string" ? [badge] : Array.isArray(badge) ? badge : [];
    const caution = fact.caution && pathGet(item?.data, fact.caution);
    return <div key={fact.path} className="grid min-w-0 gap-1">
      <Text as="dt" size="caption" tone="muted">{fact.label ?? labelFor(fact.path.split(".").at(-1)!)}</Text>
      <Text as="dd" className="min-w-0 break-words">
        <span title={isObject(citation) && typeof citation.quote === "string" ? citation.quote : text} className={expanded || (groupedFacts && !fact.preview) ? "whitespace-pre-wrap" : "line-clamp-3 whitespace-pre-wrap"}>{text}</span>
        {(badges.length > 0 || typeof caution === "string") && <span className="mt-2 flex flex-wrap gap-2">{typeof caution === "string" && <Badge variant="caution" className="max-w-full whitespace-normal"><CircleAlert aria-hidden="true" />{caution}</Badge>}{badges.map((label, index) => <Badge key={index} variant="secondary" className="max-w-full whitespace-normal"><Minus aria-hidden="true" />{String(label)}</Badge>)}</span>}
        {(!groupedFacts || fact.preview) && (text.length > 60 || text.includes("\n")) && <Button type="button" variant="link" aria-expanded={expanded} aria-label={`${expanded ? "Less" : "More"} ${fact.label ?? labelFor(fact.path)}`} onClick={() => setExpandedFacts(previous => {
          const next = new Set(previous); if (next.has(fact.path)) next.delete(fact.path); else next.add(fact.path); return next;
        })}>{expanded ? "Less" : "More"}</Button>}
        {typeof href === "string" && <Button variant="link" asChild><a href={href} target="_blank" rel="noreferrer">{(fact.link_label ?? "Registry search").replace("{domain}", new URL(href).hostname.replace(/^www\./, ""))}<ArrowUpRight aria-hidden="true" /></a></Button>}
        {isObject(citation) && <Button type="button" variant="link" aria-label={`p.${citation.page} - Open ${fact.group ?? fact.label ?? "fact"} governing document`} onClick={() => openCitation(citation as Citation)}>p.{String(citation.page)}<ArrowUpRight aria-hidden="true" /></Button>}
      </Text>
    </div>;
  };
  const facts = view && item && !!view.artifact.layout?.facts?.length ? groupedFacts ? (
    <div aria-label="Item facts" className="grid grid-cols-1 gap-4 py-3 sm:grid-cols-2">
      {[...new Set(view.artifact.layout.facts.map(fact => fact.group).filter(Boolean))].map(group =>
        <section key={group} aria-label={group} className="min-w-0 rounded-lg border p-4">
          <Heading as="h2" className="mb-3">{group}</Heading>
          <dl className="grid gap-4">{view.artifact.layout!.facts!.filter(fact => fact.group === group).map(renderFact)}</dl>
        </section>)}
      <dl className="col-span-full grid gap-2">{view.artifact.layout.facts.filter(fact => !fact.group).map(renderFact)}</dl>
    </div>
  ) : (
    <dl aria-label="Item facts" className="grid grid-cols-1 gap-x-4 gap-y-2 border-b py-3 @min-[44rem]:grid-cols-3">
      {view.artifact.layout.facts.map(renderFact)}
    </dl>
  ) : null;

  return (
    <div className="flex h-svh flex-col">
      <TopBar title={view?.artifact.title} email={view?.me.email} theme={theme} onToggleTheme={onToggleTheme}>
        {multi.length > 0 && <span className="tabular-nums">Reviewers agree on {agree} of {multi.length}</span>}
      </TopBar>
      <DecisionListShell items={order.flatMap(key => navigationItems.get(key) ?? [])} current={readBack ? null : current ?? "__loading"} onOpen={openListItem}
        sidebarOpen={queueOpen} onSidebarOpen={setQueueOpen} busy={saving}
        toolbar={view && <><NativeSelect aria-label="Filter review items" value={filter} onChange={(event) => changeFilter(event.target.value as QueueFilter)}>
          <NativeSelectOption value="all">All items ({view.items.length})</NativeSelectOption>
          <NativeSelectOption value="remaining">Remaining ({view.items.length - done})</NativeSelectOption>
          <NativeSelectOption value="answered">Answered ({done})</NativeSelectOption>
          <NativeSelectOption value="agree">Agents agree ({agreeing.length})</NativeSelectOption>
          <NativeSelectOption value="differ">Agents differ ({differing.length})</NativeSelectOption>
          <NativeSelectOption value="flagged">Flagged answers ({flagged.length})</NativeSelectOption>
          <NativeSelectOption value="gold_error">Possible gold error: review required ({goldErrors.length})</NativeSelectOption>
          <NativeSelectOption value="invalid_vote">AI vote outside current list ({invalidVotes.length})</NativeSelectOption>
        </NativeSelect><Text tone="muted" className="tabular-nums">{done} of {view.items.length} done</Text>
        <Button variant="ghost" aria-expanded={instructions} aria-controls="review-instructions" onClick={() => setInstructions((open) => !open)}><HelpCircle />Instructions</Button></>}
        sidebar={view && <Queue items={shown} status={view.status} current={current} labels={view.artifact.layout?.queue_labels} onOpen={(key) => openListItem(key)} details={Object.fromEntries(listItems.filter(item => item.unsaved).map(item => [item.key, item.result]))} />}
        readBack={<><Text as="p" role="status" className="px-5 pt-3">{status}</Text><DecisionReadBack items={listItems} /></>}
        onYes={() => { if (confirming) void submit(); else chooseDecision(0); }}
        onNo={() => { if (confirming) setFullForm(true); else chooseDecision(1); }}
        onSkip={() => { const next = order[position]; if (next) setCurrent(next); else openListItem(null); }}
        onUndo={() => { const previous = undo.current; if (!previous) return; setDraftAnswers(drafts => ({ ...drafts, [previous.key]: { values: previous.values, chosen: previous.chosen } })); setCurrent(previous.key); setReadBack(false); setValues(previous.values); setChosen(previous.chosen); setFullForm(true); undo.current = null; }}>
        <div className="@container min-h-0 min-w-0 flex-1">
        <div className={`relative grid h-full min-w-0 auto-rows-max gap-5 overflow-y-auto p-5 @min-[72rem]:auto-rows-auto @min-[72rem]:grid-rows-[minmax(0,1fr)] ${sourceVisible ? "grid-cols-1 @min-[72rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "grid-cols-1"}`}>
          <Card variant="work" asChild><main ref={mainRef} className="min-h-0 min-w-0 px-5 @min-[72rem]:overflow-hidden">
            {view && <Instructions id="review-instructions" definition={view.artifact} open={instructions} onOpenChange={setInstructions}
              advisory={(item?.options ?? []).filter((option) => option.advisory).map((option) => option.label ?? option.id)} ledger={ledger} />}
            {error ? (
              <Alert variant="destructive" className="my-4">
                <CircleAlert /><AlertTitle>This item could not load</AlertTitle><AlertDescription>{error}</AlertDescription>
                <Button variant="outline" size="sm" className="mt-2" onClick={() => setReload((value) => value + 1)}>Retry item</Button>
              </Alert>
            ) : view && !view.items.length ? (
              <Empty className="m-auto max-w-sm">
                <EmptyHeader>
                  <EmptyTitle>No items in this review</EmptyTitle>
                  <EmptyDescription>The artifact is open, but no items were loaded. Contact the person who shared it.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : view && !current ? (
              <Empty className="m-auto max-w-sm">
                <EmptyHeader><EmptyTitle>No items in this filter</EmptyTitle><EmptyDescription>Choose another filter to continue reviewing.</EmptyDescription></EmptyHeader>
                <Button type="button" variant="outline" onClick={() => changeFilter("all")}>Show all items</Button>
              </Empty>
            ) : !item || !view ? (
              <div role="status" aria-label="Loading review item" className="flex flex-col gap-3 py-4"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-64 w-full" /></div>
            ) : (
              <>
                <header className="flex shrink-0 flex-col gap-2 py-4">
                  <Heading as="h1">{view.artifact.layout?.question ? `${view.artifact.layout.question}${item.subtitle ? ` · ${item.subtitle}` : ""}` : line ? "How should this ledger line be handled?" : ledger ? "How should this item be handled? It has no ledger line." : reviewed ? readableText(item.title ?? "Review item") : "Check each field against the source."}</Heading>
                  {view.artifact.layout?.subject && typeof pathGet(item.data, view.artifact.layout.subject) === "string" && <Text as="p">{String(pathGet(item.data, view.artifact.layout.subject))}</Text>}
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {!view.artifact.layout?.question && <Text weight="medium" className="min-w-0">{readableText(`${item.title ?? "Review item"}${line && item.subtitle ? ` · ${item.subtitle}` : ""}`)}</Text>}
                    {/* Same Worker agreement as the filter: two or more recorded votes, so one vote shows nothing. */}
                    {agents?.agree === false && <Badge variant="secondary" className="shrink-0">Agents differ</Badge>}
                    {agents?.agree === true && <Badge variant="secondary" className="shrink-0">Agents agree</Badge>}
                    {(view.status.find((entry) => entry.key === item.key)?.flags ?? itemView?.flags ?? []).map((flag) =>
                      <Badge key={flag} variant="destructive" className="h-auto whitespace-normal" title="Non-blocking review flag"><CircleAlert aria-hidden="true" />{flag}</Badge>)}
                    <Button variant="link" onClick={() => setCaseDataOpen(true)}>Case data</Button>
                    {!groupedFacts && !reviewed && !confirming && <Text size="caption" tone="muted" title="Click an agent value to copy that field. The book icon opens its evidence.">Click a value to copy</Text>}
                  </div>
                  {draftLabel && <Text as="p" role="status">{draftLabel}</Text>}
                </header>
                {ledger && <LedgerContext item={item} display={view.artifact.layout?.data_display} citedLineKey={ledgerCitation} fields={view.artifact.form.fields} values={values} onChange={changeValue} />}
                <AnswerForm key={item.key} fields={view.artifact.form.fields} item={item} values={values} errors={errors} facts={facts}
                  votes={view.artifact.form.fields.some(field => Object.values(field.schema?.properties ?? {}).some(property => property.display?.choices)) ? undefined : <div><WhoVotedWhat votes={options.map(option => ({
                    person: `${option.label ?? option.id}${option.advisory ? " (advisory)" : ""}`,
                    vote: option.value == null ? "No recorded vote" : answerLabel(Object.fromEntries(view.artifact.form.fields.filter(field => field.type === "json" && field.from_choice !== undefined).map(field => [field.key, pathGet(option.value, field.from_choice!)])), item),
                    comment: option.note ?? "No comment",
                  }))} /></div>}
                  onChange={changeValue}
                  onSubmit={() => void submit()} saving={saving} status={status} onCitation={openCitation} onChoose={choose} chosen={chosen}
                  hasSources={primarySources.length > 0} answered={!!itemView?.mine} reviewed={reviewed}
                  openSource={item.sources?.length === 1 && sourceIdx === 0 ? item.sources[0].file : undefined}
                  confirming={confirming} onReveal={() => setFullForm(true)} onRawEdit={() => { setFullForm(true); setCaseDataOpen(true); }} />
              </>
            )}
          </main></Card>
          <Sheet open={caseDataOpen} onOpenChange={setCaseDataOpen}>
            <SheetContent className="data-[side=right]:sm:max-w-xl">
              <SheetHeader className="border-b pr-12">
                <SheetTitle>Case data</SheetTitle>
                <SheetDescription>Original producer records and the current answer in JSON. Editing the answer does not change the source records.</SheetDescription>
              </SheetHeader>
              <ScrollArea className="min-h-0 flex-1" viewportProps={{ className: "px-4 pb-4" }}>
                <div data-case-data="">
                {caseData && <Button variant="link" asChild><a href={api.fileUrl(id, caseData.file)} target="_blank" rel="noreferrer">Open complete evidence bundle</a></Button>}
                {view?.artifact.form.fields.filter((field) => field.type === "json").map((field) => (
                  <div key={field.key} data-raw-json="" className="mb-4 space-y-2">
                    <Label htmlFor={`raw-${field.key}`}>Raw JSON: {field.label ?? field.key}</Label>
                    <Textarea id={`raw-${field.key}`} mono rows={10} value={values[field.key] ?? ""} onChange={(event) => changeValue(field.key, event.target.value)} />
                  </div>
                ))}
                <Heading as="h3">Producer record</Heading>
                <Text as="pre" className="whitespace-pre-wrap break-words">{JSON.stringify(item?.data ?? {}, null, 2)}</Text>
                </div>
              </ScrollArea>
            </SheetContent>
          </Sheet>
          {sourceVisible && <Card variant="work" asChild><aside className="min-h-screen min-w-0 @min-[72rem]:min-h-0" aria-label="Source documents">
              {item && <SourceViewer artifactId={id} sources={item.sources ?? []} data={item.data} onCaseData={() => setCaseDataOpen(true)} active={sourceIdx} citedFiles={new Set([...citedDocumentFiles(item), ...(citation?.file ? [citation.file] : [])])} onActiveChange={(index) => { setSourceIdx(index); setCitation(null); }} fileUrl={api.fileUrl} citation={citation} />}
          </aside></Card>}
        </div>
        </div>
      </DecisionListShell>
    </div>
  );
}
