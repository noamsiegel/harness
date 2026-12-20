import type { ReactNode } from 'react'
import { Button } from '../../../app/src/components/ui/button'
import { Badge } from '../../../app/src/components/ui/badge'
import { Heading, Text } from '../../../app/src/components/ui/typography'
import { Label } from '../../../app/src/components/ui/label'
import { NativeSelect, NativeSelectOption } from '../../../app/src/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../app/src/components/ui/table'

export type DecisionVote = { person: string; vote: string; comment: string }
export function WhoVotedWhat({ votes, unavailable }: { votes: DecisionVote[]; unavailable?: string }) {
  return <section aria-label="Who voted what" className="space-y-2"><Heading>Who voted what</Heading>
    {unavailable && <Text as="p">{unavailable}</Text>}
    {votes.length ? <Table variant="comparison"><TableHeader><TableRow><TableHead variant="comparison">Person</TableHead><TableHead variant="comparison">Vote</TableHead><TableHead variant="comparison">Comment</TableHead></TableRow></TableHeader><TableBody>{votes.map((vote, index) => <TableRow key={`${vote.person}-${index}`}><TableHead variant="comparison" scope="row">{vote.person}</TableHead><TableCell variant="comparison">{vote.vote}</TableCell><TableCell variant="comparison">{vote.comment || 'No comment'}</TableCell></TableRow>)}</TableBody></Table> : <Text as="p">No recorded votes. A vote round is optional.</Text>}
  </section>
}
export type DecisionOption = { label: string; description: string; source?: ReactNode }
export type DecisionExampleLine = { id: string; date: string; description: string; cents: number; outcomes: string[]; match?: string }
export function OptionDecision({ options, lines = [], selected, onChoose }: { options: DecisionOption[]; lines?: DecisionExampleLine[]; selected: string; onChoose: (option: string) => void }) {
  const differing = lines.filter(line => new Set(line.outcomes).size > 1)
  return <section aria-label="Decision options" className="space-y-4"><Heading>Options</Heading><Text as="p">{differing.length ? 'Examples where the options differ.' : 'Choose the option to record.'}</Text>
    {options.map((option, index) => <div key={option.label} className="space-y-3 rounded-lg border p-4"><Button type="button" variant={selected === option.label ? 'secondary' : 'outline'} aria-pressed={selected === option.label} className="h-auto w-full justify-start whitespace-normal p-3 text-left" onClick={() => onChoose(option.label)}>{option.label}</Button><Text as="p">{option.description}</Text>{option.source}
      {!!differing.length && <Table variant="comparison"><TableHeader><TableRow><TableHead>Description</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Outcome</TableHead></TableRow></TableHeader><TableBody>{differing.map(line => <TableRow key={line.id}><TableHead scope="row"><Text as="p">{line.description}</Text><Text as="p" size="caption" tone="muted">{line.id} · {line.date}</Text></TableHead><TableCell className="text-right tabular-nums">{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(line.cents / 100)}</TableCell><TableCell><Badge variant="secondary" className="h-auto whitespace-normal">{line.outcomes[index]}</Badge>{line.match && <Text as="p" size="caption">{line.match}. Amount/date match, not a recorded link.</Text>}</TableCell></TableRow>)}</TableBody></Table>}
    </div>)}
  </section>
}
export function BinaryDecision({ evidence, yes = 'Yes', no = 'No', selected, reasons, reason, onChoose, onReason }: { evidence: ReactNode; yes?: string; no?: string; selected: string; reasons: string[]; reason: string; onChoose: (option: string) => void; onReason: (reason: string) => void }) {
  return <section aria-label="Binary decision" className="space-y-4"><Heading>Evidence</Heading>{evidence}<div className="grid grid-cols-2 gap-4"><Button type="button" size="lg" aria-pressed={selected === yes} variant={selected === yes ? 'default' : 'outline'} className="h-auto whitespace-normal p-4" onClick={() => onChoose(yes)}>{yes}</Button><Button type="button" size="lg" aria-pressed={selected === no} variant={selected === no ? 'default' : 'outline'} className="h-auto whitespace-normal p-4" onClick={() => onChoose(no)}>{no}</Button></div>{selected === no && <div className="space-y-2"><Label htmlFor="binary-reason">Why no?</Label><NativeSelect id="binary-reason" value={reason} onChange={event => onReason(event.target.value)}><NativeSelectOption value="">Choose a reason</NativeSelectOption>{reasons.map(value => <NativeSelectOption key={value}>{value}</NativeSelectOption>)}</NativeSelect></div>}</section>
}
export function ConfirmDecision({ proposal, onConfirm, onReopen, disabled = false }: { proposal: ReactNode; onConfirm: () => void; onReopen: () => void; disabled?: boolean }) {
  return <section aria-label="Agreed proposal" className="space-y-4"><Heading>Confirm the agreed proposal</Heading>{proposal}<div className="flex flex-wrap gap-3"><Button type="button" size="lg" disabled={disabled} onClick={onConfirm}>Confirm</Button><Button type="button" size="lg" variant="outline" disabled={disabled} onClick={onReopen}>Reopen</Button></div></section>
}
