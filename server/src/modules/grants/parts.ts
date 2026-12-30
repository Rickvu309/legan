import type { Hono } from 'hono'
import type { Env, Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

export type Parts = { platform: Platform; identity: IdentityHandle; records: WorkspaceHandle }

export type Lane = (app: Hono<Env>, parts: Parts) => void
