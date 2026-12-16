import { describe, expect, it } from 'vitest'
import { atkinsonDitherOptical, extractMediaCards, extractRichCards, inlineVisualOf, tokenizeCodeLine } from './richRender'

describe('richRender optical media & monospace code engine', () => {
  it('extractMediaCards returns only actual photos and SVGs — never HD tables or code bitmaps', () => {
    const media = extractMediaCards([
      {
        role: 'user',
        text: 'Check this screenshot please',
        attachments: [{ type: 'image', id: 'att-1', name: 'IMG_1160.PNG', mimeType: 'image/png' }],
      },
      {
        role: 'assistant',
        text: [
          '```ts\nconst x = 1\n```',
          '| A | B |\n|---|---|\n| 1 | 2 |',
          '![Trace](https://example.com/trace.png)',
        ].join('\n\n'),
      },
    ])
    expect(media.map(c => c.kind)).toEqual(['photo', 'photo'])
    expect(media.map(c => c.title)).toEqual(['Trace', 'IMG_1160.PNG'])
  })

  it('extracts image attachments, markdown images, inline SVGs, paginated code blocks, and tables newest-first', () => {
    const longCode = Array.from({ length: 12 }, (_, i) => `const line${i + 1} = ${i + 1}`).join('\n')
    const cards = extractRichCards([
      {
        role: 'user',
        text: 'Check this screenshot please',
        attachments: [{ type: 'image', id: 'att-1', name: 'IMG_1160.PNG', mimeType: 'image/png' }],
      },
      {
        role: 'assistant',
        text: [
          'Updated `tests/checkout.spec.ts` as shown:',
          '',
          '```ts',
          longCode,
          '```',
          '',
          '| Run | Before | After |',
          '|---|---|---|',
          '| CI | 7/8 | 20/20 |',
          '',
          '![Trace](https://example.com/trace.png)',
        ].join('\n'),
      },
    ])

    const photos = cards.filter(c => c.kind === 'photo')
    const codes = cards.filter(c => c.kind === 'code')
    const tables = cards.filter(c => c.kind === 'table')
    expect(photos.length).toBe(2)
    expect(photos[0].title).toBe('Trace')
    expect(photos[1].title).toBe('IMG_1160.PNG')
    expect(codes.length).toBe(2) // 12 lines -> 2 pages of 8 + 4
    expect(codes[0].title).toBe('tests/checkout.spec.ts')
    expect(codes[0].pageStart).toBe(1)
    expect(codes[1].pageStart).toBe(9)
    expect(tables.length).toBe(1)
    expect(inlineVisualOf(cards)?.kind).toBe('photo')
  })

  it('assigns crisp optical brightness tiers to keywords, strings, comments, and diffs', () => {
    const ts = tokenizeCodeLine("const x = 'ok' // ready", 'ts')
    expect(ts.find(t => t.text === 'const')?.color).toBe('#FFFFFF')
    expect(ts.find(t => t.text === 'const')?.bold).toBe(true)
    expect(ts.find(t => t.text === "'ok'")?.color).toBe('#D8D8D8')
    expect(ts.find(t => t.text.startsWith('//'))?.color).toBe('#787878')

    expect(tokenizeCodeLine('+ added line', 'diff')[0].color).toBe('#FFFFFF')
    expect(tokenizeCodeLine('- removed line', 'diff')[0].color).toBe('#707070')
  })

  it('quantizes arbitrary photo buffers cleanly onto the 5 hardware waveguide luminance tiers', () => {
    const w = 16
    const h = 16
    const px = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const v = Math.round((i / (w * h)) * 200) + 20
      px[i * 4] = v
      px[i * 4 + 1] = v
      px[i * 4 + 2] = v
      px[i * 4 + 3] = 255
    }
    atkinsonDitherOptical(px, w, h)
    const allowed = new Set([0, 68, 136, 204, 255])
    const seen = new Set<number>()
    for (let i = 0; i < w * h; i++) {
      expect(allowed.has(px[i * 4])).toBe(true)
      expect(px[i * 4 + 3]).toBe(255)
      seen.add(px[i * 4])
    }
    expect(seen.size).toBeGreaterThanOrEqual(4)
  })
})
