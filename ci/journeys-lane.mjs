export const GROUPS = {
  'group-1': ['factory-deliver'],
  'group-2': ['acceptance-report'],
  'group-3': ['factory-faults'],
  'group-4': ['factory-plan'],
  'group-5': ['move-split'],
  'group-6': ['acceptance-deck'],
  'group-7': ['acceptance-recover', 'move-office-old-tab'],
  'group-8': ['display-options', 'fresh-workspace'],
  'group-9': ['factory-build', 'move-office-text-left'],
  'group-10': ['documents', 'move-factory-text'],
  'group-11': ['pages-draw', 'inbox'],
  'group-12': ['move-one-sign-in', 'hidden-pages'],
  'group-13': ['move-office-opens', 'move-logout-asks'],
  'group-14': ['unsent-files', 'move-keeps-work'],
  'group-15': ['factory-around', 'move-open-tab', 'composer-files'],
  'group-16': ['move-office-old-text', 'move-ready-and-back', 'live-thread'],
  'group-17': ['move-two-accounts', 'move-and-back', 'move-office-and-back'],
  'group-18': ['project-update', 'acceptance-channels', 'move-mail-and-links', 'move-office-older-tab'],
  'group-19': ['bot-conversation', 'move-another-person', 'due-date', 'view-filters', 'bot-panel', 'sign-in'],
}

export const LANE = Object.values(GROUPS).flat()

export const journeysOf = names => names.flatMap(name => GROUPS[name] ?? [name])

export const runnable = name => LANE.includes(name) || Object.hasOwn(GROUPS, name)
