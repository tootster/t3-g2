import { byteLength, fitBytes } from './font'
import { MAX_TEXT_BYTES } from './screens'

/**
 * Long text the firmware scrolls itself. A text container takes at most 999 bytes, so longer text is
 * cut into chunks at line breaks; swiping past the end of one (SCROLL_BOTTOM) shows the next, and past
 * the start (SCROLL_TOP) the one before. Each chunk opens at its top: the firmware cannot be told where
 * to scroll.
 */
export function chunkLines(lines: string[], maxBytes = MAX_TEXT_BYTES): string[] {
  const chunks: string[] = []
  let chunk: string[] = []
  let size = 0
  for (const raw of lines) {
    const line = fitBytes(raw, maxBytes)
    const grown = chunk.length ? size + 1 + byteLength(line) : byteLength(line)
    if (grown > maxBytes) {
      chunks.push(chunk.join('\n'))
      chunk = [line]
      size = byteLength(line)
    } else {
      chunk.push(line)
      size = grown
    }
  }
  if (chunk.length) chunks.push(chunk.join('\n'))
  return chunks
}

/** Which chunk a swipe past an edge shows next, or null when there is none that way. */
export function nextChunk(at: number, count: number, older: boolean): number | null {
  const next = at + (older ? 1 : -1)
  return next >= 0 && next < count ? next : null
}
