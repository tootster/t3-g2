import { describe, expect, it } from 'vitest'
import { byteLength, textWidth } from './font'
import { chunkG2Lines, formatG2Markdown, shortPath, shortUrl, truncateWord } from './g2text'

describe('g2text News markdown formatter', () => {
  it('formats headings, hanging-indent bullets, code blocks and aligned tables cleanly within maxPx', () => {
    const md = [
      '## Fixed the checkout race',
      '',
      'The test clicked **Pay** before the iframe was ready.',
      '',
      'What changed:',
      '- Replaced `sleep(2000)` with a wait for the ready event so slow CI runners stop flaking',
      '- Removed `--retries=3` from CI',
      '',
      '```ts',
      "await page.getByRole('button', { name: 'Pay' }).click()",
      '```',
      '',
      '| Run | Before | After |',
      '|---|---|---|',
      '| CI | 7/8 | 20/20 |',
    ].join('\n')

    const lines = formatG2Markdown(md, 500)
    expect(lines[0]).toBe('FIXED THE CHECKOUT RACE')
    expect(lines.some(l => l.startsWith('• Replaced sleep(2000)'))).toBe(true)
    expect(lines.some(l => l.startsWith('╭─ TS '))).toBe(true)
    expect(lines.some(l => l.startsWith('│ await page.getByRole'))).toBe(true)
    expect(lines.some(l => l.startsWith('╰─'))).toBe(true)
    expect(lines.some(l => l.includes('CI') && l.includes('7/8') && l.includes('20/20'))).toBe(true)
    for (const line of lines) expect(textWidth(line)).toBeLessThanOrEqual(505)
  })

  it('truncates titles at clean word boundaries instead of chopping mid-word', () => {
    expect(truncateWord('Migrate billing to the v2 payments API', 220)).toMatch(/…$/)
    expect(truncateWord('Migrate billing to the v2 payments API', 220)).not.toContain('paymen…')
  })

  it('shortens long URLs and file paths without losing the meaningful tail', () => {
    expect(shortUrl('https://github.com/acme/storefront/actions/runs/1234567890/job/9876543210', 280)).toMatch(/^github\.com\/.*…$/)
    expect(shortPath('/Users/someone/Dev/storefront/tests/e2e/checkout/stripe-payment-flow.spec.ts', 280)).toMatch(/^…\/.*spec\.ts$/)
  })

  it('chunks lines under 999 bytes and prefers paragraph breaks', () => {
    const paras = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: ` + 'word '.repeat(25)).join('\n\n')
    const chunks = chunkG2Lines(formatG2Markdown(paras, 500), 999)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(byteLength(c)).toBeLessThanOrEqual(999)
  })

  it('preserves structured status lines and indented sub-items instead of squashing into one paragraph', () => {
    const page = [
      'PRs waiting on review (3)',
      '  #482 Stripe iframe ready event · 2 approvals',
      '  #479 Billing v2 client · changes requested',
      'CI on main: green · 4m 12s',
      'Last deploy: web 2.4.0-rc2 · 38 min ago · healthy',
    ].join('\n')
    const lines = formatG2Markdown(page, 310)
    expect(lines[0]).toBe('PRs waiting on review (3)')
    expect(lines.some(l => l.startsWith('• #482'))).toBe(true)
    expect(lines.some(l => l.startsWith('• #479'))).toBe(true)
    expect(lines.some(l => l.startsWith('CI on main:'))).toBe(true)
    expect(lines.some(l => l.startsWith('Last deploy:'))).toBe(true)
  })

  it('supports T3 Chat fence titles, Insight callouts, details blocks, LaTeX math, and PR/issue chips', () => {
    const md = [
      'See https://github.com/acme/web/pull/482 and $x \\le 5 \\times 10$.',
      '',
      '★ Insight ─────────',
      'Waiting on the ready event removes the 2s sleep.',
      '───────────────────',
      '',
      '<details>',
      '<summary>Benchmark details</summary>',
      'P95 dropped from 2.1s to 180ms.',
      '</details>',
      '',
      '```ts title="tests/checkout.spec.ts"',
      'const ok = true',
      '```',
    ].join('\n')
    const lines = formatG2Markdown(md, 500)
    expect(lines.some(l => l.includes('PR #482') && l.includes('x ≤ 5 × 10'))).toBe(true)
    expect(lines.some(l => l.startsWith('┃ INSIGHT · Waiting on the ready event'))).toBe(true)
    expect(lines.some(l => l.startsWith('› Benchmark details'))).toBe(true)
    expect(lines.some(l => l.startsWith('╭─ TS · checkout.spec.ts '))).toBe(true)
  })
})
