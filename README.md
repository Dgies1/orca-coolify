# Coolify for Orca

Control a [Coolify](https://coolify.io) instance, self-hosted or Cloud, from Orca's right sidebar.

- See applications, services and databases with their status, searchable and grouped by project.
- Create projects, environments, apps (from Git or a Docker image), databases and services.
- Deploy, rebuild, start, restart and stop. Follow or cancel deployments and read live logs.
- Change a service's images or whole compose file, and pull newer images.
- Edit environment variables, domains and build settings, and schedule database backups.
- Open the panel in its own Orca window, with the list beside what you opened.
- Check servers. Delete resources; volumes and backups are kept unless you choose otherwise.

## Connect

1. In Coolify, turn on the API under Settings if it is off.
2. Under Keys & Tokens, create an API token with `read`, `write` and `deploy`.
   Add `read:sensitive` for logs and variable values.
3. Open the Coolify panel in Orca and enter the instance address and the token.

The token is kept in Orca's encrypted secrets and is only sent to the address you saved it with.

## The separate window

Orca gives windows to workspaces, so the window button adds a small folder workspace named Coolify,
kept in `~/.local/share/orca-coolify`. It uses Orca's own command line tool to open it.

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
