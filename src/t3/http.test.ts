import { describe, expect, it } from 'vitest'
import { AuthError, fetchThread, speechBody, transcribe } from './http'
import type { Session } from './session'

const session: Session = { origin: 'https://t3.test', accessToken: 'tok', expiresAt: Infinity, scope: 'orchestration:read orchestration:operate' }

/** A Net whose fetch answers every request with `reply` and remembers what was asked. */
function fakeNet(reply: () => Response) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const net = { fetch: async (url: string, init?: RequestInit) => { calls.push({ url, init }); return reply() }, WebSocket: class {}, inEven: false }
  return { net: net as never, calls }
}

const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })

describe('speechBody', () => {
  it('is the options length with the 16-bit PCM flag, the options JSON, then the samples as they are', () => {
    const pcm = new Uint8Array([1, 0, 255, 127, 0, 128])
    const body = speechBody(pcm)
    const head = new DataView(body.buffer).getUint32(0, true)
    expect(head).toBeGreaterThanOrEqual(0x80000000)
    const length = head - 0x80000000
    expect(JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + length)))).toEqual({
      speechLanguage: 'auto', speechTranslateToEnglish: false, speechCustomWords: [],
      speechRemoveFillerWords: true, speechSilenceFiltering: true,
    })
    expect([...body.subarray(4 + length)]).toEqual([...pcm])
  })
  it('drops a trailing odd byte, which T3 would reject as invalid audio', () => {
    const body = speechBody(new Uint8Array([1, 0, 2]))
    const length = new DataView(body.buffer).getUint32(0, true) - 0x80000000
    expect([...body.subarray(4 + length)]).toEqual([1, 0])
  })
})

describe('transcribe', () => {
  it('posts the framed audio with the bearer token and returns the trimmed text', async () => {
    const { net, calls } = fakeNet(json(200, { text: '  fix the test  ' }))
    expect(await transcribe(net, session, new Uint8Array(4))).toBe('fix the test')
    expect(calls[0].url).toBe('https://t3.test/api/voice/transcribe')
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].init?.headers).toMatchObject({ authorization: 'Bearer tok', 'content-type': 'application/octet-stream' })
  })
  it('says what went wrong in plain words', async () => {
    const fails = (status: number, body: unknown) => transcribe(fakeNet(json(status, body)).net, session, new Uint8Array(4))
    await expect(fails(400, { code: 'invalid_request', reason: 'speech_busy' })).rejects.toThrow('T3 is busy with other audio. Try again.')
    await expect(fails(400, { code: 'invalid_request', reason: 'speech_unavailable' })).rejects.toThrow("T3 can't transcribe on this machine.")
    await expect(fails(400, { code: 'invalid_request', reason: 'invalid_audio' })).rejects.toThrow("T3 couldn't read the audio. Try again.")
    await expect(fails(500, {})).rejects.toThrow('T3 server returned 500.')
    await expect(fails(415, {})).rejects.toThrow("The phone sent the audio in a form T3 doesn't accept.")
  })
  it('strips a leading slash, so a transcript is never queued as a slash command', async () => {
    expect(await transcribe(fakeNet(json(200, { text: ' / compact the notes' })).net, session, new Uint8Array(4))).toBe('compact the notes')
    expect(await transcribe(fakeNet(json(200, { text: 'run a/b test' })).net, session, new Uint8Array(4))).toBe('run a/b test')
  })
  it('treats only a 401 as a lost pairing; a missing scope is a 403 that names it', async () => {
    const fails = (status: number, body: unknown) => transcribe(fakeNet(json(status, body)).net, session, new Uint8Array(4))
    await expect(fails(401, { code: 'auth_invalid' })).rejects.toBeInstanceOf(AuthError)
    const scope = fails(403, { code: 'insufficient_scope', requiredScope: 'orchestration:operate' })
    await expect(scope).rejects.toThrow('Needs orchestration:operate. Pair again with it.')
    await expect(fails(403, { code: 'insufficient_scope', requiredScope: 'orchestration:operate' })).rejects.not.toBeInstanceOf(AuthError)
    await expect(fails(403, { code: 'connect_approval_pending' })).rejects.not.toBeInstanceOf(AuthError)
  })
})

describe('fetchThread', () => {
  it('asks for ids in full, so the snapshot matches what the live stream sends', async () => {
    const { net, calls } = fakeNet(json(200, { projection: { messages: [] } }))
    await fetchThread(net, session, 't 1')
    expect(calls[0].url).toBe('https://t3.test/api/orchestration/threads/t%201/bounded?compactTurnItems=1&dedupeBodies=1')
  })
})
