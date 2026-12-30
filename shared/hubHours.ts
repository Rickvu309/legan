export type HubHour = { at: string; tokens: number; requests: number; jobs: number }

export type HubHours = { today: HubHour[]; yesterday: HubHour[]; notCounted: number; known: boolean }
