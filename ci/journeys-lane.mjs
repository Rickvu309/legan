export const GROUPS = {
  'group-1': ['acceptance'],
  'group-2': ['factory-deliver', 'sign-in'],
  'group-3': ['factory-plan', 'project-update', 'composer-files', 'due-date', 'view-filters'],
  'group-4': ['pages-draw', 'move-two-accounts', 'unsent-files', 'move-split'],
  'group-5': ['factory-build', 'live-thread', 'move-logout-asks', 'move-open-tab', 'move-another-person'],
  'group-6': ['hidden-pages', 'inbox', 'display-options'],
  'group-7': ['move-keeps-work', 'factory-around', 'move-factory-text', 'move-mail-and-links', 'fresh-workspace'],
  'group-8': ['move-and-back', 'move-one-sign-in', 'acceptance-channels', 'documents'],
}

export const LANE = Object.values(GROUPS).flat()

export const journeysOf = names => names.flatMap(name => GROUPS[name] ?? [name])

export const runnable = name => LANE.includes(name) || Object.hasOwn(GROUPS, name)
