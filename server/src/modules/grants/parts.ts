import type { Hono } from 'hono'
import type { Env, Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createServe, type Serve } from './answer.ts'
import { createDocuments } from './cimd.ts'
import { createApps, type Apps } from './clients.ts'
import { createPeople, type People } from './people.ts'
import type { Net } from './pinnedNet.ts'
import { createStore, type Store } from './store.ts'
import { createTries, type Tries } from './tries.ts'

export type Parts = { platform: Platform; identity: IdentityHandle; records: WorkspaceHandle; store: Store; apps: Apps; tries: Tries; people: People; serve: Serve; address: string | null }

export function createParts({ platform, identity, records }: Pick<Parts, 'platform' | 'identity' | 'records'>, net?: Net): Parts {
  const { host } = platform.config.mcp
  const apps = createApps(platform, createDocuments(platform, identity.canBeSeen, net))
  return { platform, identity, records, store: createStore(platform, identity), apps, tries: createTries(platform), people: createPeople(platform), serve: createServe(), address: host && `https://${host}/mcp` }
}

export type Lane = (app: Hono<Env>, parts: Parts) => void
