import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import keys from '../answer-keys.json'
import config from '../checks.json'
import { resolveTarget } from './target'
import { decisionChecks } from './decision-check'
import { measureLayout } from '../../app/scripts/shots'

const args = process.argv.slice(2)
const target = resolveTarget(args)

const session = await chromium.launch()
const page = await session.newPage()
const out = process.env.ARTIFACTS_SHOTS ?? '/tmp/document-starter-shots'
await mkdir(out, { recursive: true })
async function browser(command: string, code = '', ..._options: string[]) {
  if (command === 'goto') { await page.goto(code); return }
  if (command === 'finish') { await session.close(); return }
  if (command !== 'run-code') throw new Error(`Unsupported browser operation: ${command}`)
  const result = await new Function('page', `return (${code})(page)`)(page)
  const stdout = typeof result === 'string' ? result : JSON.stringify(result)
  const encoded = stdout?.match(/DECISION_GATES:([A-Za-z0-9+/=]+)/)?.[1]
  if (encoded) {
    const reports = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as { name: string; report: { issues: unknown[] }; hostReport: { issues: unknown[] } | null }[]
    await writeFile(resolve(out, 'gates.json'), JSON.stringify(reports, null, 2))
    for (const report of reports) await writeFile(resolve(out, `${report.name}.json`), JSON.stringify(report, null, 2))
    const failures = reports.filter(value => value.report.issues.length || value.hostReport?.issues.length)
    console.log(`${reports.length} decision-list captures; ${failures.length} failed layout/axe gates`)
    if (failures.length) throw new Error(JSON.stringify(failures))
  } else if (stdout) console.log(stdout)
}

async function checks(page: Page, hosted: boolean, url: string, shots: string, manifest: typeof keys, rules: typeof config) {
  let count = 0
  const check = (value: unknown, message: string) => { if (!value) throw new Error(message); count++ }
  let writes = 0
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/answers')) writes++ })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(url)
  const surface = hosted ? page.frameLocator('iframe[title]') : page
  await surface.locator('#main').waitFor()
  await surface.locator('#document-grouping-notes').waitFor()
  if (!hosted) {
    await page.evaluate(() => localStorage.removeItem('garden-workshop:answers'))
    await page.reload()
  }
  const main = surface.locator('#main')
  const ids = await surface.locator('body').evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(element => element.id)
    const keys = [...document.querySelectorAll('[data-artifact-key]')].map(element => element.getAttribute('data-artifact-key'))
    return { ids, keys }
  })
  check(ids.ids.length === new Set(ids.ids).size, 'Duplicate DOM id')
  check(ids.keys.length === new Set(ids.keys).size, 'Duplicate canonical key')
  for (const item of manifest) check(ids.keys.filter(key => key === item.key).length === 1, `Missing canonical answer key ${item.key}`)
  const rendered = await surface.locator('body').evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: node => node.parentElement?.closest('script,style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
    const text: string[] = []; let node: Node | null
    while ((node = walker.nextNode())) text.push(node.textContent ?? '')
    for (const element of document.querySelectorAll('[aria-label],[title],[placeholder]')) for (const attr of ['aria-label', 'title', 'placeholder']) text.push(element.getAttribute(attr) ?? '')
    return text.join(' ')
  })
  for (const rule of rules.terms) check(!new RegExp(rule.pattern, rule.flags).test(rendered), rule.reason)
  const group = surface.locator('[data-artifact-key="grouping"]')
  const notes = surface.locator('#document-grouping-notes')
  if (hosted) {
    await group.getByRole('radio', { name: 'Other', exact: true }).click()
    await surface.locator('#document-grouping-other').fill('')
  }
  await notes.fill('Notes without a choice')
  await notes.blur()
  check(await group.getByRole('button', { name: 'Save decision', exact: true }).isDisabled(), 'Incomplete choice must not be saveable')
  if (hosted) {
    await page.waitForTimeout(1000)
    check(writes === 0, 'An incomplete choice must append no answers, even after idle')
  }
  await group.getByRole('radio', { name: 'By bed', exact: true }).click()
  await notes.fill('Synthetic shared decision notes')
  if (hosted) check(writes === 0, 'Editing notes must not save on a keystroke')
  await group.getByRole('button', { name: 'Save decision', exact: true }).click()
  await group.getByText('Saved', { exact: true }).waitFor()
  if (hosted) {
    const before = writes
    await group.getByRole('button', { name: 'Save decision', exact: true }).click()
    check(writes === before, 'An unchanged explicit save must not append history')
  }
  await page.reload()
  await surface.locator('#document-grouping-notes').waitFor()
  check(await surface.locator('#document-grouping-notes').inputValue() === 'Synthetic shared decision notes', 'Save/reload lost notes')
  check(await group.getByRole('radio', { name: 'By bed', exact: true }).getAttribute('aria-checked') === 'true', 'Save/reload lost choice')
  await surface.getByRole('button', { name: 'Questionnaire', exact: true }).click()
  await surface.locator('#focus-grouping-notes').fill('Shared unsaved draft')
  check(await surface.locator('#document-grouping-notes').inputValue() === 'Shared unsaved draft', 'Questionnaire must share unsaved state')
  const copies = await surface.locator('body').evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(element => element.id)
    const keys = [...document.querySelectorAll('[data-artifact-key]')].map(element => element.getAttribute('data-artifact-key'))
    return { unique: ids.length === new Set(ids).size && keys.length === new Set(keys).size, copies: document.querySelectorAll('[data-artifact-copy="grouping"]').length }
  })
  check(copies.unique && copies.copies === 1, 'Repeated editors need unique ids, shared drafts and one canonical key')
  await surface.getByRole('button', { name: 'Close', exact: true }).click()
  await surface.getByRole('dialog').waitFor({ state: 'hidden' })
  if (hosted) {
    await group.getByText('Saved', { exact: true }).waitFor()
    await page.route('**/items/grouping/answers', route => route.fulfill({ status: 503, body: 'Synthetic save rejection' }), { times: 1 })
    await notes.fill('Synthetic retry decision notes')
    await notes.blur()
    await group.getByText('Not saved. Retry with Save decision.', { exact: true }).waitFor()
    check(await notes.inputValue() === 'Synthetic retry decision notes', 'A rejected save must retain the shared draft')
    await group.getByRole('button', { name: 'Save decision', exact: true }).click()
    await group.getByText('Saved', { exact: true }).waitFor()
    check(await notes.inputValue() === 'Synthetic retry decision notes', 'Retry must save the retained draft')
  }
  // A stored anchor reveals its hidden tab before the SDK re-resolves it.
  await main.evaluate(() => window.dispatchEvent(new CustomEvent('artifacts-anchor', { detail: { commentId: 1, block: 'timeline', key: null, quote: 'Only stated dates', detached: false } })))
  await surface.getByRole('heading', { name: 'Only stated dates' }).waitFor({ state: 'visible' })
  check(await surface.getByRole('heading', { name: 'Only stated dates' }).isVisible(), 'Anchor event did not reveal hidden tab')
  if (hosted) {
    check(await surface.getByRole('combobox', { name: 'Text size', exact: true }).count() === 0, 'Document must not override host text control')
    for (const [size, label] of [[14, 'Small'], [16, 'Default'], [18, 'Large'], [20, 'Larger'], [16, 'Default']] as const) {
      await page.getByRole('button', { name: 'Account and appearance', exact: true }).click()
      await page.getByRole('menuitemradio', { name: `${label} (${size}px)`, exact: true }).click()
      await page.getByRole('menu').waitFor({ state: 'hidden' })
      await page.frames().find(frame => frame.url().includes('/files/'))!.waitForFunction(size => getComputedStyle(document.documentElement).fontSize === `${size}px`, size)
      check(await surface.locator('html').evaluate(element => getComputedStyle(element).fontSize) === `${size}px`, 'Host text size must control the document root')
    }
    check(await main.evaluate(() => { try { localStorage.getItem('probe'); return false } catch { return true } }), 'Hosted frame must keep an opaque origin')
    const title = surface.getByRole('heading', { name: 'Only stated dates' })
    await title.evaluate(element => { const range = document.createRange(); range.selectNodeContents(element); const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range); document.dispatchEvent(new Event('selectionchange')) })
    await surface.getByRole('button', { name: 'Comment', exact: true }).click()
    await surface.getByLabel('Your comment', { exact: true }).fill('Synthetic anchored garden comment')
    await surface.getByRole('button', { name: 'Save comment', exact: true }).click()
    await surface.getByText('Synthetic anchored garden comment', { exact: true }).first().waitFor()
    await surface.getByRole('button', { name: 'Close comments' }).click()
    await page.reload()
    await surface.getByRole('button', { name: 'Comments', exact: true }).click()
    await surface.locator('[data-artifacts-comments]').getByRole('button').filter({ hasText: 'Only stated dates' }).click()
    await surface.getByRole('heading', { name: 'Only stated dates' }).waitFor({ state: 'visible' })
    check(await surface.getByRole('heading', { name: 'Only stated dates' }).isVisible(), 'Stored comment did not reveal its canonical tab')
    check(await surface.getByText('Synthetic anchored garden comment', { exact: true }).first().isVisible(), 'Comment lost after reload')
    await surface.getByRole('button', { name: 'Close comments' }).click()
  }
  await surface.getByRole('button', { name: 'Presenter mode', exact: true }).click()
  await surface.getByRole('button', { name: 'Next stop', exact: true }).click()
  await page.keyboard.press('ArrowRight')
  await surface.getByRole('heading', { name: 'Confirm watering', exact: true }).waitFor({ state: 'visible' })
  check(await surface.getByRole('heading', { name: 'Confirm watering', exact: true }).isVisible(), 'Arrow navigation did not advance presenter stop')
  // Check pointer focus and keyboard focus, including SDK shadow-root controls.
  const decorated = () => surface.locator('body').evaluate(() => {
    const roots: (Document | ShadowRoot)[] = [document]
    for (const element of document.querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot)
    return roots.flatMap(root => [...root.querySelectorAll(':focus,:focus-visible')]).filter(element => {
      const css = getComputedStyle(element)
      return (css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0) || (css.boxShadow !== 'none' && !css.boxShadow.split(/,(?![^()]*\))/).every(shadow => shadow.includes('rgba(0, 0, 0, 0)')))
    }).map(element => { const css = getComputedStyle(element); return { control: element.outerHTML.slice(0, 120), outline: css.outline, shadow: css.boxShadow } })
  })
  await surface.getByRole('button', { name: 'Previous stop', exact: true }).click()
  for (const tab of ['Contained tasks', 'Stated dates']) {
    await surface.getByRole('tab', { name: tab, exact: true }).click()
    for (const control of await surface.locator('button,input,textarea,select,[role="slider"]').all()) {
      if (!await control.isVisible() || !await control.isEnabled()) continue
      const safeClick = await control.evaluate(element =>
        !element.matches('select,[role="radio"]') &&
        !['Next stop', 'Previous stop', 'Document mode', 'Decision list demo', 'Questionnaire', 'Save decision', 'Copy as Markdown', 'Comments'].includes(element.textContent?.trim() ?? ''))
      if (safeClick) { await control.click(); const issues = await decorated(); check(issues.length === 0, `Presenter pointer outline/ring: ${JSON.stringify(issues)}`) }
      await control.focus()
      await page.keyboard.press('Tab')
      const issues = await decorated()
      check(issues.length === 0, `Presenter keyboard outline/ring: ${JSON.stringify(issues)}`)
    }
  }
  await surface.getByText(/Keyboard focus:/).waitFor()
  check(await surface.getByText(/Keyboard focus:/).isVisible(), 'Presenter must describe keyboard focus in its toolbar')
  await surface.getByRole('button', { name: 'Document mode', exact: true }).click()
  await page.keyboard.press('Tab')
  const ring = await surface.locator('body').evaluate(() => {
    let element = document.activeElement
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
    if (!element) return false
    const css = getComputedStyle(element)
    return css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0 || css.boxShadow !== 'none'
  })
  check(ring, 'Document Tab must show keyboard focus')
  if (!hosted) {
    // Clipboard denied in the real sandbox too; exercise the selectable fallback.
    // The local server denies clipboard-write, matching the opaque host's denial.
    await surface.getByRole('button', { name: 'Copy as Markdown', exact: true }).click()
    check((await surface.getByLabel('Saved decisions as Markdown', { exact: true }).inputValue()).includes('By bed'), 'Markdown fallback missing saved decision')
  }
    await surface.getByRole('tab', { name: 'Contained tasks', exact: true }).click()
  const summary = `PASS: ${count} ${hosted ? 'Worker-hosted' : 'standalone'} interaction/focus/anchor checks`
  async function capture(mode: string, theme: string) {
    await page.mouse.move(0, 0)
    // Let stock hover cards close after the interaction checks.
    await page.waitForTimeout(350)
    await page.screenshot({ path: `${shots}/${hosted ? 'hosted-' : ''}${mode}-${theme}.png` })
  }
  for (const theme of ['light', 'dark']) {
    if (hosted) {
      await page.getByRole('button', { name: 'Account and appearance', exact: true }).click()
      const toggle = page.getByRole('menuitem', { name: `Use ${theme} theme`, exact: true })
      if (await toggle.count()) await toggle.click()
      else await page.keyboard.press('Escape')
      await page.getByRole('menu').waitFor({ state: 'hidden' })
      await page.frames().find(frame => frame.url().includes('/files/'))!.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme)
    } else await surface.locator('html').evaluate((element, theme) => { element.setAttribute('data-theme', theme) }, theme)
    // Stock controls transition for 150ms. Measure settled colors, not interpolation.
    await page.waitForTimeout(250)
    await surface.locator('body').evaluate(() => window.scrollTo(0, 0))
    await capture('document', theme)
    await surface.getByRole('button', { name: 'Presenter mode', exact: true }).click()
    await capture('presenter', theme)
    await surface.getByRole('button', { name: 'Next stop', exact: true }).click()
    await surface.getByRole('heading', { name: 'Group the work', exact: true }).waitFor({ state: 'visible' })
    await surface.locator('body').evaluate(() => window.scrollTo(0, 0))
    await capture('presenter-model', theme)
    await surface.getByRole('button', { name: 'Document mode', exact: true }).click()
  }
  return summary
}

const preview = args.includes('--preview')
const definition = preview ? undefined : await Bun.file(resolve(import.meta.dir, '../bundle/artifact.json')).json()
const hostUrl = preview ? undefined : target.host ?? `${target.url}/a/${definition.id}`
const html = preview ? await Bun.file('dist/index.html').text() : ''
const server = hostUrl ? undefined : Bun.serve({ hostname: 'localhost', port: 0, fetch: () => new Response(html, { headers: { 'Content-Type': 'text/html', 'Permissions-Policy': 'clipboard-write=()' } }) })
const url = hostUrl ?? `http://localhost:${server!.port}`
try {
  await browser('goto', url)
  if (args.includes('--decisions')) {
    const axe = await Bun.file(resolve(import.meta.dir, '../node_modules/axe-core/axe.min.js')).text()
    await browser('run-code', `async page => {
      ${hostUrl ? `await page.frameLocator('iframe[title]').getByRole('button', {name:'Decision list demo',exact:true}).waitFor();` : ''}
      const target = ${!!hostUrl} ? page.frames().find(frame => frame.url().includes('/files/')) : page;
      await target.evaluate(${JSON.stringify(axe)});
      ${hostUrl ? `await page.evaluate(${JSON.stringify(axe)});` : ''}
      return await (${decisionChecks.toString()})(page, ${!!hostUrl}, ${JSON.stringify(out)}, ${measureLayout.toString()});
    }`, '--full', '--timeout', '120000')
  } else {
  await browser('run-code', `async page => { const checks = ${checks.toString()}; return await checks(page, ${!!hostUrl}, ${JSON.stringify(url)}, ${JSON.stringify(out)}, ${JSON.stringify(keys)}, ${JSON.stringify(config)}); }`)
  const axe = await Bun.file(resolve(import.meta.dir, '../node_modules/axe-core/axe.min.js')).text()
  await browser('run-code', `async page => {
    const target = ${!!hostUrl} ? page.frames().find(frame => frame.url().includes('/files/')) : page;
    await target.evaluate(${JSON.stringify(axe)});
    let audits = 0;
    const surface = ${!!hostUrl} ? page.frameLocator('iframe[title]') : page;
    for (const theme of ['light','dark']) {
      if (${!!hostUrl}) {
        await page.getByRole('button',{name:'Account and appearance',exact:true}).click();
        const toggle=page.getByRole('menuitem',{name:'Use '+theme+' theme',exact:true});
        if(await toggle.count()) await toggle.click(); else await page.keyboard.press('Escape');
        await page.getByRole('menu').waitFor({state:'hidden'});
        await target.waitForFunction(theme=>document.documentElement.dataset.theme===theme,theme);
      }
      else await surface.locator('html').evaluate((element,theme)=>element.setAttribute('data-theme',theme),theme);
      await page.waitForTimeout(250);
      for (const mode of ['document','presenter']) {
        if(mode==='presenter') await surface.getByRole('button',{name:'Presenter mode',exact:true}).click();
        const results = await target.evaluate(async () => (await axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa']}})).violations);
        if (results.length) throw new Error(JSON.stringify(results.map(({id,impact,nodes}) => ({id,impact,targets:nodes.map(n=>n.target)}))));
        audits++;
        if(mode==='presenter') await surface.getByRole('button',{name:'Document mode',exact:true}).click();
      }
    }
    return 'PASS: '+audits+' axe WCAG A/AA audits, no violations';
  }`)
  }
} finally {
  try { await browser('finish') } finally { await server?.stop(true) }
}
