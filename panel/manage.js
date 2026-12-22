// Projects, servers and the form that creates resources.
import { html, useState } from './vendor/preact-htm.js'
import {
  Ask, Bones, Check, Choice, Empty, Field, go, Icon, IconButton, Note, refresh, request, State,
  state, WindowButton, toast, useBusy, useLoad
} from './lib.js'
import { Row } from './row.js'

/** @typedef {import('./lib.js').Project} Project */
/** @typedef {import('../src/protocol').CreateType} CreateType */

const countIn = (/** @type {number} */ environment) =>
  state.overview?.resources.filter((resource) => resource.environmentId === environment).length ?? 0
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

const ProjectForm = (/** @type {{ project?: Project, onDone: (uuid: string | null) => void }} */ { project, onDone }) => {
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [busy, run] = useBusy()
  const save = () =>
    run('save', async () => {
      const { uuid } = await request('project.save', { uuid: project?.uuid ?? null, name, description })
      await refresh(true)
      toast(project ? 'Project saved.' : `${name.trim()} created.`)
      onDone(uuid)
    })
  return html`
    <div class="stack">
      <${Field} label="Name" value=${name} onInput=${setName} onSubmit=${save} />
      <${Field} label="Description" hint="Optional" value=${description} onInput=${setDescription} onSubmit=${save} />
      <div class="actions">
        <button class="btn primary" disabled=${busy !== null || !name.trim()} onClick=${save}>
          ${busy ? 'Saving…' : project ? 'Save' : 'Create project'}
        </button>
        <button class="btn quiet" onClick=${() => onDone(null)}>Cancel</button>
      </div>
    </div>
  `
}

export const Projects = () => {
  const [adding, setAdding] = useState(false)
  const projects = state.overview?.projects
  if (!projects) return html`<div class="pad"><${Bones} /></div>`
  if (adding) {
    return html`<div class="pad stack"><h2 class="title">New project</h2>
      <${ProjectForm} onDone=${(uuid) => (uuid ? go({ name: 'project', uuid }) : setAdding(false))} /></div>`
  }
  const add = html`<button class="btn" onClick=${() => setAdding(true)}><${Icon} name="plus" />New project</button>`
  if (!projects.length) {
    return html`<${Empty} icon="folder" title="No projects yet" text="A project groups the apps, databases and services that belong together.">${add}<//>`
  }
  return html`
    <div class="row pad" style="padding-bottom: 6px"><span class="grow soft small">${plural(projects.length, 'project')}</span>${add}</div>
    <ul style="padding-bottom: 12px">
      ${projects.map((project) => html`
        <li class="item" key=${project.uuid}>
          <button class="hit" style="grid-template-columns: 16px minmax(0, 1fr) auto" onClick=${() => go({ name: 'project', uuid: project.uuid })}>
            <${Icon} name="folder" />
            <span class="cut"><span class="name">${project.name}</span>
              ${project.description && html`<span class="sub cut" style="display:block">${project.description}</span>`}</span>
            <span class="sub num">${plural(project.environments.reduce((sum, env) => sum + countIn(env.id), 0), 'resource')}</span>
          </button>
        </li>
      `)}
    </ul>
  `
}

export const ProjectView = (/** @type {{ project: Project }} */ { project }) => {
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState(/** @type {string | null} */ (null))
  const [name, setName] = useState('')
  const [busy, run] = useBusy()
  const total = project.environments.reduce((sum, env) => sum + countIn(env.id), 0)
  const change = (key, message, work) =>
    run(key, async () => {
      await work()
      setAsking(null)
      setName('')
      await refresh(true)
      toast(message)
    })
  const addEnvironment = () =>
    change('add', `${name.trim()} added.`, () => request('environment.create', { project: project.uuid, name }))
  return html`
    <div class="crumb">
      <button class="btn quiet" onClick=${() => go({ name: 'home' })}><${Icon} name="back" />Back</button>
      <span class="grow"></span>
      <${IconButton} icon="edit" label="Edit project" onPress=${() => setEditing(true)} />
      <${WindowButton} />
    </div>
    <header class="head">
      ${editing
        ? html`<${ProjectForm} project=${project} onDone=${() => setEditing(false)} />`
        : html`<div><h1>${project.name}</h1><p class="soft">${project.description || plural(total, 'resource')}</p></div>`}
    </header>
    <div class="body pad" style="padding-top: 0">
      <section class="section">
        <h2>Environments</h2>
        ${project.environments.map((env) => {
          const resources = state.overview?.resources.filter((item) => item.environmentId === env.id) ?? []
          return html`
            <div class="env" key=${env.id}>
              ${asking === env.name
                ? html`<${Ask} title="Delete ${env.name}?" text="It has no resources." yes="Delete" busy=${busy !== null}
                    onNo=${() => setAsking(null)}
                    onYes=${() => change('delete', `${env.name} deleted.`, () => request('environment.delete', { project: project.uuid, name: env.name }))} />`
                : html`<div class="row">
                    <h3 class="grow cut"><span style="font-weight: 500">${env.name}</span> <span class="soft num">${resources.length}</span></h3>
                    ${!resources.length && html`<${IconButton} icon="trash" label="Delete ${env.name}" tone="danger" onPress=${() => setAsking(env.name)} />`}
                    <button class="btn" onClick=${() => go({ name: 'create', project: project.uuid, environment: env.name })}><${Icon} name="plus" />Add resource</button>
                  </div>`}
              ${resources.length
                ? html`<ul class="inset">${resources.map((resource) => html`<${Row} key=${resource.uuid} resource=${resource} from=${project.uuid} />`)}</ul>`
                : html`<p class="small soft">Nothing here yet.</p>`}
            </div>
          `
        })}
        <div class="row" style="align-items: end">
          <div class="grow"><${Field} label="New environment" placeholder="Name" value=${name} onInput=${setName} onSubmit=${addEnvironment} /></div>
          <button class="btn" style="height: 32px" disabled=${busy !== null || !name.trim()} onClick=${addEnvironment}>Add</button>
        </div>
      </section>
      <section class="section">
        <h2>Delete project</h2>
        ${total > 0
          ? html`<p class="soft">Delete its ${plural(total, 'resource')} first.</p>`
          : asking === '\0project'
            ? html`<${Ask} title="Delete ${project.name}?" text="Its environments are deleted too." yes="Delete project" busy=${busy !== null}
                onNo=${() => setAsking(null)}
                onYes=${() => run('project', async () => {
                  await request('project.delete', { uuid: project.uuid })
                  go({ name: 'home' })
                  toast(`${project.name} deleted.`)
                  await refresh(true)
                })} />`
            : html`<div><button class="btn danger" onClick=${() => setAsking('\0project')}><${Icon} name="trash" />Delete project</button></div>`}
      </section>
    </div>
  `
}

export const Servers = () => {
  const { data, error } = useLoad(() => request('servers.list'), [state.stamp])
  const [busy, run] = useBusy()
  if (error) return html`<div class="pad"><${Note} title="Could not load servers" text=${error} /></div>`
  if (!data) return html`<div class="pad"><${Bones} /></div>`
  if (!data.length) return html`<${Empty} icon="server" title="No servers" text="Add a server in Coolify to deploy to it." />`
  const health = (server) =>
    server.reachable === false ? { label: 'Unreachable', tone: 'bad' }
    : server.usable === false ? { label: 'Not ready', tone: 'warn' }
    : server.reachable === null ? { label: 'Unknown', tone: 'off' }
    : { label: 'Ready', tone: 'ok' }
  return html`
    <ul class="lines" style="padding: 4px 14px">
      ${data.map((server) => html`
        <li key=${server.uuid}>
          <div class="grow">
            <div class="cut" style="font-weight: 500">${server.name}</div>
            <div class="cut small soft">${[server.ip, server.description].filter(Boolean).join(' · ')}</div>
          </div>
          <${State} ...${health(server)} />
          <button class="btn" disabled=${busy !== null} title="Check the connection and Docker" onClick=${() =>
            run(server.uuid, async () => toast((await request('server.validate', { uuid: server.uuid })).message))}>
            ${busy === server.uuid ? 'Checking…' : 'Validate'}
          </button>
        </li>
      `)}
    </ul>
  `
}

/** @type {Record<CreateType, [string, string, string]>} */
const TYPES = {
  public: ['git', 'Public repository', 'Build from any public Git URL'],
  github: ['lock', 'Private repository', 'Build through a GitHub App'],
  image: ['box', 'Docker image', 'Run a prebuilt image'],
  database: ['database', 'Database', 'Postgres, MySQL, Redis and more'],
  service: ['service', 'One-click service', "From Coolify's catalog"],
  compose: ['file', 'Docker Compose', 'Paste a compose file']
}
const ENGINES = [
  ['postgresql', 'PostgreSQL'], ['mysql', 'MySQL'], ['mariadb', 'MariaDB'], ['mongodb', 'MongoDB'],
  ['redis', 'Redis'], ['keydb', 'KeyDB'], ['dragonfly', 'Dragonfly'], ['clickhouse', 'ClickHouse']
]
const PACKS = [
  ['nixpacks', 'Nixpacks (detects the language)'], ['railpack', 'Railpack'], ['static', 'Static site'],
  ['dockerfile', 'Dockerfile'], ['dockercompose', 'Docker Compose']
]

const CreateForm = ({ view, type, onBack }) => {
  const projects = state.overview?.projects ?? []
  const servers = useLoad(() => request('servers.list'), [])
  const apps = useLoad(async () => (type === 'github' ? request('github.list') : []), [])
  const [project, setProject] = useState(view.project ?? projects[0]?.uuid ?? '')
  const environments = projects.find((item) => item.uuid === project)?.environments ?? []
  const [picked, setEnvironment] = useState(view.environment ?? '')
  const environment = environments.some((env) => env.name === picked) ? picked : (environments[0]?.name ?? '')
  const [server, setServer] = useState('')
  const [deploy, setDeploy] = useState(true)
  const [fields, setFields] = useState(/** @type {Record<string, string>} */ ({
    git_branch: 'main', build_pack: 'nixpacks', ports_exposes: type === 'image' ? '80' : '3000', engine: 'postgresql'
  }))
  const [busy, run] = useBusy()
  const bind = (key) => ({
    value: fields[key] ?? '',
    onInput: (value) => setFields((all) => ({ ...all, [key]: value }))
  })
  const github = fields.github_app_uuid ?? apps.data?.[0]?.uuid ?? ''
  const target = server || servers.data?.[0]?.uuid || ''
  const create = () =>
    run('create', async () => {
      const input = { type, project, environment, server: target, deploy, fields: { ...fields, github_app_uuid: github } }
      const { uuid } = await request('resource.create', input)
      await refresh(true)
      const listed = state.overview?.resources.some((resource) => resource.uuid === uuid)
      go(listed ? { name: 'resource', uuid } : { name: 'home' })
      toast(deploy ? 'Created. It is starting now.' : 'Created.')
    })
  const git = html`
    <div class="pair">
      <${Field} label="Branch" ...${bind('git_branch')} />
      <${Field} label="Port" hint="The port your app listens on" ...${bind('ports_exposes')} />
    </div>
    <${Choice} label="Build pack" options=${PACKS} ...${bind('build_pack')} />
  `
  const blocked = servers.error ?? apps.error
  return html`
    <div class="pad stack">
      ${blocked && html`<${Note} title="Could not load what this form needs" text=${blocked} />`}
      ${type === 'public' && html`<${Field} label="Repository" placeholder="https://github.com/owner/repo" ...${bind('git_repository')} />${git}`}
      ${type === 'github' && html`
        ${apps.data?.length === 0 && html`<${Note} tone="warn" title="No GitHub App yet" text="Connect one in Coolify under Sources, then come back." />`}
        <${Choice} label="GitHub App" value=${github} options=${(apps.data ?? []).map((app) => [app.uuid, app.name])} onInput=${bind('github_app_uuid').onInput} />
        <${Field} label="Repository" placeholder="owner/repo" ...${bind('git_repository')} />${git}
      `}
      ${type === 'image' && html`
        <${Field} label="Image" placeholder="ghcr.io/owner/app" ...${bind('docker_registry_image_name')} />
        <div class="pair">
          <${Field} label="Tag" placeholder="latest" ...${bind('docker_registry_image_tag')} />
          <${Field} label="Port" hint="The port the image listens on" ...${bind('ports_exposes')} />
        </div>
      `}
      ${type === 'database' && html`
        <${Choice} label="Engine" options=${ENGINES} ...${bind('engine')} />
        <${Field} label="Image" hint="Optional. Leave empty for Coolify's default version." ...${bind('image')} />
      `}
      ${type === 'service' && html`<${Field} label="Service" placeholder="plausible" hint="Its id in Coolify's catalog, such as uptime-kuma or gitea-with-mysql" ...${bind('type')} />`}
      ${type === 'compose' && html`<${Field} label="Compose file" multiline placeholder=${'services:\n  web:\n    image: nginx'} ...${bind('docker_compose_raw')} />`}
      <${Field} label="Name" hint="Optional. Coolify makes one up if you leave it empty." ...${bind('name')} />
      ${['public', 'github', 'image'].includes(type) && html`
        <${Field} label="Domain" placeholder="https://app.example.com" hint="Optional" ...${bind('domains')} />
      `}
      <div class="pair">
        <${Choice} label="Project" value=${project} options=${projects.map((item) => [item.uuid, item.name])} onInput=${setProject} />
        <${Choice} label="Environment" value=${environment} options=${environments.map((env) => [env.name, env.name])} onInput=${setEnvironment} />
      </div>
      <${Choice} label="Server" value=${target} options=${(servers.data ?? []).map((item) => [item.uuid, item.name])} onInput=${setServer} />
      <${Check} label="Start it right away" checked=${deploy} onInput=${setDeploy} />
      <div class="actions">
        <button class="btn primary" disabled=${busy !== null || !target || !environment} onClick=${create}>${busy ? 'Creating…' : 'Create'}</button>
        <button class="btn quiet" onClick=${onBack}>Cancel</button>
      </div>
    </div>
  `
}

export const CreateView = ({ view }) => {
  const [type, setType] = useState(/** @type {CreateType | null} */ (null))
  const leave = () => go(view.project ? { name: 'project', uuid: view.project } : { name: 'home' })
  const back = () => (type ? setType(null) : leave())
  const projects = state.overview?.projects ?? []
  return html`
    <div class="crumb"><button class="btn quiet" onClick=${back}><${Icon} name="back" />Back</button></div>
    <header class="head" style="padding-bottom: 4px"><h1>${type ? TYPES[type][1] : 'New resource'}</h1></header>
    <div class="body">
      ${!projects.length
        ? html`<${Empty} icon="folder" title="Create a project first" text="Every resource belongs to a project.">
            <button class="btn primary" onClick=${() => { state.tab = 'projects'; go({ name: 'home' }) }}>Go to projects</button><//>`
        : type
          ? html`<${CreateForm} key=${type} view=${view} type=${type} onBack=${back} />`
          : html`<div class="pad"><div class="choices">
              ${Object.entries(TYPES).map(([key, [icon, label, text]]) => html`
                <button key=${key} onClick=${() => setType(/** @type {CreateType} */ (key))}>
                  <${Icon} name=${icon} /><span style="font-weight: 500">${label}</span><small>${text}</small>
                </button>
              `)}
            </div></div>`}
    </div>
  `
}
