import assert from 'node:assert/strict'
import { mkdir, readdir } from 'node:fs/promises'
import keys from '../answer-keys.json'
import { decisionKey, voteKey } from '../../app/src/lib/decision-list'
import decisionExamples from '../decision-examples.json'
import { validRevisions } from '../../app/sdk/revisions'

const exampleKeys = decisionExamples.flatMap(item => [decisionKey(item.key), voteKey(item.key)].map(key => ({
  key, label: item.title,
  schema: { type: 'object', properties: {
    status: { type: 'string', enum: ['Decided', 'Deferred'] },
    option: { type: 'string' }, comment: { type: 'string' }, reason: { type: 'string' },
  }, required: ['status', 'option', 'comment', 'reason'], additionalProperties: false },
})))
assert.equal(new Set([...keys, ...exampleKeys].map(item => item.key)).size, keys.length + exampleKeys.length, 'Duplicate answer key')

assert.equal(new Set(keys.map(item => item.key)).size, keys.length, 'Duplicate answer key')
for (const item of keys) {
  assert(item.key && item.label && item.choices.length > 0, 'Every answer key declares choices')
  assert.equal(new Set(item.choices).size, item.choices.length, 'Duplicate choice')
}
assert.deepEqual(await readdir('dist'), ['index.html'], 'Exactly one self-contained HTML file')
const revisions = Bun.file('revisions.json')
const revisionText = await revisions.exists() ? await revisions.text() : undefined
if (revisionText !== undefined) assert(validRevisions(JSON.parse(revisionText)), 'Invalid author-declared revisions.json')
await mkdir('bundle/files', { recursive: true })
await Bun.write('bundle/files/index.html', Bun.file('dist/index.html'))
if (revisionText !== undefined) await Bun.write('bundle/files/revisions.json', revisionText)
await Bun.write('bundle/items.jsonl', keys.map(item => JSON.stringify({
  ...item,
  schema: {
    type: 'object',
    properties: {
      choice: { type: 'string', enum: item.choices },
      notes: { type: 'string' },
      other: { type: 'string' },
    },
    required: ['choice', 'notes', 'other'],
    additionalProperties: false,
  },
})).join('\n') + '\n')
await Bun.write('bundle/items.jsonl', await Bun.file('bundle/items.jsonl').text() + exampleKeys.map(item => JSON.stringify(item)).join('\n') + '\n')
await Bun.write('bundle/artifact.json', JSON.stringify({
  id: 'garden-workshop', kind: 'document', title: 'Synthetic garden workshop',
  description: 'Fabricated document starter. No real people or records.',
  entry: 'index.html', allow: ['dev@example.com'],
  ...(revisionText !== undefined ? { files: { 'revisions.json': {} } } : {}),
}, null, 2) + '\n')
console.log('PASS: bundle generated from answer-keys.json; one HTML entry.')
