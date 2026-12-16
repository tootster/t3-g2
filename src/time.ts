/**
 * Short spans of time, the same on the glasses and the phone. Pure, with no DOM or SDK.
 */

/** A running timer: "3:05", "1:02:05". */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** A span to the minute, largest unit first, leaving out a zero second unit: "59m", "2h 14m", "22h", "3d", "4d 3h". */
export function span(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000))
  const unit = (big: number, bigName: string, small: number, smallName: string) => `${big}${bigName}${small ? ` ${small}${smallName}` : ''}`
  if (mins < 60) return `${mins}m`
  if (mins < 24 * 60) return unit(Math.floor(mins / 60), 'h', mins % 60, 'm')
  const hours = Math.floor(mins / 60)
  return unit(Math.floor(hours / 24), 'd', hours % 24, 'h')
}

/** How long ago, in the largest whole unit: "now", "5m", "3h", "2d". */
export function age(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/** The same in words: "now", "5m ago". */
export function ago(iso: string, now: number): string {
  const a = age(iso, now)
  return a === 'now' ? a : `${a} ago`
}
