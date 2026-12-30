import type { Hono } from 'hono'
import type { Env, Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Store } from './store.ts'

export type Parts = { platform: Platform; identity: IdentityHandle; records: WorkspaceHandle; store: Store; address: string | null }

export type Lane = (app: Hono<Env>, parts: Parts) => void
