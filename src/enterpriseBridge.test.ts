import { describe, expect, it } from 'vitest'
import {
  createEnterpriseBridge,
  fromEnterpriseEvent,
  toEnterprisePageParams,
  toEnterpriseUpdateText,
  type EnterpriseHostTransport,
  type EnterpriseRawEvent,
} from './enterpriseBridge'

describe('enterpriseBridge', () => {
  it('translates WebView page containers & menu to EvenDevicesSDK 0.1.0-beta.17 schema', () => {
    const params = toEnterprisePageParams({
      containerTotalNum: 3,
      textObject: [{
        containerID: 1, containerName: 'head', xPosition: 16, yPosition: 2, width: 544, height: 30,
        content: 'T3 Code', textColor: 4, isEventCapture: 0, borderWidth: 1, borderColor: 5, borderRadius: 8, paddingLength: 10,
      }],
      listObject: [{
        containerID: 12, containerName: 'list', xPosition: 16, yPosition: 38, width: 544, height: 240,
        isEventCapture: 1,
        itemContainer: { itemCount: 2, itemWidth: 536, isItemSelectBorderEn: 1, itemName: ['A', 'B'] },
      }],
      imageObject: [{ containerID: 13, containerName: 'hero_l', xPosition: 16, yPosition: 36, width: 272, height: 136 }],
      menuObject: { menuItems: [{ itemID: 5, itemName: 'Refresh' }] },
    }, true)

    expect(params).toEqual({
      widgetId: 11417,
      textObjects: [{
        containerId: 1, containerName: 'head', xPosition: 16, yPosition: 2, width: 544, height: 30,
        borderWidth: 1, borderColor: 5, borderRadius: 8, paddingLength: 10,
        isEventCapture: false, content: 'T3 Code', textColor: 4,
      }],
      listObjects: [{
        containerId: 12, containerName: 'list', xPosition: 16, yPosition: 38, width: 544, height: 240,
        borderWidth: 0, borderColor: 0, borderRadius: 0, paddingLength: 0,
        isEventCapture: true,
        itemContainer: { itemNames: ['A', 'B'], itemWidth: 536, isItemSelectBorderEnabled: true },
      }],
      imageObjects: [{ containerId: 13, containerName: 'hero_l', xPosition: 16, yPosition: 36, width: 272, height: 136 }],
      menu: { items: [{ itemId: 5, itemName: 'Refresh', position: 0, checkedIndex: 0, subItems: [] }] },
    })
  })

  it('computes UTF-8 byte lengths on updateText up to 1,999 bytes', () => {
    const text = '★ hello — world'
    expect(toEnterpriseUpdateText({ containerID: 4, containerName: 'body', content: text, textColor: 3 })).toEqual({
      containerId: 4,
      containerName: 'body',
      content: text,
      contentOffset: 0,
      contentLength: new TextEncoder().encode(text).length,
      textColor: 3,
    })
  })

  it('maps Enterprise events (list, text, system, menu, audio PCM) to EvenHubEvent', () => {
    expect(fromEnterpriseEvent({
      event: 'click',
      details: { kind: 'list', containerId: 12, containerName: 'list', selectedItemName: 'Fix bug', selectedItemIndex: 0 },
    })).toEqual({
      listEvent: { containerID: 12, containerName: 'list', currentSelectItemName: 'Fix bug', currentSelectItemIndex: 0, eventType: 0 },
    })

    expect(fromEnterpriseEvent({ event: 'menuItemClick', details: { itemId: 15 } })).toEqual({
      menuItemClickEvent: { itemID: 15 },
    })

    expect(fromEnterpriseEvent({
      event: 'longPress',
      details: { kind: 'system', source: 'rightGlasses', exitReasonCode: 0 },
    })).toEqual({
      sysEvent: { eventType: 9, eventSource: 1, systemExitReasonCode: 0 },
    })

    const audio = fromEnterpriseEvent({
      event: 'audioEvent',
      details: { audioPcmBase64: btoa('\x01\x02\x03\x04'), source: 'glasses', speakerRole: 'self', direction: 2 },
    })
    expect(audio?.audioEvent?.speakerRole).toBe('self')
    expect(Array.from(audio?.audioEvent?.audioPcm ?? [])).toEqual([1, 2, 3, 4])
  })

  it('bridges calls and events through an injected native host', async () => {
    const calls: Array<{ command: string; parameters: Record<string, unknown> }> = []
    let emit: (raw: EnterpriseRawEvent) => void = () => {}
    const host: EnterpriseHostTransport = {
      async call(command, parameters) { calls.push({ command, parameters }); return { ok: true } },
      onEvent(listener) { emit = listener; return () => {} },
    }
    const bridge = createEnterpriseBridge(host)
    const received: unknown[] = []
    bridge.onEvenHubEvent(ev => received.push(ev))

    expect(await bridge.createStartUpPageContainer({ textObject: [{ containerID: 1, containerName: 'head', width: 100, height: 28, content: 'Hi' }] } as never)).toBe(0)
    expect(await bridge.audioControl(true)).toBe(true)
    expect(await bridge.updateImageRawData({ containerID: 13, containerName: 'hero_l', imageData: new Uint8Array([137, 80, 78, 71]) } as never)).toBe('success')
    emit({ event: 'scrollDown', details: { kind: 'text', containerId: 4, containerName: 'body' } })

    expect(calls.map(c => c.command)).toEqual(['createPage', 'audioControl', 'updateImagePng'])
    expect(received).toEqual([{ textEvent: { containerID: 4, containerName: 'body', eventType: 2 } }])
  })
})
