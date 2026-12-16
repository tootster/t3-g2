import { describe, expect, it } from 'vitest'
import { uuid } from './uuid'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('uuid', () => {
  it('generates valid RFC 4122 v4 UUIDs with or without crypto.randomUUID', () => {
    expect(uuid()).toMatch(UUID_V4)
    const orig = crypto.randomUUID
    try {
      // Simulate non-HTTPS LAN / WebView where crypto.randomUUID is undefined.
      Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
      const a = uuid()
      const b = uuid()
      expect(a).toMatch(UUID_V4)
      expect(b).toMatch(UUID_V4)
      expect(a).not.toBe(b)
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: orig, configurable: true })
    }
  })
})
