import { h } from '../core/dom'
import { definePlugin } from '../core/plugins'
import { findProps } from '../core/react'
import { Selectors } from '../core/selectors'

type Data = Record<string, any>

const TAB = '[data-slot="server-roles-tab"]'
const NAME = '.size-3.rounded-full + span.flex-1.truncate'
const EDITOR_HEADER = `${TAB} .h-16:has(> .size-4.rounded-full + h2.truncate)`
const CHANNEL_ROLE = '[data-slot="channel-permissions-tab"] button > .size-2\\.5.rounded-full + span.truncate'
const PICKER_ROLE = 'ul > li > button.w-full.text-left > .size-2\\.5.shrink-0.rounded-full + span.truncate:last-child'
const PROFILE_ROLE = `${Selectors.mobileDrawer} .inline-flex.max-w-full.rounded-lg > .size-3.rounded-full + span.truncate`
const COUNT = 'bf-role-count'
const PAGE_SIZE = 50
const MAX_PAGES = 100
const FRESH_MS = 30_000

const CSS = `
.${COUNT} {
  flex-shrink: 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--text-muted);
  white-space: nowrap;
}
`

const FULL_NAMES = `
${TAB} ${NAME},
${EDITOR_HEADER} > h2,
${CHANNEL_ROLE},
${PICKER_ROLE},
${PROFILE_ROLE} {
  min-width: 0;
  overflow: visible;
  white-space: normal;
  text-overflow: clip;
  overflow-wrap: anywhere;
}

${EDITOR_HEADER} {
  height: auto;
  min-height: 4rem;
  padding-block: 10px;
}

[data-slot="permission-grid"] > header h2 {
  overflow-wrap: anywhere;
}

[data-slot="permission-grid"] > header .size-4.rounded-full {
  flex-shrink: 0;
}
`

interface Counts {
  byRole: Map<string, number>
  total: number
  partial: boolean
  at: number
}

async function getJson(url: string): Promise<any> {

  try {

    const response = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } })

    return response.ok ? await response.json() : null

  } catch {

    return null
  }
}

async function countMembers(serverId: string): Promise<Counts | null> {

  const byRole = new Map<string, number>()
  let total = 0
  let sawRoles = false
  let cursor: string | null = null

  for (let page = 0; page < MAX_PAGES; page++) {

    const url = new URL(`/api/servers/${encodeURIComponent(serverId)}/members`, location.origin)

    url.searchParams.set('limit', String(PAGE_SIZE))

    if (cursor) url.searchParams.set('cursor', cursor)

    const data = await getJson(url.pathname + url.search)
    const members: Data[] | null = Array.isArray(data?.members) ? data.members : null

    if (!members) return null

    for (const member of members) {

      total++

      if (!Array.isArray(member.role_ids)) continue

      sawRoles = true

      for (const id of new Set(member.role_ids.map(String))) byRole.set(id, (byRole.get(id) ?? 0) + 1)
    }

    cursor = typeof data.next_cursor === 'string' && data.next_cursor ? data.next_cursor : null

    if (!cursor || !members.length) return sawRoles || !total ? { byRole, total, partial: false, at: Date.now() } : null
  }

  return sawRoles ? { byRole, total, partial: true, at: Date.now() } : null
}

const label = (n: number, partial: boolean) => `${n}${partial ? '+' : ''} ${n === 1 && !partial ? 'Member' : 'Members'}`

export default definePlugin({
  id: 'betterRoles',
  name: 'Better Roles',
  description: 'Improves the role list in server settings: how many members have each role, and the full name of roles too long to fit.',
  authors: ['Better Fenrid'],
  enabledByDefault: true,
  settings: {
    memberCounts: {
      type: 'boolean',
      label: 'Member counts',
      description: 'Shows how many members have each role. In servers over 5,000 members it stops counting there, and the numbers get a "+".',
      default: true,
    },
    fullNames: {
      type: 'boolean',
      label: 'Full role names',
      description: 'Long role names wrap onto more lines instead of being cut off.',
      default: true,
    },
  },

  start(ctx) {

    ctx.addStyle(CSS)

    const fullNames = ctx.addStyle(ctx.settings.fullNames ? FULL_NAMES : '')
    const counts = new Map<string, Counts>()
    const loading = new Map<string, Promise<void>>()
    const seen = new WeakSet<Element>()

    let stopped = false

    const load = (serverId: string) => {

      if (loading.has(serverId)) return

      const job = countMembers(serverId).then((result) => {

        loading.delete(serverId)

        if (stopped) return

        if (result) counts.set(serverId, result)
        else counts.delete(serverId)

        update()
      })

      loading.set(serverId, job)
    }

    const clear = () => document.querySelectorAll(`.${COUNT}`).forEach((el) => el.remove())

    function update() {

      if (!ctx.settings.memberCounts) return clear()

      for (const tab of document.querySelectorAll(TAB)) {

        const fresh = !seen.has(tab)

        for (const name of tab.querySelectorAll(NAME)) {

          const role = findProps(name, (p) => p.role?.id != null && typeof p.onSelect === 'function')?.role

          if (!role?.server_id) continue

          const serverId = String(role.server_id)
          const known = counts.get(serverId)

          seen.add(tab)

          if (fresh && (!known || Date.now() - known.at > FRESH_MS)) load(serverId)

          const existing = name.parentElement?.querySelector(`:scope > .${COUNT}`)

          if (!known) {

            existing?.remove()
            continue
          }

          const everyone = String(role.id) === serverId
          const text = label(everyone ? known.total : known.byRole.get(String(role.id)) ?? 0, known.partial)

          if (existing) {

            if (existing.textContent !== text) existing.textContent = text

          } else name.after(h('span', { class: COUNT }, text))
        }
      }
    }

    ctx.onDomChange((added) => {

      if (added.every((el) => el.classList.contains(COUNT))) return

      update()
    })

    ctx.onSettingsChange(() => {

      fullNames.set(ctx.settings.fullNames ? FULL_NAMES : '')
      update()
    })

    ctx.onStop(() => {

      stopped = true
      clear()
    })

    update()
  },
})