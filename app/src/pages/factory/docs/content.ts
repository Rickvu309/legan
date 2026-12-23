import type { Block, Criterion } from '../../../../../shared/index.ts'

export type DocKind = 'requirement' | 'blueprint'

export type DocContent = { title: string; body: Block[]; criteria: Criterion[] }
