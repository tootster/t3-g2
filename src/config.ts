/** Prefilled in the phone form; set VITE_T3_SERVER in .env.local to change it. */
export const DEFAULT_SERVER: string = import.meta.env?.VITE_T3_SERVER ?? ''

export const MAX_RECORD_MS = 60_000

/**
 * Addresses to look for T3 servers at, so other machines show up without typing a URL.
 * Comma-separated origins in VITE_T3_CANDIDATES, e.g. your tailnet addresses.
 */
export const CANDIDATE_ORIGINS: string[] = (import.meta.env?.VITE_T3_CANDIDATES ?? '')
  .split(',')
  .map((value: string) => value.trim().replace(/\/+$/, ''))
  .filter(Boolean)
