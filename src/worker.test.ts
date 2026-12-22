import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const URL_ = 'https://coolify.test'
const realFetch = globalThis.fetch
let sent: { method: string; url: string; auth: string | null; body: any }[] = []

/** Answers by `METHOD /path` (query left out); anything else is a 404. */
function fake(routes: Record<string, unknown>): void {
  sent = []
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const method = init.method ?? 'GET'
    sent.push({
      method,
      url: input,
      auth: new Headers(init.headers).get('authorization'),
      body: init.body ? JSON.parse(String(init.body)) : null
    })
    const answer = routes[`${method} ${url.pathname.replace('/api/v1', '')}`]
    if (answer instanceof Response) return answer
    if (answer === undefined) return new Response('{"message":"Not found."}', { status: 404 })
    return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer))
  }) as typeof fetch
}
afterEach(() => {
  globalThis.fetch = realFetch
})

const connected = () =>
  mountWorker(main, {
    host: mockHost({ secrets: { connection: JSON.stringify({ url: URL_, token: 'tok' }) } })
  })

test('saves a verified connection and never returns the token', async () => {
  fake({ 'GET /version': '4.1.0' })
  const worker = await mountWorker(main)
  assert.equal(await worker.request('connection.get'), null)
  const input = { url: ' coolify.test/security/api-tokens ', token: ' tok ' }
  assert.deepEqual(await worker.request('connection.save', input), { url: URL_ })
  assert.deepEqual(await worker.request('connection.get'), { url: URL_ })
  assert.equal(sent[0]?.auth, 'Bearer tok')
  assert.deepEqual(JSON.parse(String(worker.host.data().secrets.connection)), { url: URL_, token: 'tok' })
  await worker.request('connection.clear')
  assert.equal(await worker.request('connection.get'), null)
  assert.deepEqual(worker.refusals, [])
})

test('keeps nothing when the check fails', async () => {
  const worker = await mountWorker(main)
  const save = (url = URL_, token = 'tok') => worker.request('connection.save', { url, token })
  fake({ 'GET /version': new Response('{"message":"Unauthenticated."}', { status: 401 }) })
  await assert.rejects(save(), /rejected the API token.*Unauthenticated/)
  fake({ 'GET /version': new Response(null, { status: 302, headers: { location: 'https://x' } }) })
  await assert.rejects(save(), /redirects elsewhere/)
  fake({ 'GET /version': '<html>hello</html>' })
  await assert.rejects(save(), /does not look like/)
  await assert.rejects(save('ftp://x'), /must start with/)
  await assert.rejects(save(URL_, 'a\nb'), /valid API token/)
  assert.equal(await worker.request('connection.get'), null)
})

test('names places, accepts keyed lists and drops sensitive fields', async () => {
  fake({
    'GET /projects': [{ uuid: 'p1', name: 'Shop' }],
    'GET /projects/p1': { environments: [{ id: 7, name: 'production' }] },
    'GET /resources': [
      {
        uuid: 'db1', name: 'main', type: 'standalone-postgresql', status: 'running:healthy',
        environment_id: 7, postgres_password: 'hunter2'
      },
      {
        uuid: 'a1', name: 'api', type: 'application', status: 'exited', environment_id: 9,
        fqdn: 'https://a.test,javascript:x', git_branch: 'main', build_pack: 'nixpacks'
      }
    ],
    'GET /deployments': { 3: { deployment_uuid: 'd1', status: 'queued', application_name: 'api' } }
  })
  const answer = await (await connected()).request('overview.get', { fresh: false })
  assert.ok(!JSON.stringify(answer).includes('hunter2'))
  assert.deepEqual(answer.resources[0]?.urls, ['https://a.test'])
  assert.equal(answer.resources[1]?.engine, 'postgresql')
  assert.equal(answer.resources[1]?.kind, 'database')
  assert.equal(answer.resources[1]?.environmentId, 7)
  assert.deepEqual(answer.projects[0]?.environments, [{ id: 7, name: 'production' }])
  assert.equal(answer.active[0]?.uuid, 'd1')
})

test('lists resources even when projects cannot be read', async () => {
  fake({ 'GET /resources': [{ uuid: 's', name: 's', type: 'service' }], 'GET /deployments': [] })
  assert.equal((await (await connected()).request('overview.get', { fresh: false })).resources.length, 1)
})

test('sends each action to its endpoint and refuses bad input', async () => {
  fake({
    'POST /deploy': { deployments: [{ message: 'Queued.' }] },
    'POST /services/s1/stop': { message: 'Stopping.' }
  })
  const worker = await connected()
  const act = (uuid: string, kind: string, action: string) =>
    worker.request('resource.act', { uuid, kind, action } as never)
  assert.deepEqual(await act('a1', 'application', 'rebuild'), { message: 'Queued.' })
  assert.equal(sent.at(-1)?.url, `${URL_}/api/v1/deploy?uuid=a1&force=true`)
  assert.deepEqual(await act('s1', 'service', 'stop'), { message: 'Stopping.' })
  const count = sent.length
  await assert.rejects(act('../x', 'service', 'stop'), /Invalid resource id/)
  await assert.rejects(act('s1', 'toString', 'stop'), /Unknown resource type/)
  await assert.rejects(act('s1', 'service', 'delete'), /Unknown action/)
  await assert.rejects(act('s1', 'service', 'deploy'), /Only applications/)
  assert.equal(sent.length, count)
})

test('reads logs: hides internal steps, strips colours and keeps the newest part', async () => {
  const steps = [{ output: 'secret step', hidden: true }, { output: '\u001b[32mBuilt\u001b[0m' }]
  fake({
    'GET /deployments/d1': { status: 'finished', logs: JSON.stringify(steps) },
    'GET /deployments/d2': { status: 'finished' },
    'GET /applications/a1/logs': { logs: `${'é line\n'.repeat(9000)}last` }
  })
  const worker = await connected()
  assert.deepEqual(await worker.request('deployment.logs', { uuid: 'd1' }), {
    status: 'finished',
    logs: 'Built'
  })
  await assert.rejects(worker.request('deployment.logs', { uuid: 'd2' }), /read:sensitive/)
  const { logs } = await worker.request('resource.logs', { uuid: 'a1', kind: 'application' })
  assert.ok(new TextEncoder().encode(logs).length <= 15_000)
  assert.ok(logs.startsWith('é line') && logs.endsWith('last'))
})

test('creates projects and resources with only the fields each type takes', async () => {
  fake({
    'POST /projects': { uuid: 'p9' },
    'POST /applications/public': { uuid: 'a9' },
    'POST /databases/redis': { uuid: 'd9' },
    'POST /services': { uuid: 's9' }
  })
  const worker = await connected()
  const project = { uuid: null, name: ' Shop ', description: '' }
  assert.deepEqual(await worker.request('project.save', project), { uuid: 'p9' })
  assert.deepEqual(sent.at(-1)?.body, { name: 'Shop', description: '' })
  await assert.rejects(worker.request('project.save', { ...project, name: ' ' }), /Name is required/)

  const place = { project: 'p9', environment: 'production', server: 'srv', deploy: true }
  const git = { git_repository: 'https://g/x', git_branch: 'main', build_pack: 'nixpacks' }
  const create = (type: string, fields: Record<string, string>) =>
    worker.request('resource.create', { ...place, type, fields } as never)
  await create('public', { ...git, name: '', type: 'nope' })
  assert.deepEqual(sent.at(-1)?.body, {
    project_uuid: 'p9', environment_name: 'production', server_uuid: 'srv', instant_deploy: true,
    ...git
  })
  await create('database', { engine: 'redis' })
  await create('compose', { docker_compose_raw: 'a: é' })
  assert.equal(sent.at(-1)?.body.docker_compose_raw, 'YTogw6k=')
  const count = sent.length
  await assert.rejects(create('database', { engine: '../x' }), /database engine/)
  await assert.rejects(create('public', {}), /Repository is required/)
  assert.equal(sent.length, count)
})

test('keeps data on delete unless asked', async () => {
  fake({ 'DELETE /databases/d1': { message: 'Deleted.' } })
  const worker = await connected()
  await worker.request('resource.delete', { uuid: 'd1', kind: 'database', data: false })
  assert.ok(sent.at(-1)?.url.endsWith('?delete_volumes=false&delete_backups=false'))
})

test('lists variables without values and keeps their flags on save', async () => {
  const envs = [
    { uuid: 'v1', key: 'KEY', value: 'hunter2', is_literal: true, is_preview: false },
    { uuid: 'v2', key: 'KEY', value: 'hunter2', is_preview: true },
    { uuid: 'v3', key: 'NOPE', is_preview: false }
  ]
  fake({
    'GET /applications/a1/envs': envs,
    'PATCH /applications/a1/envs': {},
    'POST /applications/a1/envs': { uuid: 'v4' }
  })
  const worker = await connected()
  const target = { uuid: 'a1', kind: 'application' } as const
  const list = await worker.request('variables.list', target)
  assert.deepEqual(list.map((item) => item.uuid), ['v1', 'v3'])
  assert.ok(!JSON.stringify(list).includes('hunter2'))
  assert.deepEqual(await worker.request('variable.reveal', { ...target, id: 'v1' }), {
    value: 'hunter2'
  })
  await assert.rejects(worker.request('variable.reveal', { ...target, id: 'v3' }), /read:sensitive/)
  await worker.request('variable.save', { ...target, id: 'v1', key: '', value: 'new' })
  assert.deepEqual(sent.at(-1)?.body, {
    key: 'KEY', value: 'new', is_preview: false, is_multiline: false, is_literal: true,
    is_shown_once: false
  })
  const bad = { ...target, id: null, key: 'A B', value: '' }
  await assert.rejects(worker.request('variable.save', bad), /letters, numbers/)
})

test('edits only known fields and shows validation errors', async () => {
  const errors = { domains: ['The domain is taken.'] }
  fake({
    'GET /applications/a1': { name: 'api', fqdn: 'https://a.test', manual_webhook_secret_github: 'x' },
    'PATCH /applications/a1': new Response(
      JSON.stringify({ message: 'Validation failed.', errors }), { status: 422 }
    )
  })
  const worker = await connected()
  const target = { uuid: 'a1', kind: 'application' } as const
  const fields = await worker.request('resource.details', target)
  assert.equal(fields.domains, 'https://a.test')
  assert.ok(!('manual_webhook_secret_github' in fields))
  const save = (changes: Record<string, string>) =>
    worker.request('resource.update', { ...target, changes })
  await assert.rejects(save({ domains: 'https://b.test' }), /The domain is taken/)
  await assert.rejects(save({ custom_labels: 'x' }), /cannot be changed here/)
})

test('lists backups with their newest runs first', async () => {
  fake({
    'GET /databases/d1/backups': [{ uuid: 'b1', frequency: 'daily', enabled: 1, save_s3: false }],
    'GET /databases/d1/backups/b1/executions': {
      executions: [
        { uuid: 'x1', status: 'success', size: 10, created_at: '2026-12-01T00:00:00Z' },
        { uuid: 'x2', status: 'failed', size: 0, created_at: '2026-12-02T00:00:00Z' }
      ]
    },
    'PATCH /databases/d1/backups/b1': {}
  })
  const worker = await connected()
  const [backup] = await worker.request('backups.list', { uuid: 'd1' })
  assert.equal(backup?.enabled, true)
  assert.deepEqual(backup?.runs.map((run) => run.uuid), ['x2', 'x1'])
  await worker.request('backup.run', { uuid: 'd1', backup: 'b1' })
  assert.deepEqual(sent.at(-1)?.body, { backup_now: true })
})

test('reads a service log by container', async () => {
  fake({
    'GET /services/s1': { applications: [{ name: 'web' }], databases: [{ name: 'db 1' }] },
    'GET /services/s1/logs': { logs: 'ready' }
  })
  const worker = await connected()
  assert.deepEqual(await worker.request('service.parts', { uuid: 's1' }), ['web', 'db 1'])
  const input = { uuid: 's1', kind: 'service', part: 'db 1' } as const
  assert.deepEqual(await worker.request('resource.logs', input), { logs: 'ready' })
  assert.ok(sent.at(-1)?.url.endsWith('&sub_service_name=db%201'))
})

test('pulls services and saves compose only over the text it came from', async () => {
  fake({
    'GET /services/s1': { docker_compose_raw: 'a: 1' },
    'GET /services/s2': {},
    'PATCH /services/s1': {},
    'POST /services/s1/restart': { message: 'Restarting.' }
  })
  const worker = await connected()
  await worker.request('resource.act', { uuid: 's1', kind: 'service', action: 'pull' })
  assert.ok(sent.at(-1)?.url.endsWith('/services/s1/restart?latest=true'))
  assert.deepEqual(await worker.request('compose.get', { uuid: 's1' }), { compose: 'a: 1' })
  await assert.rejects(worker.request('compose.get', { uuid: 's2' }), /read:sensitive/)
  const save = (base: string) => worker.request('compose.save', { uuid: 's1', base, compose: 'a: é' })
  await assert.rejects(save('a: 0'), /changed in Coolify/)
  assert.ok(!sent.some((call) => call.method === 'PATCH'))
  await save('a: 1')
  assert.deepEqual(sent.at(-1)?.body, { docker_compose_raw: 'YTogw6k=' })
})
