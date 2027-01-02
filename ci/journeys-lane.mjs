import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const GROUPS = {
  'group-1': ['acceptance'],
  'group-2': ['factory-deliver', 'sign-in'],
  'group-3': ['factory-plan', 'project-update', 'unsent-files'],
  'group-4': ['display-options', 'documents', 'move-another-person'],
  'group-5': ['pages-draw', 'factory-build', 'move-factory-text'],
  'group-6': ['hidden-pages', 'inbox', 'fresh-workspace', 'composer-files', 'due-date', 'view-filters'],
  'group-7': ['factory-around', 'move-two-accounts', 'move-office-old-tab', 'live-thread', 'move-ready-and-back'],
  'group-8': ['move-open-tab', 'move-and-back', 'move-mail-and-links', 'move-one-sign-in', 'acceptance-channels'],
  'group-9': ['move-office-opens', 'move-office-text-left', 'move-office-and-back', 'move-office-older-tab', 'move-office-old-text'],
  'group-10': ['move-split', 'move-logout-asks', 'bot-conversation', 'bot-panel'],
  'group-11': ['stored-copy', 'move-keeps-work'],
  'group-12': ['invitations', 'build-on-another-computer'],
  'group-13': ['subagents', 'messages-wait', 'messages-now'],
  'group-14': ['chats-ask-each-other', 'chats-review'],
  'group-15': ['factory-member', 'share-a-computer'],
  'group-16': ['subagents-meanwhile', 'office-closed'],
  'group-17': ['outside-agent', 'outside-race', 'outside-level', 'outside-scope', 'outside-repeat'],
  'group-18': ['outside-project', 'outside-repository', 'outside-restart', 'outside-line'],
  'group-19': ['outside-failed', 'outside-offline'],
}

export const LANE = Object.values(GROUPS).flat()

export const journeysOf = names => names.flatMap(name => GROUPS[name] ?? [name])

export const runnable = name => LANE.includes(name) || Object.hasOwn(GROUPS, name)

const STEPS = /^ci\/verify\/journeys\/([^/]+)\.steps$/
const DIR = join(import.meta.dirname, 'verify/journeys')
const ALL = Object.keys(GROUPS)
const lines = name => {
  const file = join(DIR, `${name}.steps`)
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').map(l => l.trim()).filter(Boolean) : null
}
const startsWith = (lane, prefix) => lane.length >= prefix.length && prefix.every((step, i) => lane[i] === step)
const groupOf = name => ALL.find(group => GROUPS[group].includes(name))

export function groupsFor(paths, reachesJourneys) {
  if (!paths) return ALL
  const affecting = paths.filter(reachesJourneys)
  if (!affecting.length || affecting.some(path => !STEPS.test(path))) return ALL
  if (LANE.some(name => !lines(name))) return ALL
  const picked = new Set()
  for (const path of affecting) {
    const mine = lines(STEPS.exec(path)[1])
    if (!mine) return ALL
    const covering = LANE.filter(name => startsWith(lines(name), mine))
    if (!covering.length) return ALL
    for (const name of covering) picked.add(groupOf(name))
  }
  return picked.size ? ALL.filter(group => picked.has(group)) : ALL
}
