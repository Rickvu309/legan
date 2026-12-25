import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { pageResolver } from '../src/lib/routeMatch.ts'
import { readPageRoutes } from './page-routes.mjs'

const resolve = pageResolver(readPageRoutes(fileURLToPath(new URL('..', import.meta.url))))

test('Email and Telegram have pages under Bot, their old addresses are routes of their own, and other connections stay in Settings', () => {
  for (const path of ['/bot', '/bot/email', '/bot/telegram', '/settings/connections/email', '/settings/connections/telegram']) assert.equal(resolve(path).route.path, path)
  assert.equal(resolve('/settings/connections/gmail').route.path, '/settings/:section/:id')
  assert.equal(resolve('/settings/connections').route.path, '/settings/:section')
})
