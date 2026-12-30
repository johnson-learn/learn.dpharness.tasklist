// Regression: an unusable data directory must degrade the plugin gracefully.
// Activation must not throw, reads must expose loadError, and mutations must be
// rejected without pretending that state was saved.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-unusable-dir-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

const badDir = path.join(root, 'data-is-a-file')
fs.writeFileSync(badDir, 'keep-me', 'utf8')
process.env.DSH_TASK_WINDOW_DATA_DIR = badDir

const handlers = new Map()
let tool
const ctx = {
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
  on(name, handler) { const list = handlers.get(name) || []; list.push(handler); handlers.set(name, list); return () => {} },
  tools: { register(def) { tool = def; return () => {} } },
  webServer: { register: () => () => {} },
  systemPrompt: { section: () => () => {} },
  get() { return undefined },
}

const mod = await import(pathToFileURL(PLUGIN).href + '?unusable-dir=' + Date.now())
assert.doesNotThrow(() => mod.apply(ctx, {}), 'activation must survive an unusable dataDir')
const sid = 'session-unusable-dir'
const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } }

const listed = await tool.execute({ action: 'list' }, exec)
assert.equal(listed.ok, false)
assert.deepEqual(listed.tasks, [])
assert.match(listed.loadError, /EEXIST|already exists|Cannot acquire task state lock/i)
assert.match(listed.message, /Task state is unavailable/i)

const created = await tool.execute({ action: 'create', requestId: 'must-not-save', title: 'must fail' }, exec)
assert.equal(created.ok, false)
assert.equal(created.createdTaskId, undefined)
assert.deepEqual(created.tasks, [])
assert.match(created.message, /unavailable|refusing to overwrite/i)
assert.equal(fs.readFileSync(badDir, 'utf8'), 'keep-me')

console.log('PASS | unusable dataDir: activation degrades, reads expose loadError, writes fail closed')
