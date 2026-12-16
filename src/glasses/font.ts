import { getAdvW, getTextWidth } from '@evenrealities/pretext'

/**
 * Text measured the way the G2 firmware draws it. `@evenrealities/pretext` carries Even's exact
 * firmware font metrics and kerning pairs: lines it says fit never double-wrap on real glasses,
 * and `getAdvW` catches every unsupported glyph before it reaches the waveguide.
 */

export const LINE_PX = 27
/** Headroom kept at the end of every line to absorb rounding. */
export const SAFETY_PX = 4
export const SCREEN_W = 576
export const SCREEN_H = 288

export const textWidth = (text: string): number => getTextWidth(text)
export const charWidth = (char: string): number => getTextWidth(char)

const ELLIPSIS = '…'

const GLYPHS: Record<string, string> = {
  '✅': '√', '✔': '√', '✓': '√', '☑': '√', '❌': '×', '✗': '×', '✘': '×', '⚠': '!', '➜': '→', '▸': '›', '▹': '›', '►': '›',
  '◦': '-', '▪': '•', '‣': '•', '⁃': '-', '\t': '  ',
}
const MISSING: Record<string, string> = {
  '‑': '-', '‒': '-', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
  ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
}
const KEEP = new Set(['▶', '◀', '©', '®', '™'])

/** Swaps or strips glyphs the G2 firmware font lacks so zero missing-glyph boxes ever appear. */
export function renderable(text: string): string {
  return text
    .replace(/[\u{FE0F}\u{200D}\u{200B}`]/gu, '')
    .replace(/\p{Extended_Pictographic}|[✓✗▸▹►◦‣⁃\t]/gu, ch => GLYPHS[ch] ?? (KEEP.has(ch) ? ch : ''))
    .replace(/[^\x00-\x7F]/gu, ch => MISSING[ch] ?? (getAdvW(ch.codePointAt(0)!) > 0 ? ch : ''))
}

const CUT_AFTER = /[\s/,;:·-]/
const DANGLING = /\s+(and|or|the|a|an|to|of|for|with|in|on|at|by|is)$/i
const MIN_KEEP = 0.5

function tidyEnd(text: string): string {
  let out = text
  for (let i = 0; i < 3; i++) out = out.replace(/[\s·,;:-]+$/u, '').replace(DANGLING, '')
  return out
}

function fitPrefix(chars: string[], maxPx: number, tail: string): number {
  let lo = 0
  let hi = chars.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (textWidth(chars.slice(0, mid).join('').trimEnd() + tail) <= maxPx) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** One line in at most `maxPx`: word-safe cut with `…`, trimming dangling trailing stop-words. */
export function truncate(text: string, maxPx: number): string {
  if (textWidth(text) <= maxPx) return text
  const chars = Array.from(text)
  const n = fitPrefix(chars, maxPx, ELLIPSIS)
  let cut = -1
  for (let k = n; k > 0; k--) if (CUT_AFTER.test(chars[k - 1]) || (k < chars.length && /\s/.test(chars[k]))) { cut = k; break }
  if (cut > 0) {
    const soft = tidyEnd(chars.slice(0, cut).join(''))
    if (soft && textWidth(soft) >= maxPx * MIN_KEEP) return soft + ELLIPSIS
  }
  return chars.slice(0, n).join('').trimEnd() + ELLIPSIS
}

/** Cut to `widthPx` (less headroom) at a word boundary, ending in `…` when cut. */
export function fitWidth(text: string, widthPx: number): string {
  return truncate(renderable(text).replace(/\s+/g, ' ').trim(), widthPx - SAFETY_PX)
}

/** Like `fitWidth`, keeping runs of spaces so padded columns stay aligned. */
export function clipWidth(text: string, widthPx: number): string {
  return truncate(renderable(text).replace(/\s+$/, ''), widthPx - SAFETY_PX)
}

const utf8 = new TextEncoder()
export const byteLength = (text: string) => utf8.encode(text).length

/** Cut to at most `maxBytes` of UTF-8 at a clean word boundary when possible. */
export function fitBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text
  const budget = maxBytes - byteLength(ELLIPSIS)
  let out = ''
  for (const char of text) {
    if (byteLength(out + char) > budget) break
    out += char
  }
  const atWord = /^\s/.test(text.slice(out.length))
  const word = tidyEnd(atWord ? out : out.replace(/\S*$/, ''))
  return `${(word.length >= out.length * MIN_KEEP ? word : out).trimEnd()}${ELLIPSIS}`
}

const SPLIT_AFTER = /[/.\-_?&=,:;)\]}]/

export function splitLong(token: string, maxPx: number): string[] {
  const parts: string[] = []
  let chars = Array.from(token)
  while (chars.length && textWidth(chars.join('')) > maxPx) {
    const n = Math.max(1, fitPrefix(chars, maxPx, ''))
    let cut = n
    for (let k = n - 1; k > n * 0.5; k--) if (SPLIT_AFTER.test(chars[k])) { cut = k + 1; break }
    parts.push(chars.slice(0, cut).join(''))
    chars = chars.slice(cut)
  }
  if (chars.length) parts.push(chars.join(''))
  return parts
}

export function wrap(text: string, maxPx: number, first = '', rest = ''): string[] {
  const lines: string[] = []
  let line = first
  let empty = true
  const push = () => { lines.push(line.trimEnd()); line = rest; empty = true }
  for (const word of text.split(/ +/).filter(Boolean)) {
    const candidate = empty ? line + word : `${line} ${word}`
    if (textWidth(candidate) <= maxPx) { line = candidate; empty = false; continue }
    if (!empty) push()
    if (textWidth(line + word) <= maxPx) { line += word; empty = false; continue }
    const pieces = splitLong(word, Math.max(20, maxPx - textWidth(line)))
    pieces.forEach((piece, k) => { line += piece; empty = false; if (k < pieces.length - 1) push() })
  }
  if (!empty || !lines.length) lines.push(line.trimEnd())
  return lines
}

/** Word-wraps to lines no wider than `widthPx` (less headroom), keeping blank lines. */
export function wrapWidth(text: string, widthPx: number): string[] {
  return renderable(text).split('\n').flatMap(p => wrap(p.replace(/\s+/g, ' ').trim(), widthPx - SAFETY_PX))
}

export const spaces = (px: number) => ' '.repeat(Math.max(0, Math.round(px / charWidth(' '))))
