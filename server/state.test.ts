import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KEY_PATTERN } from '../src/widget/manifest'
import { addKey, hashKey, isBound, loadKeyring, matchKey, MAX_KEYS, newKey, saveKeyring, StateDir } from './state'

const tempState = () => new StateDir(join(mkdtempSync(join(tmpdir(), 't3-g2-state-')), 'adapter'))

describe('widget keys', () => {
  it('are 32 random bytes in base64url, as the widget config expects', () => {
    const key = newKey()
    expect(key).toMatch(new RegExp(KEY_PATTERN))
    expect(Buffer.from(key, 'base64url')).toHaveLength(32)
    expect(newKey()).not.toBe(key)
  })
  it('are kept only as SHA-256 and matched against every stored hash', () => {
    const [a, b] = [newKey(), newKey()]
    const hashes = [hashKey(a), hashKey(b)]
    expect(hashKey(a)).toMatch(/^[0-9a-f]{64}$/)
    expect(matchKey(a, hashes)).toBe(hashes[0])
    expect(matchKey(b, hashes)).toBe(hashes[1])
    expect(matchKey(newKey(), hashes)).toBeNull()
    expect(matchKey(hashes[0], hashes)).toBeNull()
    expect(matchKey('', hashes)).toBeNull()
    expect(matchKey(null, hashes)).toBeNull()
    expect(matchKey(`${a}x`, hashes)).toBeNull()
  })
  it(`keep the newest ${MAX_KEYS}, and unbind recipients of a dropped key`, () => {
    const hashes = Array.from({ length: MAX_KEYS + 1 }, () => hashKey(newKey()))
    let ring = addKey({ keys: [], recipients: {} }, hashes[0])
    ring = { ...ring, recipients: { R: hashes[0] } }
    expect(isBound(ring, 'R')).toBe(true)
    for (const h of hashes.slice(1, MAX_KEYS)) ring = addKey(ring, h)
    expect(isBound(ring, 'R')).toBe(true)
    ring = addKey(ring, hashes[MAX_KEYS])
    expect(ring.keys).toEqual(hashes.slice(1).reverse())
    expect(isBound(ring, 'R')).toBe(false)
    expect(isBound(ring, null)).toBe(false)
  })
})

describe('state folder', () => {
  it('is private to you, and so is every file in it', () => {
    const state = tempState()
    const key = newKey()
    const ring = addKey({ keys: [], recipients: {} }, hashKey(key))
    saveKeyring(state, { ...ring, recipients: { R: ring.keys[0] } })
    expect(statSync(state.dir).mode & 0o777).toBe(0o700)
    expect(readdirSync(state.dir)).toEqual(['widget.json'])
    expect(statSync(join(state.dir, 'widget.json')).mode & 0o777).toBe(0o600)
    expect(loadKeyring(state)).toEqual({ keys: ring.keys, recipients: { R: ring.keys[0] } })
    expect(readFileSync(join(state.dir, 'widget.json'), 'utf8')).not.toContain(key)
  })
  it('reads junk as empty', () => {
    const state = tempState()
    state.write('widget.json', { keys: ['nope', 42], recipients: { R: 'nope' } })
    expect(loadKeyring(state)).toEqual({ keys: [], recipients: {} })
    expect(state.read('missing.json')).toBeNull()
  })
})
