import { useEffect, useRef, useState } from 'react'
import { createAnswerStore } from '@artifact-sdk'
import { DecisionListShell } from '../../app/src/components/decision-list'
import { decisionDirty, decisionKey, decisionLabel, emptyDecision, voteKey, type DecisionRecord } from '../../app/src/lib/decision-list'
import { AnswerForm, fieldDisplay } from '../../app/src/components/answer-form'
import { parseAnswer, type FormValues } from '../../app/src/lib/answer-values'
import type { Definition, Item } from '../../app/worker/definition'
import { Button } from '../../app/src/components/ui/button'
import { Heading, Text } from '../../app/src/components/ui/typography'
import { Label } from '../../app/src/components/ui/label'
import { Textarea } from '../../app/src/components/ui/textarea'
import { TooltipProvider } from '../../app/src/components/ui/tooltip'
import { Card } from '../../app/src/components/ui/card'
import { BinaryDecision, ConfirmDecision, OptionDecision, WhoVotedWhat } from '@/components/decision-items'
import { hosted } from './store'
import { pathGet } from '../../app/src/lib/values'

import decisionExamples from '../decision-examples.json'
const source = decisionExamples.find(item => item.key === 'field')!.source!
const fields = [{ key: 'outcome', label: 'Seed order', type: 'json', from_choice: 'outcome', schema: { type: 'object', properties: { amount: { type: 'integer', title: 'Order amount', display: { format: 'usd_cents' } } }, required: ['amount'], additionalProperties: false } }] satisfies Definition['form']['fields']
const fieldItem: Item = { key: 'synthetic-seed-order', title: 'Synthetic seed order', options: [
  { id: 'alex', label: 'Alex (fabricated)', value: { outcome: { amount: 2400 } }, note: 'The quote says $24.00.' },
  { id: 'blair', label: 'Blair (fabricated)', value: { outcome: { amount: 4200 } }, note: 'The earlier draft said $42.00.' },
], data: { source_manifest: { sources: [{ status: 'available', notice_id: 'synthetic-quote', file_path: `sources/${source.file}`, source_kind: 'notice_document' }] }, votes: [
  { voter: 'Alex (fabricated)', vote: { rationale: 'Use the final quote.' }, evidence: [{ field: 'amount', source: 'notice_document', source_ref: 'synthetic-quote', page: source.page, quote: 'Final seed order: $24.00.' }] },
  { voter: 'Blair (fabricated)', vote: { rationale: 'Check the earlier draft.' }, evidence: [{ field: 'amount', source: 'notice_document', source_ref: 'synthetic-quote', page: source.page, quote: 'Superseded draft: $42.00.' }] },
] }, sources: [{ file: source.file, label: source.label, page: source.page }] }
const votes = [
  { person: 'alex@example.org', comment: 'Fabricated vote for the example, not a real reviewer.' },
  { person: 'blair@example.org', comment: 'Check the final source before deciding.' },
]
type Records = Record<string, DecisionRecord>
const preview: Records = {}

export function DecisionExample({ onClose, initialKey = 'decision:options' }: { onClose?: () => void; initialKey?: string }) {
  const [mode, setMode] = useState<'solo' | 'group'>(() => initialKey.startsWith('vote:') ? 'solo' : 'group')
  const [current, setCurrent] = useState<string | null>(() => initialKey.split(':').at(-1) ?? 'options'), [sidebar, setSidebar] = useState(true)
  const [drafts, setDrafts] = useState<Records>({}), [saved, setSaved] = useState<Records>({})
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [quote, setQuote] = useState(source.text)
  const [store] = useState(() => hosted ? createAnswerStore<DecisionRecord>() : null)
  const pending = useRef(false)
  const undo = useRef<{ key: string; before: DecisionRecord; mode: 'solo' | 'group' } | null>(null)
  const keyFor = (key: string) => mode === 'group' ? decisionKey(key) : voteKey(key)
  const key = current ? keyFor(current) : ''
  const draft = drafts[key] ?? emptyDecision
  const values: FormValues = { outcome: draft.option }
  useEffect(() => {
    let live = true
    document.documentElement.dataset.decisionList = 'true'
    Promise.resolve(store ? store.load() : { ...preview }).then(records => { if (live) { setDrafts(records); setSaved(records); setReady(true) } }).catch(error => setMessage(`Could not load. Reload to retry: ${String(error)}`))
    const reveal = (event: Event) => {
      const detail = (event as CustomEvent<{ block?: string; key?: string }>).detail
      const anchor = detail?.block ?? detail?.key
      const match = decisionExamples.find(item => decisionKey(item.key) === anchor || voteKey(item.key) === anchor)
      if (match) { setMode(anchor?.startsWith('vote:') ? 'solo' : 'group'); setCurrent(match.key) }
    }
    window.addEventListener('artifacts-anchor', reveal)
    return () => { live = false; delete document.documentElement.dataset.decisionList; window.removeEventListener('artifacts-anchor', reveal); store?.bridge.destroy() }
  }, [store])
  function update(patch: Partial<DecisionRecord>) { setDrafts(previous => ({ ...previous, [key]: { ...(previous[key] ?? emptyDecision), ...patch } })); setMessage('') }
  function advance() { const index = decisionExamples.findIndex(item => item.key === current); setCurrent(decisionExamples[index + 1]?.key ?? null) }
  async function record(next: DecisionRecord, target = key, advanceAfter = mode === 'solo') {
    if (!ready || pending.current) return
    if (next.status === 'Decided' && (!next.option || (target.endsWith(':binary') && next.option === 'No' && !next.reason))) { setMessage('Choose an option and a reason for No.'); return }
    setDrafts(previous => ({ ...previous, [target]: next }))
    if (!decisionDirty(next, saved[target])) { setMessage('Already saved'); if (advanceAfter) advance(); return }
    pending.current = true; setBusy(true); setMessage('Saving...')
    try {
      if (store) await store.save(target, next)
      else preview[target] = { ...next }
      undo.current = { key: target, before: saved[target] ?? emptyDecision, mode }
      setSaved(previous => ({ ...previous, [target]: next })); setMessage('Saved')
      if (advanceAfter) advance()
    } catch (error) { setMessage(`Not saved. Retry: ${String(error)}`) }
    finally { pending.current = false; setBusy(false) }
  }
  function choose(option: string) {
    const next = { ...draft, status: current === 'confirm' && option === 'Reopened' ? 'Deferred' as const : 'Decided' as const, option, reason: option === 'No' ? draft.reason : '' }
    update(next)
    if (mode === 'solo' && !(current === 'binary' && option === 'No' && !next.reason)) void record(next)
  }
  function undoLast() {
    const last = undo.current
    if (!last || busy) return
    setMode(last.mode); setCurrent(last.key.split(':').at(-1)!); setDrafts(previous => ({ ...previous, [last.key]: { ...last.before } })); setMessage('Previous draft restored. The recorded answer stays visible until you save a replacement.'); undo.current = null
  }
  function statusLabel(itemKey: string | null, draft?: DecisionRecord, recorded?: DecisionRecord) {
    if (itemKey !== 'field') return decisionLabel(draft, recorded)
    const amountLabel = (answer?: DecisionRecord) => {
      if (!answer?.option) return 'Incomplete amount'
      const parsed = parseAnswer(fields, { outcome: answer.option }, fieldItem)
      const cents = pathGet(parsed.fields, 'outcome.amount')
      return typeof cents === 'number' && Number.isSafeInteger(cents) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100) : 'Incomplete amount'
    }
    const result = !recorded ? 'Not recorded' : recorded.status === 'Deferred' ? 'Deferred' : `Decided: ${amountLabel(recorded)}`
    return decisionDirty(draft, recorded) ? `Unsaved change: ${amountLabel(draft)}. Recorded: ${result}` : result
  }
  const items = decisionExamples.map(item => { const answerKey = keyFor(item.key); return { key: item.key, title: item.title, result: statusLabel(item.key, drafts[answerKey], saved[answerKey]), comment: saved[answerKey]?.comment, recorded: !!saved[answerKey], unsaved: decisionDirty(drafts[answerKey], saved[answerKey]) } })
  const fieldSave = () => {
    const parsed = parseAnswer(fields, values, fieldItem); setErrors(parsed.errors)
    if (Object.keys(parsed.errors).length) return
    void record({ ...draft, status: 'Decided', option: JSON.stringify(parsed.fields.outcome) })
  }
  return <TooltipProvider><div className="flex h-svh flex-col">
    <header className="flex flex-wrap items-center gap-3 border-b p-4"><Text weight="semibold">Fabricated decision list</Text><Button type="button" variant={mode === 'solo' ? 'secondary' : 'outline'} onClick={() => setMode('solo')}>Solo review</Button><Button type="button" variant={mode === 'group' ? 'secondary' : 'outline'} onClick={() => setMode('group')}>Group call</Button>{onClose && <Button type="button" variant="ghost" onClick={onClose}>Back to document</Button>}<Text tone="muted">{hosted ? 'Hosted answers' : 'Tab-memory preview, not durable storage'}</Text></header>
    <DecisionListShell items={items} current={current} onOpen={setCurrent} sidebarOpen={sidebar} onSidebarOpen={setSidebar} mode={mode} busy={busy || !ready}
      onYes={() => current === 'field' ? fieldSave() : choose(decisionExamples.find(item => item.key === current)!.choices[0])}
      onNo={() => current === 'field' ? setMessage('Edit the field against the source before saving.') : choose(decisionExamples.find(item => item.key === current)!.choices[1])} onSkip={advance} onUndo={undoLast}>
      {!ready ? <main className="min-h-0 flex-1 overflow-y-auto p-5"><Text as="p" role="status">{message || 'Loading recorded answers...'}</Text></main> : <main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5"><Card variant="work" asChild><article data-artifact-key={key} className="mx-auto max-w-5xl space-y-5 p-5">
        <Heading as="h1">{decisionExamples.find(item => item.key === current)?.title}</Heading>
        <Text as="p" role="status">{statusLabel(current, drafts[key], saved[key])}</Text>
        {current === 'options' && <OptionDecision selected={draft.option} onChoose={choose} options={[{ label: 'By bed', description: 'One steward sees all work for one bed.', source: <Text as="p">Source: fabricated workshop, section 1.</Text> }, { label: 'By task', description: 'One steward repeats the same task across beds.', source: <Text as="p">Source: fabricated workshop, section 2.</Text> }]} lines={[{ id: 'Example A', date: 'Dec 11, 2026', description: 'Plant the north bed', cents: 2400, outcomes: ['North steward', 'Planting steward'], match: 'Another order has the same amount and date' }, { id: 'Example B', date: 'Dec 11, 2026', description: 'Shared check', cents: 100, outcomes: ['Everyone', 'Everyone'] }]} />}
        {current === 'binary' && <BinaryDecision selected={draft.option} reason={draft.reason} reasons={['Repair instead', 'Already replaced', 'Need more evidence']} evidence={<Text as="p">Fabricated inspection, page 1: “The hose leaks at the connector. A repair kit is available.”</Text>} onChoose={choose} onReason={reason => { const next = { ...draft, reason }; update(next); if (mode === 'solo' && reason) void record(next) }} />}
        {current === 'confirm' && <ConfirmDecision proposal={<Text as="p">Fabricated agreement: water on alternate mornings. Source: workshop section 3.</Text>} disabled={busy || !ready} onConfirm={() => void record({ ...draft, status: 'Decided', option: 'Confirmed' })} onReopen={() => void record({ ...draft, status: 'Deferred', option: 'Reopened' })} />}
        {current === 'field' && <section aria-label="Adjudication field confirmation" className="space-y-4"><Heading>Confirm against source evidence</Heading><Text as="p">{source.label}, page {source.page}</Text><Text as="p" role="status">{quote}</Text><AnswerForm fields={fields} item={fieldItem} values={values} errors={errors} onChange={(_field, value) => update({ option: value })} onSubmit={fieldSave} onChoose={id => { const option = fieldItem.options!.find(option => option.id === id)!; update({ option: JSON.stringify(pathGet(option.value, 'outcome')) }) }} chosen={null} onCitation={citation => setQuote(`${source.label}, page ${citation.page ?? 'not cited'}: ${citation.quote}`)} saving={busy} status={message} hasSources reviewed answered={!!saved[key]} /></section>}
        <WhoVotedWhat votes={votes.map((vote, index) => ({ ...vote, vote: current === 'field' ? fieldDisplay(fields[0].schema.properties.amount, pathGet(fieldItem.options?.[index]?.value, 'outcome.amount')) : current === 'confirm' ? 'Confirmed' : decisionExamples.find(item => item.key === current)?.choices[index] ?? 'No recorded vote' }))} />
        {current !== 'field' && <><div className="space-y-2"><Label htmlFor="decision-comment">Comment (optional)</Label><Textarea id="decision-comment" value={draft.comment} onChange={event => update({ comment: event.target.value })} /></div>{current !== 'confirm' && <div className="flex flex-wrap gap-3"><Button type="button" disabled={busy || !ready || !draft.option || (current === 'binary' && draft.option === 'No' && !draft.reason)} onClick={() => void record({ ...draft, status: 'Decided' })}>Decide</Button><Button type="button" variant="outline" disabled={busy || !ready} onClick={() => void record({ ...draft, status: 'Deferred' })}>Defer</Button></div>}</>}
        <Text as="p" role="status">{message}</Text>
      </article></Card></main>}
    </DecisionListShell>
  </div></TooltipProvider>
}
