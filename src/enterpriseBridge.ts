import type { EvenAppBridge, EvenHubEvent } from '@evenrealities/even_hub_sdk'

/**
 * Adapter that lets the exact same T3 Code G2 (or ContextOS) web app run unchanged inside a thin
 * native iOS/Android shell built on Even Realities' Enterprise SDK (`EvenDevicesSDK 0.1.0-beta.17`)
 * via WKWebView / WebView message handlers — zero duplicate app maintenance.
 *
 * Inside the consumer Even Realities app or `evenhub-simulator`, `resolveBridge(sdk)` falls back
 * transparently to `sdk.waitForEvenAppBridge()`.
 */

export interface EnterpriseHostTransport {
  call(command: string, parameters: Record<string, unknown>): Promise<unknown>
  onEvent(listener: (raw: EnterpriseRawEvent) => void): () => void
  getStorage?(key: string): Promise<string | null>
  setStorage?(key: string, value: string): Promise<boolean>
}

export interface EnterpriseRawEvent {
  event?: string
  phase?: string
  details?: Record<string, unknown>
}

const EVENT_TYPE_MAP: Record<string, number> = {
  click: 0,
  scrollUp: 1,
  scrollDown: 2,
  doubleClick: 3,
  foregroundEnter: 4,
  foregroundExit: 5,
  abnormalExit: 6,
  exit: 7,
  imuData: 8,
  longPress: 9,
  longPressRelease: 10,
}

const SOURCE_MAP: Record<string, number> = {
  unspecified: 0,
  rightGlasses: 1,
  ring: 2,
  leftGlasses: 3,
}

function asJson(obj: unknown): Record<string, unknown> {
  if (!obj || typeof obj !== 'object') return {}
  const maybe = obj as { toJson?: () => Record<string, unknown> }
  return typeof maybe.toJson === 'function' ? maybe.toJson() : (obj as Record<string, unknown>)
}

function toBase64(data: unknown): string {
  if (typeof data === 'string') return data
  const bytes = data instanceof Uint8Array
    ? data
    : data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : Array.isArray(data)
        ? Uint8Array.from(data as number[])
        : new Uint8Array(0)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Converts WebView SDK `CreateStartUpPageContainer` / `RebuildPageContainer` to Enterprise `G2EvenHubCommands` schema. */
export function toEnterprisePageParams(container: unknown, create: boolean, widgetId = 11417): Record<string, unknown> {
  const raw = asJson(container)
  const out: Record<string, unknown> = {}
  if (create) out.widgetId = Number(raw.widgetId ?? widgetId) || widgetId

  const textList = (raw.textObject ?? raw.textObjects) as Array<Record<string, unknown>> | undefined
  if (Array.isArray(textList) && textList.length) {
    out.textObjects = textList.map(item => {
      const t = asJson(item)
      return {
        containerId: Number(t.containerID ?? t.containerId ?? 1),
        containerName: String(t.containerName ?? 'text').slice(0, 15),
        xPosition: Number(t.xPosition ?? 0),
        yPosition: Number(t.yPosition ?? 0),
        width: Number(t.width ?? 1),
        height: Number(t.height ?? 1),
        borderWidth: Number(t.borderWidth ?? 0),
        borderColor: Number(t.borderColor ?? 0),
        borderRadius: Number(t.borderRadius ?? 0),
        paddingLength: Number(t.paddingLength ?? 0),
        isEventCapture: Boolean(t.isEventCapture),
        content: String(t.content ?? ''),
        ...(t.textColor !== undefined ? { textColor: Number(t.textColor) } : {}),
        ...(t.zOrderIndex !== undefined ? { zOrderIndex: Number(t.zOrderIndex) } : {}),
      }
    })
  }

  const lists = (raw.listObject ?? raw.listObjects) as Array<Record<string, unknown>> | undefined
  if (Array.isArray(lists) && lists.length) {
    out.listObjects = lists.map(item => {
      const l = asJson(item)
      const ic = asJson(l.itemContainer)
      return {
        containerId: Number(l.containerID ?? l.containerId ?? 1),
        containerName: String(l.containerName ?? 'list').slice(0, 15),
        xPosition: Number(l.xPosition ?? 0),
        yPosition: Number(l.yPosition ?? 0),
        width: Number(l.width ?? 1),
        height: Number(l.height ?? 1),
        borderWidth: Number(l.borderWidth ?? 0),
        borderColor: Number(l.borderColor ?? 0),
        borderRadius: Number(l.borderRadius ?? 0),
        paddingLength: Number(l.paddingLength ?? 0),
        isEventCapture: Boolean(l.isEventCapture),
        itemContainer: {
          itemNames: Array.isArray(ic.itemName ?? ic.itemNames) ? (ic.itemName ?? ic.itemNames) : [],
          itemWidth: Number(ic.itemWidth ?? 0),
          isItemSelectBorderEnabled: Boolean(ic.isItemSelectBorderEn ?? ic.isItemSelectBorderEnabled),
        },
        ...(l.zOrderIndex !== undefined ? { zOrderIndex: Number(l.zOrderIndex) } : {}),
      }
    })
  }

  const imgs = (raw.imageObject ?? raw.imageObjects) as Array<Record<string, unknown>> | undefined
  if (Array.isArray(imgs) && imgs.length) {
    out.imageObjects = imgs.map(item => {
      const im = asJson(item)
      return {
        containerId: Number(im.containerID ?? im.containerId ?? 1),
        containerName: String(im.containerName ?? 'img').slice(0, 15),
        xPosition: Number(im.xPosition ?? 0),
        yPosition: Number(im.yPosition ?? 0),
        width: Number(im.width ?? 20),
        height: Number(im.height ?? 20),
        ...(im.zOrderIndex !== undefined ? { zOrderIndex: Number(im.zOrderIndex) } : {}),
      }
    })
  }

  const menu = raw.menuObject ?? raw.menu
  if (menu) {
    const m = asJson(menu)
    const items = (m.menuItems ?? m.items) as Array<Record<string, unknown>> | undefined
    if (Array.isArray(items) && items.length) {
      out.menu = {
        items: items.slice(0, 10).map((entry, idx) => {
          const e = asJson(entry)
          const sub = Array.isArray(e.subItems) ? e.subItems : []
          return {
            itemId: Number(e.itemID ?? e.itemId ?? idx + 1),
            itemName: String(e.itemName ?? 'Item'),
            position: Number(e.position ?? idx),
            checkedIndex: Number(e.checkedIndex ?? 0),
            subItems: sub.slice(0, 5).map((s, sIdx) => {
              const se = asJson(s)
              return { itemId: Number(se.itemID ?? se.itemId ?? sIdx + 1), itemName: String(se.itemName ?? '') }
            }),
          }
        }),
      }
    }
  }

  return out
}

/** Converts WebView SDK `TextContainerUpgrade` to Enterprise `updateText` parameters. */
export function toEnterpriseUpdateText(upgrade: unknown): Record<string, unknown> {
  const u = asJson(upgrade)
  const content = String(u.content ?? '')
  const utf8Len = new TextEncoder().encode(content).length
  return {
    containerId: Number(u.containerID ?? u.containerId ?? 1),
    containerName: String(u.containerName ?? 'text').slice(0, 15),
    content,
    contentOffset: Number(u.contentOffset ?? 0),
    contentLength: Number(u.contentLength ?? utf8Len),
    ...(u.textColor !== undefined ? { textColor: Number(u.textColor) } : {}),
  }
}

/** Converts Enterprise `onEvenHubEvent` payload into the WebView SDK `EvenHubEvent` shape. */
export function fromEnterpriseEvent(raw: EnterpriseRawEvent): EvenHubEvent | null {
  const name = raw.event ?? ''
  const d = raw.details ?? {}
  if (!name) return null

  if (name === 'menuItemClick') {
    const id = Number(d.itemId ?? d.itemID)
    return Number.isFinite(id) ? { menuItemClickEvent: { itemID: id } as EvenHubEvent['menuItemClickEvent'] } : null
  }

  if (name === 'audioEvent') {
    const pcm = typeof d.audioPcmBase64 === 'string'
      ? fromBase64(d.audioPcmBase64)
      : d.audioPcm instanceof Uint8Array
        ? d.audioPcm
        : Array.isArray(d.audioPcm)
          ? Uint8Array.from(d.audioPcm as number[])
          : new Uint8Array(0)
    return {
      audioEvent: {
        audioPcm: pcm,
        source: (d.source ?? 'glasses') as 'glasses',
        direction: typeof d.direction === 'number' ? d.direction : null,
        speakerRole: (typeof d.speakerRole === 'string' ? d.speakerRole : 'unknown') as 'self' | 'other' | 'unknown',
      } as EvenHubEvent['audioEvent'],
    }
  }

  const eventType = EVENT_TYPE_MAP[name]
  if (eventType === undefined) return null

  if (d.kind === 'list') {
    return {
      listEvent: {
        containerID: Number(d.containerId ?? d.containerID ?? 0),
        containerName: String(d.containerName ?? ''),
        currentSelectItemName: typeof d.selectedItemName === 'string' ? d.selectedItemName : undefined,
        currentSelectItemIndex: typeof d.selectedItemIndex === 'number' ? d.selectedItemIndex : undefined,
        eventType,
      } as EvenHubEvent['listEvent'],
    }
  }

  if (d.kind === 'text') {
    return {
      textEvent: {
        containerID: Number(d.containerId ?? d.containerID ?? 0),
        containerName: String(d.containerName ?? ''),
        eventType,
      } as EvenHubEvent['textEvent'],
    }
  }

  return {
    sysEvent: {
      eventType,
      ...(typeof d.source === 'string' && d.source in SOURCE_MAP ? { eventSource: SOURCE_MAP[d.source] } : {}),
      ...(typeof d.exitReasonCode === 'number' ? { systemExitReasonCode: d.exitReasonCode } : {}),
      ...(name === 'imuData' && typeof d.x === 'number' ? { imuData: { x: d.x, y: Number(d.y ?? 0), z: Number(d.z ?? 0) } } : {}),
    } as EvenHubEvent['sysEvent'],
  }
}

/** Wraps an injected Enterprise native transport in the standard `EvenAppBridge` surface. */
export function createEnterpriseBridge(host: EnterpriseHostTransport): EvenAppBridge {
  const listeners = new Set<(event: EvenHubEvent) => void>()
  host.onEvent(raw => {
    const mapped = fromEnterpriseEvent(raw)
    if (!mapped) return
    for (const listener of listeners) listener(mapped)
  })

  return {
    async createStartUpPageContainer(container: unknown) {
      try {
        await host.call('createPage', toEnterprisePageParams(container, true))
        return 0
      } catch {
        return 1
      }
    },
    async rebuildPageContainer(container: unknown) {
      try {
        await host.call('rebuildPage', toEnterprisePageParams(container, false))
        return true
      } catch {
        return false
      }
    },
    async textContainerUpgrade(upgrade: unknown) {
      try {
        await host.call('updateText', toEnterpriseUpdateText(upgrade))
        return true
      } catch {
        return false
      }
    },
    async updateImageRawData(data: unknown) {
      const d = asJson(data)
      try {
        await host.call('updateImagePng', {
          containerId: Number(d.containerID ?? d.containerId ?? 1),
          containerName: String(d.containerName ?? 'img').slice(0, 15),
          pngBase64: toBase64(d.imageData),
        })
        return 'success'
      } catch {
        return 'sendFailed'
      }
    },
    async audioControl(isOpen: boolean) {
      try {
        await host.call('audioControl', { enabled: Boolean(isOpen) })
        return true
      } catch {
        return false
      }
    },
    async imuControl(isOpen: boolean, reportFrq = 100) {
      try {
        await host.call('imuControl', { enabled: Boolean(isOpen), reportFrequency: Number(reportFrq) })
        return true
      } catch {
        return false
      }
    },
    async shutDownPageContainer(exitMode = 0) {
      try {
        await host.call('shutdownPage', { exitMode: Number(exitMode) })
        return true
      } catch {
        return false
      }
    },
    onEvenHubEvent(listener: (event: EvenHubEvent) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async getLocalStorage(key: string) {
      if (host.getStorage) return (await host.getStorage(key)) ?? ''
      try { return localStorage.getItem(key) ?? '' } catch { return '' }
    },
    async setLocalStorage(key: string, value: string) {
      if (host.setStorage) return host.setStorage(key, value)
      try { localStorage.setItem(key, value); return true } catch { return false }
    },
  } as unknown as EvenAppBridge
}

declare global {
  interface Window {
    __evenEnterpriseHost?: EnterpriseHostTransport
  }
}

/** Uses an injected native Enterprise host when present, otherwise resolves Even Hub's WebView bridge. */
export async function resolveBridge(
  sdk: typeof import('@evenrealities/even_hub_sdk'),
  timeoutMs = 2500,
): Promise<EvenAppBridge | null> {
  if (typeof window !== 'undefined' && window.__evenEnterpriseHost) {
    return createEnterpriseBridge(window.__evenEnterpriseHost)
  }
  return Promise.race([
    sdk.waitForEvenAppBridge().catch(() => null),
    new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs)),
  ])
}
