// Coolify's HTTP API (https://coolify.io/docs/api-reference), reduced to what the panel shows.
import type {
  Action,
  Backup,
  CreateInput,
  Deployment,
  Kind,
  Overview,
  Project,
  Resource,
  Server,
  Target,
  Variable
} from './protocol'

export type Credentials = { url: string; token: string }
type Json = Record<string, unknown>
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

/** Under the 30 s Orca gives a panel request, so the panel gets this file's message. */
const TIMEOUT_MS = 25_000
/** Orca refuses a text over 16 KiB, so logs keep their newest part. */
const MAX_LOG_BYTES = 15_000

export function normalizeUrl(input: string): string {
  const text = input.trim()
  let url: URL
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    throw new Error('Enter the address of your Coolify instance, such as https://coolify.example.com.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('The address must start with https:// or http://.')
  }
  if (url.username || url.password) {
    throw new Error('Leave the username and password out of the address.')
  }
  // Coolify always lives at the root, so a link to any of its pages works too.
  return url.origin
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null
const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null
/** Laravel sends a filtered list as an object with number keys, so take either shape. */
const rows = (value: unknown): Json[] =>
  isObject(value) ? Object.values(value).filter(isObject) : []

function segment(uuid: unknown): string {
  if (typeof uuid !== 'string' || !/^[\w-]+$/.test(uuid)) throw new Error('Invalid resource id.')
  return uuid
}

function explain(status: number, body: string): string {
  let detail = ''
  try {
    const parsed: unknown = JSON.parse(body)
    if (isObject(parsed)) {
      const fields = isObject(parsed.errors) ? Object.values(parsed.errors).flat() : []
      detail = [parsed.message, ...fields].filter((part) => text(part)).join(' ').slice(0, 400)
    }
  } catch {
    // An HTML error page says nothing useful here.
  }
  const suffix = detail ? ` Coolify said: ${detail}` : ''
  if (status === 401) return `Coolify rejected the API token.${suffix}`
  if (status === 403) {
    return `The API token is not allowed to do this. Creating and editing need the write permission.${suffix}`
  }
  if (status === 404) return `Coolify could not find this, or is too old to support it.${suffix}`
  if (status === 429) return `Coolify is busy or limiting requests. Try again shortly.${suffix}`
  return `Coolify answered with HTTP ${status}.${suffix}`
}

async function call(
  { url, token }: Credentials,
  method: Method,
  path: string,
  signal: AbortSignal,
  json?: Json
): Promise<string> {
  let response: Response
  let body: string
  try {
    response = await fetch(`${url}/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(json && { 'Content-Type': 'application/json' })
      },
      body: json && JSON.stringify(json),
      // Following a redirect could turn a POST into a GET or take the token elsewhere.
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
    })
    body = await response.text()
  } catch (error) {
    if (signal.aborted) throw error
    const { name, cause } = error as Error & { cause?: { code?: string } }
    if (name === 'TimeoutError') {
      const unsure = method === 'GET' ? '' : ' The change may still have gone through.'
      throw new Error(`${url} did not answer in time.${unsure}`)
    }
    throw new Error(`Could not reach ${url}${cause?.code ? ` (${cause.code})` : ''}.`)
  }
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`${url} redirects elsewhere. Use the final address, including https://.`)
  }
  if (!response.ok) throw new Error(explain(response.status, body))
  return body
}

async function callJson(...args: Parameters<typeof call>): Promise<unknown> {
  const body = await call(...args)
  try {
    return JSON.parse(body)
  } catch {
    throw new Error('Coolify sent an answer this plugin could not read.')
  }
}

export async function verify(credentials: Credentials, signal: AbortSignal): Promise<void> {
  const version = await call(credentials, 'GET', '/version', signal)
  if (!/^"?v?\d+\.\d+/.test(version.trim())) {
    throw new Error(`${credentials.url} does not look like a Coolify instance.`)
  }
}

function toDeployment(row: Json): Deployment {
  const created = Date.parse(text(row.created_at) ?? '')
  return {
    uuid: text(row.deployment_uuid) ?? '',
    status: text(row.status) ?? 'unknown',
    application: text(row.application_name),
    commit: text(row.commit),
    message: text(row.commit_message)?.split('\n')[0]?.slice(0, 200) ?? null,
    createdAt: Number.isNaN(created) ? null : created
  }
}

function toResource(row: Json): Resource | null {
  const uuid = text(row.uuid)
  const type = text(row.type) ?? ''
  if (!uuid) return null
  const kind: Kind = type === 'application' || type === 'service' ? type : 'database'
  // Only these fields leave the worker: the rest of a row can hold passwords and keys.
  return {
    uuid,
    name: text(row.name) ?? uuid,
    kind,
    engine:
      kind === 'database' ? type.replace(/^standalone-/, '') || null : text(row.build_pack),
    status: text(row.status) ?? 'unknown',
    urls: (text(row.fqdn) ?? '')
      .split(',')
      .map((url) => url.trim())
      .filter((url) => /^https?:\/\//.test(url)),
    branch: text(row.git_branch),
    environmentId: Number(row.environment_id) || null
  }
}

export async function loadProjects(creds: Credentials, signal: AbortSignal): Promise<Project[]> {
  const list = rows(await callJson(creds, 'GET', '/projects', signal))
  const projects: Project[] = []
  for (let start = 0; start < list.length; start += 5) {
    const batch = list.slice(start, start + 5).map(async (row) => {
      const uuid = segment(row.uuid)
      const detail = await callJson(creds, 'GET', `/projects/${uuid}`, signal)
      return {
        uuid,
        name: text(row.name) ?? 'Unnamed project',
        description: text(row.description) ?? '',
        environments: (isObject(detail) ? rows(detail.environments) : []).map((env) => ({
          id: Number(env.id),
          name: text(env.name) ?? ''
        }))
      }
    })
    projects.push(...(await Promise.all(batch)))
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name))
}

export async function loadOverview(
  credentials: Credentials,
  projects: Project[],
  signal: AbortSignal
): Promise<Overview> {
  const [resources, active] = await Promise.all([
    callJson(credentials, 'GET', '/resources', signal),
    callJson(credentials, 'GET', '/deployments', signal)
  ])
  return {
    resources: rows(resources)
      .map((row) => toResource(row))
      .filter((resource) => resource !== null)
      .sort((a, b) => a.name.localeCompare(b.name)),
    active: rows(active).map(toDeployment),
    projects
  }
}

const COLLECTION: Record<Kind, string> = {
  application: 'applications',
  service: 'services',
  database: 'databases'
}

function collection(kind: unknown): string {
  if (typeof kind !== 'string' || !Object.hasOwn(COLLECTION, kind)) {
    throw new Error('Unknown resource type.')
  }
  return COLLECTION[kind as Kind]
}

export async function act(
  credentials: Credentials,
  { uuid, kind, action }: Target & { action: Action },
  signal: AbortSignal
): Promise<{ message: string }> {
  const id = segment(uuid)
  let path: string
  if (action === 'deploy' || action === 'rebuild') {
    if (kind !== 'application') throw new Error('Only applications can be deployed.')
    path = `/deploy?uuid=${id}&force=${action === 'rebuild'}`
  } else if (action === 'start' || action === 'restart' || action === 'stop') {
    path = `/${collection(kind)}/${id}/${action}`
  } else if (action === 'pull') {
    if (kind !== 'service') throw new Error('Only services can pull their images again.')
    path = `/services/${id}/restart?latest=true`
  } else {
    throw new Error('Unknown action.')
  }
  const answer = await callJson(credentials, 'POST', path, signal)
  const first = isObject(answer) ? (rows(answer.deployments)[0] ?? answer) : {}
  return { message: text(first.message) ?? 'Request sent.' }
}

export function tail(value: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n').trimEnd()
  const bytes = new TextEncoder().encode(clean)
  if (bytes.length <= MAX_LOG_BYTES) return clean
  const kept = new TextDecoder().decode(bytes.slice(-MAX_LOG_BYTES))
  // Start on a whole line, unless it is all one line.
  const newline = kept.indexOf('\n')
  return newline === -1 ? kept.replace(/^\uFFFD+/, '') : kept.slice(newline + 1)
}

export async function resourceLogs(
  credentials: Credentials,
  { uuid, kind, part }: Target & { part?: string },
  signal: AbortSignal
): Promise<{ logs: string }> {
  const query = part ? `&sub_service_name=${encodeURIComponent(part)}` : ''
  const path = `/${collection(kind)}/${segment(uuid)}/logs?lines=300${query}`
  const answer = await callJson(credentials, 'GET', path, signal)
  const logs = isObject(answer) ? answer.logs : null
  return { logs: typeof logs === 'string' ? tail(logs) : '' }
}

export async function getCompose(creds: Credentials, uuid: string, signal: AbortSignal) {
  const answer = await callJson(creds, 'GET', `/services/${segment(uuid)}`, signal)
  const compose = isObject(answer) ? answer.docker_compose_raw : null
  if (typeof compose !== 'string') {
    throw new Error('Coolify hid the compose file. The API token needs the read:sensitive permission.')
  }
  return { compose }
}

export async function saveCompose(
  creds: Credentials,
  input: { uuid: string; base: string; compose: string },
  signal: AbortSignal
) {
  required(input.compose, 'Compose file')
  if ((await getCompose(creds, input.uuid, signal)).compose !== input.base) {
    throw new Error('The compose file changed in Coolify since you opened it. Discard and try again.')
  }
  const json = { docker_compose_raw: base64(input.compose) }
  await call(creds, 'PATCH', `/services/${segment(input.uuid)}`, signal, json)
  return null
}

export async function serviceParts(
  creds: Credentials,
  uuid: string,
  signal: AbortSignal
): Promise<string[]> {
  const answer = await callJson(creds, 'GET', `/services/${segment(uuid)}`, signal)
  const row = isObject(answer) ? answer : {}
  return [...rows(row.applications), ...rows(row.databases)]
    .map((part) => text(part.name))
    .filter((name) => name !== null)
}

export async function listDeployments(
  credentials: Credentials,
  uuid: string,
  signal: AbortSignal
): Promise<Deployment[]> {
  const path = `/deployments/applications/${segment(uuid)}?skip=0&take=10`
  const answer = await callJson(credentials, 'GET', path, signal)
  return rows(isObject(answer) ? answer.deployments : null).map(toDeployment)
}

export async function deploymentLogs(
  credentials: Credentials,
  uuid: string,
  signal: AbortSignal
): Promise<{ status: string; logs: string }> {
  const answer = await callJson(credentials, 'GET', `/deployments/${segment(uuid)}`, signal)
  const row = isObject(answer) ? answer : {}
  const status = text(row.status) ?? 'unknown'
  // Coolify leaves `logs` out when the token lacks read:sensitive.
  if (!('logs' in row)) {
    throw new Error('Coolify sent no logs. The API token needs the read:sensitive permission.')
  }
  const raw = text(row.logs) ?? ''
  try {
    // A JSON list of steps; `hidden` ones are Coolify's internal commands.
    const lines = rows(JSON.parse(raw || '[]'))
      .filter((line) => line.hidden !== true)
      .map((line) => text(line.output) ?? '')
    return { status, logs: tail(lines.join('\n')) }
  } catch {
    return { status, logs: tail(raw) }
  }
}

export async function cancelDeployment(
  credentials: Credentials,
  uuid: string,
  signal: AbortSignal
): Promise<{ message: string }> {
  const path = `/deployments/${segment(uuid)}/cancel`
  const answer = await callJson(credentials, 'POST', path, signal)
  return { message: (isObject(answer) && text(answer.message)) || 'Deployment cancelled.' }
}

// --- Projects and servers ------------------------------------------------------------------------

function required(value: unknown, label: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed) throw new Error(`${label} is required.`)
  return trimmed
}

export async function saveProject(
  creds: Credentials,
  input: { uuid: string | null; name: string; description: string },
  signal: AbortSignal
): Promise<{ uuid: string }> {
  const json = { name: required(input.name, 'Name'), description: input.description.trim() }
  if (input.uuid) {
    const uuid = segment(input.uuid)
    await call(creds, 'PATCH', `/projects/${uuid}`, signal, json)
    return { uuid }
  }
  const answer = await callJson(creds, 'POST', '/projects', signal, json)
  return { uuid: segment(isObject(answer) ? answer.uuid : null) }
}

export async function deleteProject(creds: Credentials, uuid: string, signal: AbortSignal) {
  await call(creds, 'DELETE', `/projects/${segment(uuid)}`, signal)
  return null
}

export async function createEnvironment(
  creds: Credentials,
  input: { project: string; name: string },
  signal: AbortSignal
) {
  const path = `/projects/${segment(input.project)}/environments`
  await call(creds, 'POST', path, signal, { name: required(input.name, 'Name') })
  return null
}

export async function deleteEnvironment(
  creds: Credentials,
  input: { project: string; name: string },
  signal: AbortSignal
) {
  const name = encodeURIComponent(required(input.name, 'Name'))
  await call(creds, 'DELETE', `/projects/${segment(input.project)}/environments/${name}`, signal)
  return null
}

const flag = (value: unknown): boolean | null =>
  value === true || value === 1 ? true : value === false || value === 0 ? false : null

export async function listServers(creds: Credentials, signal: AbortSignal): Promise<Server[]> {
  return rows(await callJson(creds, 'GET', '/servers', signal)).map((row) => {
    const settings = isObject(row.settings) ? row.settings : {}
    return {
      uuid: segment(row.uuid),
      name: text(row.name) ?? 'Server',
      ip: text(row.ip) ?? '',
      description: text(row.description) ?? '',
      reachable: flag(row.is_reachable ?? settings.is_reachable),
      usable: flag(row.is_usable ?? settings.is_usable)
    }
  })
}

export async function validateServer(creds: Credentials, uuid: string, signal: AbortSignal) {
  const path = `/servers/${segment(uuid)}/validate`
  const answer = await callJson(creds, 'POST', path, signal)
  return { message: (isObject(answer) && text(answer.message)) || 'Validation started.' }
}

export async function listGithubApps(creds: Credentials, signal: AbortSignal) {
  return rows(await callJson(creds, 'GET', '/github-apps', signal))
    .filter((row) => row.is_public !== true)
    .map((row) => ({ uuid: segment(row.uuid), name: text(row.name) ?? 'GitHub App' }))
}

// --- Creating, editing and deleting resources ----------------------------------------------------

const ENGINES = [
  'postgresql', 'mysql', 'mariadb', 'mongodb', 'redis', 'keydb', 'dragonfly', 'clickhouse'
]
const GIT = ['git_repository', 'git_branch', 'build_pack', 'ports_exposes', 'domains', 'name']
/** Coolify refuses unknown fields, so each type sends only its own. */
const CREATE: Record<CreateInput['type'], { path: string; needs: string[]; allows: string[] }> = {
  public: { path: '/applications/public', needs: GIT.slice(0, 3), allows: GIT },
  github: {
    path: '/applications/private-github-app',
    needs: ['github_app_uuid', ...GIT.slice(0, 3)],
    allows: ['github_app_uuid', ...GIT]
  },
  image: {
    path: '/applications/dockerimage',
    needs: ['docker_registry_image_name', 'ports_exposes'],
    allows: [
      'docker_registry_image_name', 'docker_registry_image_tag', 'ports_exposes', 'domains', 'name'
    ]
  },
  database: { path: '/databases/', needs: [], allows: ['name', 'image'] },
  service: { path: '/services', needs: ['type'], allows: ['type', 'name'] },
  compose: {
    path: '/services',
    needs: ['docker_compose_raw'],
    allows: ['docker_compose_raw', 'name']
  }
}

const LABELS: Record<string, string> = {
  git_repository: 'Repository',
  git_branch: 'Branch',
  build_pack: 'Build pack',
  github_app_uuid: 'GitHub App',
  docker_registry_image_name: 'Image',
  ports_exposes: 'Port',
  type: 'Service',
  docker_compose_raw: 'Compose file'
}

function base64(value: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export async function createResource(
  creds: Credentials,
  input: CreateInput,
  signal: AbortSignal
): Promise<{ uuid: string }> {
  if (!Object.hasOwn(CREATE, input.type)) throw new Error('Unknown resource type.')
  const spec = CREATE[input.type]
  const json: Json = {
    project_uuid: required(input.project, 'Project'),
    environment_name: required(input.environment, 'Environment'),
    server_uuid: required(input.server, 'Server'),
    instant_deploy: input.deploy
  }
  for (const key of spec.needs) required(input.fields[key], LABELS[key] ?? key)
  for (const key of spec.allows) {
    const value = input.fields[key]?.trim()
    if (value) json[key] = key === 'docker_compose_raw' ? base64(value) : value
  }
  let { path } = spec
  if (input.type === 'database') {
    const engine = input.fields.engine ?? ''
    if (!ENGINES.includes(engine)) throw new Error('Choose a database engine.')
    path += engine
  }
  const answer = await callJson(creds, 'POST', path, signal, json)
  return { uuid: segment(isObject(answer) ? answer.uuid : null) }
}

const COMMON_FIELDS = ['name', 'description']
const EDITABLE: Record<Kind, string[]> = {
  application: [
    ...COMMON_FIELDS, 'domains', 'git_repository', 'git_branch', 'build_pack', 'base_directory',
    'install_command', 'build_command', 'start_command', 'ports_exposes',
    'docker_registry_image_name', 'docker_registry_image_tag'
  ],
  service: COMMON_FIELDS,
  database: [...COMMON_FIELDS, 'image']
}

export async function details(
  creds: Credentials,
  { uuid, kind }: Target,
  signal: AbortSignal
): Promise<Record<string, string>> {
  const path = `/${collection(kind)}/${segment(uuid)}`
  const answer = await callJson(creds, 'GET', path, signal)
  const row = isObject(answer) ? answer : {}
  // Coolify reads domains as `fqdn` and writes them as `domains`.
  return Object.fromEntries(
    EDITABLE[kind].map((key) => [key, text(row[key === 'domains' ? 'fqdn' : key]) ?? ''])
  )
}

export async function update(
  creds: Credentials,
  { uuid, kind, changes }: Target & { changes: Record<string, string> },
  signal: AbortSignal
) {
  const path = `/${collection(kind)}/${segment(uuid)}`
  const json: Json = {}
  for (const [key, value] of Object.entries(changes)) {
    if (!EDITABLE[kind].includes(key)) throw new Error(`${key} cannot be changed here.`)
    json[key] = String(value).trim()
  }
  if ('name' in json) required(json.name, 'Name')
  await call(creds, 'PATCH', path, signal, json)
  return null
}

export async function remove(
  creds: Credentials,
  { uuid, kind, data }: Target & { data: boolean },
  signal: AbortSignal
) {
  // Coolify deletes volumes unless told not to, so always say.
  const query = `delete_volumes=${data === true}&delete_backups=${data === true}`
  const path = `/${collection(kind)}/${segment(uuid)}?${query}`
  const answer = await callJson(creds, 'DELETE', path, signal)
  return { message: (isObject(answer) && text(answer.message)) || 'Deletion started.' }
}

// --- Environment variables -----------------------------------------------------------------------

async function variableRows(creds: Credentials, target: Target, signal: AbortSignal) {
  const path = `/${collection(target.kind)}/${segment(target.uuid)}/envs`
  // Each variable has a second copy for preview deployments, which the panel leaves alone.
  return rows(await callJson(creds, 'GET', path, signal)).filter((row) => row.is_preview !== true)
}

export async function listVariables(
  creds: Credentials,
  target: Target,
  signal: AbortSignal
): Promise<Variable[]> {
  return (await variableRows(creds, target, signal))
    .map((row) => ({
      uuid: segment(row.uuid),
      key: text(row.key) ?? '',
      locked: row.is_shown_once === true
    }))
    .sort((a, b) => a.key.localeCompare(b.key))
}

async function findVariable(creds: Credentials, target: Target, id: string, signal: AbortSignal) {
  const row = (await variableRows(creds, target, signal)).find((item) => item.uuid === id)
  if (!row) throw new Error('This variable no longer exists.')
  return row
}

export async function revealVariable(
  creds: Credentials,
  target: Target & { id: string },
  signal: AbortSignal
) {
  const row = await findVariable(creds, target, target.id, signal)
  if (row.is_shown_once === true) throw new Error('This variable is locked, so Coolify hides it.')
  if (!('value' in row)) {
    throw new Error('Coolify hid the value. The API token needs the read:sensitive permission.')
  }
  return { value: typeof row.value === 'string' ? row.value : '' }
}

export async function saveVariable(
  creds: Credentials,
  target: Target & { id: string | null; key: string; value: string },
  signal: AbortSignal
) {
  const path = `/${collection(target.kind)}/${segment(target.uuid)}/envs`
  const json: Json = {
    value: target.value,
    is_preview: false,
    is_multiline: target.value.includes('\n')
  }
  if (target.id) {
    // Left out, these could go back to their defaults.
    const row = await findVariable(creds, target, target.id, signal)
    json.key = row.key
    for (const key of ['is_literal', 'is_shown_once']) json[key] = row[key] === true
    json.is_multiline = json.is_multiline || row.is_multiline === true
    await call(creds, 'PATCH', path, signal, json)
    return null
  }
  json.key = required(target.key, 'Name')
  if (!/^[A-Za-z_][\w.-]*$/.test(json.key as string)) {
    throw new Error('Use letters, numbers and underscores for the name, starting with a letter.')
  }
  await call(creds, 'POST', path, signal, json)
  return null
}

export async function deleteVariable(
  creds: Credentials,
  target: Target & { id: string },
  signal: AbortSignal
) {
  const path = `/${collection(target.kind)}/${segment(target.uuid)}/envs/${segment(target.id)}`
  await call(creds, 'DELETE', path, signal)
  return null
}

// --- Database backups ----------------------------------------------------------------------------

export async function listBackups(
  creds: Credentials,
  uuid: string,
  signal: AbortSignal
): Promise<Backup[]> {
  const path = `/databases/${segment(uuid)}/backups`
  const list = rows(await callJson(creds, 'GET', path, signal))
  return Promise.all(
    list.map(async (row) => {
      const id = segment(row.uuid)
      const answer = await callJson(creds, 'GET', `${path}/${id}/executions`, signal)
      const runs = rows(isObject(answer) ? answer.executions : null).map((run) => {
        const created = Date.parse(text(run.created_at) ?? '')
        return {
          uuid: text(run.uuid) ?? '',
          status: text(run.status) ?? 'unknown',
          size: Number(run.size) || null,
          createdAt: Number.isNaN(created) ? null : created
        }
      })
      return {
        uuid: id,
        frequency: text(row.frequency) ?? '',
        enabled: flag(row.enabled) === true,
        s3: flag(row.save_s3) === true,
        runs: runs.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 5)
      }
    })
  )
}

export async function createBackup(
  creds: Credentials,
  { uuid, frequency }: { uuid: string; frequency: string },
  signal: AbortSignal
) {
  const json = { frequency: required(frequency, 'Schedule'), enabled: true }
  await call(creds, 'POST', `/databases/${segment(uuid)}/backups`, signal, json)
  return null
}

export async function updateBackup(
  creds: Credentials,
  { uuid, backup }: { uuid: string; backup: string },
  json: { enabled: boolean } | { backup_now: true },
  signal: AbortSignal
) {
  const path = `/databases/${segment(uuid)}/backups/${segment(backup)}`
  await call(creds, 'PATCH', path, signal, json)
  return null
}
