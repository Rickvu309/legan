import type { Grant } from '../grants/index.ts'

export type Scope = { grant: Grant }

export const scopeOf = (grant: Grant): Scope => ({ grant })
