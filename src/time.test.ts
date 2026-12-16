import { describe, expect, it } from 'vitest'
import { age, ago, clock, span } from './time'

const NOW = Date.parse('2026-10-27T10:00:00Z')
const MIN = 60_000

describe('time', () => {
  it('runs a timer in minutes and seconds, then hours', () => {
    expect([clock(0), clock(65_000), clock(3_725_000)]).toEqual(['0:00', '1:05', '1:02:05'])
  })
  it('spans time with two units at most, and never a zero second unit', () => {
    expect([span(0), span(59 * MIN), span(134 * MIN), span(99 * 60 * MIN)]).toEqual(['0m', '59m', '2h 14m', '4d 3h'])
    expect([span(22 * 60 * MIN), span(72 * 60 * MIN), span(120 * MIN)]).toEqual(['22h', '3d', '2h'])
    expect(span(-5 * MIN)).toBe('0m')
  })
  it('says how long ago in one unit', () => {
    const ago = (ms: number) => age(new Date(NOW - ms).toISOString(), NOW)
    expect([ago(30_000), ago(5 * MIN), ago(3 * 60 * MIN), ago(50 * 60 * MIN)]).toEqual(['now', '5m', '3h', '2d'])
  })
  it('says it in words, with no "now ago"', () => {
    const at = (ms: number) => new Date(NOW - ms).toISOString()
    expect([ago(at(30_000), NOW), ago(at(5 * MIN), NOW)]).toEqual(['now', '5m ago'])
  })
})
