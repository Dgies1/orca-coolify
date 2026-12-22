// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export type Kind = 'application' | 'service' | 'database'
export type Action = 'deploy' | 'rebuild' | 'start' | 'restart' | 'stop' | 'pull'

export type Resource = {
  uuid: string
  name: string
  kind: Kind
  /** What it runs, for example `postgresql` for a database. */
  engine: string | null
  /** Coolify's own string, for example `running:healthy`. */
  status: string
  urls: string[]
  branch: string | null
  /** Matches `Environment.id`. */
  environmentId: number | null
}

export type Environment = { id: number; name: string }
export type Project = {
  uuid: string
  name: string
  description: string
  environments: Environment[]
}
export type Server = {
  uuid: string
  name: string
  ip: string
  description: string
  /** null when Coolify does not say. */
  reachable: boolean | null
  usable: boolean | null
}
/** A variable without its value: the panel asks for one value at a time. */
export type Variable = { uuid: string; key: string; locked: boolean }
export type BackupRun = { uuid: string; status: string; size: number | null; createdAt: number | null }
export type Backup = {
  uuid: string
  frequency: string
  enabled: boolean
  s3: boolean
  runs: BackupRun[]
}
export type CreateType = 'public' | 'github' | 'image' | 'database' | 'service' | 'compose'
export type CreateInput = {
  type: CreateType
  project: string
  environment: string
  server: string
  deploy: boolean
  fields: Record<string, string>
}

export type Deployment = {
  uuid: string
  /** `queued`, `in_progress`, `finished`, `failed` or `cancelled-by-user`. */
  status: string
  application: string | null
  commit: string | null
  message: string | null
  createdAt: number | null
}

export type Overview = { resources: Resource[]; active: Deployment[]; projects: Project[] }
/** What the separate window opens on. */
export type WindowView = { name: 'home' } | { name: 'resource' | 'project'; uuid: string }
export type Connection = { url: string }
export type Target = { uuid: string; kind: Kind }

declare module 'orca' {
  interface PluginPanelEvents {
    /** To the window: show this. The sidebar ignores it. */
    'window.show': { view: WindowView }
  }
  interface PluginRequests {
    /** Where the caller is drawn, and for a new window what to show. */
    'surface.get': { output: { surface: 'panel' | 'editor'; view: WindowView | null } }
    'window.open': { input: { view: WindowView }; output: null }
    'connection.get': { output: Connection | null }
    /** Checks the token against the instance, then stores both. */
    'connection.save': { input: { url: string; token: string }; output: Connection }
    'connection.clear': { output: null }
    /** `fresh` also reloads project names, which are otherwise cached for a few minutes. */
    'overview.get': { input: { fresh: boolean }; output: Overview }
    'project.save': {
      input: { uuid: string | null; name: string; description: string }
      output: { uuid: string }
    }
    'project.delete': { input: { uuid: string }; output: null }
    'environment.create': { input: { project: string; name: string }; output: null }
    'environment.delete': { input: { project: string; name: string }; output: null }
    'servers.list': { output: Server[] }
    'server.validate': { input: { uuid: string }; output: { message: string } }
    'github.list': { output: { uuid: string; name: string }[] }
    'resource.create': { input: CreateInput; output: { uuid: string } }
    'resource.details': { input: Target; output: Record<string, string> }
    'resource.update': { input: Target & { changes: Record<string, string> }; output: null }
    /** `data` also deletes volumes and backups. */
    'resource.delete': { input: Target & { data: boolean }; output: { message: string } }
    'variables.list': { input: Target; output: Variable[] }
    'variable.reveal': { input: Target & { id: string }; output: { value: string } }
    'variable.save': {
      input: Target & { id: string | null; key: string; value: string }
      output: null
    }
    'variable.delete': { input: Target & { id: string }; output: null }
    'backups.list': { input: { uuid: string }; output: Backup[] }
    'backup.create': { input: { uuid: string; frequency: string }; output: null }
    'backup.run': { input: { uuid: string; backup: string }; output: null }
    'backup.toggle': { input: { uuid: string; backup: string; enabled: boolean }; output: null }
    'resource.act': { input: Target & { action: Action }; output: { message: string } }
    /** A service has a log per container: `part` is one of `service.parts`. */
    'resource.logs': { input: Target & { part?: string }; output: { logs: string } }
    'compose.get': { input: { uuid: string }; output: { compose: string } }
    /** `base` is the text the edit started from; saving over someone else's change is refused. */
    'compose.save': { input: { uuid: string; base: string; compose: string }; output: null }
    'service.parts': { input: { uuid: string }; output: string[] }
    'deployments.list': { input: { uuid: string }; output: Deployment[] }
    'deployment.logs': { input: { uuid: string }; output: { status: string; logs: string } }
    'deployment.cancel': { input: { uuid: string }; output: { message: string } }
  }
}
