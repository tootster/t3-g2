/**
 * News-grade Markdown to Even G2 reading text formatter.
 *
 * Converts Markdown headings, bullets (with hanging indents), numbered lists, task checklists,
 * quotes, code blocks, tables, URLs and long file paths into crisp, word-wrapped text measured
 * against the G2 firmware font so lines never collide with rounded borders or the native scrollbar.
 */
import { byteLength, charWidth, renderable, textWidth } from './font'

export type Block =
  | { kind: 'para'; text: string }
  | { kind: 'line'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'item'; marker: string; depth: number; text: string }
  | { kind: 'quote'; alert?: string; text: string }
  | { kind: 'code'; lang: string; title?: string; lines: string[] }
  | { kind: 'rule' }
  | { kind: 'table'; rows: string[][] }

const SPACE = charWidth(' ')
const ELL = '…'

const GLYPHS: Record<string, string> = {
  '✅': '√', '✔': '√', '✓': '√', '☑': '√',
  '❌': '×', '✗': '×', '✘': '×', '⚠': '!',
  '➜': '→', '▸': '›', '▹': '›', '►': '›',
  '◦': '–', '▪': '•', '‣': '•', '⁃': '–',
  '\t': '    ',
}

export function cleanGlyphs(s: string): string {
  return renderable(
    s
      .replace(/[\u{FE0F}\u{200D}\u{200B}]/gu, '')
      .replace(/./gu, ch => GLYPHS[ch] ?? (/\p{Extended_Pictographic}/u.test(ch) ? '' : ch))
      .replace(/`/g, ''),
  )
}

function cutPx(s: string, maxPx: number): string {
  if (textWidth(s) <= maxPx) return s
  const chars = Array.from(s)
  while (chars.length && textWidth(chars.join('') + ELL) > maxPx) chars.pop()
  return chars.join('').trimEnd() + ELL
}

/** Word-boundary single-line truncation for list rows and headers. */
export function truncateWord(s: string, maxPx: number, minKeep = 0.6): string {
  if (textWidth(s) <= maxPx) return s
  const hard = cutPx(s, maxPx)
  const head = hard.slice(0, -1)
  const m = /^(.*[\s/·,;:–-])\S*$/u.exec(head)
  const soft = m ? m[1].replace(/[\s·,;:–-]+$/u, '') : ''
  return soft && textWidth(soft) >= maxPx * minKeep ? soft + ELL : hard
}

/** Long URL: drop scheme/www and cut cleanly at a slash with `…`. */
export function shortUrl(url: string, maxPx: number): string {
  const u = url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')
  if (textWidth(u) <= maxPx) return u
  const parts = u.split('/')
  let out = parts[0]
  for (const p of parts.slice(1)) {
    if (textWidth(`${out}/${p}/${ELL}`) > maxPx) break
    out += `/${p}`
  }
  return textWidth(`${out}/${ELL}`) <= maxPx ? `${out}/${ELL}` : cutPx(u, maxPx)
}

/** Long file path: keep the trailing segments behind `…/`. */
export function shortPath(path: string, maxPx: number): string {
  if (textWidth(path) <= maxPx) return path
  const parts = path.split('/')
  let out = parts.pop()!
  while (parts.length && textWidth(`${ELL}/${parts.at(-1)}/${out}`) <= maxPx) out = `${parts.pop()}/${out}`
  return textWidth(`${ELL}/${out}`) <= maxPx ? `${ELL}/${out}` : cutPx(out, maxPx)
}

/** Compact GitHub PR / Issue / Commit chips before falling back to `shortUrl`. */
export function smartUrl(url: string, maxPx: number): string {
  const pr = /github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/i.exec(url)
  if (pr) return `PR #${pr[1]}`
  const issue = /github\.com\/[^/]+\/[^/]+\/issues\/(\d+)/i.exec(url)
  if (issue) return `Issue #${issue[1]}`
  const commit = /github\.com\/[^/]+\/[^/]+\/commit\/([0-9a-f]{7,40})/i.exec(url)
  if (commit) return `@${commit[1].slice(0, 7)}`
  return shortUrl(url, maxPx)
}

/** Converts common inline LaTeX math tokens into clean Unicode for Even G2 readability. */
export function cleanMath(s: string): string {
  return s
    .replace(/\$\$([^$]+)\$\$/g, (_, expr: string) => cleanMathExpr(expr))
    .replace(/(?<![\\$])\$([^$\n]+?)\$/g, (_, expr: string) => cleanMathExpr(expr))
}

function cleanMathExpr(expr: string): string {
  return expr
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
    .replace(/\\text\{([^}]+)\}/g, '$1')
    .replace(/\\(?:le|leq)\b/g, '≤')
    .replace(/\\(?:ge|geq)\b/g, '≥')
    .replace(/\\(?:ne|neq)\b/g, '≠')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\times\b/g, '×')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\(?:to|rightarrow|Rightarrow)\b/g, '→')
    .replace(/\\leftarrow\b/g, '←')
    .replace(/\\pm\b/g, '±')
    .replace(/\\infty\b/g, 'inf')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '')
    .trim()
}

export function inlineMarkdown(s: string, lineW: number): string {
  const code: string[] = []
  let t = cleanMath(s)
    .replace(/`([^`]+)`/g, (_, c) => `\u0000${code.push(c) - 1}\u0000`)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => (alt ? `[Photo: ${alt}]` : '[Photo]'))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:details|summary)[^>]*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
    .replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, '$1')
  t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => code[Number(i)])
  t = t.replace(/https?:\/\/[^\s)]+/g, u => smartUrl(u, lineW * 0.6))
  t = t.replace(/(?<![\w.])(?:~|\.{1,2})?(?:\/[\w.@+-]+){3,}\/?/g, p => shortPath(p, lineW * 0.6))
  return cleanGlyphs(t).replace(/[ \u00a0]{2,}/g, ' ').trim()
}

const FENCE = /^\s*(```|~~~)\s*([a-zA-Z0-9_+#.-]*)(.*)$/
const FENCE_TITLE = /(?:^|\s)(?:title|file(?:name)?)=(?:"([^"]+)"|'([^']+)'|(\S+))/i
const FENCE_BARE_FILE = /^\s*([\w./-]+\.[a-z0-9]{1,8})\s*$/i
const INSIGHT_START = /^\s*`?★\s*Insight\b/i
const INSIGHT_END = /^\s*`?[─━-]{8,}`?\s*$/
const DETAILS_SUMMARY = /^\s*<summary>(.*?)<\/summary>\s*$/i
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const ALERT_TAG = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/
const INDENTED_SUB = /^\s{2,}\S/
const STRUCTURED = /^#\d+\b|^[A-Za-z][^.:!?]{1,28}:\s| · |\(\d+\)\s*$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())

export function parseBlocks(md: string): Block[] {
  const out: Block[] = []
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fence = FENCE.exec(line)
    if (fence) {
      const lang = (fence[2] || '').trim()
      const meta = (fence[3] || '').trim()
      const tm = FENCE_TITLE.exec(meta)
      const bare = !tm ? FENCE_BARE_FILE.exec(meta) : null
      const title = (tm?.[1] ?? tm?.[2] ?? tm?.[3] ?? bare?.[1] ?? '').trim() || undefined
      const body: string[] = []
      while (++i < lines.length && !/^\s*(```|~~~)\s*$/.test(lines[i])) body.push(lines[i])
      out.push({ kind: 'code', lang, ...(title ? { title } : {}), lines: body })
      continue
    }
    if (INSIGHT_START.test(line)) {
      const body: string[] = []
      while (++i < lines.length && !INSIGHT_END.test(lines[i])) {
        if (lines[i].trim()) body.push(lines[i].trim())
      }
      if (body.length) out.push({ kind: 'quote', alert: 'INSIGHT', text: body.join(' ') })
      continue
    }
    if (/^\s*<\/?details[^>]*>\s*$/i.test(line)) continue
    const sum = DETAILS_SUMMARY.exec(line)
    if (sum) { out.push({ kind: 'line', text: `› ${sum[1].trim()}` }); continue }
    if (!line.trim()) continue
    const h = HEADING.exec(line)
    if (h) { out.push({ kind: 'heading', level: h[1].length, text: h[2] }); continue }
    if (RULE.test(line)) { out.push({ kind: 'rule' }); continue }
    if (line.includes('|') && TABLE_SEP.test(lines[i + 1] ?? '')) {
      const rows = [cells(line)]
      i++
      while (i + 1 < lines.length && lines[i + 1].includes('|') && lines[i + 1].trim()) rows.push(cells(lines[++i]))
      out.push({ kind: 'table', rows })
      continue
    }
    const it = ITEM.exec(line)
    if (it) {
      const [, indent, bullet, task, text] = it
      const depth = Math.min(2, Math.floor(indent.replace(/\t/g, '  ').length / 2))
      const marker = task !== undefined ? (task === ' ' ? '□' : '■') : /\d/.test(bullet) ? bullet.replace(')', '.') : depth ? '–' : '•'
      let full = text
      while (i + 1 < lines.length && lines[i + 1].trim() && /^\s{2,}\S/.test(lines[i + 1]) && !ITEM.test(lines[i + 1])) full += ` ${lines[++i].trim()}`
      out.push({ kind: 'item', marker, depth, text: full })
      continue
    }
    const q = QUOTE.exec(line)
    if (q) {
      let full = q[1]
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1])) full += ` ${QUOTE.exec(lines[++i])![1]}`
      const alert = ALERT_TAG.exec(full)
      out.push({
        kind: 'quote',
        ...(alert ? { alert: alert[1].toUpperCase(), text: full.slice(alert[0].length).trim() } : { text: full }),
      })
      continue
    }
    if (INDENTED_SUB.test(line)) {
      out.push({ kind: 'item', marker: '•', depth: 0, text: line.trim() })
      continue
    }
    const trimmed = line.trim()
    if (STRUCTURED.test(trimmed)) {
      out.push({ kind: 'line', text: trimmed })
      continue
    }
    let full = trimmed
    while (
      i + 1 < lines.length
      && lines[i + 1].trim()
      && !INDENTED_SUB.test(lines[i + 1])
      && !STRUCTURED.test(lines[i + 1].trim())
      && ![FENCE, HEADING, RULE, ITEM, QUOTE].some(r => r.test(lines[i + 1]))
    ) full += ` ${lines[++i].trim()}`
    out.push({ kind: 'para', text: full })
  }
  return out
}

const SPLIT_AFTER = /[/.\-_?&=,:;)\]}]/

function splitLong(token: string, maxPx: number): string[] {
  const parts: string[] = []
  let rest = token
  while (textWidth(rest) > maxPx) {
    const chars = Array.from(rest)
    let n = 0
    while (n < chars.length && textWidth(chars.slice(0, n + 1).join('')) <= maxPx) n++
    let cut = Math.max(1, n)
    for (let k = n - 1; k > n * 0.5; k--) if (SPLIT_AFTER.test(chars[k])) { cut = k + 1; break }
    parts.push(chars.slice(0, cut).join(''))
    rest = chars.slice(cut).join('')
  }
  parts.push(rest)
  return parts
}

/** Word-wraps `text` cleanly to `maxPx` with optional hanging indent (`first` vs `rest`). */
export function wrapMeasured(text: string, maxPx: number, first = '', rest = ''): string[] {
  const lines: string[] = []
  let line = first
  let empty = true
  const push = () => { lines.push(line.trimEnd()); line = rest; empty = true }
  for (const word of text.split(/ +/).filter(Boolean)) {
    const candidate = empty ? line + word : `${line} ${word}`
    if (textWidth(candidate) <= maxPx) { line = candidate; empty = false; continue }
    if (!empty) push()
    if (textWidth(line + word) <= maxPx) { line += word; empty = false; continue }
    const pieces = splitLong(word, Math.max(40, maxPx - textWidth(line)))
    pieces.forEach((p, k) => { line += p; empty = false; if (k < pieces.length - 1) push() })
  }
  if (!empty || !lines.length) lines.push(line.trimEnd())
  return lines
}

function wrapCode(text: string, maxPx: number, first: string, rest: string): string[] {
  const lines: string[] = []
  let prefix = first
  let chars = Array.from(text)
  while (chars.length) {
    let n = 0
    while (n < chars.length && textWidth(prefix + chars.slice(0, n + 1).join('')) <= maxPx) n++
    let cut = Math.max(1, n)
    const at = (k: number, strong: boolean) => strong
      ? (chars[k] === '.' ? k : /[\s,(]/.test(chars[k]) ? k + 1 : -1)
      : (/[/\-_?&=:;)\]}]/.test(chars[k]) ? k + 1 : -1)
    if (n < chars.length) {
      for (const strong of [true, false]) {
        let found = -1
        for (let k = n - 1; k > n * 0.5 && found < 0; k--) found = at(k, strong)
        if (found > 0) { cut = found; break }
      }
    }
    lines.push((prefix + chars.slice(0, cut).join('')).trimEnd())
    chars = chars.slice(cut)
    while (chars[0] === ' ') chars.shift()
    prefix = rest
  }
  return lines.length ? lines : [first.trimEnd()]
}

const spaces = (px: number) => ' '.repeat(Math.max(0, Math.round(px / SPACE)))

/**
 * Formats Markdown into crisp News-style G2 lines fitted strictly inside `maxPx` (leaving room
 * for container padding and the firmware scrollbar).
 */
export function formatG2Markdown(md: string, maxPx: number): string[] {
  const out: string[] = []
  let prev: Block['kind'] | null = null
  for (const b of parseBlocks(md)) {
    if (b.kind === 'rule') continue
    const intro = (prev === 'para' || prev === 'line') && b.kind === 'item'
    const stacked = prev === 'line' && (b.kind === 'line' || b.kind === 'para')
    const gap = prev !== null && !(prev === 'item' && b.kind === 'item') && prev !== 'heading' && !intro && !stacked
    if (gap) out.push('')
    switch (b.kind) {
      case 'heading': {
        const t = inlineMarkdown(b.text, maxPx)
        out.push(...wrapMeasured(t.toUpperCase(), maxPx))
        if (b.level <= 2) {
          const ruleCount = Math.max(4, Math.min(12, Math.floor(Math.min(textWidth(t.toUpperCase()), maxPx * 0.55) / charWidth('─'))))
          out.push('─'.repeat(ruleCount))
        }
        break
      }
      case 'line':
      case 'para':
        out.push(...wrapMeasured(inlineMarkdown(b.text, maxPx), maxPx))
        break
      case 'item': {
        const lead = spaces(b.depth * 18)
        const head = `${lead}${b.marker} `
        out.push(...wrapMeasured(inlineMarkdown(b.text, maxPx), maxPx, head, spaces(textWidth(head))))
        break
      }
      case 'quote': {
        const body = inlineMarkdown(b.text, maxPx)
        const text = b.alert ? `${b.alert} · ${body}` : body
        out.push(...wrapMeasured(text, maxPx, '┃ ', '┃ '))
        break
      }
      case 'code': {
        // Sleek open-right rounded code box: `╭─ TS · file.ts ───` / `│ code` / `╰─────────────`
        const tag = (b.lang || 'CODE').toUpperCase().slice(0, 8)
        const label = b.title ? `${tag} · ${b.title.split('/').slice(-1)[0]}` : tag
        const prefixTop = `╭─ ${truncateWord(label, maxPx * 0.55)} `
        const topDash = Math.max(2, Math.floor((maxPx * 0.72 - textWidth(prefixTop)) / charWidth('─')))
        out.push(`${prefixTop}${'─'.repeat(topDash)}`)
        for (const raw of b.lines) {
          const l = cleanGlyphs(raw.replace(/\t/g, '  ')).replace(/\s+$/, '')
          if (!l.trim()) { out.push('│'); continue }
          const lead = l.length - l.trimStart().length
          const indent = '│ ' + ' '.repeat(Math.min(8, lead * 2))
          out.push(...wrapCode(l.trim(), maxPx, indent, indent + '  '))
        }
        const botDash = Math.max(5, Math.floor((maxPx * 0.72 - charWidth('╰')) / charWidth('─')))
        out.push(`╰${'─'.repeat(botDash)}`)
        break
      }
      case 'table': {
        const rows = b.rows.map(r => r.map(c => inlineMarkdown(c, maxPx)))
        const cols = Math.max(...rows.map(r => r.length))
        const colW = Array.from({ length: cols }, (_, c) => Math.max(...rows.map(r => textWidth(r[c] ?? ''))))
        const GAP = 16
        const fits = colW.reduce((a, w) => a + w, 0) + GAP * (cols - 1) <= maxPx
        if (fits) {
          rows.forEach((r, rowIdx) => {
            let line = ''
            let x = 0
            r.forEach((c, k) => { line += spaces(x - textWidth(line)) + c; x += colW[k] + GAP })
            out.push(line.trimEnd())
            if (rowIdx === 0 && rows.length > 1) {
              const totalW = Math.min(maxPx, colW.reduce((a, w) => a + w, 0) + GAP * (cols - 1))
              out.push('─'.repeat(Math.max(4, Math.floor(totalW / charWidth('─')))))
            }
          })
        } else {
          const [head, ...body] = rows
          body.forEach(r => out.push(...wrapMeasured(r.map((c, k) => (k && head[k] ? `${head[k]}: ${c}` : c)).join(' · '), maxPx, '', '   ')))
        }
        break
      }
    }
    prev = b.kind
  }
  return out
}

/** Splits lines into paragraph-aware chunks <= `maxBytes` (default 999 for Even G2 text containers). */
export function chunkG2Lines(lines: string[], maxBytes = 999): string[] {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    while (i < lines.length && !lines[i]) i++
    if (i >= lines.length) break
    let end = i
    let size = 0
    while (end < lines.length) {
      const nextSize = byteLength(lines[end]) + (end > i ? 1 : 0)
      if (size + nextSize > maxBytes) break
      size += nextSize
      end++
    }
    if (end === i) end = i + 1
    if (end < lines.length) {
      const third = i + Math.floor(((end - i) * 2) / 3)
      for (let k = end - 1; k > third; k--) if (!lines[k]) { end = k; break }
    }
    out.push(lines.slice(i, end).join('\n').replace(/\n+$/, ''))
    i = end
  }
  return out.length ? out : [' ']
}
