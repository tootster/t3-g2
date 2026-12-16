/**
 * Even Realities G2 Rich Optical Media & Multi-Font Code Box Engine.
 *
 * Powers:
 * 1. Inline & Full-Screen Photos: auto-levels contrast stretch + 4-bit Atkinson dithering tuned
 *    strictly to real G2 waveguide luminance tiers (zero foggy gray diffraction halo).
 * 2. Separate-Font Optical Monospace Code Boxes: true SF Mono / Menlo typography inside sleek
 *    rounded Even-OS cards with inverted language pill badges, dimmed line numbers, and 4-tier
 *    optical syntax highlighting.
 * 3. Optical Rich Tables & Framed SVG Charts.
 */
import type { FileDiff } from '../t3/activity'
import type { ThreadMessage } from '../t3/types'
import { parseBlocks } from './g2text'
import { applyOpticalLut, drawRoundedCard, fnv32a, type OpticalTile } from './graphics'
import { extractSvg, safeSvg } from './svgImage'

const UI_FONT = `-apple-system, 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif`
const MONO_FONT = `'SF Mono', 'Menlo', 'Monaco', 'Consolas', 'Courier New', monospace`

/** Exact 5-tier optical waveguide palette (matches CRISP_OPTICAL_LUT). */
const WAVEGUIDE_TIERS = [0, 68, 136, 204, 255]

function nearestTier(v: number): number {
  if (v < 34) return 0
  if (v < 102) return 68
  if (v < 170) return 136
  if (v < 230) return 204
  return 255
}

export type PhotoSource =
  | { kind: 'attachment'; attachmentId: string; dataUrl?: string }
  | { kind: 'url'; url: string }
  | { kind: 'media-file'; path: string }

export type RichCard =
  | { kind: 'photo'; id: string; title: string; source: PhotoSource }
  | { kind: 'svg'; id: string; title: string; svg: string }
  | { kind: 'code'; id: string; lang: string; title: string; lines: string[]; pageStart: number; pageTotal: number; blockPage: number }
  | { kind: 'table'; id: string; title: string; rows: string[][] }

const CODE_LINES_PER_CARD = 8

const FILE_HINT = /(?:\/\/|#|\/\*|--)\s*([\w./-]+\.[a-z0-9]{1,8})\b/i
const BACKTICK_FILE = /`([\w./-]+\.[a-z0-9]{1,8})`/g
const MD_IMG = /!\[([^\]]*)\]\(([^)\s]+)\)/g

function inferCodeTitle(lang: string, lines: string[], prevText: string): string {
  const first = lines[0]?.trim() ?? ''
  const cmt = FILE_HINT.exec(first)
  if (cmt) return cmt[1].split('/').slice(-2).join('/')
  let lastFile = ''
  for (const m of prevText.matchAll(BACKTICK_FILE)) lastFile = m[1]
  if (lastFile) return lastFile.split('/').slice(-2).join('/')
  return (lang || 'code').toUpperCase()
}

/**
 * Extracts all photos, inline SVG charts, fenced code blocks (paginated cleanly to 8 lines/card),
 * and Markdown tables from a thread's messages (newest turn first so the most relevant card is #1).
 */
export function extractRichCards(
  messages: ReadonlyArray<Pick<ThreadMessage, 'role' | 'text' | 'attachments'>>,
  diffs: readonly FileDiff[] = [],
): RichCard[] {
  const out: RichCard[] = []
  const seenPhoto = new Set<string>()
  const ordered = [...messages].filter(m => m.role === 'assistant' || m.role === 'user').reverse()

  // 0. Real `file_change` diffs (newest first) -> rendered with bright `+` bars in HD Monospace Deck!
  for (const d of [...diffs].reverse().slice(0, 4)) {
    const cleanLines = d.diff.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/\t/g, '  ').replace(/\s+$/, '')).filter(l => l.trim().length > 0)
    if (!cleanLines.length) continue
    const shortFile = d.fileName.split('/').slice(-2).join('/')
    const stats = `+${d.additions} -${d.deletions}`
    const pages = Math.max(1, Math.min(3, Math.ceil(cleanLines.length / CODE_LINES_PER_CARD)))
    for (let p = 0; p < pages; p++) {
      out.push({
        kind: 'code',
        id: `diff:${d.id}:${p}`,
        lang: 'diff',
        title: `${shortFile} · ${stats}`,
        lines: cleanLines.slice(p * CODE_LINES_PER_CARD, (p + 1) * CODE_LINES_PER_CARD),
        pageStart: p * CODE_LINES_PER_CARD + 1,
        pageTotal: pages,
        blockPage: p + 1,
      })
    }
  }

  for (let mi = 0; mi < ordered.length; mi++) {
    const m = ordered[mi]
    // 1. T3 message image attachments
    for (const att of m.attachments ?? []) {
      if (att.type !== 'image' || !att.id) continue
      const key = `att:${att.id}`
      if (seenPhoto.has(key)) continue
      seenPhoto.add(key)
      out.push({
        kind: 'photo',
        id: key,
        title: att.name || 'Photo',
        source: { kind: 'attachment', attachmentId: att.id, dataUrl: att.dataUrl },
      })
    }

    // 2. Markdown inline images ![alt](url)
    for (const hit of m.text.matchAll(MD_IMG)) {
      const alt = hit[1].trim()
      const rawUrl = hit[2].trim()
      if (!rawUrl || seenPhoto.has(rawUrl)) continue
      seenPhoto.add(rawUrl)
      const isHttpOrData = /^(?:https?:|data:image\/)/i.test(rawUrl)
      const isAbsFile = rawUrl.startsWith('/') || rawUrl.startsWith('~/')
      if (!isHttpOrData && !isAbsFile) continue
      const fallbackName = rawUrl.startsWith('data:') ? 'Image' : rawUrl.split('/').pop()?.split('?')[0] || 'Photo'
      out.push({
        kind: 'photo',
        id: `img:${out.length}:${fallbackName}`,
        title: alt || fallbackName,
        source: isHttpOrData ? { kind: 'url', url: rawUrl } : { kind: 'media-file', path: rawUrl },
      })
    }

    // 3. Inline SVG charts / diagrams
    const { text, svg } = extractSvg(m.text)
    if (svg && safeSvg(svg)) {
      out.push({ kind: 'svg', id: `svg:${mi}:${out.length}`, title: 'Chart', svg })
    }

    // 4. Fenced code blocks & tables (from assistant replies, newest first)
    if (m.role === 'assistant') {
      const blocks = parseBlocks(text)
      let prevPara = ''
      for (let bi = 0; bi < blocks.length; bi++) {
        const b = blocks[bi]
        if (b.kind === 'para' || b.kind === 'line' || b.kind === 'heading') {
          prevPara = b.text
          continue
        }
        if (b.kind === 'code' && b.lines.some(l => l.trim())) {
          const cleanLines = b.lines.map(l => l.replace(/\t/g, '  ').replace(/\s+$/, ''))
          while (cleanLines.length && !cleanLines[0].trim()) cleanLines.shift()
          while (cleanLines.length && !cleanLines[cleanLines.length - 1].trim()) cleanLines.pop()
          const title = b.title ? b.title.split('/').slice(-2).join('/') : inferCodeTitle(b.lang, cleanLines, prevPara)
          const pages = Math.max(1, Math.ceil(cleanLines.length / CODE_LINES_PER_CARD))
          for (let p = 0; p < pages; p++) {
            out.push({
              kind: 'code',
              id: `code:${mi}:${bi}:${p}`,
              lang: (b.lang || 'code').toLowerCase(),
              title,
              lines: cleanLines.slice(p * CODE_LINES_PER_CARD, (p + 1) * CODE_LINES_PER_CARD),
              pageStart: p * CODE_LINES_PER_CARD + 1,
              pageTotal: pages,
              blockPage: p + 1,
            })
          }
          prevPara = ''
        } else if (b.kind === 'table' && b.rows.length >= 2) {
          const fallback = b.rows[0].filter(Boolean).slice(0, 3).join(' · ')
          const rawTitle = prevPara.replace(/[:\s]+$/, '').trim()
          const title = (rawTitle && rawTitle.length <= 28 ? rawTitle : fallback) || 'Data'
          out.push({ kind: 'table', id: `table:${mi}:${bi}`, title, rows: b.rows })
          prevPara = ''
        }
      }
    }
    // Keep deck focused on recent messages so swiping stays snappy.
    if (out.length >= 12) break
  }
  return out
}

/** Extracts only actual visual media (photos & inline SVG charts) — no HD tables or code bitmaps. */
export function extractMediaCards(
  messages: ReadonlyArray<Pick<ThreadMessage, 'role' | 'text' | 'attachments'>>,
): Array<Extract<RichCard, { kind: 'photo' | 'svg' }>> {
  return extractRichCards(messages).filter(
    (c): c is Extract<RichCard, { kind: 'photo' | 'svg' }> => c.kind === 'photo' || c.kind === 'svg',
  )
}

/** First inline visual (photo or SVG chart) suitable for docking beside the News text card. */
export function inlineVisualOf(cards: readonly RichCard[]): Extract<RichCard, { kind: 'photo' | 'svg' }> | null {
  for (const c of cards) {
    if (c.kind === 'photo' || c.kind === 'svg') return c
  }
  return null
}

// --- Photo Loading & 4-Bit Atkinson Waveguide Dithering ----------------------------------------

/**
 * Auto-levels contrast stretch (3%–97% luminance) + 4-bit Atkinson error-diffusion dithering
 * quantized onto G2's exact waveguide levels [0, 68, 136, 204, 255].
 * Produces razor-sharp photos on diffractive green lenses without muddy halos.
 */
export function atkinsonDitherOptical(pixels: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h
  const gray = new Float32Array(n)
  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) {
    const p = i * 4
    const a = pixels[p + 3] / 255
    const lum = (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) * a
    gray[i] = lum
    hist[Math.max(0, Math.min(255, Math.round(lum)))]++
  }

  // Contrast auto-levels: only lift shadows when the whole image is washed out (lo > 36),
  // and clamp near-black UI backgrounds (< 22) strictly to 0 so dark screens never speckle.
  let lo = 0
  let hi = 255
  let acc = 0
  const lowCut = n * 0.03
  const highCut = n * 0.97
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= lowCut) { lo = v; break }
  }
  acc = 0
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= highCut) { hi = v; break }
  }
  const effectiveLo = lo > 36 ? lo : 0
  const span = Math.max(24, hi - effectiveLo)
  for (let i = 0; i < n; i++) {
    if (gray[i] < 22) { gray[i] = 0; continue }
    const stretched = ((gray[i] - effectiveLo) / span) * 255
    gray[i] = Math.max(0, Math.min(255, stretched))
  }

  // Atkinson diffusion: spreads 6/8 of quantization error to 6 neighbors -> crisp darks & bright highlights.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x
      const oldVal = gray[idx]
      const newVal = nearestTier(oldVal)
      gray[idx] = newVal
      const err = (oldVal - newVal) / 8
      if (x + 1 < w) gray[idx + 1] += err
      if (x + 2 < w) gray[idx + 2] += err
      if (y + 1 < h) {
        const row1 = idx + w
        if (x > 0) gray[row1 - 1] += err
        gray[row1] += err
        if (x + 1 < w) gray[row1 + 1] += err
      }
      if (y + 2 < h) gray[idx + w * 2] += err
    }
  }

  for (let i = 0; i < n; i++) {
    const v = WAVEGUIDE_TIERS.includes(gray[i]) ? gray[i] : nearestTier(gray[i])
    const p = i * 4
    pixels[p] = v
    pixels[p + 1] = v
    pixels[p + 2] = v
    pixels[p + 3] = 255
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

async function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null
  const img = new Image()
  img.crossOrigin = 'anonymous'
  const ok = await new Promise<boolean>(resolve => {
    img.onload = () => resolve(true)
    img.onerror = () => resolve(false)
    setTimeout(() => resolve(false), 6_000)
    img.src = src
  })
  return ok && img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null
}

async function sliceCanvasTiles(
  source: HTMLCanvasElement,
  specs: Array<{ id: number; name: string; sx: number; sy: number; x: number; y: number; w: number; h: number }>,
  alreadyQuantized = false,
): Promise<OpticalTile[]> {
  const tiles: OpticalTile[] = []
  for (const s of specs) {
    const tile = document.createElement('canvas')
    tile.width = s.w
    tile.height = s.h
    const tctx = tile.getContext('2d')
    if (!tctx) continue
    tctx.fillStyle = '#000000'
    tctx.fillRect(0, 0, s.w, s.h)
    tctx.drawImage(source, s.sx, s.sy, s.w, s.h, 0, 0, s.w, s.h)
    if (!alreadyQuantized) {
      const data = tctx.getImageData(0, 0, s.w, s.h)
      applyOpticalLut(data.data)
      tctx.putImageData(data, 0, 0)
    }
    const blob = await new Promise<Blob | null>(resolve => tile.toBlob(resolve, 'image/png'))
    if (!blob) continue
    const png = new Uint8Array(await blob.arrayBuffer())
    tiles.push({ id: s.id, name: s.name, x: s.x, y: s.y, w: s.w, h: s.h, key: fnv32a(png), png })
  }
  return tiles
}

function fullScreenSpecs(y = 38): Array<{ id: number; name: string; sx: number; sy: number; x: number; y: number; w: number; h: number }> {
  // Seamless 544 x 208 HD canvas across 4 valid Even image tiles (272 x 104 each, IDs 15..18).
  return [
    { id: 15, name: 'rich_tl', sx: 0, sy: 0, x: 16, y, w: 272, h: 104 },
    { id: 16, name: 'rich_tr', sx: 272, sy: 0, x: 288, y, w: 272, h: 104 },
    { id: 17, name: 'rich_bl', sx: 0, sy: 104, x: 16, y: y + 104, w: 272, h: 104 },
    { id: 18, name: 'rich_br', sx: 272, sy: 104, x: 288, y: y + 104, w: 272, h: 104 },
  ]
}

// --- Inline & Full-Screen Photo / SVG Renderer -------------------------------------------------

/**
 * Renders a photo (from URL / dataUrl) or inline SVG into a sleek Even-OS rounded optical card:
 * - `mode: 'inline'` -> single `208 x 144` tile docked on the right side of the Thread screen (ID 15).
 * - `mode: 'full'`   -> seamless `544 x 208` 4-tile HD lightbox (IDs 15..18).
 */
export async function renderOpticalVisualCard(
  opts: {
    mode: 'inline' | 'full'
    kind: 'photo' | 'svg'
    src: string
    title: string
    badge?: string
  },
): Promise<OpticalTile[]> {
  if (typeof document === 'undefined') return []
  const W = opts.mode === 'inline' ? 208 : 544
  const H = opts.mode === 'inline' ? 144 : 208
  const img = await loadImageElement(opts.src)
  if (!img) return []

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)

  const pad = 6
  const footerH = opts.mode === 'inline' ? 20 : 24
  const boxX = pad
  const boxY = pad
  const boxW = W - pad * 2
  const boxH = H - pad * 2 - footerH

  // Render image into its own sub-canvas so photo Atkinson dithering never distorts the crisp card chrome.
  const sub = document.createElement('canvas')
  sub.width = boxW
  sub.height = boxH
  const sctx = sub.getContext('2d')
  if (!sctx) return []
  sctx.fillStyle = '#000000'
  sctx.fillRect(0, 0, boxW, boxH)

  const scale = opts.mode === 'inline' && opts.kind === 'photo'
    ? Math.max(boxW / img.naturalWidth, boxH / img.naturalHeight) // crisp cover crop for inline thumb
    : Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight) // full uncropped fit for HD zoom & charts
  const dw = Math.round(img.naturalWidth * scale)
  const dh = Math.round(img.naturalHeight * scale)
  sctx.drawImage(img, Math.round((boxW - dw) / 2), Math.round((boxH - dh) / 2), dw, dh)

  const subPixels = sctx.getImageData(0, 0, boxW, boxH)
  if (opts.kind === 'photo') atkinsonDitherOptical(subPixels.data, boxW, boxH)
  else applyOpticalLut(subPixels.data)
  sctx.putImageData(subPixels, 0, 0)

  // Clip rounded inner image viewport
  ctx.save()
  roundRect(ctx, boxX, boxY, boxW, boxH, 6)
  ctx.clip()
  ctx.drawImage(sub, boxX, boxY)
  ctx.restore()

  // Crisp caption strip inside card bottom
  ctx.fillStyle = '#000000'
  ctx.fillRect(4, H - footerH - 4, W - 8, footerH + 2)
  ctx.fillStyle = '#505050'
  ctx.fillRect(6, H - footerH - 4, W - 12, 1)

  const capY = H - footerH + (opts.mode === 'inline' ? 2 : 3)
  ctx.textBaseline = 'top'
  let badgeW = 0
  if (opts.badge) {
    ctx.font = `700 ${opts.mode === 'inline' ? 10 : 11}px ${MONO_FONT}`
    badgeW = ctx.measureText(opts.badge).width + 10
    ctx.fillStyle = '#FFFFFF'
    roundRect(ctx, W - 8 - badgeW, capY - 1, badgeW, opts.mode === 'inline' ? 14 : 16, 4)
    ctx.fill()
    ctx.fillStyle = '#000000'
    ctx.textAlign = 'center'
    ctx.fillText(opts.badge, W - 8 - badgeW / 2, capY + 1)
  }

  ctx.textAlign = 'left'
  ctx.fillStyle = '#CCCCCC'
  ctx.font = `600 ${opts.mode === 'inline' ? 11 : 13}px ${UI_FONT}`
  const maxTitleW = W - 20 - (badgeW ? badgeW + 6 : 0)
  let cap = opts.title || (opts.kind === 'svg' ? 'Chart' : 'Photo')
  while (cap.length > 3 && ctx.measureText(cap).width > maxTitleW) cap = cap.slice(0, -2).trimEnd() + '…'
  ctx.fillText(cap, 10, capY)

  // Crisp Even-OS rounded border + bright curved corner accents
  drawRoundedCard(ctx, 0, 0, W, H, 10, '#505050', true)

  // Quantize final chrome pixels strictly to waveguide tiers while keeping dithered pixels exact.
  const finalData = ctx.getImageData(0, 0, W, H)
  applyOpticalLut(finalData.data)
  ctx.putImageData(finalData, 0, 0)

  if (opts.mode === 'inline') {
    return sliceCanvasTiles(canvas, [{ id: 15, name: 'inline_vis', sx: 0, sy: 0, x: 352, y: 36, w: W, h: H }], true)
  }
  return sliceCanvasTiles(canvas, fullScreenSpecs(38), true)
}

// --- Separate-Font Optical Monospace Code Box Renderer -----------------------------------------

const KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'def', 'default', 'do',
  'elif', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'fn', 'for', 'from', 'func',
  'function', 'go', 'if', 'impl', 'import', 'in', 'interface', 'let', 'match', 'mut', 'new', 'nil',
  'None', 'null', 'package', 'private', 'pub', 'public', 'raise', 'readonly', 'return', 'select',
  'static', 'struct', 'switch', 'throw', 'trait', 'true', 'try', 'type', 'typeof', 'undefined',
  'use', 'var', 'void', 'while', 'yield', 'SELECT', 'FROM', 'WHERE', 'INSERT', 'UPDATE', 'DELETE',
])

interface Token { text: string; color: string; bold?: boolean }

/** Lightweight optical syntax highlighter tuned for 4-tier monochrome green waveguide contrast. */
export function tokenizeCodeLine(line: string, lang: string): Token[] {
  if (!line) return []
  if (lang === 'diff') {
    if (line.startsWith('+')) return [{ text: line, color: '#FFFFFF', bold: true }]
    if (line.startsWith('-')) return [{ text: line, color: '#707070' }]
    if (line.startsWith('@@')) return [{ text: line, color: '#CCCCCC', bold: true }]
    return [{ text: line, color: '#B0B0B0' }]
  }
  const tokens: Token[] = []
  // Match comments, strings, numbers, identifiers, or punctuation.
  const rx = /(\/\/.*$|#.*$|\/\*.*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][\w]*\b|[^\sA-Za-z0-9_'`"#/]+|\s+|.)/g
  let m: RegExpExecArray | null
  while ((m = rx.exec(line)) !== null) {
    const s = m[0]
    if (s.startsWith('//') || s.startsWith('/*') || (s.startsWith('#') && /^(?:py|python|sh|bash|zsh|yaml|yml|toml|ruby|rb)$/i.test(lang))) {
      tokens.push({ text: s, color: '#787878' })
    } else if (s[0] === "'" || s[0] === '"' || s[0] === '`') {
      tokens.push({ text: s, color: '#D8D8D8' })
    } else if (/^\d/.test(s)) {
      tokens.push({ text: s, color: '#E0E0E0', bold: true })
    } else if (KEYWORDS.has(s)) {
      tokens.push({ text: s, color: '#FFFFFF', bold: true })
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(s)) {
      tokens.push({ text: s, color: '#E0E0E0', bold: true })
    } else {
      tokens.push({ text: s, color: '#B0B0B0' })
    }
  }
  return tokens
}

/**
 * Renders a Full-Screen `544 x 208` HD Separate-Font Monospace Code Box card:
 * - Sleek rounded Even-OS window with inverted language pill badge (`TS`, `BASH`, `PY`, `DIFF`)
 * - Filename + line range + card index in top window chrome
 * - Dimmed line-number gutter (`01..08`) + hairline vertical divider
 * - True monospace typography (`SF Mono` / `Menlo`) with 4-tier optical syntax highlighting
 */
export async function renderCodeBoxCard(
  card: Extract<RichCard, { kind: 'code' }>,
  deckLabel: string,
): Promise<OpticalTile[]> {
  if (typeof document === 'undefined') return []
  const W = 544
  const H = 208
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return []

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)

  // Outer Even-OS rounded code window frame
  drawRoundedCard(ctx, 0, 0, W, H, 10, '#505050', true)

  // Top chrome bar (y = 0..30)
  const barH = 30
  ctx.fillStyle = '#505050'
  ctx.fillRect(2, barH, W - 4, 1)

  // Inverted language pill badge (solid bright pill + crisp black monospace text!)
  const langTag = (card.lang || 'CODE').toUpperCase().slice(0, 8)
  ctx.font = `700 11px ${MONO_FONT}`
  const pillW = Math.max(28, Math.round(ctx.measureText(langTag).width) + 14)
  ctx.fillStyle = '#FFFFFF'
  roundRect(ctx, 10, 7, pillW, 17, 5)
  ctx.fill()
  ctx.fillStyle = '#000000'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(langTag, 10 + pillW / 2, 16)

  // Right-aligned deck & line-range meta (`L1-8 · 1/3`)
  const endLine = card.pageStart + card.lines.length - 1
  const rightMeta = [`L${card.pageStart}–${endLine}`, deckLabel].filter(Boolean).join('  ·  ')
  ctx.font = `600 11px ${UI_FONT}`
  ctx.fillStyle = '#BBBBBB'
  ctx.textAlign = 'right'
  const metaW = ctx.measureText(rightMeta).width
  ctx.fillText(rightMeta, W - 12, 16)

  // Window title / filename next to language pill
  const titleX = 10 + pillW + 10
  const maxTitleW = W - titleX - metaW - 22
  ctx.textAlign = 'left'
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 13px ${UI_FONT}`
  let title = card.title !== langTag ? card.title : `${langTag} snippet`
  while (title.length > 3 && ctx.measureText(title).width > maxTitleW) title = title.slice(0, -2).trimEnd() + '…'
  ctx.fillText(title, titleX, 16)

  // Line-number gutter divider
  const gutterX = 38
  ctx.fillStyle = '#484848'
  ctx.fillRect(gutterX, barH + 5, 1, H - barH - 12)

  // Render crisp 13px monospace code lines with clean soft-wrapping so no code gets chopped!
  const rowH = 20
  const maxVisualRows = 8
  const startY = barH + 14
  const codeX = gutterX + 9
  const maxCodeW = W - codeX - 10
  const charW = 7.8 // measured 13px SF Mono advance
  const maxChars = Math.max(32, Math.floor(maxCodeW / charW))

  const visualRows: Array<{ lineNo: string; text: string; isDiffAdd: boolean }> = []
  card.lines.forEach((rawLine, idx) => {
    const lineNo = String(card.pageStart + idx).padStart(2, '0')
    const isDiffAdd = card.lang === 'diff' && rawLine.startsWith('+')
    if (rawLine.length <= maxChars) {
      visualRows.push({ lineNo, text: rawLine, isDiffAdd })
      return
    }
    // Wrap cleanly at a space, dot, comma, or paren with subtle continuation indent.
    let rest = rawLine
    let first = true
    while (rest.length > 0 && visualRows.length < maxVisualRows) {
      const budget = first ? maxChars : maxChars - 2
      if (rest.length <= budget) {
        visualRows.push({ lineNo: first ? lineNo : '', text: first ? rest : `  ${rest}`, isDiffAdd: first && isDiffAdd })
        break
      }
      let cut = budget
      for (let k = budget; k > Math.floor(budget * 0.55); k--) {
        if (/[\s.,(\[{/:]/.test(rest[k - 1])) { cut = k; break }
      }
      visualRows.push({
        lineNo: first ? lineNo : '',
        text: (first ? '' : '  ') + rest.slice(0, cut).trimEnd(),
        isDiffAdd: first && isDiffAdd,
      })
      rest = rest.slice(cut).trimStart()
      first = false
    }
  })

  visualRows.slice(0, maxVisualRows).forEach((row, idx) => {
    const y = startY + idx * rowH

    if (row.isDiffAdd) {
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(gutterX + 3, y - 6, 3, 13)
    }

    if (row.lineNo) {
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.font = `600 11.5px ${MONO_FONT}`
      ctx.fillStyle = '#787878'
      ctx.fillText(row.lineNo, gutterX - 6, y)
    }

    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    let x = codeX
    for (const tok of tokenizeCodeLine(row.text, card.lang)) {
      ctx.font = `${tok.bold ? '700' : '500'} 13px ${MONO_FONT}`
      const w = ctx.measureText(tok.text).width
      if (x + w <= W - 10) {
        ctx.fillStyle = tok.color
        ctx.fillText(tok.text, x, y)
        x += w
      } else {
        let clipped = tok.text
        while (clipped.length > 0 && x + ctx.measureText(`${clipped}…`).width > W - 10) clipped = clipped.slice(0, -1)
        ctx.fillStyle = tok.color
        ctx.fillText(`${clipped}…`, x, y)
        break
      }
    }
  })

  return sliceCanvasTiles(canvas, fullScreenSpecs(38))
}

// --- Optical Rich Table Card Renderer ----------------------------------------------------------

/** Renders a Markdown table into a crisp `544 x 208` Even-OS rounded card with aligned columns. */
export async function renderTableCard(
  card: Extract<RichCard, { kind: 'table' }>,
  deckLabel: string,
): Promise<OpticalTile[]> {
  if (typeof document === 'undefined') return []
  const W = 544
  const H = 208
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return []

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)
  drawRoundedCard(ctx, 0, 0, W, H, 10, '#505050', true)

  // Header chrome
  const barH = 30
  ctx.fillStyle = '#505050'
  ctx.fillRect(2, barH, W - 4, 1)

  ctx.font = `700 11px ${MONO_FONT}`
  ctx.fillStyle = '#FFFFFF'
  roundRect(ctx, 10, 7, 48, 17, 5)
  ctx.fill()
  ctx.fillStyle = '#000000'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('TABLE', 34, 16)

  ctx.textAlign = 'left'
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 13px ${UI_FONT}`
  ctx.fillText(card.title.slice(0, 34), 68, 16)

  ctx.textAlign = 'right'
  ctx.fillStyle = '#BBBBBB'
  ctx.font = `600 11px ${UI_FONT}`
  ctx.fillText(deckLabel, W - 12, 16)

  const [head, ...body] = card.rows
  const cols = Math.max(1, head.length)
  const innerX = 14
  const innerW = W - 28
  const colW = innerW / cols

  // Column header band
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 13px ${UI_FONT}`
  ctx.textAlign = 'left'
  head.forEach((h, i) => {
    const label = h.toUpperCase().slice(0, 16)
    ctx.fillText(label, innerX + i * colW, barH + 18)
  })
  ctx.fillStyle = '#888888'
  ctx.fillRect(innerX, barH + 31, innerW, 2)

  // Rows (up to 5 crisp rows)
  const rowH = 26
  body.slice(0, 5).forEach((row, rIdx) => {
    const y = barH + 46 + rIdx * rowH
    row.slice(0, cols).forEach((cell, cIdx) => {
      const isNum = /^[\d$%.,/+\-x]+$/i.test(cell.trim())
      ctx.font = isNum ? `700 14px ${MONO_FONT}` : `600 14px ${UI_FONT}`
      ctx.fillStyle = cIdx === 0 || isNum ? '#FFFFFF' : '#CCCCCC'
      let s = cell.trim()
      while (s.length > 2 && ctx.measureText(s).width > colW - 10) s = s.slice(0, -2) + '…'
      ctx.fillText(s, innerX + cIdx * colW, y)
    })
    if (rIdx < Math.min(body.length, 5) - 1) {
      ctx.fillStyle = '#484848'
      ctx.fillRect(innerX, y + 13, innerW, 1)
    }
  })

  return sliceCanvasTiles(canvas, fullScreenSpecs(38))
}
