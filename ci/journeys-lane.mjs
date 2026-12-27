export const GROUPS = {
  'group-1': ['acceptance'],
  'group-2': ['factory-deliver', 'sign-in'],
  'group-3': ['factory-plan', 'project-update', 'unsent-files'],
  'group-4': ['display-options', 'documents', 'move-another-person'],
  'group-5': ['pages-draw', 'factory-build', 'move-factory-text'],
  'group-6': ['hidden-pages', 'inbox', 'fresh-workspace', 'composer-files', 'due-date', 'view-filters'],
  'group-7': ['move-keeps-work', 'factory-around', 'move-two-accounts', 'move-office-old-tab', 'live-thread'],
  'group-8': ['move-open-tab', 'move-and-back', 'move-mail-and-links', 'move-one-sign-in', 'acceptance-channels'],
  'group-9': ['move-office-opens', 'move-office-text-left', 'move-office-and-back', 'move-office-older-tab', 'move-office-old-text'],
  'group-10': ['move-split', 'move-logout-asks', 'bot-conversation', 'bot-panel'],
  'group-11': ['move-ready-addresses', 'move-opens-router-bot'],
}

export const LANE = Object.values(GROUPS).flat()

export const journeysOf = names => names.flatMap(name => GROUPS[name] ?? [name])

export const runnable = name => LANE.includes(name) || Object.hasOwn(GROUPS, name)
