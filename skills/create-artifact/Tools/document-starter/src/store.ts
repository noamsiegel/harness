import { createAnswerStore } from '@artifact-sdk'
import keys from '../answer-keys.json'

export type Answer = { choice: string; notes: string; other: string }
export const hosted = parent !== window && new URLSearchParams(location.hash.slice(1)).has('artifacts-host')
const prefix = 'garden-workshop:'
const memory = new Map<string, string>()
let memoryOnly = false
// Opaque standalone previews may deny storage. Hosted answers never use this adapter.
export function preference(key: string, value?: string): string | null {
  try {
    if (memoryOnly) return value === undefined ? memory.get(key) ?? null : (memory.set(key, value), value)
    if (value !== undefined) localStorage.setItem(prefix + key, value)
    return localStorage.getItem(prefix + key)
  } catch {
    if (value !== undefined) memory.set(key, value)
    memoryOnly = true
    return memory.get(key) ?? null
  }
}
export function valid(key: string, answer: Answer) {
  return keys.find(item => item.key === key)?.choices.includes(answer.choice) &&
    typeof answer.notes === 'string' && typeof answer.other === 'string' &&
    (answer.choice !== 'Other' || !!answer.other.trim())
}
function localStore() {
  return {
    async load(): Promise<Record<string, Answer>> {
      const raw = preference('answers')
      const answers: Record<string, Answer> = raw ? JSON.parse(raw) : {}
      for (const [key, answer] of Object.entries(answers)) {
        if (!answer || !valid(key, answer)) throw new Error('Saved decisions are invalid. They have not been overwritten.')
      }
      return answers
    },
    async save(key: string, answer: Answer) {
      if (!valid(key, answer)) throw new Error('Choose a declared decision and explain Other.')
      const answers = await this.load()
      preference('answers', JSON.stringify({ ...answers, [key]: answer }))
    },
  }
}
const hostedStore = hosted ? createAnswerStore<Answer>() : undefined
export const store = hostedStore ?? localStore()
export const bridge = hostedStore?.bridge
