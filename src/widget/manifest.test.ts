import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TEXT, FIELDS, KEY_PATTERN, WIDGET_KEY, widgetManifest } from './manifest'

const layout = JSON.parse(readFileSync('public/widget/layout.json', 'utf8'))
const CANVAS = { card: { w: 352, h: 288 }, expanded: { w: 576, h: 288 } } as const
const bytes = (text: string) => new TextEncoder().encode(text).length

interface Container { containerID: number; containerName: string; xPosition: number; yPosition: number; width: number; height: number; content: string }

/** The Even Hub widget rules (docs and CLI 0.3.1) we can check without packing. */
describe('widget layout', () => {
  for (const view of ['card', 'expanded'] as const) {
    const v = layout[view] as { containerTotalNum: number; textObject: Container[]; imageObject: unknown[] }
    it(`${view}: counts its containers and stays within the limits`, () => {
      expect(v.containerTotalNum).toBe(v.textObject.length + v.imageObject.length)
      expect(v.textObject.length).toBeLessThanOrEqual(8)
      expect(v.imageObject.length).toBeLessThanOrEqual(4)
      expect(new Set(v.textObject.map(c => c.containerID)).size).toBe(v.textObject.length)
    })
    it(`${view}: keeps every container inside the ${CANVAS[view].w}x${CANVAS[view].h} canvas, without overlaps`, () => {
      const boxes = [...v.textObject].sort((a, b) => a.yPosition - b.yPosition)
      for (const c of boxes) {
        expect(c.xPosition).toBeGreaterThanOrEqual(0)
        expect(c.yPosition).toBeGreaterThanOrEqual(0)
        expect(c.xPosition + c.width).toBeLessThanOrEqual(CANVAS[view].w)
        expect(c.yPosition + c.height).toBeLessThanOrEqual(CANVAS[view].h)
      }
      for (let i = 1; i < boxes.length; i++) expect(boxes[i].yPosition).toBeGreaterThanOrEqual(boxes[i - 1].yPosition + boxes[i - 1].height)
    })
    it(`${view}: starts each container with at most 32 bytes`, () => {
      for (const c of v.textObject) expect(bytes(c.content)).toBeLessThanOrEqual(32)
    })
  }
  it('names a container for every field, and no others', () => {
    const names = new Set([...layout.card.textObject, ...layout.expanded.textObject].map((c: Container) => c.containerName))
    expect([...names].sort()).toEqual([...FIELDS].sort())
    for (const c of [...layout.card.textObject, ...layout.expanded.textObject] as Container[]) expect(c.content).toBe(DEFAULT_TEXT[c.containerName as keyof typeof DEFAULT_TEXT])
  })
})

describe('widget manifest', () => {
  const m = widgetManifest('https://t3.example.com/')
  it('asks the adapter behind the server, with the key from the plugin storage', () => {
    expect(m.data.endpoint).toBe('https://t3.example.com/g2/widget')
    expect(m.notify).toEqual({ interval: 60, endpoint: 'https://t3.example.com/g2/notify' })
    expect(m.data.request).toEqual({ method: 'GET', url: m.data.endpoint, query: { key: { from: 'config.key' } } })
    expect(m.config.key).toMatchObject({ source: { localStorage: WIDGET_KEY }, required: true, pattern: KEY_PATTERN })
  })
  it('keeps the compatibility fields in step and polls no faster than once a minute', () => {
    expect(m.interval.seconds).toBe(m.data.interval)
    expect(Number.isInteger(m.data.interval) && m.data.interval >= 60).toBe(true)
    expect(Number.isInteger(m.notify.interval) && m.notify.interval >= 60).toBe(true)
  })
  it('binds every field to a response path, with a default of at most 32 bytes', () => {
    for (const f of FIELDS) {
      expect(m.bindings[f]).toEqual({ from: `data.${f}` })
      expect(m.data.responseMap[f]).toBe(`$.${f}`)
      expect(bytes(m.defaultData.response[f])).toBeLessThanOrEqual(32)
    }
    expect(Object.keys(m.defaultData.response).sort()).toEqual([...FIELDS].sort())
    expect(bytes('·')).toBe(2)
  })
  it('only accepts 43-character base64url keys', () => {
    const re = new RegExp(KEY_PATTERN)
    expect(re.test('A'.repeat(43))).toBe(true)
    expect(re.test('A'.repeat(42))).toBe(false)
    expect(re.test(`${'A'.repeat(42)}=`)).toBe(false)
  })
})
