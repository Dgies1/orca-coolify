// Holds the API token and makes every Coolify call; the panel only sees the results.
import type { OrcaWorkerApi } from 'orca/worker'
import * as coolify from './coolify'
import { registerWindow } from './window'
import type { Project } from './protocol'

/** One secret for both, so a token is never sent to an address it was not saved with. */
const CONNECTION = 'connection'
const PROJECTS_TTL_MS = 5 * 60_000

export default function activate(orca: OrcaWorkerApi): void {
  registerWindow(orca)
  let projects: { url: string; at: number; list: Project[] } | null = null

  async function stored(): Promise<coolify.Credentials | null> {
    const value = await orca.secrets.get(CONNECTION)
    return value === null ? null : (JSON.parse(value) as coolify.Credentials)
  }

  async function credentials(): Promise<coolify.Credentials> {
    const value = await stored()
    if (!value) throw new Error('Connect to Coolify first.')
    return value
  }

  async function currentProjects(creds: coolify.Credentials, fresh: boolean, signal: AbortSignal) {
    const known = projects?.url === creds.url ? projects : null
    if (known && !fresh && Date.now() - known.at < PROJECTS_TTL_MS) return known.list
    try {
      const list = await coolify.loadProjects(creds, signal)
      projects = { url: creds.url, at: Date.now(), list }
      return list
    } catch (error) {
      if (signal.aborted) throw error
      // Resources still list without their project names.
      orca.log(`Could not load projects: ${(error as Error).message}`)
      return known?.list ?? []
    }
  }

  orca.panels.handle('connection.get', async () => {
    const value = await stored()
    return value && { url: value.url }
  })

  orca.panels.handle('connection.save', async (input, { signal }) => {
    const url = coolify.normalizeUrl(input.url)
    const token = input.token.trim()
    // A header value takes printable ASCII only; fetch's own error would print the token.
    if (!/^[\x21-\x7e]+$/.test(token)) throw new Error('Enter a valid API token.')
    await coolify.verify({ url, token }, signal)
    try {
      await orca.secrets.set(CONNECTION, JSON.stringify({ url, token }))
    } catch (error) {
      throw new Error(
        `Orca could not store the token. Is a system keyring available? ${(error as Error).message}`
      )
    }
    projects = null
    return { url }
  })

  orca.panels.handle('connection.clear', async () => {
    await orca.secrets.delete(CONNECTION)
    projects = null
    return null
  })

  orca.panels.handle('overview.get', async (input, { signal }) => {
    const creds = await credentials()
    const list = await currentProjects(creds, input?.fresh === true, signal)
    return coolify.loadOverview(creds, list, signal)
  })

  orca.panels.handle('resource.act', async (input, { signal }) =>
    coolify.act(await credentials(), input, signal)
  )
  orca.panels.handle('resource.logs', async (input, { signal }) =>
    coolify.resourceLogs(await credentials(), input, signal)
  )
  orca.panels.handle('deployments.list', async ({ uuid }, { signal }) =>
    coolify.listDeployments(await credentials(), uuid, signal)
  )
  orca.panels.handle('deployment.logs', async ({ uuid }, { signal }) =>
    coolify.deploymentLogs(await credentials(), uuid, signal)
  )
  orca.panels.handle('deployment.cancel', async ({ uuid }, { signal }) =>
    coolify.cancelDeployment(await credentials(), uuid, signal)
  )
  orca.panels.handle('project.save', async (input, { signal }) =>
    coolify.saveProject(await credentials(), input, signal)
  )
  orca.panels.handle('environment.create', async (input, { signal }) =>
    coolify.createEnvironment(await credentials(), input, signal)
  )
  orca.panels.handle('environment.delete', async (input, { signal }) =>
    coolify.deleteEnvironment(await credentials(), input, signal)
  )
  orca.panels.handle('resource.create', async (input, { signal }) =>
    coolify.createResource(await credentials(), input, signal)
  )
  orca.panels.handle('resource.details', async (input, { signal }) =>
    coolify.details(await credentials(), input, signal)
  )
  orca.panels.handle('resource.update', async (input, { signal }) =>
    coolify.update(await credentials(), input, signal)
  )
  orca.panels.handle('resource.delete', async (input, { signal }) =>
    coolify.remove(await credentials(), input, signal)
  )
  orca.panels.handle('variables.list', async (input, { signal }) =>
    coolify.listVariables(await credentials(), input, signal)
  )
  orca.panels.handle('variable.reveal', async (input, { signal }) =>
    coolify.revealVariable(await credentials(), input, signal)
  )
  orca.panels.handle('variable.save', async (input, { signal }) =>
    coolify.saveVariable(await credentials(), input, signal)
  )
  orca.panels.handle('variable.delete', async (input, { signal }) =>
    coolify.deleteVariable(await credentials(), input, signal)
  )
  orca.panels.handle('backup.create', async (input, { signal }) =>
    coolify.createBackup(await credentials(), input, signal)
  )
  orca.panels.handle('project.delete', async ({ uuid }, { signal }) =>
    coolify.deleteProject(await credentials(), uuid, signal)
  )
  orca.panels.handle('server.validate', async ({ uuid }, { signal }) =>
    coolify.validateServer(await credentials(), uuid, signal)
  )
  orca.panels.handle('backups.list', async ({ uuid }, { signal }) =>
    coolify.listBackups(await credentials(), uuid, signal)
  )
  orca.panels.handle('servers.list', async (_input, { signal }) =>
    coolify.listServers(await credentials(), signal)
  )
  orca.panels.handle('github.list', async (_input, { signal }) =>
    coolify.listGithubApps(await credentials(), signal)
  )
  orca.panels.handle('backup.run', async (input, { signal }) =>
    coolify.updateBackup(await credentials(), input, { backup_now: true }, signal)
  )
  orca.panels.handle('backup.toggle', async (input, { signal }) =>
    coolify.updateBackup(await credentials(), input, { enabled: input.enabled }, signal)
  )
  orca.panels.handle('service.parts', async ({ uuid }, { signal }) =>
    coolify.serviceParts(await credentials(), uuid, signal)
  )
  orca.panels.handle('compose.get', async ({ uuid }, { signal }) =>
    coolify.getCompose(await credentials(), uuid, signal)
  )
  orca.panels.handle('compose.save', async (input, { signal }) =>
    coolify.saveCompose(await credentials(), input, signal)
  )
}
