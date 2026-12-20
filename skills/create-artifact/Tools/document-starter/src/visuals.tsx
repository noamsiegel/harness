import { useState, type ReactNode } from 'react'
import { Sprout, Database, CircleHelp } from 'lucide-react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './components/ui/hover-card'
import { Item, ItemContent, ItemTitle } from './components/ui/item'
import { Marker, MarkerContent } from './components/ui/marker'

export const tasks = [
  { id: 'seed', date: '2027-03-04', label: 'Sow peas', minutes: 20 },
  { id: 'water', date: '2027-03-11', label: 'Water peas', minutes: 10 },
]
export function Glossary({ term, children }: { term: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <HoverCard open={open} onOpenChange={setOpen}><HoverCardTrigger asChild><button type="button" className="glossary" onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>{term} (definition)</button></HoverCardTrigger><HoverCardContent>{children}</HoverCardContent></HoverCard>
}
export function ItemChip({ task, inferred = false }: { task: typeof tasks[number]; inferred?: boolean }) {
  const [open, setOpen] = useState(false)
  return <HoverCard open={open} onOpenChange={setOpen}><HoverCardTrigger asChild><button type="button" onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)} className={`item-chip ${inferred ? 'inferred' : 'stored'}`}>
    {inferred ? <CircleHelp aria-hidden="true" /> : <Database aria-hidden="true" />}<span><strong>{task.label}</strong><span className="caption">{task.date} · {task.minutes} minutes · {inferred ? 'Inferred placement' : 'Stored plan'}</span></span>
  </button></HoverCardTrigger><HoverCardContent><strong>Fabricated planning record</strong><p>{task.id}: {task.label}, {task.minutes} minutes on {task.date}. {inferred ? 'The grouping is a proposal, not a stored fact.' : 'The supplied example explicitly states this task.'}</p></HoverCardContent></HoverCard>
}
export function Container({ label, children, inferred = false }: { label: string; children: ReactNode; inferred?: boolean }) {
  return <div className={`garden-container ${inferred ? 'inferred' : 'stored'}`}>
    <h4><Sprout aria-hidden="true" />{label}</h4>
    <p className="caption">{inferred ? 'Inferred grouping · not confirmed' : 'Stored example grouping'}</p>
    <Marker variant="separator"><MarkerContent>Included tasks</MarkerContent></Marker>
    <div className="stack">{children}</div>
  </div>
}
export function ClientCard() {
  return <Item variant="outline"><ItemContent><ItemTitle>Volunteer view · March</ItemTitle><p>Pea bed: sowing and watering</p><p><strong>30 minutes</strong> of stated work. Not an estimate of the whole garden.</p></ItemContent></Item>
}
export function OptionPreviews() {
  return <div className="small-multiples" aria-label="Option previews"><div><h3>By bed</h3><p>Keep related work together.</p><Container label="Pea bed" inferred>{tasks.map(task => <ItemChip key={task.id} task={task} inferred />)}</Container></div><div><h3>By task</h3><p>Keep each kind of work separate.</p>{tasks.map(task => <Container key={task.id} label={task.label} inferred><ItemChip task={task} inferred /></Container>)}</div></div>
}
export function DotTimeline({ through }: { through: number }) {
  return <figure aria-label="Stated task dates only"><div className="dot-timeline">{tasks.slice(0, through + 1).map(task => <div key={task.id}><span className="dot" aria-hidden="true"/><strong>{task.date}</strong><span>{task.label}</span><span>{task.minutes} minutes</span></div>)}</div><figcaption>No connecting path: nothing is stated between these dates.</figcaption></figure>
}
export function Lanes() {
  return <div className="lanes"><div className="stored"><strong>Stored plan</strong><p>Sowing is scheduled.</p></div><div className="inferred"><strong>Inferred placement</strong><p>Both tasks could belong to the pea bed.</p></div><div><strong>Completed work</strong><p>Unknown. A plan is not proof of completion.</p></div></div>
}
