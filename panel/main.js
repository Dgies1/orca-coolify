// The panel's frame: connecting, the resource list and moving between views.
import { html, render, useEffect, useState } from './vendor/preact-htm.js'
import {
  ago, Bones, Empty, fail, Field, go, hostOf, Icon, IconButton, isActive, Note, onChange, openUrl,
  outcomeOf, patch, placeOf, refresh, request, shortName, State, state, statusOf, WindowButton, Tabs, toast, useBusy
} from './lib.js'
import { Row } from './row.js'
import { CreateView, Projects, ProjectView, Servers } from './manage.js'
import { ResourceView } from './resource.js'

/** @typedef {import('./lib.js').Resource} Resource */

const IDLE_MS = 30_000
const DEPLOYING_MS = 5_000

const Connect = () => {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, run] = useBusy()
  const ready = url.trim() !== '' && token.trim() !== ''
  const connect = () =>
    ready && run('connect', async () => {
      const connection = await request('connection.save', { url, token })
      patch({ connection, overview: null, problem: null, view: { name: 'home' }, toast: null })
      await refresh(true)
    })
  return html`
    <div class="body pad stack" style="gap: 16px; padding-top: 24px; align-content: start">
      <div>
        <h1 class="title" style="font-size: 17px">Connect to Coolify</h1>
        <p class="soft">Deploy and manage your apps without leaving Orca.</p>
      </div>
      <${Field} label="Instance address" placeholder="https://coolify.example.com" value=${url} onInput=${setUrl} onSubmit=${connect}
        hint=${/^\s*http:/i.test(url) ? 'Over http:// the token is sent unencrypted.' : ''} />
      <${Field} label="API token" type="password" value=${token} onInput=${setToken} onSubmit=${connect}
        hint="In Coolify: Keys & Tokens, API tokens. Allow read, write and deploy, plus read:sensitive for logs and variables." />
      <div><button class="btn primary" disabled=${busy !== null || !ready} onClick=${connect}>${busy ? 'Connecting…' : 'Connect'}</button></div>
    </div>
  `
}

const HEALTH = [
  ['running', 'Running', 'ok'],
  ['problem', 'Problems', 'warn'],
  ['stopped', 'Stopped', 'off']
]
const KINDS = [
  ['application', 'Apps'],
  ['service', 'Services'],
  ['database', 'Databases']
]

const Deploying = () => {
  const [busy, run] = useBusy()
  const active = state.overview?.active ?? []
  if (!active.length) return null
  const open = (item) => {
    const resource = state.overview?.resources.find((other) => other.name === item.application)
    if (resource) go({ name: 'resource', uuid: resource.uuid })
  }
  return html`
    <section class="deploys" aria-label="Deploying now">
      <div class="bar"></div>
      <ul>
        ${active.map((item) => html`
          <li class="row" key=${item.uuid}>
            <button class="grow cut" onClick=${() => open(item)}>
              <span style="font-weight: 500">${shortName(item.application ?? 'Application')}</span>
              <span class="small soft cut" style="display:block">${[item.message, ago(item.createdAt)].filter(Boolean).join(' · ')}</span>
            </button>
            <${State} ...${outcomeOf(item.status)} />
            ${isActive(item.status) && html`
              <${IconButton} icon="close" label="Cancel deployment" tone="danger" disabled=${busy !== null}
                onPress=${() => run(item.uuid, async () => {
                  toast((await request('deployment.cancel', { uuid: item.uuid })).message)
                  await refresh()
                })} />
            `}
          </li>
        `)}
      </ul>
    </section>
  `
}

const Resources = () => {
  const data = state.overview
  if (!data) return state.problem ? null : html`<div class="pad"><${Bones} rows=${9} /></div>`
  if (!data.resources.length) {
    return html`<${Empty} icon="box" title="Nothing deployed yet" text="Add an app from a repository, a Docker image, a database or a one-click service.">
      <button class="btn primary" onClick=${() => go({ name: 'create' })}><${Icon} name="plus" />New resource</button><//>`
  }
  const count = (group) => data.resources.filter((item) => statusOf(item.status).group === group).length
  const words = state.query.toLowerCase().split(/\s+/)
  /** @type {Map<string, Resource[]>} */
  const groups = new Map()
  for (const resource of data.resources) {
    if (state.health !== 'all' && statusOf(resource.status).group !== state.health) continue
    if (state.kind !== 'all' && resource.kind !== state.kind) continue
    const place = placeOf(resource)
    const text = [resource.name, resource.engine, place?.project.name, place?.environment, ...resource.urls].join(' ').toLowerCase()
    if (!words.every((word) => text.includes(word))) continue
    // Only name the environment when it tells projects' groups apart.
    const plain = !place || place.project.environments.length < 2
    const title = place ? (plain ? place.project.name : `${place.project.name} / ${place.environment}`) : 'Other'
    groups.set(title, [...(groups.get(title) ?? []), resource])
  }
  const pick = (key, value) => patch({ [key]: state[key] === value ? 'all' : value })
  const fold = (title) => {
    const folded = new Set(state.folded)
    if (!folded.delete(title)) folded.add(title)
    patch({ folded })
  }
  return html`
    <div class="tools">
      <div class="search">
        <${Icon} name="search" />
        <input type="search" aria-label="Search resources" placeholder="Search resources" value=${state.query}
          onInput=${(event) => patch({ query: event.target.value })} />
      </div>
      <div class="health" aria-hidden="true">
        ${HEALTH.map(([key, , tone]) => count(key) > 0 && html`<i key=${key} class=${tone} style="flex: ${count(key)} 0 0"></i>`)}
      </div>
      <div class="filters" role="group" aria-label="Filter by status">
        ${HEALTH.map(([key, label, tone]) => (count(key) > 0 || state.health === key) && html`
          <button key=${key} aria-pressed=${String(state.health === key)} onClick=${() => pick('health', key)}>
            <i class="dot ${tone}"></i>${label} <span class="num">${count(key)}</span>
          </button>
        `)}
      </div>
      <div class="filters" role="group" aria-label="Filter by type">
        ${KINDS.map(([key, label]) => html`
          <button key=${key} aria-pressed=${String(state.kind === key)} onClick=${() => pick('kind', key)}>${label}</button>
        `)}
      </div>
    </div>
    <${Deploying} />
    ${!groups.size && html`<${Empty} icon="search" title="Nothing matches" text="Try another word or clear the filters.">
      <button class="btn" onClick=${() => patch({ query: '', health: 'all', kind: 'all' })}>Clear filters</button><//>`}
    ${[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([title, resources]) => html`
      <section class="group" key=${title}>
        <h2><button aria-expanded=${String(!state.folded.has(title))} onClick=${() => fold(title)}>
          <${Icon} name="down" /><span class="cut">${title}</span><span class="soft num">${resources.length}</span>
        </button></h2>
        ${!state.folded.has(title) && html`<ul>${resources.map((resource) => html`<${Row} key=${resource.uuid} resource=${resource} />`)}</ul>`}
      </section>
    `)}
  `
}

const Home = () => {
  const url = state.connection?.url ?? ''
  const [asking, setAsking] = useState(false)
  const disconnect = async () => {
    try {
      await request('connection.clear')
      patch({ connection: null, overview: null, problem: null })
    } catch (error) {
      fail(error)
    }
  }
  return html`
    <header class="top">
      <button class="grow cut host" title="Open Coolify in your browser" onClick=${() => openUrl(url)}>${hostOf(url)}</button>
      <${IconButton} icon="plus" label="New resource" disabled=${!state.overview} onPress=${() => go({ name: 'create' })} />
      <${IconButton} icon="refresh" label="Refresh" tone=${state.refreshing ? 'spin' : ''} onPress=${() => refresh(true)} />
      <${IconButton} icon="logout" label="Disconnect" onPress=${() => setAsking(true)} />
      <${WindowButton} />
    </header>
    ${asking && html`<div style="padding: 0 14px 12px"><div class="ask off">
      <div><b>Disconnect from Coolify?</b><p>Orca forgets the token. Nothing changes in Coolify.</p></div>
      <div class="actions"><button class="btn" onClick=${disconnect}>Disconnect</button>
        <button class="btn quiet" onClick=${() => setAsking(false)}>Cancel</button></div>
    </div></div>`}
    <${Tabs} label="Sections" value=${state.tab} onInput=${(tab) => patch({ tab })}
      tabs=${[['resources', 'Resources'], ['projects', 'Projects'], ['servers', 'Servers']]} />
    <div class="body" role="tabpanel">
      ${state.problem && html`<div class="pad"><${Note} title="Could not refresh" text=${state.problem}
        action=${html`<div><button class="btn" onClick=${() => refresh(true)}>Try again</button></div>`} /></div>`}
      ${state.tab === 'resources' && html`<${Resources} />`}
      ${state.tab === 'projects' && html`<${Projects} />`}
      ${state.tab === 'servers' && html`<${Servers} />`}
    </div>
  `
}

/** Beside the list when there is room, in its place when there is not. */
function layout() {
  const content = screen()
  if (!state.wide || !state.connection) return html`<main class="shell">${content}</main>`
  const home = content.home
  return html`
    <div class="split">
      <nav class="shell" aria-label="Coolify"><${Home} /></nav>
      <main class="shell">${home
        ? html`<${Empty} icon="service" title="Nothing selected" text="Choose a resource or a project from the list." />`
        : content}</main>
    </div>
  `
}

function screen() {
  const { view, overview, connection } = state
  if (connection === undefined) return html`<div class="pad"><${Bones} /></div>`
  if (connection === null) return html`<${Connect} />`
  if (view.name === 'create') return html`<${CreateView} view=${view} />`
  if (view.name === 'resource') {
    const resource = overview?.resources.find((item) => item.uuid === view.uuid)
    if (resource) return html`<${ResourceView} key=${view.uuid} resource=${resource} view=${view} />`
  }
  if (view.name === 'project') {
    const project = overview?.projects.find((item) => item.uuid === view.uuid)
    if (project) return html`<${ProjectView} key=${view.uuid} project=${project} />`
  }
  // Home, or something that was deleted in Coolify.
  return Object.assign(html`<${Home} />`, { home: true })
}

const App = () => {
  const [, tick] = useState(0)
  useEffect(() => {
    onChange(() => tick((value) => value + 1))
    const room = matchMedia('(min-width: 820px)')
    const fit = () => patch({ wide: room.matches })
    room.addEventListener('change', fit)
    fit()
    request('surface.get').then(({ surface, view }) => patch({ surface, view: view ?? state.view }), () => {})
    const shown = orca.plugin.on('window.show', ({ view }) => state.surface === 'editor' && go(view))
    let timer = 0
    const loop = async () => {
      await refresh()
      timer = window.setTimeout(loop, state.overview?.active.length ? DEPLOYING_MS : IDLE_MS)
    }
    request('connection.get').then(
      (connection) => {
        patch({ connection })
        void loop()
      },
      (error) => {
        patch({ connection: null })
        fail(error)
        void loop()
      }
    )
    return () => {
      clearTimeout(timer)
      room.removeEventListener('change', fit)
      shown.dispose()
    }
  }, [])
  return html`
    ${layout()}
    <div aria-live="polite">
      ${state.toast && html`<div class="toast"><i class="dot ${state.toast.tone}"></i><p>${state.toast.text}</p>
        <${IconButton} icon="close" label="Dismiss" onPress=${() => patch({ toast: null })} /></div>`}
    </div>
  `
}

render(html`<${App} />`, /** @type {Element} */ (document.getElementById('app')))
