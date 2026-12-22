// One resource: actions, deployments, logs, variables, backups and settings.
import { html, useEffect, useRef, useState } from './vendor/preact-htm.js'
import { imagesIn, withImage } from './compose.js'
import {
  ago, Ask, Bones, Check, Choice, copy, Empty, Field, go, hostOf, Icon, IconButton, isActive, Note,
  openUrl, outcomeOf, placeOf, refresh, request, shortName, sizeOf, State, state, statusOf, WindowButton, Tabs,
  toast, useBusy, useLoad
} from './lib.js'

/** @typedef {import('./lib.js').Resource} Resource */

const ASK = {
  pull: ['Pull and restart', 'It downloads the newest image for each tag, then restarts. It may be unavailable for a moment.', 'warn'],
  restart: ['Restart', 'It may be unavailable for a moment.', 'warn'],
  stop: ['Stop', 'It goes offline until you start it again.', 'bad']
}
const BACKED_UP = ['postgresql', 'mysql', 'mariadb', 'mongodb']

const Actions = (/** @type {{ resource: Resource }} */ { resource }) => {
  const [busy, run] = useBusy()
  const [asking, setAsking] = useState(/** @type {'pull' | 'restart' | 'stop' | null} */ (null))
  const { uuid, kind } = resource
  const act = (/** @type {import('../src/protocol').Action} */ action) =>
    run(action, async () => {
      const { message } = await request('resource.act', { uuid, kind, action })
      setAsking(null)
      toast(message)
      await refresh()
    })
  if (asking) {
    const [verb, text, tone] = ASK[asking]
    return html`<${Ask}
      title="${verb} ${shortName(resource.name)}?" text=${text} yes="${verb} now" tone=${tone}
      busy=${busy !== null} onYes=${() => act(asking)} onNo=${() => setAsking(null)}
    />`
  }
  const stopped = resource.status.startsWith('exited')
  const button = (action, icon, label, style = '') => html`
    <button class="btn ${style}" disabled=${busy !== null} onClick=${() => (action in ASK ? setAsking(action) : act(action))}>
      <${Icon} name=${icon} />${busy === action ? 'Sending…' : label}
    </button>
  `
  return html`
    <div class="actions">
      ${kind === 'application' && button('deploy', 'rocket', 'Deploy', 'primary')}
      ${kind !== 'application' && stopped && button('start', 'play', 'Start', 'primary')}
      ${!stopped && button('restart', 'restart', 'Restart')}
      ${kind === 'application' && html`
        <button class="btn" title="Deploy without the build cache" disabled=${busy !== null} onClick=${() => act('rebuild')}>
          ${busy === 'rebuild' ? 'Sending…' : 'Rebuild'}
        </button>
      `}
      ${kind === 'service' && !stopped && button('pull', 'refresh', 'Pull latest')}
      ${!stopped && button('stop', 'stop', 'Stop', 'danger')}
    </div>
  `
}

/** Reads a log again every few seconds while `follow` is on. */
const LogView = ({ title, load, follow: initial, onBack = null }) => {
  const [follow, setFollow] = useState(initial)
  const [round, setRound] = useState(0)
  const { data, error } = useLoad(load, [round])
  const box = useRef(/** @type {HTMLElement | null} */ (null))
  const pinned = useRef(true)
  useEffect(() => {
    if (!follow) return
    const timer = setInterval(() => setRound((value) => value + 1), 4000)
    return () => clearInterval(timer)
  }, [follow])
  useEffect(() => {
    // Stay at the newest line unless the person scrolled up to read.
    if (box.current && pinned.current) box.current.scrollTop = box.current.scrollHeight
  }, [data])
  return html`
    <div class="logs">
      <div class="strip">
        ${onBack && html`<${IconButton} icon="back" label="Back to deployments" onPress=${onBack} />`}
        <span class="grow cut small soft">${title}</span>
        <button class="toggle" aria-pressed=${String(follow)} onClick=${() => setFollow(!follow)}>
          <i class="dot ${follow ? 'live' : 'off'}"></i>${follow ? 'Following' : 'Follow'}
        </button>
        <${IconButton} icon="refresh" label="Refresh log" onPress=${() => setRound((value) => value + 1)} />
        <${IconButton} icon="copy" label="Copy log" disabled=${!data?.logs} onPress=${() => copy(data.logs)} />
      </div>
      ${error && html`<div class="pad"><${Note} title="Could not load the log" text=${error} /></div>`}
      ${!error && data === null && html`<div class="pad"><${Bones} /></div>`}
      ${data?.logs === '' && html`<${Empty} icon="file" title="No output yet" text="New lines show up here as they are written." />`}
      ${data?.logs && html`
        <pre tabindex="0" ref=${box} onScroll=${({ target }) => {
          pinned.current = target.scrollHeight - target.scrollTop - target.clientHeight < 24
        }}>${data.logs}</pre>
      `}
    </div>
  `
}

const ServiceLogs = ({ uuid }) => {
  const { data, error } = useLoad(() => request('service.parts', { uuid }), [])
  const [picked, setPicked] = useState('')
  if (error) return html`<div class="pad"><${Note} title="Could not load the containers" text=${error} /></div>`
  if (!data) return html`<div class="pad"><${Bones} /></div>`
  if (!data.length) return html`<${Empty} icon="file" title="No containers" text="Start the service to see its logs." />`
  const part = picked || data[0]
  return html`
    <div class="logs">
      ${data.length > 1 && html`<div style="padding: 12px 14px 0">
        <${Choice} label="Container" value=${part} options=${data.map((name) => [name, name])} onInput=${setPicked} />
      </div>`}
      <div class="grow" style="min-height: 0">
        <${LogView} key=${part} title=${part} follow=${true}
          load=${() => request('resource.logs', { uuid, kind: 'service', part })} />
      </div>
    </div>
  `
}

const Deployments = ({ uuid }) => {
  const [open, setOpen] = useState(/** @type {import('./lib.js').Deployment | null} */ (null))
  const [busy, run] = useBusy()
  const { data, error } = useLoad(() => request('deployments.list', { uuid }), [state.stamp])
  const titleOf = (deployment) => deployment.message ?? deployment.commit?.slice(0, 7) ?? 'Deployment'
  if (open) {
    return html`<${LogView}
      key=${open.uuid} title=${titleOf(open)} follow=${isActive(open.status)}
      load=${() => request('deployment.logs', { uuid: open.uuid })} onBack=${() => setOpen(null)}
    />`
  }
  if (error) return html`<div class="pad"><${Note} title="Could not load deployments" text=${error} /></div>`
  if (!data) return html`<div class="pad"><${Bones} /></div>`
  if (!data.length) return html`<${Empty} icon="rocket" title="Never deployed" text="Press Deploy to build and start this application." />`
  const cancel = (id) =>
    run(id, async () => {
      toast((await request('deployment.cancel', { uuid: id })).message)
      await refresh()
    })
  return html`
    <ul style="padding: 6px 0">
      ${data.map((item) => html`
        <li class="item" key=${item.uuid}>
          <button class="hit" style="grid-template-columns: minmax(0, 1fr) auto" onClick=${() => setOpen(item)}>
            <span class="cut">
              <span class="name">${titleOf(item)}</span>
              <span class="sub" style="display:block">
                ${[ago(item.createdAt), item.message && item.commit?.slice(0, 7)].filter(Boolean).join(', ')}
              </span>
            </span>
            <${State} ...${outcomeOf(item.status)} />
          </button>
          ${isActive(item.status) && html`
            <${IconButton} icon="close" label="Cancel deployment" tone="danger" disabled=${busy !== null} onPress=${() => cancel(item.uuid)} />
          `}
        </li>
      `)}
    </ul>
  `
}

const VariableRow = ({ target, item, reload }) => {
  const [value, setValue] = useState(/** @type {string | null} */ (null))
  const [draft, setDraft] = useState(/** @type {string | null} */ (null))
  const [asking, setAsking] = useState(false)
  const [busy, run] = useBusy()
  const read = async () => (await request('variable.reveal', { ...target, id: item.uuid })).value
  const save = () =>
    run('save', async () => {
      await request('variable.save', { ...target, id: item.uuid, key: item.key, value: draft ?? '' })
      setDraft(null)
      setValue(null)
      toast(`${item.key} saved. It applies on the next deploy or restart.`)
      reload()
    })
  const remove = () =>
    run('delete', async () => {
      await request('variable.delete', { ...target, id: item.uuid })
      toast(`${item.key} deleted.`)
      reload()
    })
  if (asking) {
    return html`<li class="open"><${Ask}
      title="Delete ${item.key}?" text="The next deploy or restart runs without it." yes="Delete"
      busy=${busy !== null} onYes=${remove} onNo=${() => setAsking(false)}
    /></li>`
  }
  if (draft !== null) {
    return html`
      <li class="open">
        <${Field} label=${item.key} multiline value=${draft} onInput=${setDraft} />
        <div class="actions">
          <button class="btn primary" disabled=${busy !== null} onClick=${save}>${busy ? 'Saving…' : 'Save'}</button>
          <button class="btn quiet" onClick=${() => setDraft(null)}>Cancel</button>
        </div>
      </li>
    `
  }
  return html`
    <li>
      <div class="grow">
        <div class="key cut" title=${item.key}>${item.key}</div>
        <div class="value">${value === null ? (item.locked ? 'Locked in Coolify' : '••••••••') : value || '(empty)'}</div>
      </div>
      <div class="row" style="gap: 0">
        ${!item.locked && html`
          <${IconButton} icon="eye" label=${value === null ? `Show ${item.key}` : `Hide ${item.key}`} disabled=${busy !== null}
            onPress=${() => (value === null ? run('show', async () => setValue(await read())) : setValue(null))} />
          <${IconButton} icon="copy" label="Copy ${item.key}" disabled=${busy !== null}
            onPress=${() => run('copy', async () => copy(await read()))} />
        `}
        <${IconButton} icon="edit" label="Edit ${item.key}" disabled=${busy !== null}
          onPress=${() => run('edit', async () => setDraft(item.locked ? '' : await read()))} />
        <${IconButton} icon="trash" label="Delete ${item.key}" tone="danger" onPress=${() => setAsking(true)} />
      </div>
    </li>
  `
}

const Variables = ({ target }) => {
  const { data, error, reload } = useLoad(() => request('variables.list', target), [])
  const [adding, setAdding] = useState(false)
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [busy, run] = useBusy()
  const add = () =>
    run('add', async () => {
      await request('variable.save', { ...target, id: null, key, value })
      toast(`${key.trim()} added. It applies on the next deploy or restart.`)
      setKey('')
      setValue('')
      setAdding(false)
      reload()
    })
  return html`
    <div class="pad">
      ${adding
        ? html`
            <div class="stack" style="padding-bottom: 14px">
              <${Field} label="Name" placeholder="DATABASE_URL" value=${key} onInput=${setKey} />
              <${Field} label="Value" multiline value=${value} onInput=${setValue} />
              <div class="actions">
                <button class="btn primary" disabled=${busy !== null || !key.trim()} onClick=${add}>
                  ${busy ? 'Adding…' : 'Add variable'}
                </button>
                <button class="btn quiet" onClick=${() => setAdding(false)}>Cancel</button>
              </div>
            </div>
          `
        : html`
            <div class="row" style="padding-bottom: 6px">
              <span class="grow soft small">${data ? `${data.length} variable${data.length === 1 ? '' : 's'}` : ''}</span>
              <button class="btn" onClick=${() => setAdding(true)}><${Icon} name="plus" />Add variable</button>
            </div>
          `}
      ${error && html`<${Note} title="Could not load variables" text=${error} />`}
      ${!error && !data && html`<${Bones} />`}
      <ul class="lines">
        ${data?.map((item) => html`<${VariableRow} key=${item.uuid} target=${target} item=${item} reload=${reload} />`)}
      </ul>
    </div>
  `
}

const Backups = ({ uuid }) => {
  const { data, error, reload } = useLoad(() => request('backups.list', { uuid }), [state.stamp])
  const [frequency, setFrequency] = useState('daily')
  const [busy, run] = useBusy()
  const change = (name, message, work) =>
    run(name, async () => {
      await work()
      toast(message)
      reload()
    })
  if (error) return html`<div class="pad"><${Note} title="Could not load backups" text=${error} /></div>`
  if (!data) return html`<div class="pad"><${Bones} /></div>`
  return html`
    <div class="pad">
      ${data.map((backup) => html`
        <section class="section" key=${backup.uuid}>
          <div class="row">
            <div class="grow">
              <h2 class="title">${backup.frequency[0]?.toUpperCase()}${backup.frequency.slice(1)}</h2>
              <p class="small soft">${backup.enabled ? 'On' : 'Paused'}, saved ${backup.s3 ? 'to S3' : 'on the server'}</p>
            </div>
            <button class="btn" disabled=${busy !== null} onClick=${() =>
              change('toggle', backup.enabled ? 'Schedule paused.' : 'Schedule turned on.', () =>
                request('backup.toggle', { uuid, backup: backup.uuid, enabled: !backup.enabled }))}>
              ${backup.enabled ? 'Pause' : 'Turn on'}
            </button>
            <button class="btn" disabled=${busy !== null} onClick=${() =>
              change('run', 'Backup started.', () => request('backup.run', { uuid, backup: backup.uuid }))}>
              Back up now
            </button>
          </div>
          <ul class="lines">
            ${backup.runs.map((item) => html`
              <li key=${item.uuid}>
                <${State} ...${outcomeOf(item.status)} />
                <span class="grow soft small">${ago(item.createdAt)}</span>
                <span class="small num soft">${item.size ? sizeOf(item.size) : ''}</span>
              </li>
            `)}
          </ul>
          ${!backup.runs.length && html`<p class="small soft">No backups taken yet.</p>`}
        </section>
      `)}
      <section class="section">
        <h2>${data.length ? 'Add a schedule' : 'Back up this database'}</h2>
        <${Field} label="Schedule" value=${frequency} onInput=${setFrequency} hint="hourly, daily, weekly, monthly or a cron expression" />
        <div><button class="btn ${data.length ? '' : 'primary'}" disabled=${busy !== null || !frequency.trim()} onClick=${() =>
          change('add', 'Schedule added.', () => request('backup.create', { uuid, frequency }))}>Add schedule</button></div>
      </section>
    </div>
  `
}

const PACKS = ['nixpacks', 'railpack', 'static', 'dockerfile', 'dockercompose'].map((name) => [name, name])
const SETTINGS = {
  name: ['Name'],
  description: ['Description'],
  domains: ['Domains', 'https://app.example.com', 'Separate several with commas.'],
  image: ['Image'],
  docker_registry_image_name: ['Image'],
  docker_registry_image_tag: ['Tag'],
  git_repository: ['Repository'],
  git_branch: ['Branch'],
  build_pack: ['Build pack'],
  base_directory: ['Base directory', '/'],
  ports_exposes: ['Port', '3000'],
  install_command: ['Install command'],
  build_command: ['Build command'],
  start_command: ['Start command']
}
const GENERAL = ['name', 'description', 'domains', 'image', 'ports_exposes']
const IMAGE = ['docker_registry_image_name', 'docker_registry_image_tag']

const Compose = ({ uuid }) => {
  const { data, error, reload } = useLoad(() => request('compose.get', { uuid }), [])
  const [draft, setDraft] = useState(/** @type {string | null} */ (null))
  const [busy, run] = useBusy()
  if (error) return html`<div class="pad"><${Note} title="Could not load the compose file" text=${error} /></div>`
  if (!data) return html`<div class="pad"><${Bones} rows=${8} /></div>`
  const text = draft ?? data.compose
  const images = imagesIn(text)
  const discard = () => {
    setDraft(null)
    reload()
  }
  const save = (/** @type {boolean} */ restart) =>
    run(restart ? 'restart' : 'save', async () => {
      await request('compose.save', { uuid, base: data.compose, compose: text })
      discard()
      if (restart) await request('resource.act', { uuid, kind: 'service', action: 'pull' })
      toast(restart ? 'Saved. Pulling images and restarting.' : 'Saved. It applies on the next restart.')
      await refresh()
    })
  return html`
    <div class="pad">
      ${images.length > 0 && html`
        <section class="section">
          <h2>Images</h2>
          ${images.map(({ line, service, image }) => html`
            <${Field} key=${line} label=${service} value=${image}
              onInput=${(value) => value.trim() && setDraft(withImage(text, line, value.trim()))} />
          `)}
        </section>
      `}
      <section class="section code">
        <h2>Compose file</h2>
        <${Field} label="YAML" multiline value=${text} onInput=${setDraft} />
      </section>
      ${text !== data.compose && html`
        <div class="savebar">
          <button class="btn quiet" disabled=${busy !== null} onClick=${discard}>Discard</button>
          <button class="btn" disabled=${busy !== null} onClick=${() => save(false)}>${busy === 'save' ? 'Saving…' : 'Save'}</button>
          <button class="btn primary" disabled=${busy !== null} onClick=${() => save(true)}>${busy === 'restart' ? 'Saving…' : 'Save and restart'}</button>
        </div>
      `}
    </div>
  `
}

const Settings = (/** @type {{ resource: Resource, leave: () => void }} */ { resource, leave }) => {
  const { uuid, kind } = resource
  const { data, error, reload } = useLoad(() => request('resource.details', { uuid, kind }), [])
  const [draft, setDraft] = useState(/** @type {Record<string, string>} */ ({}))
  const [busy, run] = useBusy()
  const [deleting, setDeleting] = useState(false)
  const [typed, setTyped] = useState('')
  const [wipe, setWipe] = useState(false)
  if (error) return html`<div class="pad"><${Note} title="Could not load settings" text=${error} /></div>`
  if (!data) return html`<div class="pad"><${Bones} rows=${8} /></div>`
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== data[key]))
  const dirty = Object.keys(changes).length > 0
  const isImage = data.build_pack === 'dockerimage'
  const field = (key) => {
    const [label, placeholder = '', hint = ''] = SETTINGS[key]
    const value = draft[key] ?? data[key]
    const onInput = (next) => setDraft((all) => ({ ...all, [key]: next }))
    return key === 'build_pack'
      ? html`<${Choice} key=${key} label=${label} value=${value} options=${PACKS} onInput=${onInput} />`
      : html`<${Field} key=${key} ...${{ label, placeholder, hint, value, onInput }} />`
  }
  const save = () =>
    run('save', async () => {
      await request('resource.update', { uuid, kind, changes })
      setDraft({})
      reload()
      toast(kind === 'application' ? 'Saved. Deploy to apply the changes.' : 'Saved.')
      await refresh()
    })
  const remove = () =>
    run('delete', async () => {
      const { message } = await request('resource.delete', { uuid, kind, data: wipe })
      leave()
      toast(message)
      await refresh(true)
    })
  const build = Object.keys(SETTINGS).filter(
    (key) => key in data && !GENERAL.includes(key) && IMAGE.includes(key) === isImage
  )
  return html`
    <div class="pad">
      <section class="section">
        <h2>General</h2>
        ${GENERAL.filter((key) => key in data).map(field)}
      </section>
      ${kind === 'application' && html`
        <section class="section">
          <h2>${isImage ? 'Image' : 'Source and build'}</h2>
          <div class="pair">${build.map(field)}</div>
        </section>
      `}
      <section class="section">
        <h2>Delete</h2>
        ${deleting
          ? html`
              <${Ask} title="Delete ${shortName(resource.name)}?" text="Its containers are removed for good."
                yes=${wipe ? 'Delete with its data' : 'Delete'} busy=${busy !== null} ready=${typed.trim() === shortName(resource.name)}
                onYes=${remove} onNo=${() => setDeleting(false)}>
                <${Check} label="Also delete its volumes and backups" checked=${wipe} onInput=${setWipe} />
                <${Field} label="Type ${shortName(resource.name)} to confirm" value=${typed} onInput=${setTyped} />
              <//>
            `
          : html`<div><button class="btn danger" onClick=${() => setDeleting(true)}><${Icon} name="trash" />Delete ${kind}</button></div>`}
      </section>
      ${dirty && html`
        <div class="savebar">
          <span class="grow small soft">Unsaved changes</span>
          <button class="btn quiet" disabled=${busy !== null} onClick=${() => setDraft({})}>Discard</button>
          <button class="btn primary" disabled=${busy !== null} onClick=${save}>${busy === 'save' ? 'Saving…' : 'Save'}</button>
        </div>
      `}
    </div>
  `
}

export const ResourceView = (/** @type {{ resource: Resource, view: { from?: string, tab?: string } }} */ { resource, view }) => {
  const leave = () => go(view.from ? { name: 'project', uuid: view.from } : { name: 'home' })
  const { uuid, kind } = resource
  const tabs = [
    ...(kind === 'application' ? [['deployments', 'Deployments']] : []),
    ['logs', 'Logs'],
    ...(kind === 'service' ? [['compose', 'Compose']] : []),
    ['variables', 'Variables'],
    ...(BACKED_UP.includes(resource.engine ?? '') && kind === 'database' ? [['backups', 'Backups']] : []),
    ['settings', 'Settings']
  ]
  const [tab, setTab] = useState(view.tab ?? tabs[0][0])
  const place = placeOf(resource)
  const facts = [place?.project.name, place?.environment, resource.engine, resource.branch].filter(Boolean)
  return html`
    <div class="crumb">
      <button class="btn quiet" onClick=${leave}><${Icon} name="back" /><span class="cut">Back</span></button>
      <span class="grow"></span>
      ${resource.urls[0] && html`<${IconButton} icon="open" label="Open ${hostOf(resource.urls[0])}" onPress=${() => openUrl(resource.urls[0])} />`}
      <${WindowButton} />
    </div>
    <header class="head">
      <div class="stack" style="gap: 4px">
        <div class="row" style="align-items: baseline">
          <h1 class="grow" title=${resource.name}>${shortName(resource.name)}</h1>
          <${State} ...${statusOf(resource.status)} />
        </div>
        <p class="small soft">${facts.join(' · ')}</p>
        ${resource.urls.map((url) => html`
          <div class="cut small" key=${url}><button class="link" onClick=${() => openUrl(url)}>${hostOf(url)}</button></div>
        `)}
      </div>
      <${Actions} resource=${resource} />
    </header>
    <${Tabs} label="Resource" tabs=${tabs} value=${tab} onInput=${setTab} />
    <div class="body" role="tabpanel">
      ${tab === 'deployments' && html`<${Deployments} uuid=${uuid} />`}
      ${tab === 'logs' && kind === 'service' && html`<${ServiceLogs} uuid=${uuid} />`}
      ${tab === 'logs' && kind !== 'service' && html`<${LogView} title="Last 300 lines" follow=${true} load=${() => request('resource.logs', { uuid, kind })} />`}
      ${tab === 'compose' && html`<${Compose} uuid=${uuid} />`}
      ${tab === 'variables' && html`<${Variables} target=${{ uuid, kind }} />`}
      ${tab === 'backups' && html`<${Backups} uuid=${uuid} />`}
      ${tab === 'settings' && html`<${Settings} resource=${resource} leave=${leave} />`}
    </div>
  `
}
