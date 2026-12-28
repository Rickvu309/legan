export const GROUPS = {
  'group-1': ['factory-plan'],
  'group-2': ['factory-account'],
  'group-3': ['factory-lost', 'move-office-text-left'],
  'group-4': ['display-options', 'move-office-old-tab'],
  'group-5': ['factory-build', 'move-another-person'],
  'group-6': ['move-logout-asks', 'move-open-tab'],
  'group-7': ['project-update', 'move-split'],
  'group-8': ['acceptance-lost'],
  'group-9': ['acceptance-stop', 'move-office-old-text'],
  'group-10': ['factory-deliver', 'live-thread'],
  'group-11': ['documents', 'inbox'],
  'group-12': ['pages-draw', 'fresh-workspace'],
  'group-13': ['move-one-sign-in', 'acceptance-deck'],
  'group-14': ['factory-around', 'acceptance-report'],
  'group-15': ['hidden-pages', 'move-office-opens'],
  'group-16': ['move-keeps-work', 'unsent-files'],
  'group-17': ['move-two-accounts', 'move-and-back', 'move-factory-text'],
  'group-18': ['acceptance-channels', 'move-mail-and-links', 'move-ready-and-back', 'move-office-and-back', 'bot-conversation'],
  'group-19': ['bot-panel', 'composer-files', 'sign-in', 'due-date', 'view-filters', 'move-office-older-tab'],
}

export const LANE = Object.values(GROUPS).flat()

export const journeysOf = names => names.flatMap(name => GROUPS[name] ?? [name])

export const runnable = name => LANE.includes(name) || Object.hasOwn(GROUPS, name)
