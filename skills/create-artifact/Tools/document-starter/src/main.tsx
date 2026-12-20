import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, MonitorPlay, Copy, Moon, Type, Users } from 'lucide-react'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from './components/ui/toggle-group'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs'
import { Slider } from './components/ui/slider'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetTrigger, SheetClose } from './components/ui/sheet'
import { Progress } from './components/ui/progress'
import { Kbd } from './components/ui/kbd'
import { Empty, EmptyDescription } from './components/ui/empty'
import { Container, ItemChip, ClientCard, OptionPreviews, DotTimeline, Lanes, Glossary, tasks } from './visuals'
import { bridge, hosted, preference, store, valid, type Answer } from './store'
import { installComments } from '@artifact-sdk'
import keys from '../answer-keys.json'
import './index.css'
import { DecisionExample } from './decision-example'
import { Card } from '../../app/src/components/ui/card'

const stops = [
  { id: 'broken', label: "What's broken today" },
  { id: 'grouping', label: 'Group the work' },
  { id: 'watering', label: 'Confirm watering' },
  { id: 'summary', label: 'Decisions summary' },
]
const blank: Answer = { choice: '', notes: '', other: '' }
type Drafts = Record<string, Answer>

function DecisionCard({ itemKey, instance, drafts, update, save, status }: {
  itemKey: string; instance: string; drafts: Drafts; update: (key: string, patch: Partial<Answer>) => void;
  save: (key: string) => Promise<void>; status: string;
}) {
  const item = keys.find(item => item.key === itemKey)!
  const answer = drafts[itemKey] ?? blank
  const ready = !!valid(itemKey, answer)
  return <div className="decision-editor" data-artifact-copy={instance === 'focus' ? itemKey : undefined}>
    <h3>{item.label}</h3>
    <ToggleGroup type="single" variant="outline" value={answer.choice} aria-label={item.label} onValueChange={choice => { if (choice) update(itemKey, { choice }) }}>
      {item.choices.map(choice => <ToggleGroupItem type="button" key={choice} value={choice}>{choice}</ToggleGroupItem>)}
    </ToggleGroup>
    {answer.choice === 'Other' && <div className="field">
      <label htmlFor={`${instance}-${itemKey}-other`}>Other decision (required)</label>
      <Textarea id={`${instance}-${itemKey}-other`} value={answer.other} onChange={event => update(itemKey, { other: event.target.value })} onBlur={() => { void save(itemKey) }} />
    </div>}
    <div className="field">
      <label htmlFor={`${instance}-${itemKey}-notes`}>Decision notes</label>
      <Textarea id={`${instance}-${itemKey}-notes`} value={answer.notes} onChange={event => update(itemKey, { notes: event.target.value })} onBlur={() => { void save(itemKey) }} />
    </div>
    <div className="toolbar"><Button type="button" disabled={!ready} onClick={() => { void save(itemKey) }}>Save decision</Button><span role="status">{status || (ready ? 'Saves after a pause or when leaving the field.' : 'Choose a decision before notes can save.')}</span></div>
  </div>
}

function App() {
  const [drafts, setDrafts] = useState<Drafts>({}), [saved, setSaved] = useState<Drafts>({})
  const [ready, setReady] = useState(false), [error, setError] = useState(''), [statuses, setStatuses] = useState<Record<string, string>>({})
  const latest = useRef<Drafts>({}), persisted = useRef<Drafts>({}), queue = useRef(Promise.resolve())
  const timers = useRef(new Map<string, number>())
  const [present, setPresent] = useState(false), [step, setStep] = useState(0), [focus, setFocus] = useState('')
  const [tab, setTab] = useState('model'), [date, setDate] = useState(1), [question, setQuestion] = useState(0)
  const [copyText, setCopyText] = useState(''), [copyStatus, setCopyStatus] = useState('')
  const [size, setSize] = useState(() => { const value = hosted ? 16 : Number(preference('text-size')); return [14, 16, 18, 20].includes(value) ? value : 16 })
  const [mode, setMode] = useState('group'), [session, setSession] = useState('')
  const keyboard = useRef(false)
  const [decisionList, setDecisionList] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    store.load().then(answers => { if (live) { latest.current = answers; persisted.current = answers; setDrafts(answers); setSaved(answers); setReady(true) } }).catch(reason => setError(`Could not load decisions. ${String(reason)}`))
    const comments = bridge ? installComments(bridge) : undefined
    // The SDK has its own shadow tree. Presenter suppression must reach it too.
    const shadow = document.querySelector('[data-artifacts-comments]')?.shadowRoot
    const style = document.createElement('style')
    style.textContent = ':host([data-presenter]) *:focus,:host([data-presenter]) *:focus-visible{outline:none!important;box-shadow:none!important;text-decoration:none!important}'
    shadow?.append(style)
    return () => { live = false; comments?.destroy(); for (const timer of timers.current.values()) clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (!hosted) { document.documentElement.style.fontSize = `${size}px`; preference('text-size', String(size)) }
  }, [size])
  useEffect(() => {
    document.documentElement.dataset.presenter = String(present)
    document.querySelector('[data-artifacts-comments]')?.toggleAttribute('data-presenter', present)
  }, [present])
  useEffect(() => {
    function key(event: KeyboardEvent) {
      keyboard.current = true
      requestAnimationFrame(() => {
        let element = document.activeElement
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
        setFocus(element?.getAttribute('aria-label') || (element as HTMLInputElement)?.labels?.[0]?.textContent || element?.textContent?.trim().slice(0, 80) || 'Document')
      })
      if (!present || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('[role="dialog"]') || (event.target as HTMLElement).closest('input,textarea,select,[role="slider"],[role="tab"],[role="radio"],[contenteditable]')) return
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); setStep(value => Math.max(0, Math.min(stops.length - 1, value + (event.key === 'ArrowRight' ? 1 : -1)))) }
    }
    function pointer() { keyboard.current = false; setFocus('') }
    function focused() { if (keyboard.current) requestAnimationFrame(() => { const element = document.activeElement; setFocus(element?.getAttribute('aria-label') || element?.textContent?.trim().slice(0, 80) || 'Control') }) }
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', pointer); document.addEventListener('focusin', focused)
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', pointer); document.removeEventListener('focusin', focused) }
  }, [present])
  useEffect(() => {
    const reveal = ({ detail }: WindowEventMap['artifacts-anchor'] | WindowEventMap['artifacts-change']) => {
      const block = 'block' in detail ? detail.block ?? detail.key : detail.key
      if (!block) return
      if (/^(decision|vote):/.test(block)) { setPresent(false); setDecisionList(block); return }
      if (block === 'timeline') { setTab('dates'); setStep(1) }
      else { const index = stops.findIndex(stop => stop.id === block); if (index >= 0) setStep(index) }
    }
    window.addEventListener('artifacts-anchor', reveal)
    window.addEventListener('artifacts-change', reveal)
    return () => { window.removeEventListener('artifacts-anchor', reveal); window.removeEventListener('artifacts-change', reveal) }
  }, [])
  async function save(key: string) {
    clearTimeout(timers.current.get(key))
    const answer = latest.current[key]
    if (!ready || !answer || !valid(key, answer)) return
    const snapshot = { ...answer }
    // One queue prevents stale writes and duplicate blur/button appends.
    const pending = queue.current.catch(() => {}).then(async () => {
      if (JSON.stringify(persisted.current[key]) === JSON.stringify(snapshot)) return
      setStatuses(previous => ({ ...previous, [key]: 'Saving…' }))
      await store.save(key, snapshot)
      persisted.current = { ...persisted.current, [key]: snapshot }
      setSaved(persisted.current); setStatuses(previous => ({ ...previous, [key]: 'Saved' })); setError('')
    })
    queue.current = pending
    try { await pending } catch (reason) { setStatuses(previous => ({ ...previous, [key]: 'Not saved. Retry with Save decision.' })); setError(`Changes remain in this tab. ${String(reason)}`) }
  }
  function update(key: string, patch: Partial<Answer>) {
    latest.current = { ...latest.current, [key]: { ...(latest.current[key] ?? blank), ...patch } }
    setDrafts(latest.current); setStatuses(previous => ({ ...previous, [key]: 'Unsaved changes' }))
    clearTimeout(timers.current.get(key))
    // Never save on a keystroke. Only the final idle draft is eligible.
    timers.current.set(key, window.setTimeout(() => { void save(key) }, 900))
  }
  const editor = (key: string, instance = 'document') => <DecisionCard itemKey={key} instance={instance} drafts={drafts} update={update} save={save} status={statuses[key]} />
  async function copy() {
    const markdown = `# Garden plan decisions\n\nMode: ${mode === 'group' ? 'Group session (one recorder)' : 'Per person'}\nContext: ${session || 'Not supplied'}\n\n` + keys.map(item => `## ${item.label}\n${saved[item.key]?.choice ?? 'Not decided'}\n${saved[item.key]?.other ?? ''}\n${saved[item.key]?.notes ?? ''}`).join('\n\n')
    setCopyText(markdown)
    try { await navigator.clipboard.writeText(markdown); setCopyStatus('Copied saved decisions.') } catch { setCopyStatus('Clipboard unavailable. Select and copy the text below.') }
  }
  const visible = (id: string) => !present || stops[step].id === id
  if (decisionList) return <DecisionExample initialKey={decisionList} onClose={() => setDecisionList(null)} />
  return <>
    <header className="page-toolbar"><div className="toolbar"><strong>Garden plan workshop</strong><span className="caption">Fabricated example</span></div><div className="toolbar">
      {!hosted && <><label className="toolbar"><Type aria-hidden="true" />Text size<select aria-label="Text size" value={size} onChange={event => setSize(Number(event.target.value))}>{[14, 16, 18, 20].map(value => <option key={value} value={value}>{value}px</option>)}</select></label><Button type="button" variant="outline" onClick={() => { const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme }}><Moon aria-hidden="true" />Theme</Button></>}
      <Button type="button" variant="outline" onClick={() => { setStep(0); setPresent(value => !value) }}>{present ? <BookOpen aria-hidden="true" /> : <MonitorPlay aria-hidden="true" />}{present ? 'Document mode' : 'Presenter mode'}</Button>
      <Button type="button" variant="outline" onClick={() => { setPresent(false); setDecisionList('decision:options') }}>Decision list demo</Button>
      <Sheet>
        <SheetTrigger asChild><Button type="button" variant="outline">Questionnaire</Button></SheetTrigger>
        <SheetContent showCloseButton={false}>
          <SheetHeader>
            <SheetTitle>One decision at a time</SheetTitle>
            <SheetDescription>The same draft as the document, not another answer.</SheetDescription>
            <SheetClose asChild><Button type="button" variant="outline">Close</Button></SheetClose>
          </SheetHeader>
          <div className="sheet-body">
            <Progress aria-label="Questionnaire position" value={(question + 1) / keys.length * 100} />
            {editor(keys[question].key, 'focus')}
            <div className="toolbar">
              <Button type="button" variant="outline" disabled={question === 0} onClick={() => setQuestion(question - 1)}>Previous question</Button>
              <Button type="button" disabled={question === keys.length - 1} onClick={() => setQuestion(question + 1)}>Next question</Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>{present && <div className="toolbar presenter-navigation"><Button type="button" variant="outline" disabled={!step} onClick={() => setStep(step - 1)}>Previous stop</Button><span>{step + 1} / {stops.length} · {stops[step].label}</span><Button type="button" variant="outline" disabled={step === stops.length - 1} onClick={() => setStep(step + 1)}>Next stop</Button><span><Kbd>←</Kbd> <Kbd>→</Kbd> change stops</span><span role="status">{focus ? `Keyboard focus: ${focus}` : ''}</span></div>}</header>
    {error && <p role="alert" className="error">{error}</p>}
    <Card variant="work" asChild><main id="main" aria-label="Garden workshop document">
      <section data-artifact-key="broken" hidden={!visible('broken')}>
        <h1>What's broken today</h1>
        <p className="lead">Our garden plan lists tasks, but does not say who confirms them. We need a shared grouping and a clear watering owner.</p>
        <p>Start with the problem. Then compare the same tiny example in each option. All dates and tasks here are invented.</p>
        <div className="toolbar">
          <Users aria-hidden="true" />
          <label>Recording mode<select aria-label="Recording mode" value={mode} onChange={event => setMode(event.target.value)}>
            <option value="group">Group session</option><option value="person">Per person</option>
          </select></label>
        </div>
        <p>{mode === 'group' ? 'One recorder saves the group’s agreed decision. This is not a vote tally.' : 'Each verified person saves their own decisions. The host owns identity; answer-first visibility still applies.'}</p>
        <div className="field">
          <label htmlFor="session">Session date and attendees (summary context only)</label>
          <Textarea id="session" value={session} onChange={event => setSession(event.target.value)} placeholder="Example: 4 March, two garden volunteers" />
        </div>
        <p className="caption">This optional context stays in this tab and the Markdown summary. Declare a separate answer key if it must persist.</p>
        <Lanes />
      </section>
      <section data-artifact-key="grouping" hidden={!visible('grouping')}><h2>Group the work</h2><p>A <Glossary term="bed">A planting area containing related garden tasks.</Glossary> contains tasks. The box shows membership without arrows.</p><Tabs value={tab} onValueChange={setTab}><TabsList aria-label="Supporting examples"><TabsTrigger type="button" value="model">Contained tasks</TabsTrigger><TabsTrigger type="button" value="dates">Stated dates</TabsTrigger></TabsList><TabsContent value="model" forceMount hidden={tab !== 'model'}><div className="model"><Container label="Pea bed">{tasks.map(task => <ItemChip key={task.id} task={task} />)}</Container><ClientCard /></div></TabsContent><TabsContent value="dates" forceMount hidden={tab !== 'dates'}><div data-artifact-key="timeline"><h3>Only stated dates</h3><Slider aria-label="Stated task date" min={0} max={1} step={1} value={[date]} onValueChange={values => setDate(values[0])} /><DotTimeline through={date} /></div></TabsContent></Tabs><OptionPreviews />{editor('grouping')}</section>
      <section data-artifact-key="watering" hidden={!visible('watering')}><h2>Confirm watering</h2><p>Scheduled, assigned and completed mean different things. Pick who confirms the plan, not whether the work happened.</p><Lanes />{editor('watering')}</section>
      <section data-artifact-key="summary" hidden={!visible('summary')}>
        <h2>Decisions summary</h2>
        <Progress aria-label="Saved decisions" value={Object.keys(saved).length / keys.length * 100} />
        {!Object.keys(saved).length
          ? <Empty><EmptyDescription>No decisions saved yet. The document keeps unanswered questions open.</EmptyDescription></Empty>
          : keys.map(item => <div key={item.key} className="summary-item">
            <h3>{item.label}</h3><p>{saved[item.key]?.choice ?? 'Not decided'}</p>
            <p>{saved[item.key]?.other}</p><p>{saved[item.key]?.notes}</p>
          </div>)}
        <Button type="button" onClick={() => { void copy() }}><Copy aria-hidden="true" />Copy as Markdown</Button>
        <p role="status">{copyStatus}</p>
        {copyText && <div className="field">
          <label htmlFor="markdown">Saved decisions as Markdown</label>
          <Textarea id="markdown" readOnly value={copyText} onFocus={event => event.currentTarget.select()} />
        </div>}
        <p className="caption">Markdown is a convenience summary, not the authoritative export. Export from the host to retain verified recorder, server time, answer history and comments.</p>
      </section>
    </main></Card>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
