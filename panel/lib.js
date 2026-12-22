// Shared state, requests to the worker, formatting and small components.
import { html, useEffect, useRef, useState } from './vendor/preact-htm.js'

/** @typedef {import('../src/protocol').Resource} Resource */
/** @typedef {import('../src/protocol').Deployment} Deployment */
/** @typedef {import('../src/protocol').Project} Project */
/** @typedef {import('../src/protocol').Overview} Overview */
/**
 * @typedef {{ name: 'home' }
 *   | { name: 'resource', uuid: string, from?: string, tab?: string }
 *   | { name: 'project', uuid: string }
 *   | { name: 'create', project?: string, environment?: string }} View
 */

export const request = orca.plugin.request

/**
 * @type {{
 *   connection: { url: string } | null | undefined, overview: Overview | null,
 *   problem: string | null, refreshing: boolean, stamp: number, view: View, tab: string,
 *   query: string, health: string, kind: string, folded: Set<string>,
 *   surface: 'panel' | 'editor' | null, wide: boolean,
 *   toast: { tone: string, text: string } | null
 * }}
 */
export const state = {
  connection: undefined,
  overview: null,
  problem: null,
  refreshing: false,
  stamp: 0,
  view: { name: 'home' },
  tab: 'resources',
  query: '',
  health: 'all',
  kind: 'all',
  folded: new Set(),
  surface: null,
  wide: false,
  toast: null
}

let redraw = () => {}
export const onChange = (/** @type {() => void} */ fn) => (redraw = fn)
export function patch(/** @type {Partial<typeof state>} */ next) {
  Object.assign(state, next)
  redraw()
}

let toastTimer = 0
export function toast(/** @type {string} */ text, tone = 'ok') {
  clearTimeout(toastTimer)
  patch({ toast: { text, tone } })
  // Errors stay until dismissed.
  if (tone !== 'bad') toastTimer = window.setTimeout(() => patch({ toast: null }), 4000)
}
export const messageOf = (error) => (error instanceof Error ? error.message : String(error))
export const fail = (error) => toast(messageOf(error), 'bad')
export const go = (/** @type {View} */ view) => patch({ view, toast: null })

let running = null
/** One refresh at a time; `fresh` waits for the current one, whose answer may predate a change. */
export async function refresh(fresh = false) {
  if (running) {
    await running
    if (!fresh) return
  }
  running ??= load(fresh).finally(() => (running = null))
  return running
}
async function load(/** @type {boolean} */ fresh) {
  const from = state.connection
  if (!from) return
  patch({ refreshing: true })
  try {
    const overview = await request('overview.get', { fresh })
    if (state.connection === from) patch({ overview, problem: null, stamp: Date.now() })
  } catch (error) {
    if (state.connection === from) patch({ problem: messageOf(error) })
  } finally {
    patch({ refreshing: false })
  }
}

/** Runs one change at a time and reports a failure. */
export function useBusy() {
  const [busy, setBusy] = useState(/** @type {string | null} */ (null))
  const locked = useRef(false)
  const run = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ work) => {
    if (locked.current) return
    locked.current = true
    setBusy(name)
    try {
      await work()
    } catch (error) {
      fail(error)
    } finally {
      locked.current = false
      setBusy(null)
    }
  }
  return /** @type {const} */ ([busy, run])
}

/**
 * Loads data for a view, again whenever `deps` change; late answers are dropped.
 * @template T @param {() => Promise<T>} load @param {readonly unknown[]} deps
 */
export function useLoad(load, deps) {
  const [data, setData] = useState(/** @type {T | null} */ (null))
  const [error, setError] = useState(/** @type {string | null} */ (null))
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    load().then(
      (value) => live && (setData(value), setError(null)),
      (reason) => live && setError(messageOf(reason))
    )
    return () => {
      live = false
    }
  }, [...deps, round])
  return { data, error, reload: () => setRound((value) => value + 1) }
}

// --- Formatting ----------------------------------------------------------------------------------

/** Coolify adds a random id to names it makes up; it only gets in the way here. */
export function shortName(/** @type {string} */ name) {
  const short = name.replace(/-[a-z0-9]{20,}$/, '')
  return short === 'service' && short !== name ? 'Unnamed service' : short || name
}

export function statusOf(/** @type {string} */ status) {
  if (status.startsWith('running')) {
    return status.includes('unhealthy')
      ? { label: 'Unhealthy', tone: 'warn', group: 'problem' }
      : { label: 'Running', tone: 'ok', group: 'running' }
  }
  if (status.startsWith('exited')) return { label: 'Stopped', tone: 'off', group: 'stopped' }
  const word = status.split(/[: (]/)[0] || 'unknown'
  const label = word[0].toUpperCase() + word.slice(1)
  return { label, tone: word === 'degraded' || word === 'dead' ? 'bad' : 'warn', group: 'problem' }
}

const DEPLOYMENT = {
  queued: ['Queued', 'off'],
  in_progress: ['Deploying', 'live'],
  finished: ['Finished', 'ok'],
  success: ['Finished', 'ok'],
  running: ['Running', 'live'],
  failed: ['Failed', 'bad'],
  'cancelled-by-user': ['Cancelled', 'off']
}
export const outcomeOf = (/** @type {string} */ status) => {
  const [label, tone] = DEPLOYMENT[status] ?? [status, 'off']
  return { label, tone }
}
export const isActive = (/** @type {string} */ status) =>
  status === 'queued' || status === 'in_progress'

export function ago(/** @type {number | null} */ time) {
  if (time === null) return ''
  const minutes = Math.floor((Date.now() - time) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`
  if (minutes < 43_200) return `${Math.floor(minutes / 1440)} d ago`
  return new Date(time).toLocaleDateString(orca.locale, { dateStyle: 'medium' })
}
export const sizeOf = (/** @type {number} */ bytes) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`
export const hostOf = (/** @type {string} */ url) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** @returns {{ project: Project, environment: string } | null} */
export function placeOf(/** @type {Resource} */ resource) {
  for (const project of state.overview?.projects ?? []) {
    const found = project.environments.find((env) => env.id === resource.environmentId)
    if (found) return { project, environment: found.name }
  }
  return null
}

export async function openUrl(/** @type {string} */ url) {
  try {
    if (!orca.shell) throw new Error('Links open only in the Orca desktop app.')
    await orca.shell.openExternal(url)
  } catch (error) {
    fail(error)
  }
}

export async function copy(/** @type {string} */ text) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // The frame may not have clipboard access; a selection copy still works after a click.
    const area = document.createElement('textarea')
    area.value = text
    document.body.append(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    if (!copied) return toast('Could not copy.', 'bad')
  }
  toast('Copied.')
}

// --- Components ----------------------------------------------------------------------------------

const PATHS = {
  application: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9',
  service: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5',
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  git: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6M18 9a9 9 0 0 1-9 9',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M20 20l-4-4',
  refresh: 'M20 11a8 8 0 0 0-14-4.5L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14 4.5l2-2M20 20v-4.5h-4.5',
  plus: 'M12 5v14M5 12h14',
  down: 'M6 9l6 6 6-6',
  back: 'M15 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  open: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  rocket: 'M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 12a15 15 0 0 1 11-9 15 15 0 0 1-9 11zM9 12H5l2.5-4H11M12 15v4l4-2.5V13',
  restart: 'M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5',
  play: 'M7 5l11 7-11 7z',
  stop: 'M6 6h12v12H6z',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  logout: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9'
}
export const Icon = ({ name }) =>
  html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d=${PATHS[name]} /></svg>`

export const IconButton = ({ icon, label, onPress, disabled = false, tone = '' }) => html`
  <button class="ibtn ${tone}" title=${label} aria-label=${label} disabled=${disabled} onClick=${onPress}>
    <${Icon} name=${icon} />
  </button>
`
/** Opens what the sidebar shows in its own Orca window. */
export const WindowButton = () => state.surface === 'panel' && html`
  <${IconButton} icon="expand" label="Open in a new window" onPress=${async () => {
    const { view } = state
    try {
      await request('window.open', { view: 'uuid' in view ? { name: view.name, uuid: view.uuid } : { name: 'home' } })
    } catch (error) {
      fail(error)
    }
  }} />
`
export const State = ({ label, tone }) =>
  html`<span class="state ${tone}"><i class="dot ${tone}"></i>${label}</span>`

export const Note = ({ title, text, tone = 'bad', action = null }) => html`
  <div class="note ${tone}" role=${tone === 'bad' ? 'alert' : 'status'}>
    <div><b>${title}</b>${text && html`<p>${text}</p>`}</div>
    ${action}
  </div>
`
export const Bones = ({ rows = 5 }) => html`
  <div class="stack" role="status" aria-label="Loading">
    ${Array.from({ length: rows }, (_, index) => html`<span class="bone" style="width:${[82, 64, 74, 52][index % 4]}%"></span>`)}
  </div>
`
export const Empty = ({ icon, title, text, children }) => html`
  <div class="empty">
    <${Icon} name=${icon} />
    <h2 class="title">${title}</h2>
    <p>${text}</p>
    ${children}
  </div>
`

const onEnter = (submit) => (event) => {
  if (event.key === 'Enter' && !event.isComposing) submit?.()
}
export const Field = ({ label, hint = '', value, onInput, type = 'text', placeholder = '', onSubmit = null, multiline = false }) => html`
  <label class="field">
    <span class="label">${label}</span>
    ${multiline
      ? html`<textarea value=${value} placeholder=${placeholder} spellcheck="false" onInput=${(event) => onInput(event.target.value)}></textarea>`
      : html`<input
          type=${type}
          value=${value}
          placeholder=${placeholder}
          spellcheck="false"
          autocomplete="off"
          onInput=${(event) => onInput(event.target.value)}
          onKeyDown=${onEnter(onSubmit)}
        />`}
    ${hint && html`<span class="hint">${hint}</span>`}
  </label>
`
/** `options` are `[value, label]` pairs. */
export const Choice = ({ label, value, options, onInput, hint = '' }) => html`
  <label class="field">
    <span class="label">${label}</span>
    <span class="select">
      <select onChange=${(event) => onInput(event.target.value)}>
        ${options.map(([key, text]) => html`<option key=${key} value=${key} selected=${key === value}>${text}</option>`)}
      </select>
      <${Icon} name="down" />
    </span>
    ${hint && html`<span class="hint">${hint}</span>`}
  </label>
`
export const Check = ({ label, checked, onInput }) => html`
  <label class="check">
    <input type="checkbox" checked=${checked} onChange=${(event) => onInput(event.target.checked)} />
    <span>${label}</span>
  </label>
`
export const Tabs = ({ label, tabs, value, onInput }) => html`
  <div class="nav" role="tablist" aria-label=${label}>
    ${tabs.map(([key, text]) => html`
      <button key=${key} role="tab" aria-selected=${String(key === value)} onClick=${() => onInput(key)}>${text}</button>
    `)}
  </div>
`
/** A question in place of the controls that raised it. */
export const Ask = ({ title, text, yes, onYes, onNo, busy, tone = 'bad', children = null, ready = true }) => html`
  <div class="ask ${tone}" role="group" aria-label=${title}>
    <div><b>${title}</b><p>${text}</p></div>
    ${children}
    <div class="actions">
      <button class="btn danger" disabled=${busy || !ready} onClick=${onYes}>${busy ? 'Working…' : yes}</button>
      <button class="btn quiet" disabled=${busy} onClick=${onNo}>Cancel</button>
    </div>
  </div>
`
