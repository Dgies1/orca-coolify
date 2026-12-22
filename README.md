# Panel for Coolify

Run your [Coolify](https://coolify.io) instance, self-hosted or Cloud, from
[Orca](https://www.onorca.dev). Deploy, read logs and change settings in the sidebar, or in a
window of its own.

![A list of apps, services and databases beside the live log of one of them](assets/logs.png)

[Projects](assets/project.png) · [Images and compose files](assets/compose.png) · [New resources](assets/create.png) · Screenshots use invented data.

This is an independent project. It is not made or endorsed by Coolify or Orca.

## What it does

- **See everything.** Apps, services and databases with their status, searchable and grouped by project.
- **Deploy.** Deploy, rebuild, start, restart and stop. Follow or cancel deployments and read live logs.
- **Create.** Projects, environments, apps (from Git or a Docker image), databases, one-click services and compose files.
- **Configure.** Environment variables, domains, build settings, a service's images or its whole compose file, and database backups.
- **Clean up.** Delete resources. Volumes and backups are kept unless you choose otherwise.

Anything that takes a resource offline or deletes it asks first.

## Install

You need Orca 1.4.291 or later. In Orca, open Settings → Plugins and search the community plugins
for **Panel for Coolify**, or run:

```sh
orca plugin install Dgies1/orca-coolify
```

Orca shows what the plugin can access and asks you to approve it.

## Connect

1. In Coolify, turn on the API under Settings if it is off.
2. Under Keys & Tokens, create an API token with these permissions:

   | Permission | Used for |
   | --- | --- |
   | `read` | Listing projects, resources and servers |
   | `deploy` | Deploying, starting, restarting and stopping |
   | `write` | Creating, editing and deleting |
   | `read:sensitive` | Logs, variable values and compose files |

   Leave out what you do not need. Those actions then say which permission is missing.
3. Open the Coolify panel in Orca and enter the instance address and the token.

## Access and data

The plugin runs its own code with your user account's access, as every Orca plugin with a worker
does. It uses that to:

- **Call your Coolify instance.** It contacts no other server and has no analytics.
- **Store the token** in Orca's encrypted secrets. The token is only sent to the address you saved it
  with, and the panel never reads it back.
- **Open the separate window.** Orca gives windows to workspaces, so the window button adds a small
  folder workspace named Coolify, kept in `~/.local/share/orca-coolify`, and opens it with Orca's own
  command line tool. Reading your workspace list tells it whether that folder is already there.

If your instance uses `http://`, the token crosses your network unencrypted. Prefer `https://`.

## Limits

- Not covered yet: shared variables, storage volumes, scheduled tasks, health checks, resource limits
  and moving resources between projects. Use Coolify for those.
- Older Coolify versions may lack some of the API. The panel shows Coolify's error when that happens.
- Developed and tested on Linux. The separate window has not been tried on macOS or Windows.

## Develop

`src/worker.ts` holds the token, `src/coolify.ts` makes the API calls, `panel/` draws the
panel, and `src/protocol.ts` types what passes between them. There is no build step;
`panel/vendor/` holds a copy of Preact with htm.

```sh
orca plugin dev watch .    # load into Orca and reload on save
orca plugin test .
orca plugin validate .
npx -p typescript tsc -p .
```

## License

[MIT](LICENSE). The bundled copies of [Preact](panel/vendor/LICENSE-preact.txt) (MIT) and
[htm](panel/vendor/LICENSE-htm.txt) (Apache 2.0) keep their own licenses.
