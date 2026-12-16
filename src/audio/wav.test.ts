import { describe, expect, it } from 'vitest'
import { audioProblem, durationMs, peak } from './wav'

describe('audio metrics', () => {
  it('computes duration from byte length', () => {
    expect(durationMs(new Uint8Array(32000))).toBe(1000)
  })
  it('finds the peak amplitude including negatives', () => {
    const buf = new Uint8Array(6)
    const v = new DataView(buf.buffer)
    v.setInt16(0, 100, true); v.setInt16(2, -900, true); v.setInt16(4, 300, true)
    expect(peak(buf)).toBe(900)
  })
  it('reads silence as zero', () => {
    expect(peak(new Uint8Array(100))).toBe(0)
  })
})

const tone = (ms: number, amplitude: number) => {
  const samples = Math.round((ms / 1000) * 16000)
  const buf = new Uint8Array(samples * 2)
  const view = new DataView(buf.buffer)
  for (let i = 0; i < samples; i++) view.setInt16(i * 2, Math.round(Math.sin(i / 8) * amplitude), true)
  return buf
}

describe('audioProblem', () => {
  it('rejects nothing, too little, and silence', () => {
    expect(audioProblem(new Uint8Array(0))).toBe('empty')
    expect(audioProblem(new Uint8Array(1))).toBe('empty')
    expect(audioProblem(tone(200, 8000))).toBe('short')
    expect(audioProblem(new Uint8Array(32000))).toBe('silent')
    expect(audioProblem(tone(1000, 100))).toBe('silent')
  })
  it('accepts audible speech of a sensible length', () => {
    expect(audioProblem(tone(600, 4000))).toBeNull()
    expect(audioProblem(tone(5000, 12000))).toBeNull()
  })
})
