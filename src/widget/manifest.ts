/**
 * The Even app Dashboard widget: what its manifest declares. The adapter on your Mac (server/) answers
 * its data and notification requests. The manifest names your server, so it is generated at build time
 * from VITE_T3_SERVER (see vite.config.ts) and never committed. Pure, so Node can load it too.
 */

/** Where the plugin keeps the widget's key, and where the widget's config reads it from. */
export const WIDGET_KEY = 't3WidgetKey'

/** A widget key: 32 random bytes, base64url without padding. */
export const KEY_PATTERN = '^[A-Za-z0-9_-]{43}$'

/** Every text the widget shows. Container names in public/widget/layout.json, and fields of the adapter's reply. */
export const FIELDS = ['headline', 'needs', 'running', 'asOf', 'wideHeadline', 'wideNeeds', 'wideRunning'] as const
export type Field = typeof FIELDS[number]

/** Shown before the first reply. The Even app allows 32 UTF-8 bytes per container here. */
export const DEFAULT_TEXT: Record<Field, string> = {
  headline: 'T3 Code', needs: ' ', running: ' ', asOf: ' ', wideHeadline: 'T3 Code', wideNeeds: ' ', wideRunning: ' ',
}

/** Seconds between data requests and between notification polls (the Even app's minimum). */
const INTERVAL = 60

export function widgetManifest(server: string) {
  const origin = server.replace(/\/+$/, '')
  const endpoint = `${origin}/g2/widget`
  return {
    layout: 'layout.json',
    config: { key: { type: 'string', source: { localStorage: WIDGET_KEY }, required: true, pattern: KEY_PATTERN } },
    // `interval.seconds` and `data.request.url` repeat `data.interval` and `data.endpoint` for older Even app builds.
    interval: { seconds: INTERVAL },
    data: {
      interval: INTERVAL,
      endpoint,
      request: { method: 'GET', url: endpoint, query: { key: { from: 'config.key' } } },
      responseMap: Object.fromEntries(FIELDS.map(f => [f, `$.${f}`])),
    },
    notify: { interval: INTERVAL, endpoint: `${origin}/g2/notify` },
    defaultData: { config: {}, response: DEFAULT_TEXT },
    bindings: Object.fromEntries(FIELDS.map(f => [f, { from: `data.${f}` }])),
  }
}
