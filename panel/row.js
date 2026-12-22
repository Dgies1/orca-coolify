// A resource in a list: on the home screen and on its project's page.
import { html } from './vendor/preact-htm.js'
import { go, hostOf, Icon, IconButton, openUrl, refresh, request, shortName, state, statusOf, toast, useBusy } from './lib.js'

/** @typedef {import('./lib.js').Resource} Resource */

/** `from` is the project page the row is on, for Back to return to. */
export const Row = (/** @type {{ resource: Resource, from?: string }} */ { resource, from }) => {
  const [busy, run] = useBusy()
  const status = statusOf(resource.status)
  const deploying = state.overview?.active.some((item) => item.application === resource.name)
  const { uuid, kind, urls } = resource
  const shown = deploying ? { label: 'Deploying', tone: 'live' } : status
  const deploy = () =>
    run('deploy', async () => {
      toast((await request('resource.act', { uuid, kind, action: 'deploy' })).message)
      await refresh()
    })
  return html`
    <li class="item">
      <button class="hit" onClick=${() => go({ name: 'resource', uuid, from })} title=${resource.name}>
        <i class="dot ${shown.tone}"></i>
        <${Icon} name=${kind} />
        <span class="cut">
          <span class="name">${shortName(resource.name)}</span>
          <span class="sub cut" style="display:block">${urls[0] ? hostOf(urls[0]) : (resource.engine ?? 'Service')}</span>
        </span>
        ${shown.tone === 'ok'
          ? html`<span class="sr">Running</span>`
          : html`<span class="state ${shown.tone}">${shown.label}</span>`}
      </button>
      ${(from || urls[0] || kind === 'application') && html`
        <div class="quick ${from ? 'shown' : ''}">
          ${urls[0] && html`<${IconButton} icon="open" label="Open ${hostOf(urls[0])}" onPress=${() => openUrl(urls[0])} />`}
          ${kind === 'application' && html`<${IconButton} icon="rocket" label="Deploy ${shortName(resource.name)}" disabled=${busy !== null || deploying} onPress=${deploy} />`}
          ${from && html`<${IconButton} icon="edit" label="Edit ${shortName(resource.name)}" onPress=${() => go({ name: 'resource', uuid, from, tab: 'settings' })} />`}
        </div>
      `}
    </li>
  `
}
