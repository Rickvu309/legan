const PANES = ['work', 'settings', 'search'] as const

export type Pane = (typeof PANES)[number]

export const paneAt = (query: Record<string, string | undefined>): Pane | null => PANES.find(pane => pane === query['open']) ?? null

export const addressOf = (pane: Pane | null): string => pane ? `/bot?open=${pane}` : '/bot'
