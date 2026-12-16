import { describe, expect, it } from 'vitest'
import { byteLength } from './font'
import { chunkLines, nextChunk } from './scroll'

describe('chunks for text the firmware scrolls', () => {
  it('keeps short text in one chunk', () => {
    expect(chunkLines(['a', 'b', '', 'c'])).toEqual(['a\nb\n\nc'])
    expect(chunkLines([])).toEqual([])
  })
  it('cuts only at line breaks, every chunk within the limit', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i} ${'▶'.repeat(20)}`) // about 70 bytes each
    const chunks = chunkLines(lines)
    expect(chunks.length).toBeGreaterThan(2)
    for (const chunk of chunks) expect(byteLength(chunk)).toBeLessThanOrEqual(999)
    expect(chunks.join('\n')).toBe(lines.join('\n'))
  })
  it('fills a chunk right up to the limit', () => {
    const chunks = chunkLines(['x'.repeat(500), 'y'.repeat(498), 'z'], 999)
    expect(chunks).toEqual([`${'x'.repeat(500)}\n${'y'.repeat(498)}`, 'z'])
  })
  it('steps to the next chunk in either direction, stopping at the ends', () => {
    expect(nextChunk(0, 3, true)).toBe(1)
    expect(nextChunk(2, 3, true)).toBeNull()
    expect(nextChunk(1, 3, false)).toBe(0)
    expect(nextChunk(0, 3, false)).toBeNull()
  })
})
