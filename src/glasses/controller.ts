import type {
  AudioInputSource as AudioSource,
  EvenAppBridge,
  EvenHubEvent,
  OsEventTypeList as EventType,
} from '@evenrealities/even_hub_sdk'
import { startSendHold, type SendHold } from '../audio/hold'
import { Recorder } from '../audio/recorder'
import { AUDIO_PROBLEM_TEXT, audioProblem, peak } from '../audio/wav'
import type { Fleet, FleetState } from '../fleet'
import { glance, glanceText, markFor } from '../glance'
import { currentStep, emptyLive, type PendingRequest, type ThreadLive } from '../t3/activity'
import { isThreadPage, pagePrompt, PAGES, threadPageId, type Page, type PageUpdates, type ThreadPage } from '../settings'
import { isMissing, RESET_TEXT, type Insights } from '../t3/insights'
import { families, freeAt, limitWarnings, meterSummaries, visibleLimits, type LimitAccount } from '../t3/limits'
import { SCRATCH } from '../t3/launch'
import type { Machine, OpenThread } from '../t3/machine'
import { isAsking, isBusy } from '../t3/pinned'
import type { PinnedThread } from '../t3/types'
import { ago, clock } from '../time'
import { byteLength, clipWidth, fitBytes, fitWidth, textWidth, wrapWidth } from './font'
import { chunkG2Lines, formatG2Markdown } from './g2text'
import {
  dashboardHeroSignature, renderDashboardHero, renderUsageHero, usageHeroSignature,
  type OpticalTile,
} from './graphics'
import {
  extractRichCards, inlineVisualOf, renderCodeBoxCard, renderOpticalVisualCard, renderTableCard,
  type RichCard,
} from './richRender'
import {
  alignRight, answerListItems, approvalView, articleChunks, attentionFirst, CLOCK_W, CONTENT_W, DONE_KEY, formatClock,
  FULL_W, headerSide, levelGlyph, LIST_ITEM_W, LIST_PITCH, listDetail, listWindow, MARGIN_X, MAX_TEXT_BYTES, MAX_UPGRADE_BYTES, MORE_KEY,
  NEW_ITEM, NEW_KEY, questionView, rowY, rowsH, SCROLL_TEXT_W, SEP_KEY, spinner, tailFollowText, threadItem,
  threadItems, threadMetaLine, TITLE_SIDE_W, titleBadge, type AnswerView, type ListItem,
} from './screens'
import { freshWarnings, overBudget, snapshotOf, summarize, threadAlerts, type Alert, type SnapMap } from './alerts'
import {
  accountItems, accountKey, approvalDecisions, askKey, combinedDailySpend, combinedSpendStats, dashboardItems,
  money, OPEN_TASKS_KEY, OPEN_USAGE_KEY, pageWindow, runKey, SPEND_KEY, taskItems, taskKey, taskNotes,
  taskSignature, todaySpend, usageAccounts, usageItems, type PageLine, type PageMachine,
} from './pages'
import { extractSvg, hashText, renderSvgPng, type RenderedImage } from './svgImage'
import { nextChunk } from './scroll'

type Sdk = typeof import('@evenrealities/even_hub_sdk')
type Screen = 'status' | 'list' | 'thread' | 'rich' | 'compose' | 'answer'

const SEEN_KEY = 't3g2.seen'
const NOTICE_MS = 4_500
const RENDER_MS = 300
const TYPE_TICK_MS = 160
const LEVEL_SLOTS = 8
const IMAGE_SETTLE_MS = 75
const SPLIT_BODY_W = 326
const SPLIT_TEXT_W = SPLIT_BODY_W - 44 // 282

/** Items in the glasses' own menu (tap, then long press). */
const MENU_CANCEL_SEND = 1
const MENU_RECORD = 3
const MENU_SEND_NOW = 4
const MENU_DISCARD = 5
const MENU_REFRESH = 6
const MENU_NEW_PAGE = 7
const MENU_NEW_THREAD = 8
const MENU_TASK_PAUSE = 10
const MENU_PAGE_REFRESH = 11
const MENU_ALLOW = 12
const MENU_DENY = 13
const MENU_OPEN_ALERT = 14
const MENU_RICH_VIEW = 15
const MENU_FOLLOW_TAIL = 16
const MENU_SEND_ANSWER = 17
const MENU_STOP_TURN = 18
const MENU_IMPLEMENT_PLAN = 19
const MENU_PAGE = 20
const MENU_QUICK = 40
const MENU_TOGGLE_PLAN = 50
const MENU_SETTLE = 51
const MENU_SPLIT_VIEW = 52
const ALERT_MS = 8_000
const ROWS_TOTAL = 10
const PAGE_ROWS = ROWS_TOTAL - 2

const C = {
  head: [1, 'head'], side: [2, 'side'], status: [3, 'status'], body: [4, 'body'], dim: [5, 'dim'], selected: [6, 'selected'], input: [7, 'input'], prompt: [8, 'prompt'], thumb: [9, 'thumb'], clock: [10, 'clock'],
} as const

const MAX_CONTAINERS = 12
const MAX_TEXT_CONTAINERS = 8
const SHED_ORDER: Slot[] = ['thumb', 'clock', 'dim']
const IMAGE_ID = 11
const IMAGE_NAME = 'image'
const LIST_ID = 12
const LIST_NAME = 'list'

/** Menu item labels stay within 31 UTF-8 bytes (compatible with both consumer <=32B and Enterprise <=31B). */
export const menuLabel = (name: string) => fitBytes(name.replace(/\s+/g, ' ').trim() || '·', 31)

const PAGE_CHANGE = 'This is about the page you keep for my glasses: reply with the whole updated page.'
const ARM_MS = 6_000

type Slot = keyof typeof C

/** Hardware-verified brightness tiers: level 1 vanishes on real waveguides, so use 2 / 3 / 4 only. */
const DIM = 2
const MID = 3
const BRIGHT = 4

const keyOf = (t: { machineId: string; id: string }) => `${t.machineId}:${t.id}`

interface Box {
  slot: Slot
  x: number
  y: number
  w: number
  h: number
  text: string
  brightness: number
  borderWidth?: number
  borderColor?: number
  borderRadius?: number
  paddingLength?: number
}

interface ListBox {
  x: number
  y: number
  w: number
  h: number
  items: string[]
  itemWidth?: number
  borderRadius?: number
}

type Capture = Slot | ListBox | undefined

interface Frame {
  menu?: Array<[number, string]>
  images?: OpticalTile[]
  capture?: Capture
}

/** 6 full native rows under the header inside 288 px (38 + 240 = 278): zero clipped rows. */
const LIST_Y = 38
const LIST_ROWS = 6

type VoiceTarget =
  | { kind: 'reply'; machine: Machine; thread: PinnedThread }
  | { kind: 'page'; machine: Machine; thread: PinnedThread }
  | { kind: 'new'; machine: Machine; forPage: boolean }
  | { kind: 'answer'; machine: Machine; requestId: string; questionId: string }

interface ShownList {
  key: string
  items: ListItem[]
  asks: Set<string>
  signature: string
}

interface Chunks { chunks: string[]; at: number }

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/**
 * Even-OS-native glasses UI controller:
 * - Full-width native smooth-scrolling pill lists (`itemWidth: 544`, `isItemSelectBorderEn: 1`)
 * - News-style rounded smooth-scrolling reading cards (`borderRadius: 8`, `isEventCapture: 1`)
 * - Crisp optical circular ring gauges & 7-day bar charts (`ImageContainerProperty` + 4-bit LUT)
 * - Serialized hardware-safe BLE image pipeline with hash diffing & settle pacing
 */
export class GlassesController {
  private screen: Screen = 'status'
  private created = false
  private layout = ''
  private sent = new Map<Slot, string>()
  private bright = new Map<Slot, number>()
  private sentImages = new Map<number, string>()
  private pinnedList: PinnedThread[] = []
  private otherList: PinnedThread[] = []
  private current: PinnedThread | null = null
  private live: ThreadLive = emptyLive()
  private openThread: OpenThread | null = null
  /** News-style article chunks for the open thread (native smooth scrolling from the moment it opens). */
  private article: (Chunks & { seen: string; finished: boolean; widthPx: number }) | null = null
  /** Live tail-follow & smooth typewriter state for newly launched or actively streaming threads. */
  private followTail = false
  private revealChars = 0
  private typeTimer: ReturnType<typeof setInterval> | undefined
  private finishFollowTimer: ReturnType<typeof setTimeout> | undefined
  /** Full-Screen HD optical deck (photos, separate-font monospace code boxes, diffs, tables). */
  private richCards: RichCard[] = []
  private richIndex = 0
  private splitView = false
  private stopRequested = false
  private recorder: Recorder
  private sending: 'transcribing' | 'sending' | null = null
  private hold: { send: SendHold; heard: string } | null = null
  private notice = ''
  private noticeTimer: ReturnType<typeof setTimeout> | undefined
  private renderTimer: ReturnType<typeof setTimeout> | undefined
  private seen: Record<string, string> = {}
  private rendering: Promise<void> = Promise.resolve()
  private latched = false
  private latest: ({ layout: string; boxes: Box[] } & Frame) | null = null
  private page: Page | null = null
  private pageTop = 0
  private armedState: { kind: 'reset' | 'allow' | 'task'; key: string; until: number } | null = null
  private get armed(): { kind: 'reset' | 'allow' | 'task'; key: string } | null {
    if (this.armedState && Date.now() > this.armedState.until) this.armedState = null
    return this.armedState
  }
  private set armed(value: { kind: 'reset' | 'allow' | 'task'; key: string } | null) {
    this.armedState = value ? { ...value, until: Date.now() + ARM_MS } : null
  }
  private usageDriver: string | null = null
  private shownList: ShownList | null = null
  private listWindow = 0
  private chosenTask: string | null = null
  private chosenDashAsk: string | null = null
  private pageChunks: Chunks & { key: string } = { key: '', chunks: [], at: 0 }
  private pageImage: { key: string; png: RenderedImage | null } | null = null
  /** Cached optical graphic tiles for Usage rings & Dashboard glance cards. */
  private heroCache = new Map<string, { sig: string; tiles: OpticalTile[] | null }>()
  private lastSnap: SnapMap | null = null
  private limitActive = new Set<string>()
  private alert: (Alert & { until: number }) | null = null
  private alertTimer: ReturnType<typeof setTimeout> | undefined
  private pageStream: { id: string; handle: OpenThread } | null = null
  private pageLive: ThreadLive = emptyLive()
  private composeKind: 'thread' | 'page' = 'thread'
  private composeUpdates: PageUpdates = 'timer'
  private tick = 0
  private levels: string[] = []
  private composeModel = ''
  private answer: {
    request: PendingRequest
    q: number
    chosen: Record<string, string[]>
    spoken: Record<string, string>
  } | null = null

  constructor(
    private readonly sdk: Sdk,
    private readonly bridge: EvenAppBridge,
    private readonly fleet: Fleet,
    private readonly store: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<unknown> },
  ) {
    this.recorder = new Recorder(bridge, () => void this.stopAndSend())
  }

  async start() {
    try { this.seen = JSON.parse((await this.store.get(SEEN_KEY)) ?? '{}') } catch { this.seen = {} }
    this.bridge.onEvenHubEvent(event => this.onEvent(event))
    this.fleet.subscribe(state => void this.onFleet(state))
    this.fleet.setOpenHandler((machineId, threadId) => this.openFromPhone(machineId, threadId))
    setInterval(() => { this.tick++; this.refreshInsights(); void this.refresh() }, 1000)
    await this.onFleet(this.fleet.state)
  }

  // --- state -------------------------------------------------------------------------------

  private async onFleet(state: FleetState) {
    if (state.phase === 'loading') return this.showMessage('T3 Code', 'Connecting to your T3 machine…')
    if (state.phase === 'unpaired') {
      this.closeThreadStream()
      this.screen = 'status'
      return this.showMessage('T3 Code', 'Not connected yet.\n\nOpen T3 Code on your phone to pair your machine.\n\nTap to try the demo.')
    }
    if (!this.page || !state.settings.pages.includes(this.page)) this.page = state.settings.startPage
    this.pinnedList = state.threads
    this.otherList = state.others
    this.markFirstSeen()
    this.checkAlerts(state)
    if ((this.screen === 'thread' || this.screen === 'rich') && this.current) {
      const fresh = this.machineOf(this.current)?.thread(this.current.id)
      if (fresh) this.current = fresh
      return this.scheduleRender()
    }
    if (this.screen === 'compose') return
    if (this.screen === 'answer' || this.hold) return this.scheduleRender()
    const unreachable = state.machines.length > 0 && state.machines.every(m => m.link !== 'live' && m.error)
    if (unreachable && !state.threads.length) {
      this.screen = 'status'
      return this.showMessage('T3 Code', `Can't reach your machine.\n\n${state.machines[0]?.error ?? ''}\nRetrying…`)
    }
    if (this.screen !== 'list') { this.screen = 'list'; this.layout = ''; this.shownList = null }
    return this.renderList()
  }

  private machineOf(thread: { machineId: string }): Machine | undefined {
    return this.fleet.machine(thread.machineId)
  }

  private markFirstSeen() {
    let changed = false
    for (const thread of [...this.pinnedList, ...this.otherList]) {
      if (!(keyOf(thread) in this.seen)) { this.seen[keyOf(thread)] = thread.updatedAt; changed = true }
    }
    if (changed) void this.store.set(SEEN_KEY, JSON.stringify(this.seen))
  }

  private get threads(): PinnedThread[] {
    if (this.page === 'chats') return attentionFirst(this.otherList, this.unread)
    const others = this.fleet.state.settings.pages.includes('chats') ? [] : this.otherList
    return [...attentionFirst(this.pinnedList, this.unread), ...attentionFirst(others, this.unread)]
  }

  private unread = (thread: PinnedThread) => thread.updatedAt > (this.seen[keyOf(thread)] ?? '')

  private markSeen(thread: PinnedThread) {
    this.seen[keyOf(thread)] = thread.updatedAt
    void this.store.set(SEEN_KEY, JSON.stringify(this.seen))
  }

  // --- drawing (hardware-safe multi-tile + rounded containers + native lists) ---------------

  private draw(nextLayout: string, nextBoxes: Box[], { menu, images, capture }: Frame = {}): Promise<void> {
    if (menu) {
      const ids = new Set<number>()
      menu = menu.filter(([id]) => (ids.has(id) ? false : (ids.add(id), true))).slice(0, 10).map(([id, name]) => [id, menuLabel(name)])
    }
    const imageList = images ?? []
    const list = typeof capture === 'object' ? capture : undefined
    const reserved = imageList.length + (list ? 1 : 0) + (capture ? 0 : 1)
    const room = Math.max(1, Math.min(MAX_CONTAINERS - reserved, MAX_TEXT_CONTAINERS - (capture ? 0 : 1)))
    const boxes = [...nextBoxes]
    for (const slot of SHED_ORDER) {
      if (boxes.length <= room) break
      const at = boxes.findIndex(b => b.slot === slot)
      if (at >= 0) boxes.splice(at, 1)
    }
    if (boxes.length > room) console.error('[t3-g2] too many containers on', nextLayout, boxes.length)

    // Image geometry is part of layout; image pixel hashes are diffed in-place via updateImageRawData.
    const signature = [
      nextLayout,
      boxes.map(b => `${b.slot}@${b.x},${b.y},${b.w},${b.h}:${b.borderWidth ?? 0}/${b.borderColor ?? 0}/${b.borderRadius ?? 0}/${b.paddingLength ?? 0}`).join(' '),
      menu ? menu.map(([id, name]) => `${id}=${name}`).join(',') : '',
      imageList.map(im => `${im.id}@${im.x},${im.y},${im.w},${im.h}`).join(';'),
      list ? `list@${list.x},${list.y},${list.w},${list.h}:${list.itemWidth ?? LIST_ITEM_W}:${list.items.join('\u0001')}` : capture ?? 'input',
    ].join('|')

    this.latest = { layout: signature, boxes, menu, images: imageList, capture }
    this.rendering = this.rendering.catch(() => {}).then(async () => {
      const frame = this.latest
      if (!frame) return
      this.latest = null
      const { layout, boxes, menu, images = [], capture } = frame
      const fullTextOf = (box: Box) => fitBytes(box.text || ' ', MAX_UPGRADE_BYTES)
      const initTextOf = (box: Box) => fitBytes(fullTextOf(box), MAX_TEXT_BYTES)

      if (layout === this.layout && this.created) {
        for (const box of boxes) {
          const text = fullTextOf(box)
          if (this.sent.get(box.slot) === text && this.bright.get(box.slot) === box.brightness) continue
          this.sent.set(box.slot, text)
          this.bright.set(box.slot, box.brightness)
          const [id, name] = C[box.slot]
          await this.bridge.textContainerUpgrade(new this.sdk.TextContainerUpgrade({
            containerID: id, containerName: name, contentOffset: 0, contentLength: byteLength(text), content: text, textColor: box.brightness,
          })).catch(() => false)
        }
        // Push only changed optical tiles, serialized over BLE.
        for (const tile of images) {
          if (this.sentImages.get(tile.id) === tile.key) continue
          await this.bridge.updateImageRawData(new this.sdk.ImageRawDataUpdate({
            containerID: tile.id, containerName: tile.name, imageData: tile.png,
          })).catch(() => undefined)
          this.sentImages.set(tile.id, tile.key)
        }
        return
      }

      this.layout = layout
      this.sent.clear()
      this.bright.clear()
      this.sentImages.clear()

      const input = capture ? [] : [new this.sdk.TextContainerProperty({
        xPosition: 0, yPosition: 0, width: FULL_W, height: 288, containerID: C.input[0], containerName: C.input[1],
        content: ' ', isEventCapture: 1, paddingLength: 0, borderWidth: 0,
      })]
      const upgrades: Array<{ box: Box; full: string }> = []
      const textObject = [...input, ...boxes.map(box => {
        const [id, name] = C[box.slot]
        const full = fullTextOf(box)
        const init = initTextOf(box)
        this.sent.set(box.slot, init)
        this.bright.set(box.slot, box.brightness)
        if (full !== init) upgrades.push({ box, full })
        return new this.sdk.TextContainerProperty({
          xPosition: box.x, yPosition: box.y, width: box.w, height: box.h,
          containerID: id, containerName: name, content: init, textColor: box.brightness,
          isEventCapture: box.slot === capture ? 1 : 0,
          paddingLength: box.paddingLength ?? 0,
          borderWidth: box.borderWidth ?? 0,
          ...(box.borderColor !== undefined ? { borderColor: box.borderColor } : {}),
          ...(box.borderRadius !== undefined ? { borderRadius: box.borderRadius } : {}),
        })
      })]
      const shownList = typeof capture === 'object' ? capture : undefined
      const listObject = shownList ? [new this.sdk.ListContainerProperty({
        xPosition: shownList.x, yPosition: shownList.y, width: shownList.w, height: shownList.h,
        containerID: LIST_ID, containerName: LIST_NAME, isEventCapture: 1, paddingLength: 0, borderWidth: 0,
        ...(shownList.borderRadius !== undefined ? { borderRadius: shownList.borderRadius } : {}),
        itemContainer: new this.sdk.ListItemContainerProperty({
          itemCount: shownList.items.length,
          itemWidth: shownList.itemWidth ?? LIST_ITEM_W,
          isItemSelectBorderEn: 1,
          itemName: shownList.items,
        }),
      })] : undefined
      const menuObject = menu
        ? new this.sdk.MenuContainerProperty({ menuItems: menu.map(([itemID, itemName]) => new this.sdk.MenuItemProperty({ itemID, itemName })) })
        : undefined
      const imageObject = images.length ? images.map(im => new this.sdk.ImageContainerProperty({
        xPosition: im.x, yPosition: im.y, width: im.w, height: im.h, containerID: im.id, containerName: im.name,
      })) : undefined
      const page = {
        containerTotalNum: textObject.length + (imageObject?.length ?? 0) + (listObject?.length ?? 0),
        textObject,
        ...(listObject ? { listObject } : {}),
        ...(imageObject ? { imageObject } : {}),
        ...(menuObject ? { menuObject } : {}),
      }

      let shown = true
      if (!this.created) {
        const result = await this.bridge.createStartUpPageContainer(new this.sdk.CreateStartUpPageContainer(page))
        this.created = result === 0 || await this.bridge.rebuildPageContainer(new this.sdk.RebuildPageContainer(page))
        shown = this.created
        if (!this.created) console.error('[t3-g2] could not create the glasses page', result)
      } else if (!(await this.bridge.rebuildPageContainer(new this.sdk.RebuildPageContainer(page)))) {
        console.error('[t3-g2] page rebuild rejected', layout)
        shown = false
      }
      if (!shown) { this.layout = ''; return }

      // Upgrade any long scrolling text container (>999B create cap, up to 1,999B) right after page creation.
      for (const { box, full } of upgrades) {
        const [id, name] = C[box.slot]
        const ok = await this.bridge.textContainerUpgrade(new this.sdk.TextContainerUpgrade({
          containerID: id, containerName: name, contentOffset: 0, contentLength: byteLength(full), content: full, textColor: box.brightness,
        })).catch(() => false)
        if (ok) this.sent.set(box.slot, full)
      }

      if (images.length) {
        // Hardware-verified BLE pacing: wait >= 75 ms after rebuildPageContainer before pushing images.
        await sleep(IMAGE_SETTLE_MS)
        for (const tile of images) {
          await this.bridge.updateImageRawData(new this.sdk.ImageRawDataUpdate({
            containerID: tile.id, containerName: tile.name, imageData: tile.png,
          })).catch(() => undefined)
          this.sentImages.set(tile.id, tile.key)
        }
      }
    })
    return this.rendering
  }

  private rewrite(slot: Slot) {
    this.sent.delete(slot)
  }

  /** Lazily renders and caches optical hero graphics so render() stays instant and non-blocking. */
  private heroTiles(slotKey: string, sig: string, build: () => Promise<OpticalTile[]>): OpticalTile[] {
    const cached = this.heroCache.get(slotKey)
    if (cached?.sig === sig) return cached.tiles ?? []
    const prevTiles = cached?.tiles ?? []
    this.heroCache.set(slotKey, { sig, tiles: prevTiles.length ? prevTiles : null })
    void build().then(tiles => {
      if (this.heroCache.get(slotKey)?.sig !== sig) return
      this.heroCache.set(slotKey, { sig, tiles })
      if (tiles.length) this.scheduleRender()
    }).catch(() => {})
    return prevTiles
  }

  private showMessage(title: string, body: string) {
    return this.draw(`message:${title}:${body}`, [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: CONTENT_W, h: rowsH(1), text: title, brightness: BRIGHT },
      {
        slot: 'body', x: MARGIN_X, y: 38, w: CONTENT_W, h: 224, text: body, brightness: MID,
        borderWidth: 1, borderColor: 6, borderRadius: 8, paddingLength: 14,
      },
    ])
  }

  private scheduleRender() {
    if (this.renderTimer) return
    this.renderTimer = setTimeout(() => { this.renderTimer = undefined; void this.refresh() }, RENDER_MS)
  }

  private refresh() {
    if (this.hold) return this.renderHeard()
    if (this.screen === 'answer') return this.renderAnswer()
    if (this.screen === 'list') return this.renderList()
    if (this.screen === 'rich') return this.renderRich()
    if (this.screen === 'thread') return this.renderThread()
    if (this.screen === 'compose') return this.renderCompose()
  }

  // --- pages -------------------------------------------------------------------------------

  private get pages(): Page[] { return this.fleet.state.settings.pages }

  private threadPage(page: Page): ThreadPage | undefined {
    return this.fleet.state.settings.threadPages.find(p => p.id === page)
  }

  private pageLabel(page: Page): string {
    if (isThreadPage(page)) return this.threadPage(page)?.title ?? 'Page'
    return PAGES.find(p => p.value === page)?.label ?? page
  }

  private renderList() {
    if (this.page === 'dashboard') return this.renderDashboard()
    if (this.page === 'usage') return this.usageDriver ? this.renderAccounts(this.usageDriver) : this.renderUsage()
    if (this.page === 'tasks') return this.renderTasks()
    if (this.page && isThreadPage(this.page)) return this.renderThreadPage(this.page)
    return this.renderThreads()
  }

  private summary(widthPx: number): string {
    const offline = this.fleet.state.machines.filter(m => m.link !== 'live')
    const spent = todaySpend(this.pageMachines())
    const budget = this.fleet.state.settings.dailyBudget
    const warnings = [
      overBudget(spent, budget) ? `$ ${money(spent ?? 0)} of $${budget}` : '',
      offline.length ? `${offline.length === 1 ? offline[0].label : `${offline.length} machines`} offline` : '',
    ].filter(Boolean).map(w => `   ${w}`).join('')
    return glanceText(glance([...this.pinnedList, ...this.otherList], this.unread), widthPx - textWidth(warnings)) + warnings
  }

  /** Clean Even-OS top header aligned to our 16 px margin grid (`CONTENT_W = 544`). */
  private headerBoxes(name: string, note = ''): Box[] {
    const side = headerSide(name, formatClock(new Date(), this.fleet.state.settings.clock))
    const leftW = CONTENT_W - side.widthPx
    const text = this.activeAlert()?.text || note || this.summary(leftW - 8)
    return [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: leftW, h: rowsH(1), text: clipWidth(text, leftW - 6), brightness: BRIGHT },
      { slot: 'side', x: MARGIN_X + leftW, y: rowY(0), w: side.widthPx, h: rowsH(1), text: side.text, brightness: DIM },
    ]
  }

  private pageMenu(): Array<[number, string]> {
    return this.pages.flatMap((page, i): Array<[number, string]> => (page === this.page ? [] : [[MENU_PAGE + i, this.pageLabel(page)]]))
  }

  private unwatchAll() {
    for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.watch([], { activity: false, reply: false })
  }

  private switchPage(page: Page) {
    if (!this.pages.includes(page)) return
    this.unwatchAll()
    this.page = page
    this.resetPage()
    this.screen = 'list'
    this.clearNotice()
    this.refreshInsights()
    void this.renderList()
  }

  private resetPage() {
    this.listWindow = 0
    this.shownList = null
    this.pageChunks = { key: '', chunks: [], at: 0 }
    this.pageTop = 0
    this.armed = null
    this.usageDriver = null
    this.chosenTask = null
    this.chosenDashAsk = null
  }

  private pageMachines(): PageMachine[] {
    const showPerModel = this.fleet.state.settings.perModelLimits
    return this.fleet.state.machines.map(m => {
      const insights = this.fleet.machine(m.id)?.insights ?? { limits: null, usage: null, host: null, scheduled: null }
      const limits = insights.limits && !isMissing(insights.limits) ? visibleLimits(insights.limits, showPerModel) : insights.limits
      return { id: m.id, label: m.label, online: m.link === 'live', insights: { ...insights, limits } }
    })
  }

  private refreshInsights() {
    if (this.fleet.state.phase !== 'ready') return
    const { alerts, dailyBudget } = this.fleet.state.settings
    const parts = new Set<keyof Insights>()
    if (this.screen === 'list') {
      if (this.page === 'dashboard') ['host', 'limits', 'usage', 'scheduled'].forEach(p => parts.add(p as keyof Insights))
      else if (this.page === 'usage') { parts.add('limits'); parts.add('usage') }
      else if (this.page === 'tasks') parts.add('scheduled')
    }
    if (alerts.limitPercent > 0) parts.add('limits')
    if (dailyBudget > 0) parts.add('usage')
    if (!parts.size) return
    for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.refreshInsights(false, [...parts])
  }

  // --- native full-width pill lists ------------------------------------------------------------

  private drawList(
    name: string,
    note: string,
    fresh: () => Omit<ShownList, 'key'> & { window: number },
    still: (shown: ShownList) => boolean,
    menu: Array<[number, string]>,
    opts: { y?: number; maxRows?: number; images?: OpticalTile[]; footer?: { text: string; brightness: number }; layoutKey?: string } = {},
  ) {
    const page = opts.layoutKey ?? `${this.page}:${this.usageDriver ?? ''}`
    const shown = this.shownList
    if (!shown || shown.key !== `${page}#${this.listWindow}` || !still(shown)) {
      const { window, ...list } = fresh()
      this.listWindow = window
      this.shownList = { key: `${page}#${window}`, ...list }
    }
    const items = this.shownList!.items
    const y = opts.y ?? LIST_Y
    const maxRows = opts.maxRows ?? LIST_ROWS
    const box: ListBox = {
      x: MARGIN_X, y, w: CONTENT_W, h: Math.min(maxRows, items.length) * LIST_PITCH,
      items: items.map(i => i.label), itemWidth: LIST_ITEM_W,
    }
    const boxes: Box[] = [
      ...this.headerBoxes(name, note),
      ...(opts.footer ? [{
        slot: 'status' as const, x: MARGIN_X, y: 257, w: CONTENT_W, h: 28,
        text: clipWidth(opts.footer.text, CONTENT_W - 4), brightness: opts.footer.brightness,
      }] : []),
    ]
    return this.draw(`list:${page}`, boxes, { menu, images: opts.images, capture: box })
  }

  private tappedItem(event: EvenHubEvent): ListItem | null {
    const list = event.listEvent
    if (!list || !this.shownList) return null
    const { items } = this.shownList
    const byIndex = items[list.currentSelectItemIndex ?? 0]
    const name = list.currentSelectItemName?.trim()
    if (!name || byIndex?.label.trim() === name) return byIndex ?? null
    return items.find(i => i.label.trim() === name) ?? null
  }

  private moreItems() {
    this.listWindow++
    this.shownList = null
    void this.renderList()
  }

  /** Pinned or Chats: Even News-style full-width rounded pill list, urgent items first. */
  private renderThreads() {
    this.closePageStream()
    const threads = this.threads
    const asks = new Set(threads.filter(isAsking).map(keyOf))
    const fresh = () => {
      const { listFields } = this.fleet.state.settings
      const several = this.fleet.state.machines.length > 1
      const now = Date.now()
      const items = threadItems(threads, t => threadItem(t, this.unread(t), now, listDetail(listFields, t, several)), this.page === 'chats' ? threads.length : this.pinnedList.length)
      return { ...listWindow(items, this.listWindow, [NEW_ITEM]), asks, signature: String(threads.length > 0) }
    }
    const still = (shown: ShownList) => [...asks].every(k => shown.asks.has(k)) && shown.signature === String(threads.length > 0)
    if (this.shownList && !still(this.shownList)) this.listWindow = 0
    return this.drawList(
      this.pageLabel(this.page ?? 'pinned'),
      this.notice,
      fresh,
      still,
      [[MENU_NEW_THREAD, 'New thread'], [MENU_NEW_PAGE, 'New page by voice'], ...this.pageMenu()],
    )
  }

  private tapThreads(item: ListItem) {
    if (item.key === NEW_KEY) return void this.openCompose()
    if (item.key === MORE_KEY) return this.moreItems()
    if (item.key === SEP_KEY) return
    const thread = this.threads.find(t => keyOf(t) === item.key)
    if (thread) return void this.open(thread)
    this.shownList = null
    void this.renderList()
  }

  // --- fallback text card page (empty states / short custom thread pages) ----------------------

  private drawPage(kind: string, name: string, lines: PageLine[], status: { text: string; brightness: number }, menu: Array<[number, string]>, images?: OpticalTile[]) {
    this.pageTop = pageWindow(lines.length, this.pageTop, PAGE_ROWS, -1)
    const shown = lines.slice(this.pageTop, this.pageTop + PAGE_ROWS)
    const firstImg = images?.[0]
    const cardW = firstImg && firstImg.y === 36 && firstImg.x > MARGIN_X + 120 ? firstImg.x - MARGIN_X - 10 : CONTENT_W
    const text = shown.map(l => clipWidth(l.text, cardW - 24)).join('\n')
    return this.draw(`page:${kind}`, [
      ...this.headerBoxes(name),
      {
        slot: 'body', x: MARGIN_X, y: 36, w: cardW, h: 218, text, brightness: MID,
        borderWidth: 1, borderColor: 5, borderRadius: 8, paddingLength: 10,
      },
      { slot: 'status', x: MARGIN_X, y: 258, w: CONTENT_W, h: 26, text: clipWidth(status.text, CONTENT_W - 4), brightness: status.brightness },
    ], { menu, images })
  }

  private pageNotice(fallback: string) {
    return this.notice ? { text: this.notice, brightness: BRIGHT } : { text: fallback, brightness: DIM }
  }

  // --- dashboard (3 sleek rounded glance cards + native smooth action list) --------------------

  private dashboardInput() {
    return {
      threads: [...this.pinnedList, ...this.otherList], now: Date.now(), machines: this.pageMachines(),
      budget: this.fleet.state.settings.dailyBudget, actions: this.fleet.state.settings.dashboardActions,
      step: (t: PinnedThread) => this.machineOf(t)?.glance(t.id)?.step ?? null,
      request: (t: PinnedThread) => this.machineOf(t)?.glance(t.id)?.request ?? null,
    }
  }

  private renderDashboard() {
    this.closePageStream()
    const input = this.dashboardInput()
    for (const m of this.fleet.state.machines) {
      const busy = input.threads.filter(t => t.machineId === m.id && (isBusy(t.status) || t.needsInput))
      this.fleet.machine(m.id)?.watch(busy.slice(0, 6), { activity: true, reply: false })
    }
    const primaryMachine = input.machines[0]
    const hostVal = primaryMachine?.insights.host
    const heroInput = {
      counts: glance(input.threads, this.unread),
      meters: meterSummaries(usageAccounts(input.machines), input.now),
      todayCostUsd: todaySpend(input.machines),
      hostLabel: primaryMachine?.label ?? 'Mac',
      hostOnline: primaryMachine?.online ?? false,
      host: hostVal && !isMissing(hostVal) ? hostVal : null,
    }
    const tiles = this.heroTiles('dashboard', dashboardHeroSignature(heroInput), () => renderDashboardHero(heroInput))
    const items = dashboardItems(input)
    const sig = items.map(i => i.key).join('|')
    const asks = new Set(input.threads.filter(isAsking).map(keyOf))
    const approvals = input.threads.some(t => input.actions && isAsking(t) && input.request(t)?.kind === 'approval')
    const actions: Array<[number, string]> = approvals ? [[MENU_ALLOW, 'Allow'], [MENU_DENY, 'Deny']] : []
    const footer = this.armed?.kind === 'allow'
      ? { text: 'tap again: allow · menu: deny', brightness: BRIGHT }
      : this.pageNotice('tap: open or answer · menu: pages')
    return this.drawList(
      'Dashboard',
      this.notice,
      () => ({ ...listWindow(items, this.listWindow), asks, signature: sig }),
      shown => shown.signature === sig,
      [...this.alertMenu(), ...actions, [MENU_REFRESH, 'Refresh'], ...this.pageMenu()],
      { y: 134, maxRows: 3, images: tiles, footer, layoutKey: 'dashboard' },
    )
  }

  private async tapDashboard(item: ListItem) {
    if (item.key === MORE_KEY) return this.moreItems()
    if (item.key === OPEN_USAGE_KEY) return this.switchPage('usage')
    if (item.key === OPEN_TASKS_KEY) return this.switchPage('tasks')
    const input = this.dashboardInput()
    if (item.key.startsWith('run:')) {
      const thread = input.threads.find(t => runKey(t) === item.key)
      if (thread) return void this.open(thread)
      return
    }
    if (item.key.startsWith('ask:')) {
      const thread = input.threads.find(t => askKey(t) === item.key)
      if (!thread) return
      this.chosenDashAsk = item.key
      const request = input.request(thread)
      const machine = this.machineOf(thread)
      if (!input.actions || request?.kind !== 'approval') return void this.open(thread)
      if (this.armed?.kind !== 'allow' || this.armed.key !== item.key) {
        this.armed = { kind: 'allow', key: item.key }
        return void this.renderDashboard()
      }
      this.armed = null
      await this.answerApproval(thread, request, machine, 'allow')
    }
  }

  private async decideDashboard(which: 'allow' | 'deny') {
    const input = this.dashboardInput()
    const key = this.chosenDashAsk ?? dashboardItems(input).find(i => i.key.startsWith('ask:'))?.key
    const thread = key ? input.threads.find(t => askKey(t) === key) : undefined
    if (!thread) return
    const request = input.request(thread)
    if (request?.kind !== 'approval') return this.showNotice('That one asks a question: tap to answer it.', 3000)
    this.armed = null
    await this.answerApproval(thread, request, this.machineOf(thread), which)
  }

  private async answerApproval(thread: PinnedThread, request: Extract<PendingRequest, { kind: 'approval' }>, machine: Machine | undefined, which: 'allow' | 'deny') {
    if (!machine) return
    const decisions = approvalDecisions(request)
    try {
      await machine.respond(thread.id, request.requestId, { decision: decisions[which] })
      this.shownList = null
      await this.showNotice(`${which === 'allow' ? 'Allowed' : 'Denied'}: ${thread.title}`, 4000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- usage ("AI Usage Meter": circular ring gauges + 7-day graph + smooth provider list) -----

  private renderUsage() {
    this.closePageStream()
    const now = Date.now()
    const machines = this.pageMachines()
    const meters = meterSummaries(usageAccounts(machines), now)
    const spend = combinedSpendStats(machines)
    const daily = combinedDailySpend(machines)
    const heroInput = {
      meters,
      todayCostUsd: spend.today,
      weekCostUsd: spend.week,
      cachedShare: spend.cachedShare,
      daily,
    }
    const tiles = this.heroTiles('usage', usageHeroSignature(heroInput), () => renderUsageHero(heroInput))
    const items = usageItems(machines, now)
    const menu: Array<[number, string]> = [...this.alertMenu(), [MENU_REFRESH, 'Refresh'], ...this.pageMenu()]
    if (!items.length) {
      return this.drawPage('usage', 'Usage', [{ text: 'Loading AI usage meters…', dim: true }], this.pageNotice('menu: pages'), menu, tiles)
    }
    const sig = items.map(i => `${i.key}:${i.label}`).join('|')
    return this.drawList(
      'Usage',
      this.notice,
      () => ({ ...listWindow(items, this.listWindow), asks: new Set(), signature: sig }),
      shown => shown.signature === sig,
      menu,
      { y: 176, maxRows: 2, images: tiles, footer: this.pageNotice('swipe: scroll · tap: accounts'), layoutKey: 'usage' },
    )
  }

  /** One provider's accounts as a full-width native pill list. Tap twice to spend a reset credit. */
  private renderAccounts(driver: string) {
    this.closePageStream()
    const accounts = usageAccounts(this.pageMachines())
    const provider = families(accounts).find(f => f.driver === driver)?.provider ?? 'Usage'
    const menu: Array<[number, string]> = [[MENU_REFRESH, 'Refresh'], ...this.pageMenu()]
    const items = accountItems(accounts, driver, Date.now())
    if (!items.length) return this.drawPage(`usage:${driver}`, provider, [{ text: 'No accounts report limits.', dim: true }], this.pageNotice('double tap: back'), menu)
    const armed = this.armed?.kind === 'reset' ? this.accountFor(this.armed.key) : null
    const note = armed ? `tap again: reset ${armed.name.split('@')[0]} (${armed.credits} left)` : this.notice
    const blocked = accounts.filter(a => a.driver === driver).map(a => `${a.key}:${freeAt(a) !== null}`).join('|')
    return this.drawList(provider, note, () => ({ ...listWindow(items, this.listWindow), asks: new Set(), signature: blocked }), shown => shown.signature === blocked, menu)
  }

  private accountFor(key: string): LimitAccount | null {
    return usageAccounts(this.pageMachines()).find(a => accountKey(a.key) === key) ?? null
  }

  private tapUsageItem(item: ListItem) {
    if (item.key === MORE_KEY) return this.moreItems()
    if (item.key.startsWith(SPEND_KEY)) return void this.showNotice('7-day spend across all paired machines.', 2500)
    if (!item.key.startsWith('fam:')) return
    this.usageDriver = item.key.slice(4)
    this.listWindow = 0
    this.shownList = null
    this.armed = null
    void this.renderList()
  }

  private async tapAccount(item: ListItem) {
    if (item.key === MORE_KEY) return this.moreItems()
    const account = this.accountFor(item.key)
    if (!account) { this.shownList = null; return void this.renderList() }
    const machine = this.fleet.machine(account.machineId)
    if (!account.credits || !account.reset) return this.showNotice(`${account.name}: no reset credits.`, 3000)
    if (!machine?.canReset) return this.showNotice('Resetting needs providers:manage. Pair again with that scope.', 6000)
    if (this.armed?.kind !== 'reset' || this.armed.key !== item.key) { this.armed = { kind: 'reset', key: item.key }; return void this.renderList() }
    this.armed = null
    await this.showNotice(`Resetting ${account.name}…`, 20_000)
    try {
      const result = await machine.resetLimit(account.reset)
      this.shownList = null
      await this.showNotice(result.warning ?? RESET_TEXT[result.outcome], 5000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- scheduled tasks ----------------------------------------------------------------------------

  private taskFor(key: string | null) {
    if (!key) return null
    for (const m of this.pageMachines()) {
      const tasks = m.insights.scheduled
      const task = tasks && !isMissing(tasks) ? tasks.find(t => taskKey(m.id, t.id) === key) : undefined
      if (task) return { key, task, machine: this.fleet.machine(m.id) }
    }
    return null
  }

  private renderTasks() {
    this.closePageStream()
    const machines = this.pageMachines()
    const menu: Array<[number, string]> = [[MENU_TASK_PAUSE, 'Pause or resume'], [MENU_REFRESH, 'Refresh'], ...this.pageMenu()]
    const items = taskItems(machines, Date.now())
    if (!items.length) return this.drawPage('tasks', 'Tasks', taskNotes(machines), this.pageNotice('menu: pages'), menu)
    const armed = this.armed?.kind === 'task' ? this.taskFor(this.armed.key) : null
    const note = armed ? `tap again: run ${armed.task.title} now` : this.notice
    const signature = taskSignature(machines)
    return this.drawList('Tasks', note, () => ({ ...listWindow(items, this.listWindow), asks: new Set(), signature }), shown => shown.signature === signature, menu)
  }

  private async tapTasks(item: ListItem) {
    if (item.key === MORE_KEY) return this.moreItems()
    const chosen = this.taskFor(item.key)
    if (!chosen) { this.shownList = null; return void this.renderList() }
    this.chosenTask = item.key
    if (!chosen.task.enabled) return this.showNotice(`${chosen.task.title} is paused. menu: resume`, 4000)
    if (this.armed?.kind !== 'task' || this.armed.key !== item.key) { this.armed = { kind: 'task', key: item.key }; return void this.renderList() }
    this.armed = null
    if (!chosen.machine) return
    if (!chosen.machine.canOperateTasks) return this.showNotice('Running tasks needs operate access. Pair again with it.', 6000)
    try {
      await chosen.machine.runTask(chosen.task.id)
      this.shownList = null
      await this.showNotice(`Started: ${chosen.task.title}`, 4000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async toggleChosenTask() {
    const chosen = this.taskFor(this.chosenTask)
    if (!chosen?.machine) return this.showNotice('Tap a task first, then use the menu.', 3000)
    if (!chosen.machine.canOperateTasks) return this.showNotice('Pausing tasks needs operate access. Pair again with it.', 6000)
    this.armed = null
    try {
      await chosen.machine.setTaskPaused(chosen.task.id, chosen.task.enabled)
      this.shownList = null
      await this.showNotice(`${chosen.task.enabled ? 'Paused' : 'Resumed'}: ${chosen.task.title}`, 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- thread pages (News-style rounded card + crisp optical SVG chart) ------------------------

  private closePageStream() {
    this.pageStream?.handle.close()
    this.pageStream = null
  }

  private renderThreadPage(page: ThreadPage['id']) {
    const meta = this.threadPage(page)
    const machine = meta && this.fleet.machine(meta.machineId)
    const name = this.pageLabel(page)
    if (!meta || !machine) return this.drawPage('tpage', name, [{ text: "This page's machine is not paired.", dim: true }], this.pageNotice(''), this.pageMenu())
    if (this.pageStream?.id !== page) {
      this.closePageStream()
      this.pageLive = emptyLive()
      this.pageImage = null
      this.pageStream = { id: page, handle: machine.openThread(meta.threadId, live => { this.pageLive = live; this.scheduleRender() }) }
    }
    const thread = machine.thread(meta.threadId)
    const replies = this.pageLive.messages.filter(m => m.role === 'assistant' && m.text.trim())
    const reply = replies.findLast(m => !m.streaming) ?? replies.at(-1)
    const { text, svg } = reply ? extractSvg(reply.text) : { text: '', svg: null }
    const image = svg ? this.imageFor(svg) : null
    const tile: OpticalTile[] | undefined = image
      ? [{ id: IMAGE_ID, name: IMAGE_NAME, key: image.key, x: FULL_W - MARGIN_X - image.w, y: 36, w: image.w, h: image.h, png: image.png }]
      : undefined
    const cardW = tile ? tile[0].x - MARGIN_X - 10 : CONTENT_W
    const body = reply ? formatG2Markdown(text, cardW - 44) : []
    const busy = thread ? isBusy(thread.status) : false
    const step = currentStep(this.pageLive)
    const updated = reply ? `updated ${ago(reply.createdAt, Date.now())}` : ''
    const menu: Array<[number, string]> = [...this.voiceMenu(), [MENU_PAGE_REFRESH, 'Update this page'], [MENU_NEW_PAGE, 'New page by voice'], ...this.pageMenu()]
    const status = (part: string) => this.recorder.busy || this.sending ? this.statusRow(busy)
      : busy ? { text: `${spinner(this.tick)} updating${step ? ` · ${step.label}` : '…'}`, brightness: MID }
      : this.pageNotice([part, updated, 'hold: change this page'].filter(Boolean).join(' · '))
    const chunks = body.length ? chunkG2Lines(body, MAX_UPGRADE_BYTES) : [!this.pageLive.sequence && !reply ? 'Loading…' : 'Nothing here yet. Hold to say what this page should show.']
    const key = hashText(chunks.join('\n'))
    if (this.pageChunks.key !== key) this.pageChunks = { key, chunks, at: 0 }
    const { at } = this.pageChunks
    const row = status(chunks.length > 1 ? `part ${at + 1} of ${chunks.length}` : '')
    return this.draw(`tpage:${page}`, [
      ...this.headerBoxes(name),
      {
        slot: 'body', x: MARGIN_X, y: 36, w: cardW, h: 218, text: chunks[at], brightness: MID,
        borderWidth: 1, borderColor: 5, borderRadius: 8, paddingLength: 10,
      },
      { slot: 'status', x: MARGIN_X, y: 258, w: CONTENT_W, h: 26, text: clipWidth(row.text, CONTENT_W - 4), brightness: row.brightness },
    ], { menu, images: tile, capture: 'body' })
  }

  private imageFor(svg: string): { key: string; png: Uint8Array; w: number; h: number } | null {
    const key = hashText(svg)
    if (this.pageImage?.key === key) return this.pageImage.png ? { key, ...this.pageImage.png } : null
    this.pageImage = { key, png: null }
    void renderSvgPng(svg).catch(() => null).then(rendered => {
      if (this.pageImage?.key !== key) return
      this.pageImage = { key, png: rendered }
      if (rendered) this.scheduleRender()
    })
    return null
  }

  private async refreshThreadPage() {
    const meta = this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    const machine = meta && this.fleet.machine(meta.machineId)
    const thread = meta && machine?.thread(meta.threadId)
    if (!machine || !thread) return
    try {
      await machine.sendText(thread, 'Update this page now with fresh data. Reply with the whole page.')
      await this.showNotice('Asked for an update', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private turnChunk(older: boolean) {
    const next = nextChunk(this.pageChunks.at, this.pageChunks.chunks.length, older)
    if (next === null) return
    this.pageChunks.at = next
    void this.renderList()
  }

  // --- opened from the phone ---------------------------------------------------------------

  private async openFromPhone(machineId: string, threadId: string): Promise<boolean> {
    if (this.recorder.busy || this.sending || this.hold) return false
    const thread = this.fleet.machine(machineId)?.thread(threadId)
    if (!thread) return false
    this.answer = null
    await this.open(thread)
    return true
  }

  // --- thread (News-style smooth-scrolling card + inline photos + live streaming tail-follow!) -

  private stopTypewriter() {
    clearInterval(this.typeTimer)
    this.typeTimer = undefined
    clearTimeout(this.finishFollowTimer)
    this.finishFollowTimer = undefined
  }

  private closeThreadStream() {
    this.openThread?.close()
    this.openThread = null
    clearTimeout(this.renderTimer)
    this.renderTimer = undefined
    this.stopTypewriter()
  }

  private async open(thread: PinnedThread, opts: { follow?: boolean } = {}) {
    this.closeThreadStream()
    this.closePageStream()
    this.unwatchAll()
    const machine = this.machineOf(thread)
    if (!machine) return
    this.current = thread
    this.screen = 'thread'
    this.live = emptyLive()
    this.article = null
    this.richCards = []
    this.richIndex = 0
    this.followTail = Boolean(opts.follow)
    this.revealChars = 0
    this.splitView = false
    this.stopRequested = false
    this.notice = ''
    this.markSeen(thread)
    machine.markVisited(thread.id)
    this.openThread = machine.openThread(thread.id, live => {
      this.live = live
      if (this.screen === 'answer' && this.answer && !this.sending && !live.requests.some(r => r.requestId === this.answer!.request.requestId)) {
        void this.closeAnswer('Answered somewhere else.')
        return
      }
      // Auto-enter live tail-follow when opening a thread whose latest reply is actively streaming.
      const last = live.messages.at(-1)
      if (this.screen === 'thread' && !this.article && !this.followTail && last?.role === 'assistant' && last.streaming) {
        this.followTail = true
        this.revealChars = Math.max(0, last.text.length - 48)
      }
      if (this.current) this.markSeen(this.machineOf(this.current)?.thread(this.current.id) ?? this.current)
      if (this.followTail && this.screen === 'thread') this.ensureTypewriter()
      this.scheduleRender()
    })
    if (this.followTail) this.ensureTypewriter()
    await this.renderThread()
  }

  private async closeThread() {
    this.closeThreadStream()
    this.clearNotice()
    this.current = null
    this.article = null
    this.richCards = []
    this.richIndex = 0
    this.followTail = false
    this.revealChars = 0
    this.screen = 'list'
    this.shownList = null
    await this.renderList()
  }

  private latestReplyText(): string {
    const visible = this.live.messages.filter(m => (m.role === 'user' || m.role === 'assistant') && m.text.trim())
    if (!visible.length) return ''
    let start = visible.length - 1
    while (start > 0 && visible[start].role !== 'user') start--
    const slice = visible.slice(start)
    const replies = slice[0]?.role === 'user' ? slice.slice(1) : slice
    return replies.map(r => r.text.trim()).filter(Boolean).join('\n\n')
  }

  private ensureTypewriter() {
    if (this.typeTimer) return
    this.typeTimer = setInterval(() => {
      if (!this.followTail || this.screen !== 'thread' || !this.current) {
        this.stopTypewriter()
        return
      }
      const reply = this.latestReplyText()
      const total = reply.length
      if (this.revealChars < total) {
        // BLE-friendly smooth word-by-word reveal (~6 ticks/sec): speeds up gracefully if generation surges.
        const remaining = total - this.revealChars
        let next = Math.min(total, this.revealChars + Math.max(16, Math.ceil(remaining / 4)))
        if (next < total) {
          const space = reply.indexOf(' ', next)
          if (space > 0 && space - next <= 10) next = space + 1
        }
        this.revealChars = next
        void this.renderThread()
        return
      }
      const busy = isBusy(this.current.status)
      const streaming = Boolean(this.live.messages.at(-1)?.streaming)
      if (!busy && !streaming && total > 0 && !this.finishFollowTimer) {
        // Generation finished & all characters revealed: settle smoothly into full 60Hz News reader.
        this.finishFollowTimer = setTimeout(() => {
          this.finishFollowTimer = undefined
          if (!this.followTail || this.screen !== 'thread') return
          this.followTail = false
          this.stopTypewriter()
          this.article = null
          void this.renderThread()
        }, 550)
      }
    }, TYPE_TICK_MS)
  }

  private requestText(): string | null {
    const request = this.live.requests[0]
    if (!request) return null
    return request.kind === 'question'
      ? `${request.questions.length > 1 ? `${request.questions.length} questions` : 'a question'} for you`
      : request.what.replace(/\?$/, '')
  }

  private richDeckSummary(cards: readonly RichCard[]): string {
    const photos = cards.filter(c => c.kind === 'photo' || c.kind === 'svg').length
    const codes = cards.filter(c => c.kind === 'code').length
    const tables = cards.filter(c => c.kind === 'table').length
    const parts: string[] = []
    if (photos) parts.push(`${photos} pic`)
    if (codes) parts.push(`${codes} code`)
    if (tables) parts.push(`${tables} tbl`)
    return parts.join(' · ')
  }

  private statusRow(busy: boolean): { text: string; brightness: number } {
    if (this.recorder.paused) {
      return { text: `Paused ${clock(this.recorder.elapsedMs)}  hold: continue · tap: send · menu: discard`, brightness: BRIGHT }
    }
    if (this.recorder.recording) {
      return { text: `REC ${clock(this.recorder.elapsedMs)}  ${this.levels.join('')}  ${this.latched ? 'tap: send · 2×tap: pause' : 'release to send'}`, brightness: BRIGHT }
    }
    if (this.recorder.busy) return { text: 'Opening mic…', brightness: BRIGHT }
    if (this.sending) return { text: `${spinner(this.tick)} ${this.sending === 'transcribing' ? 'transcribing…' : 'sending…'}`, brightness: BRIGHT }
    if (this.notice) return { text: this.notice, brightness: BRIGHT }
    const asked = this.requestText()
    if (asked) return { text: `★ ${asked} · tap to answer`, brightness: BRIGHT }
    const model = this.current?.modelLabel ? `${this.current.modelLabel} · ` : ''
    if (this.followTail) {
      const step = currentStep(this.live)
      const active = step ? step.label : 'streaming…'
      return { text: `${spinner(this.tick)} ${active} · swipe up: read`, brightness: BRIGHT }
    }
    if (this.article && this.liveSignature() !== this.article.seen) {
      return { text: busy ? '● Live · tap: follow bottom' : '● New reply · tap to view', brightness: BRIGHT }
    }
    if (busy && this.current) {
      const step = currentStep(this.live)
      if (this.current.needsInput) return { text: '★ waiting for you in T3', brightness: BRIGHT }
      const suffix = this.richCards.length ? ' · tap: HD view' : ''
      return { text: `${spinner(this.tick)} ${step ? step.label : 'working…'}${suffix}`, brightness: BRIGHT }
    }
    const part = this.article && this.article.chunks.length > 1 ? `p${this.article.at + 1}/${this.article.chunks.length} · ` : ''
    if (this.richCards.length) {
      const hasPhoto = this.richCards.some(c => c.kind === 'photo' || c.kind === 'svg')
      const hasCode = this.richCards.some(c => c.kind === 'code')
      const label = hasPhoto && hasCode ? 'HD media' : hasPhoto ? 'HD photo' : hasCode ? 'HD code' : 'HD table'
      return { text: `${model}${part}tap: ${label} · hold: reply`, brightness: DIM }
    }
    return { text: `${model}${part}hold: reply · 2×tap: back`, brightness: DIM }
  }

  private liveSignature(): string {
    const last = this.live.messages.at(-1)
    const attCount = last?.attachments?.length ?? 0
    return `${this.live.messages.length}:${last?.id ?? ''}:${last?.text.length ?? 0}:${last?.streaming ? 1 : 0}:${attCount}`
  }

  private senderName = (id: string) => (this.current && this.machineOf(this.current)?.shell.threads.get(id)?.title) || undefined

  private async resolveVisualSrc(card: Extract<RichCard, { kind: 'photo' | 'svg' }>): Promise<string | null> {
    if (card.kind === 'svg') {
      const withNs = /xmlns\s*=/.test(card.svg) ? card.svg : card.svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}`
    }
    const src = card.source
    if (src.kind === 'url') return src.url
    if (src.kind === 'attachment' && src.dataUrl) return src.dataUrl
    const machine = this.current ? this.machineOf(this.current) : undefined
    if (!machine) return null
    if (src.kind === 'attachment') return machine.resolveAssetUrl({ _tag: 'attachment', attachmentId: src.attachmentId })
    return machine.resolveAssetUrl({ _tag: 'media-file', path: src.path })
  }

  private threadHead(thread: PinnedThread): Box[] {
    const mark = markFor(thread.status, thread.needsInput, false)
    const runMs = thread.runStartedAt ? Date.now() - Date.parse(thread.runStartedAt) : null
    const time = formatClock(new Date(), this.fleet.state.settings.clock)
    const timeW = time ? CLOCK_W : 0
    const edge = MARGIN_X + CONTENT_W - timeW
    const multi = this.fleet.state.machines.length > 1
    const title = [thread.title, multi ? thread.machineLabel : ''].filter(Boolean).join(' · ')
    const headW = edge - MARGIN_X - TITLE_SIDE_W
    return [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: headW, h: rowsH(1), text: fitWidth(this.activeAlert()?.text ?? title, headW), brightness: BRIGHT },
      { slot: 'side', x: edge - TITLE_SIDE_W, y: rowY(0), w: TITLE_SIDE_W, h: rowsH(1), text: alignRight(titleBadge(mark, runMs), TITLE_SIDE_W - 4), brightness: mark === 'run' || mark === 'ask' ? BRIGHT : DIM },
      ...(time ? [{ slot: 'clock' as const, x: edge, y: rowY(0), w: CLOCK_W, h: rowsH(1), text: alignRight(time, CLOCK_W), brightness: DIM }] : []),
    ]
  }

  /**
   * Flagship Thread Reader:
   * - Actively streaming / newly launched threads -> Live Tail-Follow + Smooth Typewriter Mode pinned
   *   to the bottom of the rounded card so new lines roll up cleanly in real time.
   * - Finished / paused threads -> Even News 60Hz smooth-scrolling rounded card with model badge,
   *   framed rounded code boxes, callouts, tables, AND automatic inline Atkinson-dithered photo/chart
   *   docking whenever the reply carries visual media.
   */
  private renderThread() {
    if (!this.current) return
    const thread = this.current
    const busy = isBusy(thread.status)
    const sig = this.liveSignature()
    const loading = !this.live.sequence && !this.live.messages.length
    const metaLine = threadMetaLine(thread)

    this.richCards = loading ? [] : extractRichCards(this.live.messages, this.live.diffs ?? [])
    const inlineVis = !this.followTail && !loading ? inlineVisualOf(this.richCards) : null
    const inlineTiles = this.splitView && inlineVis
      ? this.heroTiles(`inline:${keyOf(thread)}`, `inline:${inlineVis.id}:${this.richCards.length}`, async () => {
        const src = await this.resolveVisualSrc(inlineVis)
        if (!src) return []
        return renderOpticalVisualCard({
          mode: 'inline',
          kind: inlineVis.kind,
          src,
          title: inlineVis.title,
          badge: this.richCards.length > 1 ? `1/${this.richCards.length}` : 'HD',
        })
      })
      : []

    const hasInline = this.splitView && inlineTiles.length > 0 && !this.followTail
    const bodyW = hasInline ? SPLIT_BODY_W : CONTENT_W
    const textW = hasInline ? SPLIT_TEXT_W : SCROLL_TEXT_W
    // Avoid duplicating the model name inside the scrolling body when the split Model Card already displays it.
    const bodyMeta = hasInline ? '' : metaLine
    const extras = {
      plan: this.live.plan,
      diffs: this.live.diffs,
      todos: this.live.todos,
      errorNotice: this.live.errorNotice,
    }

    let bodyText: string
    if (loading) {
      bodyText = bodyMeta ? `${bodyMeta.toUpperCase()}\n\nLoading thread…` : 'Loading thread…'
    } else if (this.followTail) {
      const tail = tailFollowText(
        this.live.messages, SCROLL_TEXT_W, this.revealChars, metaLine, this.senderName, 7,
        this.tick % 2 === 0 || this.revealChars < this.latestReplyText().length,
        this.live.reasoning,
      )
      bodyText = tail.text
      this.ensureTypewriter()
    } else {
      if (!this.article || this.article.widthPx !== textW) {
        const chunks = articleChunks(this.live.messages, textW, this.senderName, !busy, bodyMeta, extras)
        this.article = { chunks: chunks.length ? chunks : ['No messages yet. Hold the touchpad to speak.'], at: 0, seen: sig, finished: !busy, widthPx: textW }
      } else if (this.article.at === 0 && !busy && !this.article.finished && sig !== this.article.seen) {
        const chunks = articleChunks(this.live.messages, textW, this.senderName, true, bodyMeta, extras)
        if (chunks.length) this.article = { chunks, at: 0, seen: sig, finished: true, widthPx: textW }
      }
      bodyText = this.article.chunks[this.article.at] ?? 'No messages yet.'
    }

    const status = this.statusRow(busy)
    if (!busy) this.stopRequested = false
    const inPlan = thread.interactionMode === 'plan'
    const extraMenu: Array<[number, string]> = [
      ...(busy ? [[MENU_STOP_TURN, this.stopRequested ? 'Force stop' : 'Stop agent'] as [number, string]] : []),
      ...(!busy && this.live.plan?.planId ? [[MENU_IMPLEMENT_PLAN, 'Implement plan'] as [number, string]] : []),
      ...(this.richCards.length ? [[MENU_RICH_VIEW, 'HD code & media'] as [number, string]] : []),
      ...(inlineVis ? [[MENU_SPLIT_VIEW, this.splitView ? 'Full-screen text' : 'Side preview'] as [number, string]] : []),
      ...(busy && !this.followTail ? [[MENU_FOLLOW_TAIL, 'Follow live bottom'] as [number, string]] : []),
      [MENU_TOGGLE_PLAN, inPlan ? 'Exit Plan mode' : 'Switch to Plan'],
      ...(!busy ? [[MENU_SETTLE, 'Mark done'] as [number, string]] : []),
    ]

    // When an inline photo/chart is docked top-right (208x144), place a sleek Model & Media pill card right underneath it.
    const infoLine1 = [thread.modelLabel || thread.project || 'T3 Code', thread.prBadge ?? ''].filter(Boolean).join(' · ')
    const infoCard: Box[] = hasInline ? [{
      slot: 'prompt',
      x: 352,
      y: 186,
      w: 208,
      h: 68,
      text: [
        fitWidth(infoLine1.toUpperCase(), 192),
        fitWidth(this.richDeckSummary(this.richCards) || 'tap: HD zoom', 192),
      ].join('\n'),
      brightness: MID,
      borderWidth: 1,
      borderColor: 4,
      borderRadius: 8,
      paddingLength: 6,
    }] : []

    return this.draw(`thread:${keyOf(thread)}:${hasInline ? 'split' : 'full'}:${this.followTail ? 'live' : 'read'}`, [
      ...this.threadHead(thread),
      {
        slot: 'body', x: MARGIN_X, y: 36, w: bodyW, h: 218, text: bodyText, brightness: MID,
        borderWidth: 1, borderColor: 5, borderRadius: 8, paddingLength: 10,
      },
      ...infoCard,
      { slot: 'status', x: MARGIN_X, y: 257, w: CONTENT_W, h: 28, text: clipWidth(status.text, CONTENT_W - 4), brightness: status.brightness },
    ], {
      menu: [...extraMenu, ...this.voiceMenu(), ...this.alertMenu(), ...this.quickMenu()],
      images: hasInline ? inlineTiles : undefined,
      capture: 'body',
    })
  }

  private turnArticle(older: boolean) {
    if (this.followTail) {
      if (!older) {
        // Swiping up while tail-following cleanly detaches into full 60Hz News-style scrollback!
        this.followTail = false
        this.stopTypewriter()
        this.article = null
        void this.renderThread()
      }
      return
    }
    if (!this.article) return
    const next = nextChunk(this.article.at, this.article.chunks.length, older)
    if (next === null) {
      if (older && this.article.chunks.length > 1) void this.showNotice('End of thread.', 2000)
      return
    }
    this.article.at = next
    this.rewrite('body')
    void this.renderThread()
  }

  private refreshArticleToLatest() {
    if (!this.current) return
    const busy = isBusy(this.current.status)
    if (busy) {
      this.followTail = true
      this.revealChars = Math.max(0, this.latestReplyText().length - 64)
      this.ensureTypewriter()
      void this.renderThread()
      return
    }
    const metaLine = threadMetaLine(this.current)
    const widthPx = this.article?.widthPx ?? SCROLL_TEXT_W
    const extras = { plan: this.live.plan, diffs: this.live.diffs, todos: this.live.todos, errorNotice: this.live.errorNotice }
    const chunks = articleChunks(this.live.messages, widthPx, this.senderName, !busy, metaLine, extras)
    this.article = { chunks: chunks.length ? chunks : ['No messages yet.'], at: 0, seen: this.liveSignature(), finished: !busy, widthPx }
    this.rewrite('body')
    void this.renderThread()
  }

  private async stopCurrentTurn() {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine) return
    const force = this.stopRequested
    this.stopRequested = true
    try {
      await machine.stopTurn(thread.id, force)
      await this.showNotice(force ? 'Force-stopped agent' : 'Stopping agent…', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async implementCurrentPlan() {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    const plan = this.live.plan
    if (!thread || !machine || !plan) return
    try {
      await machine.implementPlan(thread.id, plan.planId)
      this.article = null
      this.followTail = true
      this.revealChars = 0
      this.ensureTypewriter()
      await this.showNotice('Implementing plan…', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async toggleCurrentPlanMode() {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine) return
    const next = thread.interactionMode === 'plan' ? 'default' : 'plan'
    try {
      await machine.setInteractionMode(thread.id, next)
      this.current = { ...thread, interactionMode: next === 'plan' ? 'plan' : undefined }
      this.article = null
      await this.showNotice(next === 'plan' ? 'Plan mode on' : 'Plan mode off', 2500)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async settleCurrentThread() {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine) return
    try {
      await machine.settle(thread.id)
      await this.closeThread()
      await this.showNotice(`Marked done: ${thread.title}`, 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- Full-Screen HD Optical Code Box, Photo Lightbox & Table Viewer --------------------------

  private openRich(index = 0) {
    if (!this.current) return
    if (!this.richCards.length) this.richCards = extractRichCards(this.live.messages, this.live.diffs ?? [])
    if (!this.richCards.length) return void this.showNotice('No code boxes or photos in this thread.', 2500)
    this.stopTypewriter()
    this.richIndex = Math.max(0, Math.min(index, this.richCards.length - 1))
    this.screen = 'rich'
    this.clearNotice()
    void this.renderRich()
  }

  private closeRich() {
    this.screen = 'thread'
    this.clearNotice()
    void this.renderThread()
  }

  private stepRich(delta: number) {
    if (!this.richCards.length) return
    const len = this.richCards.length
    this.richIndex = (this.richIndex + delta + len) % len
    void this.renderRich()
  }

  private renderRich() {
    if (!this.current || !this.richCards.length) return this.closeRich()
    const thread = this.current
    const total = this.richCards.length
    const idx = Math.max(0, Math.min(this.richIndex, total - 1))
    const card = this.richCards[idx]
    const deckLabel = `${idx + 1}/${total}`

    const tiles = this.heroTiles(`rich:${keyOf(thread)}`, `rich:${card.id}:${deckLabel}`, async () => {
      if (card.kind === 'code') return renderCodeBoxCard(card, deckLabel)
      if (card.kind === 'table') return renderTableCard(card, deckLabel)
      const src = await this.resolveVisualSrc(card)
      if (!src) return []
      return renderOpticalVisualCard({ mode: 'full', kind: card.kind, src, title: card.title, badge: deckLabel })
    })

    const kindLabel = card.kind === 'code'
      ? `Code · ${card.lang.toUpperCase()}`
      : card.kind === 'photo'
        ? 'Photo'
        : card.kind === 'svg'
          ? 'Chart'
          : 'Table'
    const sideText = [thread.modelLabel, deckLabel].filter(Boolean).join(' · ')
    const sideW = Math.max(150, textWidth(sideText) + 24)
    const headText = card.title.toLowerCase() === kindLabel.toLowerCase()
      ? kindLabel
      : `${kindLabel}  ·  ${card.title}`
    const footer = this.notice
      ? { text: this.notice, brightness: BRIGHT }
      : { text: total > 1 ? `swipe/tap: next (${deckLabel}) · 2×tap: back to thread` : '2×tap: back to thread · hold: reply', brightness: DIM }

    // Status bar acts as the single event-capture container -> 3 text + 4 image tiles = 7 containers (<= 8)!
    return this.draw(`rich:${keyOf(thread)}:${card.id}`, [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: CONTENT_W - sideW, h: rowsH(1), text: fitWidth(headText, CONTENT_W - sideW - 8), brightness: BRIGHT },
      { slot: 'side', x: MARGIN_X + CONTENT_W - sideW, y: rowY(0), w: sideW, h: rowsH(1), text: alignRight(fitWidth(sideText, sideW - 4), sideW - 4), brightness: DIM },
      ...(tiles.length ? [] : [{
        slot: 'body' as const, x: MARGIN_X, y: 38, w: CONTENT_W, h: 208, text: 'Rendering optical view…', brightness: MID,
        borderWidth: 1, borderColor: 5, borderRadius: 8, paddingLength: 14,
      }]),
      { slot: 'status', x: MARGIN_X, y: 254, w: CONTENT_W, h: 28, text: clipWidth(footer.text, CONTENT_W - 4), brightness: footer.brightness },
    ], {
      menu: [[MENU_REFRESH, 'Back to thread'], ...this.voiceMenu()],
      images: tiles.length ? tiles : undefined,
      capture: 'status',
    })
  }

  // --- answering (sleek rounded prompt card + full-width native smooth choice list!) -----------

  private openAnswer(request: PendingRequest) {
    this.answer = { request, q: 0, chosen: {}, spoken: {} }
    this.screen = 'answer'
    this.clearNotice()
    return this.renderAnswer()
  }

  private closeAnswer(notice?: string) {
    this.answer = null
    this.screen = 'thread'
    if (notice) void this.showNotice(notice)
    return this.renderThread()
  }

  private answerView(): AnswerView | null {
    const a = this.answer
    if (!a) return null
    if (a.request.kind === 'approval') return approvalView(a.request.what, a.request.detail, a.request.options)
    const q = a.request.questions[a.q]
    return questionView(q, a.q, a.request.questions.length, a.chosen[q.id] ?? [], q.id in a.spoken)
  }

  private answerHint(): { text: string; brightness: number } {
    if (this.recorder.busy || this.sending || this.notice) return this.statusRow(false)
    const a = this.answer
    if (!a || a.request.kind === 'approval') return { text: 'tap: choose · 2×tap: back', brightness: DIM }
    if (a.request.questions[a.q].multiSelect) return { text: 'tap: toggle · scroll to Send · menu: send', brightness: DIM }
    return { text: 'tap: choose · hold: say it · 2×tap: back', brightness: DIM }
  }

  private renderAnswer() {
    const view = this.answerView()
    if (!view || !this.answer) return
    const a = this.answer
    const items = answerListItems(view.rows)
    this.shownList = { key: `answer:${a.request.requestId}:${a.q}`, items, asks: new Set(), signature: items.map(i => i.label).join('|') }
    const sideW = TITLE_SIDE_W + 40
    const hint = this.answerHint()
    const isMulti = a.request.kind === 'question' && Boolean(a.request.questions[a.q].multiSelect)
    const menu: Array<[number, string]> = a.request.kind === 'question'
      ? [...(isMulti ? [[MENU_SEND_ANSWER, 'Send answer'] as [number, string]] : []), ...this.voiceMenu()]
      : [[MENU_REFRESH, 'Back']]
    const hasPrompt = view.prompt.length > 0
    const listY = hasPrompt ? 116 : 40
    const maxListRows = hasPrompt ? 3 : 5
    const listBox: ListBox = {
      x: MARGIN_X, y: listY, w: CONTENT_W, h: Math.min(maxListRows, items.length) * LIST_PITCH,
      items: items.map(i => i.label), itemWidth: LIST_ITEM_W,
    }
    return this.draw(`answer:${a.request.requestId}:${a.q}:${hasPrompt ? 1 : 0}`, [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: CONTENT_W - sideW, h: rowsH(1), text: clipWidth(view.head, CONTENT_W - sideW - 8), brightness: BRIGHT },
      { slot: 'side', x: MARGIN_X + CONTENT_W - sideW, y: rowY(0), w: sideW, h: rowsH(1), text: alignRight(fitWidth(view.side, sideW - 4), sideW - 4), brightness: DIM },
      ...(hasPrompt ? [{
        slot: 'prompt' as const, x: MARGIN_X, y: 36, w: CONTENT_W, h: 74, text: view.prompt.join('\n'), brightness: MID,
        borderWidth: 1, borderColor: 8, borderRadius: 8, paddingLength: 8,
      }] : []),
      { slot: 'status', x: MARGIN_X, y: 258, w: CONTENT_W, h: 26, text: clipWidth(hint.text, CONTENT_W - 4), brightness: hint.brightness },
    ], { menu, capture: listBox })
  }

  private async chooseAnswer(item: ListItem) {
    const a = this.answer
    const view = this.answerView()
    if (!a || !view) return
    const row = view.rows.find(r => r.key === item.key)
    if (!row) return
    if (a.request.kind === 'approval') return this.submitAnswer({ decision: row.key })
    const q = a.request.questions[a.q]
    if (q.multiSelect) {
      if (row.key === DONE_KEY) {
        if (!(a.chosen[q.id]?.length) && !(q.id in a.spoken)) return this.showNotice('Pick at least one, or hold to say it.', 2500)
        return this.nextQuestion()
      }
      const current = a.chosen[q.id] ?? []
      a.chosen[q.id] = current.includes(row.key) ? current.filter(k => k !== row.key) : [...current, row.key]
      delete a.spoken[q.id]
      return this.renderAnswer()
    }
    a.chosen[q.id] = [row.key]
    delete a.spoken[q.id]
    return this.nextQuestion()
  }

  private async nextQuestion() {
    const a = this.answer
    if (!a || a.request.kind !== 'question') return
    if (a.q < a.request.questions.length - 1) {
      a.q++
      return this.renderAnswer()
    }
    const answers: Record<string, string | string[]> = {}
    for (const q of a.request.questions) {
      answers[q.id] = a.spoken[q.id] ?? (q.multiSelect ? (a.chosen[q.id] ?? []) : (a.chosen[q.id]?.[0] ?? ''))
    }
    return this.submitAnswer({ answers })
  }

  private async submitAnswer(response: Parameters<Machine['respond']>[2]) {
    const a = this.answer
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!a || !thread || !machine) return
    this.sending = 'sending'
    await this.renderAnswer()
    try {
      await machine.respond(thread.id, a.request.requestId, response)
      this.sending = null
      this.live = { ...this.live, requests: this.live.requests.filter(r => r.requestId !== a.request.requestId) }
      this.article = null
      await this.closeAnswer('Answer sent')
    } catch (error) {
      this.sending = null
      await this.showNotice(error, 8000)
    }
  }

  // --- compose (sleek rounded Even-OS card) ----------------------------------------------------

  private async openCompose(kind: 'thread' | 'page' = 'thread') {
    this.composeKind = kind
    this.closeThreadStream()
    this.closePageStream()
    this.screen = 'compose'
    this.clearNotice()
    this.composeModel = ''
    await this.renderCompose()
    const machine = this.fleet.defaultMachine
    if (machine && !this.fleet.state.settings.model) {
      const config = await machine.config().catch(() => null)
      this.composeModel = config?.defaultModel?.model ?? ''
      if (this.screen === 'compose') await this.renderCompose()
    }
  }

  private renderCompose() {
    const machine = this.fleet.defaultMachine
    const settings = this.fleet.state.settings
    const project = settings.projectId === SCRATCH ? 'No project' : machine?.projects().find(p => p.id === settings.projectId)?.title ?? 'Project'
    const model = settings.model || this.composeModel || 'default model'
    const active = this.recorder.busy || this.sending || this.notice
    const status = active ? this.statusRow(false) : { text: 'hold: talk · 2×tap: back', brightness: DIM }
    const body = [
      [machine?.record.label ?? '?', project, model].join('  ·  '),
      '',
      ...(this.composeKind === 'page'
        ? ['Say what this page should show, and how often', 'it should update. A thread builds it and keeps it fresh.']
        : ['Hold the touchpad and say what you want.', 'Release to start the thread.']),
    ].map(line => fitWidth(line, CONTENT_W - 28)).join('\n')
    return this.draw('compose', [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: CONTENT_W, h: rowsH(1), text: this.composeKind === 'page' ? '+ New page' : '+ New thread', brightness: BRIGHT },
      {
        slot: 'body', x: MARGIN_X, y: 38, w: CONTENT_W, h: 212, text: body, brightness: MID,
        borderWidth: 1, borderColor: 6, borderRadius: 8, paddingLength: 14,
      },
      { slot: 'status', x: MARGIN_X, y: 258, w: CONTENT_W, h: 26, text: clipWidth(status.text, CONTENT_W - 4), brightness: status.brightness },
    ], { menu: this.voiceMenu() })
  }

  // --- notices & alerts ------------------------------------------------------------------------

  private clearNotice() {
    clearTimeout(this.noticeTimer)
    this.notice = ''
  }

  private async showNotice(message: unknown, ms = NOTICE_MS) {
    this.notice = message instanceof Error ? message.message : String(message)
    clearTimeout(this.noticeTimer)
    this.noticeTimer = setTimeout(() => { this.notice = ''; void this.refresh() }, ms)
    await this.refresh()
  }

  private activeAlert(): Alert | null {
    if (this.alert && Date.now() >= this.alert.until) this.alert = null
    return this.alert
  }

  private showAlert(alert: Alert | null) {
    if (!alert) return
    this.alert = { ...alert, until: Date.now() + ALERT_MS }
    clearTimeout(this.alertTimer)
    this.alertTimer = setTimeout(() => { this.alert = null; void this.refresh() }, ALERT_MS + 50)
    void this.refresh()
  }

  private isWatching(a: Alert): boolean {
    const target = a.action
    if (!target || target === 'usage') return false
    if (this.screen === 'thread' && this.current) return this.current.machineId === target.thread.machineId && this.current.id === target.thread.threadId
    const page = this.page && this.screen === 'list' && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    return Boolean(page && page.machineId === target.thread.machineId && page.threadId === target.thread.threadId)
  }

  private checkAlerts(state: FleetState) {
    const { alerts } = state.settings
    const pageThreads = state.settings.threadPages.flatMap(p => { const t = this.fleet.machine(p.machineId)?.thread(p.threadId); return t ? [t] : [] })
    const pageKeys = new Set(pageThreads.map(keyOf))
    const next = snapshotOf([...state.threads, ...state.others, ...pageThreads], pageKeys)
    const changes = threadAlerts(this.lastSnap, next, alerts).filter(a => !this.isWatching(a))
    this.lastSnap = next

    const warnings = limitWarnings(usageAccounts(this.pageMachines()), alerts.limitPercent, Date.now())
    const { fresh, active } = freshWarnings(warnings, this.limitActive)
    this.limitActive = active
    const limit: Alert[] = this.page === 'usage' ? [] : fresh.map(w => ({ key: w.key, text: w.text, action: 'usage' as const }))
    this.showAlert(summarize([...limit, ...changes]))
  }

  private followAlert(): boolean {
    const alert = this.activeAlert()
    if (!alert?.action) return false
    this.alert = null
    clearTimeout(this.alertTimer)
    if (alert.action === 'usage') {
      if (this.pages.includes('usage')) this.switchPage('usage')
      else void this.renderList()
    } else {
      const { machineId, threadId } = alert.action.thread
      const thread = this.fleet.machine(machineId)?.thread(threadId)
      if (thread) void this.open(thread)
    }
    return true
  }

  private alertMenu(): Array<[number, string]> {
    const alert = this.activeAlert()
    return alert?.action ? [[MENU_OPEN_ALERT, alert.action === 'usage' ? 'Open Usage' : `Open: ${alert.text.replace(/^[★▶●■] /, '')}`]] : []
  }

  private quickMenu(): Array<[number, string]> {
    if (this.hold || this.recorder.busy) return []
    return this.fleet.state.settings.quickReplies.slice(0, 5).map((text, i) => [MENU_QUICK + i, text])
  }

  private async sendQuick(text: string) {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine || this.screen !== 'thread') return
    try {
      await machine.sendText(thread, text)
      this.article = null
      this.followTail = true
      this.revealChars = 0
      this.ensureTypewriter()
      await this.showNotice(`Sent: ${text}`, 2500)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- voice -------------------------------------------------------------------------------

  private voiceMenu(): Array<[number, string]> {
    if (this.hold) return [[MENU_CANCEL_SEND, 'Cancel voice send']]
    if (this.recorder.paused || (this.latched && this.recorder.busy)) return [[MENU_SEND_NOW, 'Send recording'], [MENU_DISCARD, 'Discard recording']]
    return [[MENU_RECORD, 'Record hands-free']]
  }

  private async startHandsFree() {
    if (this.hold || this.recorder.busy) return
    this.latched = true
    await this.startRecording()
    if (!this.recorder.busy) this.latched = false
  }

  private async startRecording() {
    if (this.hold) return
    if (this.screen === 'answer' && this.answer?.request.kind !== 'question') return
    const onPage = this.screen === 'list' && this.page !== null && isThreadPage(this.page)
    if ((this.screen !== 'thread' && this.screen !== 'rich' && this.screen !== 'compose' && this.screen !== 'answer' && !onPage) || this.sending) return
    if (this.recorder.busy && !this.recorder.paused) return
    const resuming = this.recorder.paused
    this.voiceTarget()?.machine.warm()
    this.clearNotice()
    if (!resuming) this.levels = Array.from({ length: LEVEL_SLOTS }, () => levelGlyph(0))
    const pending = this.refresh()
    const ok = await this.recorder.start(this.sdk.AudioInputSource.Glasses as AudioSource)
    await pending
    if (!ok) return this.showNotice('Mic unavailable. Check the Even app permissions.')
    if (this.recorder.releasedWhileOpening) return this.stopAndSend()
    await this.refresh()
  }

  private voiceTarget(): VoiceTarget | null {
    if (this.screen === 'compose') {
      const machine = this.fleet.defaultMachine
      return machine ? { kind: 'new', machine, forPage: this.composeKind === 'page' } : null
    }
    const meta = this.screen === 'list' && this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    if (meta) {
      const machine = this.fleet.machine(meta.machineId)
      const thread = machine?.thread(meta.threadId)
      return machine && thread ? { kind: 'page', machine, thread } : null
    }
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine) return null
    if (this.screen !== 'answer') return { kind: 'reply', machine, thread }
    const a = this.answer
    return a?.request.kind === 'question' ? { kind: 'answer', machine, requestId: a.request.requestId, questionId: a.request.questions[a.q].id } : null
  }

  private async stopAndSend() {
    this.latched = false
    const recording = await this.recorder.release()
    if (!recording) return this.refresh()
    const problem = audioProblem(recording.pcm)
    if (problem) return this.showNotice(AUDIO_PROBLEM_TEXT[problem])
    const target = this.voiceTarget()
    if (!target) return this.showNotice('Not sent: its thread or machine is gone.', 6000)

    this.sending = 'transcribing'
    await this.refresh()
    let text: string
    try {
      text = await target.machine.transcribe(recording.pcm)
    } catch (error) {
      this.sending = null
      return this.showNotice(error, 8000)
    }
    this.sending = null
    if (!text) return this.showNotice(AUDIO_PROBLEM_TEXT.silent)

    if (target.kind === 'answer') {
      const a = this.answer
      if (this.screen !== 'answer' || a?.request.requestId !== target.requestId) return this.showNotice('That question has closed. Nothing was sent.')
      if (!this.live.requests.some(r => r.requestId === target.requestId)) return this.closeAnswer('Answered somewhere else.')
      a.spoken[target.questionId] = text
      delete a.chosen[target.questionId]
      return this.nextQuestion()
    }
    const delay = this.fleet.state.settings.sendDelay
    if (delay > 0) {
      const send = startSendHold(() => void this.refresh(), delay)
      this.hold = { send, heard: text }
      void this.refresh()
      const result = await send.done
      this.hold = null
      if (result === 'cancelled') return this.showNotice('Cancelled. Nothing was sent.', 3000)
    }

    this.sending = 'sending'
    await this.refresh()
    try {
      if (target.kind === 'new') await this.sendNewThread(target.machine, text, target.forPage)
      else await target.machine.sendText(target.thread, target.kind === 'page' ? `${text}\n\n${PAGE_CHANGE}` : text)
      this.sending = null
      if (target.kind === 'page') await this.showNotice('Sent. The page will update.', 3000)
      if (target.kind === 'reply' && this.current && keyOf(this.current) === keyOf(target.thread)) {
        this.article = null
        this.followTail = true
        this.revealChars = 0
        if (this.screen === 'rich') this.screen = 'thread'
        this.ensureTypewriter()
        if (this.screen === 'thread') await this.showNotice('Sent — following live reply', 2500)
      }
    } catch (error) {
      this.sending = null
      await this.showNotice(error, 8000)
    }
  }

  private renderHeard() {
    if (!this.hold) return
    const lines = wrapWidth(this.hold.heard, CONTENT_W - 28).slice(0, 7)
    return this.draw('heard', [
      { slot: 'head', x: MARGIN_X, y: rowY(0), w: CONTENT_W, h: rowsH(1), text: `Sending in ${this.hold.send.left}`, brightness: BRIGHT },
      {
        slot: 'body', x: MARGIN_X, y: 38, w: CONTENT_W, h: 212, text: lines.join('\n'), brightness: MID,
        borderWidth: 1, borderColor: 10, borderRadius: 8, paddingLength: 14,
      },
      { slot: 'status', x: MARGIN_X, y: 258, w: CONTENT_W, h: 26, text: 'swipe: send now · menu: cancel', brightness: DIM },
    ], { menu: this.voiceMenu() })
  }

  private async sendNewThread(machine: Machine, text: string, forPage: boolean) {
    const settings = this.fleet.state.settings
    const stamp = new Date().toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const title = forPage ? `Glasses page ${stamp}` : `Glasses ${stamp}`
    const threadId = await machine.launch({ settings, title, text: forPage ? `${pagePrompt(this.composeUpdates)}\n\n${text}` : text })
    if (forPage) {
      const id = threadPageId(machine.id, threadId)
      const page: ThreadPage = { id, machineId: machine.id, threadId, title: 'New page', updates: this.composeUpdates }
      await this.fleet.updateSettings({
        threadPages: [...settings.threadPages, page],
        pages: [...settings.pages, id],
      })
      this.composeKind = 'thread'
      this.screen = 'list'
      return this.switchPage(id)
    }
    const project = settings.projectId === SCRATCH ? '' : machine.projects().find(p => p.id === settings.projectId)?.title ?? ''
    // New threads always open pinned to the live streaming bottom so you watch the reply type out!
    await this.open(machine.thread(threadId) ?? {
      machineId: machine.id, machineLabel: machine.record.label, id: threadId, title, project,
      status: 'starting', needsInput: false, updatedAt: new Date().toISOString(), runStartedAt: new Date().toISOString(),
    }, { follow: true })
  }

  private async pauseRecording() {
    if (await this.recorder.pause()) await this.refresh()
  }

  private async cancelRecording(reason?: string) {
    this.latched = false
    await this.recorder.cancel()
    if (reason) await this.showNotice(reason, 2500)
    else await this.refresh()
  }

  // --- input -------------------------------------------------------------------------------

  private onNativeList(): boolean {
    return this.shownList !== null && (this.layout.startsWith('list:') || this.layout.startsWith('answer:'))
  }

  private onEvent(event: EvenHubEvent) {
    const { OsEventTypeList: T } = this.sdk
    if (event.audioEvent) {
      const chunk = new Uint8Array(event.audioEvent.audioPcm)
      this.recorder.push(chunk)
      if (this.recorder.recording) {
        this.levels = [...this.levels.slice(1 - LEVEL_SLOTS), levelGlyph(peak(chunk))]
        this.scheduleRender()
      }
      return
    }
    const typeOf = (envelope?: { eventType?: EventType }) => (envelope ? envelope.eventType ?? T.CLICK_EVENT : null)
    const sys = typeOf(event.sysEvent)
    const text = typeOf(event.textEvent)
    const list = typeOf(event.listEvent)
    const any = (type: EventType) => sys === type || text === type || list === type

    if (any(T.SYSTEM_EXIT_EVENT) || any(T.ABNORMAL_EXIT_EVENT)) {
      this.hold?.send.cancel()
      void this.cancelRecording()
      return
    }
    if (event.menuItemClickEvent) {
      const item = event.menuItemClickEvent.itemID ?? -1
      if (item === MENU_CANCEL_SEND) {
        if (this.hold) this.hold.send.cancel()
        else void this.showNotice('Nothing to cancel.', 2000)
      } else if (item >= MENU_PAGE && item < MENU_PAGE + this.pages.length) {
        this.switchPage(this.pages[item - MENU_PAGE])
      } else if (item >= MENU_QUICK && item < MENU_QUICK + 5) {
        const reply = this.fleet.state.settings.quickReplies[item - MENU_QUICK]
        if (reply) void this.sendQuick(reply)
      } else if (item === MENU_TASK_PAUSE) {
        void this.toggleChosenTask()
      } else if (item === MENU_PAGE_REFRESH) {
        void this.refreshThreadPage()
      } else if (item === MENU_OPEN_ALERT) {
        this.followAlert()
      } else if (item === MENU_ALLOW || item === MENU_DENY) {
        void this.decideDashboard(item === MENU_ALLOW ? 'allow' : 'deny')
      } else if (item === MENU_RICH_VIEW) {
        this.openRich(0)
      } else if (item === MENU_SPLIT_VIEW) {
        this.splitView = !this.splitView
        this.article = null
        this.rewrite('body')
        void this.renderThread()
      } else if (item === MENU_FOLLOW_TAIL) {
        this.followTail = true
        this.revealChars = Math.max(0, this.latestReplyText().length - 64)
        this.ensureTypewriter()
        void this.renderThread()
      } else if (item === MENU_STOP_TURN) {
        void this.stopCurrentTurn()
      } else if (item === MENU_IMPLEMENT_PLAN) {
        void this.implementCurrentPlan()
      } else if (item === MENU_TOGGLE_PLAN) {
        void this.toggleCurrentPlanMode()
      } else if (item === MENU_SETTLE) {
        void this.settleCurrentThread()
      } else if (item === MENU_SEND_ANSWER) {
        if (this.screen === 'answer') void this.chooseAnswer({ key: DONE_KEY, label: 'Send answer' })
      } else if (item === MENU_REFRESH) {
        if (this.screen === 'answer') void this.closeAnswer()
        else if (this.screen === 'rich') this.closeRich()
        else for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.refreshInsights(true)
      } else if (item === MENU_NEW_THREAD) {
        void this.openCompose('thread')
      } else if (item === MENU_NEW_PAGE) {
        void this.openCompose('page')
      } else if (item === MENU_RECORD) {
        void this.startHandsFree()
      } else if (item === MENU_SEND_NOW) {
        void this.stopAndSend()
      } else if (item === MENU_DISCARD) {
        void this.cancelRecording('Recording discarded.')
      }
      return
    }
    if (this.hold) {
      if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) this.hold.send.sendNow()
      else if (any(T.FOREGROUND_EXIT_EVENT)) this.hold.send.pause()
      else if (any(T.FOREGROUND_ENTER_EVENT)) this.hold.send.resume()
      return
    }
    if (any(T.FOREGROUND_EXIT_EVENT)) {
      void this.pauseRecording()
      return
    }
    if (any(T.FOREGROUND_ENTER_EVENT)) { void this.fleet.machine(this.current?.machineId ?? this.fleet.defaultMachine?.id)?.poll(); return }

    if (any(T.DOUBLE_CLICK_EVENT)) {
      if (this.recorder.recording || (this.recorder.busy && !this.recorder.paused)) void this.pauseRecording()
      else if (this.recorder.paused) return
      else if (this.screen === 'answer') void this.closeAnswer()
      else if (this.screen === 'rich') this.closeRich()
      else if (this.screen === 'thread') void this.closeThread()
      else if (this.screen === 'compose') { this.screen = 'list'; this.shownList = null; void this.renderList() }
      else if (this.armed) { this.armed = null; void this.renderList() }
      else if (this.page === 'usage' && this.usageDriver) { this.resetPage(); void this.renderList() }
      else if (this.listWindow > 0) { this.listWindow = 0; this.shownList = null; void this.renderList() }
      else if (this.page !== this.fleet.state.settings.startPage) this.switchPage(this.fleet.state.settings.startPage)
      else void this.bridge.shutDownPageContainer(1)
      return
    }
    if (sys === T.LONG_PRESS_EVENT) {
      if (this.latched && !this.recorder.paused) return
      this.latched = false
      if (this.screen === 'list' && this.page && isThreadPage(this.page)) void this.startRecording()
      else if (this.screen === 'list') {
        if (this.page === 'pinned' || this.page === 'chats') {
          this.listWindow = 0; this.shownList = null; this.layout = ''; void this.renderList()
        }
      } else void this.startRecording()
      return
    }
    if (sys === T.LONG_PRESS_RELEASE_EVENT) {
      if (this.latched) return
      if (this.recorder.recording || (this.recorder.busy && !this.recorder.paused)) void this.stopAndSend()
      return
    }

    if (this.recorder.paused || (this.latched && this.recorder.busy)) {
      if (any(T.CLICK_EVENT)) void this.stopAndSend()
      return
    }

    if (any(T.CLICK_EVENT)) {
      if (this.screen === 'status' && this.fleet.state.phase === 'unpaired') { void this.fleet.startDemo(); return }
      if (this.onNativeList()) {
        const item = this.tappedItem(event)
        if (!item) return
        if (this.screen === 'answer') { if (!this.sending) void this.chooseAnswer(item); return }
        if (this.page === 'tasks') void this.tapTasks(item)
        else if (this.page === 'dashboard') void this.tapDashboard(item)
        else if (this.page === 'usage') {
          if (this.usageDriver) void this.tapAccount(item)
          else this.tapUsageItem(item)
        } else this.tapThreads(item)
        return
      }
      if (this.screen === 'list' && this.page && isThreadPage(this.page) && this.pageChunks.chunks.length) {
        this.pageChunks.at = 0
        this.rewrite('body')
        void this.renderList()
      } else if (this.screen === 'rich') {
        this.stepRich(1)
      } else if (this.screen === 'thread') {
        if (this.live.requests[0]) void this.openAnswer(this.live.requests[0])
        else if (this.followTail) {
          this.followTail = false
          this.stopTypewriter()
          this.article = null
          void this.renderThread()
        } else if (this.article && (this.article.at > 0 || this.liveSignature() !== this.article.seen)) {
          this.refreshArticleToLatest()
        } else if (this.richCards.length) {
          this.openRich(0)
        }
      }
      return
    }

    // Native smooth-scrolling containers only fire these at the top/bottom edge (chunk pagination).
    if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) {
      const up = text === T.SCROLL_TOP_EVENT
      if (this.screen === 'rich') this.stepRich(up ? -1 : 1)
      else if (this.screen === 'list' && this.page && isThreadPage(this.page)) this.turnChunk(!up)
      else if (this.screen === 'thread') this.turnArticle(!up)
    }
  }
}
