import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { KEY_PATTERN } from '../src/widget/manifest'

/** The adapter's own folder: only you can read it (0700), and every file in it is 0600. */
export class StateDir {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
  }

  read(name: string): unknown {
    try { return JSON.parse(readFileSync(join(this.dir, name), 'utf8')) } catch { return null }
  }

  /** Written whole and renamed into place, so a crash never leaves half a file. */
  write(name: string, value: unknown) {
    const file = join(this.dir, name)
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
    renameSync(tmp, file)
  }
}

// --- widget keys --------------------------------------------------------------------------------

/** How many widget keys stay valid: a new one replaces the oldest. */
export const MAX_KEYS = 5
const KEY = new RegExp(KEY_PATTERN)
const HASH = /^[0-9a-f]{64}$/

export const newKey = () => randomBytes(32).toString('base64url')
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex')

/** The stored hash a key matches, or null. Compares against every hash in constant time. */
export function matchKey(key: string | null | undefined, hashes: readonly string[]): string | null {
  if (!key || !KEY.test(key)) return null
  const given = Buffer.from(hashKey(key), 'hex')
  let found: string | null = null
  for (const hash of hashes) if (timingSafeEqual(given, Buffer.from(hash, 'hex')) && !found) found = hash
  return found
}

/**
 * Widget keys (only their SHA-256, newest first) and the Even app recipients bound to them. A recipient
 * is bound by a data request that carried a valid key, and comes loose when that key is replaced.
 */
export interface Keyring {
  keys: string[]
  recipients: Record<string, string>
}

const KEYRING = 'widget.json'

export function loadKeyring(state: StateDir): Keyring {
  const raw = state.read(KEYRING) as Partial<Keyring> | null
  const keys = Array.isArray(raw?.keys) ? raw.keys.filter((k): k is string => typeof k === 'string' && HASH.test(k)).slice(0, MAX_KEYS) : []
  const recipients = Object.fromEntries(Object.entries(raw?.recipients ?? {}).filter(([, hash]) => keys.includes(hash)))
  return { keys, recipients }
}

export const saveKeyring = (state: StateDir, ring: Keyring) => state.write(KEYRING, ring)

/** Adds a key's hash, dropping the oldest past `MAX_KEYS` and the recipients that were bound to it. */
export function addKey(ring: Keyring, hash: string): Keyring {
  const keys = [hash, ...ring.keys.filter(k => k !== hash)].slice(0, MAX_KEYS)
  return { keys, recipients: Object.fromEntries(Object.entries(ring.recipients).filter(([, h]) => keys.includes(h))) }
}

/** A recipient whose key is still valid. */
export const isBound = (ring: Keyring, recipient: string | null): recipient is string =>
  Boolean(recipient && ring.keys.includes(ring.recipients[recipient] ?? ''))
