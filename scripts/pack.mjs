#!/usr/bin/env node
// Packs dist/ into an .ehpk. The committed app.json only whitelists generic Tailscale origins
// (https://*.ts.net, wss://*.ts.net) for Even Hub Marketplace review. With --personal / --custom,
// custom origins from .env.personal.local (or .env.local) — VITE_T3_SERVER and VITE_T3_CANDIDATES —
// plus optional EVENHUB_PACKAGE_ID and EVENHUB_APP_NAME overrides are applied without touching app.json.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const custom = args.includes('--personal') || args.includes('--custom')
const outIdx = args.indexOf('--out')
const outFile = (outIdx !== -1 && args[outIdx + 1]) ? args[outIdx + 1] : 't3-g2.ehpk'

function readEnvFile(path) {
  const vars = {}
  if (!existsSync(path)) return vars
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
    vars[key] = val
  }
  return vars
}

const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
const network = manifest.permissions.find(p => p.name === 'network')

if (custom) {
  const envFile = existsSync('.env.personal.local') ? '.env.personal.local' : '.env.local'
  const vars = { ...readEnvFile(envFile), ...process.env }
  if (vars.EVENHUB_PACKAGE_ID) manifest.package_id = vars.EVENHUB_PACKAGE_ID
  if (vars.EVENHUB_APP_NAME) manifest.name = vars.EVENHUB_APP_NAME

  const origins = [
    ...(vars.VITE_T3_SERVER ? [vars.VITE_T3_SERVER] : []),
    ...(vars.VITE_T3_CANDIDATES ? vars.VITE_T3_CANDIDATES.split(',') : []),
  ]
    .map(o => o.trim().replace(/\/+$/, ''))
    .filter(o => /^https?:\/\//i.test(o))

  // Requests use http(s); live updates use the matching ws(s) origin.
  const all = origins.flatMap(o => [o, o.replace(/^http/i, 'ws')])
  network.whitelist = [...new Set([...network.whitelist, ...all])]
}

mkdirSync('build', { recursive: true })
writeFileSync('build/app.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(`package: ${manifest.package_id} v${manifest.version} (${custom ? 'custom' : 'public'}) -> ${outFile}`)
console.log(`whitelist (${custom ? 'custom' : 'public'}):`, network.whitelist.join(' '))
// What the store review checks: nothing in the bundle may name a URL outside the whitelist.
execFileSync('node', ['scripts/check-urls.mjs', 'build/app.json', 'dist'], { stdio: 'inherit' })
execFileSync('npx', ['evenhub', 'pack', 'build/app.json', 'dist', '-o', outFile], { stdio: 'inherit' })
