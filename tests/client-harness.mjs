// JSDOM harness for the task-window-popup client regression tests.
// Uses the repository's devDependencies by default; TWP_DEPS / TWP_JSDOM can
// point an isolated test runner at another installed React/JSDOM copy.
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const { JSDOM } = process.env.TWP_JSDOM
  ? await import(process.env.TWP_JSDOM)
  : await import('jsdom')
const depsRequire = process.env.TWP_DEPS
  ? createRequire(path.join(process.env.TWP_DEPS, 'noop.cjs'))
  : createRequire(import.meta.url)
const React = depsRequire('react')
const SNAPSHOT = process.env.TWP_CLIENT
  ? pathToFileURL(path.resolve(process.env.TWP_CLIENT)).href
  : new URL('../client.js', import.meta.url).href

export const response = (obj, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => JSON.parse(JSON.stringify(obj)),
  text: async () => JSON.stringify(obj),
})

export const task = (sessionId, id, title, extra = {}) => ({
  id,
  sessionId,
  kind: 'manual',
  title,
  notes: '',
  priority: 'medium',
  status: 'pending',
  reviewRequired: false,
  runCount: 1,
  callsSinceCheck: 1,
  confirmation: null,
  createdAt: 1000,
  updatedAt: 1000,
  subtasks: [],
  currentSubtaskId: null,
  ...extra,
})

export async function createHarness(fetchImpl) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div><div id="overlay"></div></body></html>', {
    url: 'http://127.0.0.1:63726/',
    pretendToBeVisual: true,
  })
  const { window } = dom
  for (const key of ['window', 'document', 'HTMLElement', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'InputEvent']) {
    globalThis[key] = key === 'window' ? window : key === 'document' ? window.document : window[key]
  }
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true })
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
  window.confirm = () => true
  globalThis.confirm = window.confirm
  globalThis.fetch = fetchImpl
  let pluginModule = null
  window.__ModuleLoader__ = {
    load({ id, factory }) {
      if (id !== packageJson.name) {
        throw new Error(`Client bundle id ${JSON.stringify(id)} does not match package name ${JSON.stringify(packageJson.name)}`)
      }
      pluginModule = factory((name) => {
        if (name === 'react') return React
        if (name === 'react-dom') return depsRequire('react-dom')
        return depsRequire(name)
      })
    },
  }
  await import(SNAPSHOT + '?rev=' + Math.random().toString(36).slice(2))
  if (pluginModule.name !== packageJson.name) {
    throw new Error(`Client plugin name ${JSON.stringify(pluginModule.name)} does not match package name ${JSON.stringify(packageJson.name)}`)
  }
  const slots = new Map()
  const dictionaries = new Map()
  pluginModule.apply({
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') return d
    },
    on() { return () => {} },
    slots: {
      inject(name, fn) {
        const d = fn()
        return typeof d === 'function' ? d : undefined
      },
      register(spec, component) {
        slots.set(spec.name + ':' + spec.id, { spec, component })
        return () => {}
      },
    },
    locale: {
      register(ns, dict) {
        dictionaries.set(ns, dict)
        return () => {}
      },
      bind(ns) {
        const dict = dictionaries.get(ns || 'task-window-popup') || {}
        return (key, params) => {
          const template = dict.zh?.[key] ?? dict.en?.[key] ?? key
          if (params == null) return template
          return template.replace(/\{(\w+)\}/g, (m, n) => (params[n] === undefined ? m : String(params[n])))
        }
      },
    },
    get() { return undefined },
    config: {},
  }, {})
  const Dock = slots.get('conversation.input.dock:task-window-popup-inline')
  const Overlay = slots.get('shell.overlay:task-window-popup-confirm')
  const ReactDOMClient = depsRequire('react-dom/client')
  const root = ReactDOMClient.createRoot(window.document.getElementById('root'))
  const overlayRoot = ReactDOMClient.createRoot(window.document.getElementById('overlay'))
  const act = React.act
  const settle = async (ms = 40) => {
    await act(async () => { await new Promise((r) => setTimeout(r, ms)) })
  }
  const renderDock = async (sessionId, extra = {}) => {
    await act(async () => {
      root.render(React.createElement(Dock.component, { sessionId, session: { id: sessionId, ...extra } }))
      await new Promise((r) => setTimeout(r, 50))
    })
  }
  // The confirmation dialog is mounted in its own overlay slot in production.
  // Expose it separately so UI regressions exercise the real modal component
  // without depending on the host's shell layout.
  const renderOverlay = async () => {
    await act(async () => {
      overlayRoot.render(React.createElement(Overlay.component, {}))
      await new Promise((r) => setTimeout(r, 50))
    })
  }
  const click = async (el, ms = 35) => {
    if (!el) throw new Error('click target missing')
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, ms))
    })
  }
  const unmount = async () => {
    await act(async () => {
      root.unmount()
      overlayRoot.unmount()
    })
  }
  return {
    window,
    document: window.document,
    act,
    settle,
    renderDock,
    renderOverlay,
    click,
    unmount,
  }
}
