/**
 * Even Realities G2 Crisp Optical Graphics Engine.
 *
 * Renders Even-OS-native rounded cards, concentric circular usage ring gauges, 7-day spend bar
 * charts, and dashboard glance cards onto an offscreen canvas, quantizes every pixel through a
 * hardware-tuned 4-bit optical LUT (eliminating diffractive waveguide gray halos), and slices the
 * result into valid Even SDK image tiles (<= 288 x 144 each) with FNV-32a hashes for diffing.
 */
import type { GlanceCounts } from '../glance'
import type { DailySpend, HostResources } from '../t3/insights'
import type { ProviderMeter } from '../t3/limits'

export interface OpticalTile {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  key: string
  png: Uint8Array
}

/**
 * 4-bit optical lookup table verified on real G2 diffractive waveguides:
 * snaps dim anti-aliasing noise (< 58) straight to black (0) so edges stay razor-crisp with zero
 * blurry green halos, and quantizes visible intensities into clean waveguide luminance steps.
 */
export const CRISP_OPTICAL_LUT = new Uint8Array(256)
for (let i = 0; i < 256; i++) {
  if (i < 58) CRISP_OPTICAL_LUT[i] = 0
  else if (i < 110) CRISP_OPTICAL_LUT[i] = 4 * 17
  else if (i < 165) CRISP_OPTICAL_LUT[i] = 8 * 17
  else if (i < 215) CRISP_OPTICAL_LUT[i] = 12 * 17
  else CRISP_OPTICAL_LUT[i] = 15 * 17
}

const UI_FONT = `-apple-system, 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif`

/** Fast stable hash for tile diffing so unchanged tiles are never re-sent over BLE. */
export function fnv32a(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** Applies the 4-bit optical LUT in-place on an RGBA ImageData buffer. */
export function applyOpticalLut(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const lum = Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2])
    const v = CRISP_OPTICAL_LUT[lum < 0 ? 0 : lum > 255 ? 255 : lum]
    pixels[i] = v
    pixels[i + 1] = v
    pixels[i + 2] = v
    pixels[i + 3] = 255
  }
}

function moneyShort(usd: number): string {
  if (usd >= 1000) return `$${(usd / 1000).toFixed(1)}k`
  if (usd >= 100) return `$${Math.round(usd)}`
  return `$${usd.toFixed(2)}`
}

/** Smooth rounded rectangle path. */
function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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

/** Sleek Even-OS rounded card frame with subtle corner luminance accents. */
export function drawRoundedCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 10,
  borderColor = '#505050',
  accentCorners = true,
): void {
  ctx.save()
  ctx.strokeStyle = borderColor
  ctx.lineWidth = 2
  roundRectPath(ctx, x + 1, y + 1, w - 2, h - 2, radius)
  ctx.stroke()

  if (accentCorners) {
    ctx.strokeStyle = '#C8C8C8'
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    const len = 14
    // Top-left bright arc accent
    ctx.beginPath()
    ctx.moveTo(x + 1, y + 1 + radius + len)
    ctx.lineTo(x + 1, y + 1 + radius)
    ctx.quadraticCurveTo(x + 1, y + 1, x + 1 + radius, y + 1)
    ctx.lineTo(x + 1 + radius + len, y + 1)
    ctx.stroke()
    // Bottom-right bright arc accent
    ctx.beginPath()
    ctx.moveTo(x + w - 1 - radius - len, y + h - 1)
    ctx.lineTo(x + w - 1 - radius, y + h - 1)
    ctx.quadraticCurveTo(x + w - 1, y + h - 1, x + w - 1, y + h - 1 - radius)
    ctx.lineTo(x + w - 1, y + h - 1 - radius - len)
    ctx.stroke()
  }
  ctx.restore()
}

interface RingOptions {
  cx: number
  cy: number
  radius: number
  outerPercent: number
  innerPercent?: number | null
  centerText: string
  centerSub?: string
  title: string
  meta?: string
  strokeWidth?: number
  compact?: boolean
}

/**
 * Even-OS concentric circular gauge:
 * - Outer ring: dim full track + bright active arc from 12 o'clock with rounded caps.
 * - Optional inner concentric ring: second usage window (e.g. 7d inside 5h) in crisp mid-tone.
 * - Bold centered percentage + crisp provider title and reset timer underneath.
 */
function drawCircularGauge(ctx: CanvasRenderingContext2D, opts: RingOptions): void {
  const { cx, cy, radius, outerPercent, innerPercent, centerText, centerSub, title, meta, strokeWidth = 6, compact = false } = opts
  const start = -Math.PI / 2
  const clampedOuter = Math.max(0, Math.min(100, outerPercent))

  ctx.save()
  // Outer dim track
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.strokeStyle = '#555555'
  ctx.lineWidth = strokeWidth
  ctx.stroke()

  // Outer active bright arc
  if (clampedOuter > 0) {
    const end = start + (Math.PI * 2 * Math.max(clampedOuter, 2)) / 100
    ctx.beginPath()
    ctx.arc(cx, cy, radius, start, end)
    ctx.strokeStyle = '#FFFFFF'
    ctx.lineWidth = strokeWidth
    ctx.lineCap = 'round'
    ctx.stroke()
  }

  // Optional concentric inner ring (secondary window, e.g. 7d)
  if (innerPercent !== null && innerPercent !== undefined) {
    const innerR = radius - strokeWidth - 3
    const clampedInner = Math.max(0, Math.min(100, innerPercent))
    ctx.beginPath()
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2)
    ctx.strokeStyle = '#484848'
    ctx.lineWidth = 3
    ctx.stroke()

    if (clampedInner > 0) {
      const end = start + (Math.PI * 2 * Math.max(clampedInner, 2)) / 100
      ctx.beginPath()
      ctx.arc(cx, cy, innerR, start, end)
      ctx.strokeStyle = '#C4C4C4'
      ctx.lineWidth = 3
      ctx.lineCap = 'round'
      ctx.stroke()
    }
  }

  // Center figure
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#FFFFFF'
  const bigSize = compact ? 15 : radius >= 34 ? 21 : 18
  ctx.font = `700 ${bigSize}px ${UI_FONT}`
  ctx.fillText(centerText, cx, centerSub ? cy - (compact ? 4 : 5) : cy + 1)

  if (centerSub) {
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `700 ${compact ? 10 : 11}px ${UI_FONT}`
    ctx.fillText(centerSub.toUpperCase(), cx, cy + (compact ? 9 : 12))
  }

  // Label & reset countdown underneath the ring
  const titleY = cy + radius + (compact ? 13 : 16)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 ${compact ? 12 : 14}px ${UI_FONT}`
  ctx.fillText(title.toUpperCase(), cx, titleY)

  if (meta) {
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `600 ${compact ? 10 : 12}px ${UI_FONT}`
    ctx.fillText(meta, cx, titleY + (compact ? 13 : 15))
  }
  ctx.restore()
}

/** Horizontal pill progress bar for CPU / RAM. */
function drawPillBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ratio: number): void {
  const r = h / 2
  const clamped = Math.max(0, Math.min(1, ratio))
  ctx.save()
  ctx.fillStyle = '#555555'
  roundRectPath(ctx, x, y, w, h, r)
  ctx.fill()
  if (clamped > 0) {
    const fillW = Math.max(h, Math.round(w * clamped))
    ctx.fillStyle = '#FFFFFF'
    roundRectPath(ctx, x, y, fillW, h, r)
    ctx.fill()
  }
  ctx.restore()
}

/** Slices a source canvas into quantized optical PNG tiles ready for `ImageContainerProperty`. */
async function sliceOpticalTiles(
  source: HTMLCanvasElement,
  specs: Array<{ id: number; name: string; sx: number; sy: number; x: number; y: number; w: number; h: number }>,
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
    const img = tctx.getImageData(0, 0, s.w, s.h)
    applyOpticalLut(img.data)
    tctx.putImageData(img, 0, 0)
    const blob = await new Promise<Blob | null>(resolve => tile.toBlob(resolve, 'image/png'))
    if (!blob) continue
    const png = new Uint8Array(await blob.arrayBuffer())
    tiles.push({ id: s.id, name: s.name, x: s.x, y: s.y, w: s.w, h: s.h, key: fnv32a(png), png })
  }
  return tiles
}

// --- Usage Hero (Circular AI Usage Meters + 7-Day Spend Bar Chart) ------------------------------

export interface UsageHeroInput {
  meters: ProviderMeter[]
  todayCostUsd: number | null
  weekCostUsd: number | null
  cachedShare: number | null
  daily: DailySpend[]
}

export function usageHeroSignature(input: UsageHeroInput): string {
  const m = input.meters.slice(0, 3).map(x => `${x.driver}:${x.primary.usedPercent}:${x.primary.reset}:${x.secondary?.usedPercent ?? ''}:${x.free}/${x.counted}`).join('|')
  const d = input.daily.map(x => Math.round(x.costUsd)).join(',')
  return `usage:${m}:${Math.round((input.todayCostUsd ?? -1) * 10)}:${Math.round(input.weekCostUsd ?? -1)}:${d}`
}

/**
 * Renders the Usage screen's 544 x 136 hero graphic as two seamless 272 x 136 optical tiles:
 * - Left rounded card: 1–3 concentric circular ring gauges (Claude / Codex / Gemini) with bold %,
 *   window tag, reset countdown, and pool availability.
 * - Right rounded card (when spend is available): 7-day daily usage bar chart + today/7d spend.
 */
export async function renderUsageHero(input: UsageHeroInput): Promise<OpticalTile[]> {
  if (typeof document === 'undefined') return []
  const W = 544
  const H = 136
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return []

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)

  const hasSpend = input.todayCostUsd !== null || input.daily.some(d => d.costUsd > 0)
  const shown = input.meters.slice(0, hasSpend ? 3 : 4)
  const ringsW = hasSpend ? 364 : W

  // Left card: Circular AI Usage Meters
  drawRoundedCard(ctx, 0, 0, ringsW, H, 10, '#505050', true)

  if (shown.length === 0) {
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `600 18px ${UI_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('No provider limits yet', ringsW / 2, H / 2)
  } else {
    const slotW = ringsW / shown.length
    const radius = shown.length >= 3 ? 33 : 37
    const cy = 50
    shown.forEach((m, i) => {
      const cx = Math.round(slotW * (i + 0.5))
      const resetPart = m.primary.reset || m.nextFree || (m.secondary?.reset ?? '')
      const poolPart = m.counted > 1 ? `${m.free}/${m.counted}` : ''
      const meta = [resetPart, poolPart].filter(Boolean).join(' · ') || `${m.primary.leftPercent}% left`
      drawCircularGauge(ctx, {
        cx,
        cy,
        radius,
        outerPercent: m.primary.usedPercent,
        innerPercent: m.secondary ? m.secondary.usedPercent : null,
        centerText: `${m.primary.usedPercent}%`,
        centerSub: m.primary.tag,
        title: m.provider.slice(0, 8),
        meta,
        strokeWidth: shown.length >= 3 ? 5 : 6,
      })
    })
  }

  // Right card: 7-Day Usage Bar Graph + Spend
  if (hasSpend) {
    const rx = ringsW + 10
    const rw = W - rx
    drawRoundedCard(ctx, rx, 0, rw, H, 10, '#505050', true)

    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `700 12px ${UI_FONT}`
    ctx.fillText('7D USAGE', rx + 14, 12)

    const todayStr = moneyShort(input.todayCostUsd ?? 0)
    ctx.fillStyle = '#FFFFFF'
    ctx.font = `700 22px ${UI_FONT}`
    const todayW = ctx.measureText(todayStr).width
    ctx.fillText(todayStr, rx + 14, 26)

    ctx.fillStyle = '#BBBBBB'
    ctx.font = `600 12px ${UI_FONT}`
    if (rx + 14 + todayW + 6 + ctx.measureText('today').width <= rx + rw - 10) {
      ctx.fillText('today', rx + 14 + todayW + 6, 35)
    }

    // 7-day bar chart
    const bars = input.daily.length ? input.daily.slice(-7) : [{ day: '', costUsd: input.todayCostUsd ?? 0, tokens: 0 }]
    const maxVal = Math.max(1, ...bars.map(b => b.costUsd))
    const chartX = rx + 14
    const chartW = rw - 28
    const chartBottom = 104
    const chartMaxH = 44
    const gap = 6
    const barW = Math.max(8, Math.floor((chartW - gap * (bars.length - 1)) / bars.length))

    // Subtle baseline
    ctx.fillStyle = '#505050'
    ctx.fillRect(chartX, chartBottom + 2, chartW, 2)

    bars.forEach((b, i) => {
      const h = b.costUsd > 0 ? Math.max(6, Math.round((b.costUsd / maxVal) * chartMaxH)) : 4
      const bx = chartX + i * (barW + gap)
      const by = chartBottom - h
      ctx.fillStyle = i === bars.length - 1 ? '#FFFFFF' : '#808080'
      roundRectPath(ctx, bx, by, barW, h, 3)
      ctx.fill()
    })

    // Footer: 7-day total & cache hit rate
    const wk = input.weekCostUsd !== null ? `${moneyShort(input.weekCostUsd)} 7d` : ''
    const cache = input.cachedShare !== null ? `${Math.round(input.cachedShare * 100)}% cache` : ''
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `600 12px ${UI_FONT}`
    ctx.fillText([wk, cache].filter(Boolean).join(' · '), rx + 14, 113)
  }

  return sliceOpticalTiles(canvas, [
    { id: 13, name: 'hero_l', sx: 0, sy: 0, x: 16, y: 36, w: 272, h: H },
    { id: 14, name: 'hero_r', sx: 272, sy: 0, x: 288, y: 36, w: 272, h: H },
  ])
}

// --- Dashboard Hero (3 Sleek Rounded Glance Cards) ----------------------------------------------

export interface DashboardHeroInput {
  counts: GlanceCounts
  meters: ProviderMeter[]
  todayCostUsd: number | null
  hostLabel: string
  hostOnline: boolean
  host: HostResources | null
}

export function dashboardHeroSignature(input: DashboardHeroInput): string {
  const c = `${input.counts.ask}/${input.counts.run}/${input.counts.fresh}/${input.counts.failed}`
  const m = input.meters.slice(0, 2).map(x => `${x.driver}:${x.primary.usedPercent}`).join(',')
  const h = input.host ? `${Math.round((input.host.cpu ?? 0) * 100)}:${Math.round(input.host.usedMemoryBytes / 1e9)}` : input.hostOnline ? 'on' : 'off'
  return `dash:${c}:${m}:${Math.round(input.todayCostUsd ?? -1)}:${h}`
}

/**
 * Renders the Dashboard screen's 544 x 92 glance strip as two seamless 272 x 92 optical tiles:
 * - Card 1 (Attention Ring): circular badge showing waiting/running agents.
 * - Card 2 (Usage Mini-Rings): two circular gauges for top AI providers + today's spend.
 * - Card 3 (Host Pulse): rounded card with crisp CPU & RAM pill bars.
 */
export async function renderDashboardHero(input: DashboardHeroInput): Promise<OpticalTile[]> {
  if (typeof document === 'undefined') return []
  const W = 544
  const H = 92
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return []

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)

  // Card 1: Attention status ring (0..172)
  const c1W = 172
  drawRoundedCard(ctx, 0, 0, c1W, H, 10, '#505050', true)
  const urgent = input.counts.ask > 0
  const busy = input.counts.run > 0
  const ringNum = urgent ? String(input.counts.ask) : busy ? String(input.counts.run) : 'OK'
  const ringPct = urgent ? 100 : busy ? 66 : 100
  const r1 = 26
  const cx1 = 42
  const cy1 = 46

  ctx.save()
  ctx.beginPath()
  ctx.arc(cx1, cy1, r1, 0, Math.PI * 2)
  ctx.strokeStyle = '#555555'
  ctx.lineWidth = 5
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(cx1, cy1, r1, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * ringPct) / 100)
  ctx.strokeStyle = urgent ? '#FFFFFF' : '#CCCCCC'
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 ${ringNum.length > 1 ? 17 : 22}px ${UI_FONT}`
  ctx.fillText(ringNum, cx1, cy1 + 1)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 15px ${UI_FONT}`
  ctx.fillText(urgent ? 'NEED YOU' : busy ? 'RUNNING' : 'ALL QUIET', 80, 18)

  ctx.fillStyle = '#CCCCCC'
  ctx.font = `600 13px ${UI_FONT}`
  const sub1 = urgent
    ? `${input.counts.run} running`
    : input.counts.fresh > 0
      ? `${input.counts.fresh} new`
      : 'Nothing waiting'
  const sub2 = input.counts.failed > 0
    ? `${input.counts.failed} failed`
    : input.counts.fresh > 0 && urgent
      ? `${input.counts.fresh} new`
      : ''
  ctx.fillText(sub1, 80, 41)
  if (sub2) ctx.fillText(sub2, 80, 60)
  ctx.restore()

  // Card 2: AI Usage Mini-Rings (180..374, w=194)
  const c2X = 180
  const c2W = 194
  drawRoundedCard(ctx, c2X, 0, c2W, H, 10, '#505050', true)
  const topMeters = input.meters.slice(0, 2)
  if (topMeters.length > 0) {
    const slotW = c2W / topMeters.length
    topMeters.forEach((m, i) => {
      drawCircularGauge(ctx, {
        cx: Math.round(c2X + slotW * (i + 0.5)),
        cy: 36,
        radius: 24,
        outerPercent: m.primary.usedPercent,
        innerPercent: null,
        centerText: `${m.primary.usedPercent}%`,
        title: m.provider.slice(0, 7),
        strokeWidth: 4,
        compact: true,
      })
    })
  } else {
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `600 14px ${UI_FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(input.todayCostUsd !== null ? `${moneyShort(input.todayCostUsd)} today` : 'Usage synced', c2X + c2W / 2, H / 2)
  }

  // Card 3: Host CPU & RAM + Today Spend (382..544, w=162)
  const c3X = 382
  const c3W = W - c3X
  drawRoundedCard(ctx, c3X, 0, c3W, H, 10, '#505050', true)
  ctx.save()
  ctx.textBaseline = 'top'
  let spendW = 0
  if (input.todayCostUsd !== null) {
    const spendStr = moneyShort(input.todayCostUsd)
    ctx.textAlign = 'right'
    ctx.fillStyle = '#CCCCCC'
    ctx.font = `700 12px ${UI_FONT}`
    spendW = ctx.measureText(spendStr).width + 8
    ctx.fillText(spendStr, c3X + c3W - 12, 11)
  }
  ctx.textAlign = 'left'
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 13px ${UI_FONT}`
  const maxHostW = c3W - 24 - spendW
  let hostTitle = (input.hostLabel || 'HOST').toUpperCase()
  if (ctx.measureText(hostTitle).width > maxHostW) {
    // Prefer whole words ("MACBOOK PRO" -> "MACBOOK") over orphan single-letter fragments ("MACBOOK P").
    const words = hostTitle.split(/\s+/).filter(Boolean)
    while (words.length > 1 && ctx.measureText(words.join(' ')).width > maxHostW) words.pop()
    hostTitle = words.join(' ')
    while (hostTitle.length > 2 && ctx.measureText(hostTitle).width > maxHostW) hostTitle = hostTitle.slice(0, -1).trimEnd()
  }
  ctx.fillText(hostTitle, c3X + 12, 11)

  if (!input.hostOnline) {
    ctx.fillStyle = '#BBBBBB'
    ctx.font = `600 14px ${UI_FONT}`
    ctx.fillText('Offline', c3X + 12, 42)
  } else if (input.host) {
    const cpuPct = input.host.cpu === null ? 0 : Math.round(input.host.cpu * 100)
    const memRatio = input.host.totalMemoryBytes > 0 ? input.host.usedMemoryBytes / input.host.totalMemoryBytes : 0
    const memUsed = Math.round(input.host.usedMemoryBytes / 1e9)
    const memTot = Math.round(input.host.totalMemoryBytes / 1e9)

    ctx.fillStyle = '#CCCCCC'
    ctx.font = `600 12px ${UI_FONT}`
    ctx.fillText(`CPU ${cpuPct}%`, c3X + 12, 32)
    drawPillBar(ctx, c3X + 12, 47, c3W - 24, 6, cpuPct / 100)

    ctx.fillText(`RAM ${memUsed}/${memTot}G`, c3X + 12, 59)
    drawPillBar(ctx, c3X + 12, 74, c3W - 24, 6, memRatio)
  } else {
    ctx.fillStyle = '#CCCCCC'
    ctx.font = `600 14px ${UI_FONT}`
    ctx.fillText('Connected', c3X + 12, 42)
  }
  ctx.restore()

  return sliceOpticalTiles(canvas, [
    { id: 13, name: 'hero_l', sx: 0, sy: 0, x: 16, y: 36, w: 272, h: H },
    { id: 14, name: 'hero_r', sx: 272, sy: 0, x: 288, y: 36, w: 272, h: H },
  ])
}
