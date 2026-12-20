import assert from 'node:assert/strict'
import config from '../checks.json'

export function lint(text: string, kind: 'terms' | 'privacy') {
  const patterns = config[kind]
  for (const rule of patterns) {
    const expression = new RegExp(rule.pattern, rule.flags)
    assert(!expression.test(text), rule.reason)
  }
}
// Check editable copy and accessible labels without scanning minified dependency code.
if (!process.argv.includes('--privacy')) {
  const copy = (await Promise.all(['src/main.tsx', 'src/visuals.tsx', 'answer-keys.json'].map(path => Bun.file(path).text()))).join('\n')
  lint(copy, 'terms')
}
if (!process.argv.includes('--terms')) lint(await Bun.file('dist/index.html').text(), 'privacy')
console.log('PASS: configurable terminology/privacy checks.')
