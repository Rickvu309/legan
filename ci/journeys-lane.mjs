export const GROUPS = {
  'group-1': ['acceptance'],
  'group-2': ['factory-deliver', 'sign-in'],
  'group-3': ['factory-plan', 'project-update', 'unsent-files'],
  'group-4': ['display-options', 'pages-draw', 'move-two-accounts'],
  'group-5': ['documents', 'factory-build', 'live-thread', 'move-logout-asks'],
  'group-6': ['hidden-pages', 'inbox', 'fresh-workspace', 'composer-files', 'move-another-person', 'due-date'],
  'group-7': ['move-keeps-work', 'factory-around', 'move-factory-text', 'move-split', 'view-filters'],
  'group-8': ['move-open-tab', 'move-and-back', 'move-mail-and-links', 'move-one-sign-in', 'acceptance-channels'],
}

export const LANE = Object.values(GROUPS).flat()

export const journeysOf = names => names.flatMap(name => GROUPS[name] ?? [name])

export const runnable = name => LANE.includes(name) || Object.hasOwn(GROUPS, name)
