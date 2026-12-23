export const STAGE_GROUPS = ['Needs you', 'Working', 'Ready', 'Draft', 'Delivered', 'Canceled'] as const

export type StageGroup = (typeof STAGE_GROUPS)[number]
