import type { Page } from '@playwright/test'
import type { measureLayout } from '../../app/scripts/shots.ts'

// Serialized into the browser skill's owned client by verify.ts.
export async function decisionChecks(page: Page, hosted: boolean, shots: string, measure: typeof measureLayout, dimensions = [1280, 1920, 2560].flatMap(width => [1, 1.5].map(zoom => [width, width === 1280 ? 800 : width === 1920 ? 1080 : 1440, zoom]))) {
  const surface = hosted ? page.frameLocator('iframe[title]') : page
  const frame = hosted ? page.frames().find(frame => frame.url().includes('/files/'))! : page
  const assert = (value: unknown, message: string) => { if (!value) throw new Error(message) }
  const heading = surface.getByRole('heading', { level: 1 })
  await surface.getByRole('button', { name: 'Decision list demo', exact: true }).click()
  await heading.filter({ hasText: 'How should we group' }).waitFor()
  const body = surface.locator('article')
  assert(await body.getByRole('region', { name: 'Who voted what', exact: true }).isVisible(), 'Votes must always be visible')
  assert(await body.getByRole('row', { name: /Shared check/ }).count() === 0, 'Identical outcome lines must not be repeated')
  await body.getByRole('button', { name: 'By bed', exact: true }).click()
  await body.getByLabel('Comment (optional)').fill('Synthetic recorded note')
  await body.getByRole('button', { name: 'Decide', exact: true }).click()
  await body.getByText(/^(Saved|Already saved)$/).waitFor()
  assert((await heading.textContent())!.includes('How should we group'), 'Group save must not advance')
  await body.getByRole('button', { name: 'By task', exact: true }).click()
  const dirty = 'Unsaved change: By task. Recorded: Decided: By bed'
  await body.getByText(dirty, { exact: true }).waitFor()
  assert(await surface.getByRole('navigation', { name: 'Decision items' }).getByText(dirty, { exact: true }).isVisible(), 'Sidebar must retain recorded and unsaved values')
  await surface.getByRole('navigation', { name: 'Decision navigation' }).getByRole('button', { name: 'Read back', exact: true }).click()
  await surface.getByRole('region', { name: 'Read back decisions' }).getByText(dirty, { exact: true }).waitFor()
  assert(await surface.getByRole('cell', { name: 'Synthetic recorded note', exact: true }).isVisible(), 'Read back must show the recorded comment')
  await surface.getByRole('navigation', { name: 'Decision items' }).getByRole('button', { name: /How should we group/ }).click()
  await body.getByLabel('Comment (optional)').focus()
  await page.keyboard.press('ArrowRight')
  assert((await heading.textContent())!.includes('How should we group'), 'Typing must not trigger a decision')
  await body.getByLabel('Comment (optional)').blur()
  await surface.getByRole('button', { name: 'Solo review', exact: true }).click()
  // Seed a positive solo binary answer so a repeated run starts with its reason hidden.
  await surface.getByRole('navigation', { name: 'Decision items' }).getByRole('button', { name: /Should we replace/ }).click()
  await body.getByRole('button', { name: 'Yes', exact: true }).click()
  await heading.filter({ hasText: 'Keep the agreed' }).waitFor()
  await surface.getByRole('navigation', { name: 'Decision items' }).getByRole('button', { name: /How should we group/ }).click()
  await surface.locator('body').press('ArrowRight')
  await heading.filter({ hasText: 'Should we replace' }).waitFor()
  assert(await body.getByLabel('Why no?', { exact: true }).count() === 0, 'Reason picker must start hidden')
  await surface.locator('body').press('ArrowLeft')
  await body.getByLabel('Why no?', { exact: true }).waitFor()
  assert((await heading.textContent())!.includes('Should we replace'), 'No needs a reason before advancing')
  await body.getByLabel('Why no?', { exact: true }).selectOption({ label: 'Repair instead' })
  await heading.filter({ hasText: 'Keep the agreed' }).waitFor()
  await surface.locator('body').press('z')
  await heading.filter({ hasText: 'Should we replace' }).waitFor()
  await body.getByText(/Recorded: Decided: No/).waitFor()
  await surface.locator('body').press('s')
  await heading.filter({ hasText: 'Keep the agreed' }).waitFor()
  await body.getByRole('button', { name: 'Confirm', exact: true }).click()
  await heading.filter({ hasText: 'Confirm the seed' }).waitFor()
  const amount = body.getByRole('spinbutton')
  await body.getByRole('button', { name: /^Open Alex \(fabricated\) source for Order amount:/ }).click()
  await body.getByText('Fabricated order quote, page 1: Final seed order: $24.00.', { exact: true }).waitFor()
  await body.getByRole('button', { name: /^Use Alex \(fabricated\) Order amount: \$24.00/ }).click()
  assert(await amount.inputValue() === '24.00', 'Field adoption must retain cents while editing dollars')
  await body.getByRole('button', { name: /^Save and next/ }).click()
  await heading.filter({ hasText: 'Read back' }).waitFor()
  await surface.getByRole('cell', { name: 'Decided: $24.00', exact: true }).waitFor()
  await surface.getByRole('cell', { name: /Recorded: Decided: No \(Repair instead\)/ }).waitFor()
  await surface.getByRole('button', { name: 'Group call', exact: true }).click()
  const reports: unknown[] = []
  for (const [width, height, zoom] of dimensions) {
    await page.setViewportSize({ width, height })
    await page.evaluate(zoom => { document.documentElement.style.zoom = String(zoom) }, zoom)
    for (const [key, title] of [['options', 'How should we group'], ['binary', 'Should we replace'], ['confirm', 'Keep the agreed'], ['field', 'Confirm the seed'], ['readback', 'Read back']]) {
      if (key === 'readback') await surface.getByRole('navigation', { name: 'Decision navigation' }).getByRole('button', { name: 'Read back', exact: true }).press('Enter')
      else await surface.getByRole('navigation', { name: 'Decision items' }).getByRole('button', { name: new RegExp(title) }).press('Enter')
      await heading.filter({ hasText: title }).waitFor()
      if (key === 'binary') await body.getByRole('button', { name: 'No', exact: true }).press('Enter')
      await frame.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => undefined)))
      })
      const rowAlignment = await frame.evaluate(() => [...document.querySelectorAll('section[aria-label="Who voted what"] tr, section[aria-label="Read back decisions"] tr')].map(row => {
        const tops = [...row.children].map(cell => {
          const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
          let text: Node | null
          while ((text = walker.nextNode())) {
            if (!text.textContent?.trim()) continue
            const range = document.createRange()
            range.selectNodeContents(text)
            return range.getBoundingClientRect().top
          }
          throw new Error('A decision table cell has no readable text')
        })
        return { text: row.textContent, tops, spread: Math.max(...tops) - Math.min(...tops) }
      }))
      assert(rowAlignment.length > 0 && rowAlignment.every(row => row.spread <= 1), `Decision table text must share a top within 1px: ${JSON.stringify(rowAlignment)}`)
      const report = await frame.evaluate(measure, 'document-page')
      const hostReport = hosted ? await page.evaluate(measure, 'document-host') : null
      const name = `${key}-${width}-${zoom * 100}`
      await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false })
      reports.push({ name, report, hostReport, rowAlignment })
    }
  }
  return await page.evaluate(reports => 'DECISION_GATES:' + btoa(unescape(encodeURIComponent(JSON.stringify(reports)))), reports)
}
