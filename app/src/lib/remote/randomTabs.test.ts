import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { env } from 'node:process'
import { test } from 'node:test'
import { Browser, KEPT_WITH_ONE_MEMORY } from './testing/browser.test.ts'
import type { Kind, Page } from './testing/browser.test.ts'

const FROM = Number(env['TABS_FROM'] ?? 1)
const ROUNDS = Number(env['TABS_ROUNDS'] ?? 40)
const KINDS: readonly Kind[] = ['document', 'title', 'message', 'slide', 'issue', 'record']

function dice(seed: number) {
  let a = seed * 2_654_435_761 >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

type Dice = ReturnType<typeof dice>

async function play(seed: number, log: (line: string) => void = () => {}, openOne: (browser: Browser, roll: Dice) => Promise<Page> = browser => browser.open()): Promise<string[]> {
  const roll = dice(seed)
  const browser = new Browser(undefined, { readOnce: true })
  const wrong: string[] = []
  const say = (page: Page, what: string) => log(`${browser.clock.now} ${page.id} ${what}`)
  const trouble = roll.pick([0, 0.15, 0.4])
  let calm = false
  browser.net = (path, method) => {
    if (calm) return null
    const how = { before: 5 + roll.below(60), after: 5 + roll.below(60) }
    if (roll.chance(0.25)) how.before += roll.below(2500)
    if (path === '/auth/session' || path === '/sync/snapshot' || !roll.chance(trouble)) return how
    log(`${browser.clock.now} trouble with ${method} ${path}`)
    return { ...how, fail: roll.pick(path === '/auth/sign-out' ? ['refused', 'cut'] as const : ['refused', 'cut', 'answer lost'] as const) }
  }
  const tabs = [await openOne(browser, roll), await openOne(browser, roll), ...(roll.chance(0.5) ? [await openOne(browser, roll)] : [])]
  await browser.clock.run(9000)
  let typed = 0
  let cutOff = false
  const live = () => tabs.filter(page => !page.closed && !page.frozen && page.started)
  const slidesOnTheirWay = async (page: Page) => {
    await browser.clock.run(200)
    for (const { token, kind, window } of browser.typed) if (window === page && kind === 'slide' && !browser.saved(token)) browser.allowed.add(token)
  }
  for (let step = 0; step < 8 + roll.below(14); step++) {
    await browser.clock.run(roll.pick([0, 5, 30, 120, 400, 1500, 4000]))
    if (roll.chance(0.12)) {
      const leading = tabs.some(page => !page.closed && !page.frozen && page.leaving)
      if ((!browser.cookie || browser.over) && !leading && browser.clock.now - browser.overSince > 5000) {
        log(`${browser.clock.now} signs in again`)
        browser.signInAgain(roll.chance(0.3) ? 'acct_2' : 'acct_1')
      }
      const opened = await openOne(browser, roll)
      tabs.push(opened)
      say(opened, 'opens')
    }
    if (roll.chance(0.08) && live().length) {
      const old = roll.pick(live())
      say(old, 'reloads')
      if (old.leaving) cutOff = true
      old.close()
      await slidesOnTheirWay(old)
      const opened = await openOne(browser, roll)
      tabs.push(opened)
      say(opened, 'comes up instead')
    }
    const page = roll.pick(tabs)
    if (page.closed || !page.started) continue
    if (page.frozen) {
      say(page, 'wakes')
      page.freeze(false)
      continue
    }
    if (page.leaving && roll.chance(0.12)) {
      say(page, 'sleeps while it is leaving')
      page.freeze(true, roll.chance(0.5))
      await slidesOnTheirWay(page)
      continue
    }
    if (page.leaving) {
      if (page.leaving.state === 'saving') continue
      const lose = page.leaving.state === 'asking' && roll.chance(0.5)
      say(page, `${page.leaving.state} ${lose ? 'lose' : 'stay'} ${JSON.stringify(page.leaving.left)}`)
      if (lose) page.lose()
      else page.stay()
      continue
    }
    const what = roll.below(10)
    if (what < 6) {
      const token = `t${++typed}t`
      const kind = roll.pick(KINDS)
      if (page.type(kind, token)) say(page, `types ${kind} ${token}`)
    } else if (what < 8) {
      say(page, 'logs out')
      void page.logOut().catch(() => {})
    } else if (what === 8) {
      say(page, 'sleeps')
      page.freeze(true, roll.chance(0.5))
      await slidesOnTheirWay(page)
    } else if (live().length > 1 && roll.chance(0.5)) {
      say(page, 'closes')
      page.close()
      await slidesOnTheirWay(page)
    }
  }
  calm = true
  for (const page of tabs) if (page.frozen && !page.closed) page.freeze(false)
  await browser.clock.run(40_000)
  for (let turn = 0; turn < 9 && live().length; turn++) {
    const page = live()[0]!
    if (!page.leaving) {
      say(page, 'logs out at the end')
      void page.logOut().catch(() => {})
    }
    await browser.clock.run(12_000)
    if (page.leaving && page.leaving.state !== 'saving') {
      say(page, `${page.leaving.state} at the end ${JSON.stringify(page.leaving.left)}`)
      if (page.leaving.state === 'asking') page.lose()
      else page.stay()
    }
    await browser.clock.run(20_000)
  }
  for (const page of live()) wrong.push(`${page.id} never got out: ${JSON.stringify(page.leaving)}`)
  await browser.signInPage()
  await browser.clock.run(3000)
  const nothingToDoWithLeaving = browser.typed.filter(({ kind, token, window, at }) => {
    if (kind === 'slide') return cutOff || browser.refused.has(token) || at - window.openedAt < 5000
    return kind === 'title' && browser.typed.some(later => later.kind === 'title' && later.at >= at && later.window !== window)
  }).map(({ token }) => token)
  for (const token of browser.lost()) if (!nothingToDoWithLeaving.includes(token)) wrong.push(`lost ${token}`)
  for (const id of browser.endedNew) wrong.push(`${id} ended a session that began after its own logout`)
  const nobodyWasAsked = [...browser.storage].filter(([key, text]) => key.startsWith('legan.drafts.') && browser.typed.some(({ token }) => text.includes(token) && !browser.allowed.has(token) && !browser.saved(token))).map(([key]) => key)
  if (browser.over && !cutOff) wrong.push(...browser.left().filter(key => !nobodyWasAsked.includes(key)).map(key => `stays: ${key}`))
  return wrong
}

test(`${ROUNDS} random rounds with two and three tabs lose no text without a yes and leave nothing on the device`, async () => {
  const wrong: string[] = []
  for (let seed = FROM; seed < FROM + ROUNDS; seed++) wrong.push(...(await play(seed)).map(line => `seed ${seed}: ${line}`))
  assert.deepEqual(wrong, [])
})

const at = (name: string) => `https://${name}.legan.test`
const SITE = 'https://legan.test'
const TWO = { task: at('task'), factory: at('factory') }
const LISTS = [{ apps: TWO, old: [] }, { apps: { ...TWO, router: at('router'), bot: at('bot') }, old: [] }, { apps: { ...TWO, task: at('office'), router: at('router'), bot: at('bot') }, old: [at('task')] }]
const OLD_BUILD = env['TABS_OLD_BUILD']
const OLD_KEPT = env['TABS_OLD_KEPT'] ? readFileSync(env['TABS_OLD_KEPT'], 'utf8') : KEPT_WITH_ONE_MEMORY
const NEW_KEPT = new Browser().keptCode
const NEW_BUILD = new URL('./', import.meta.url).href

async function openAnApp(browser: Browser, roll: Dice): Promise<Page> {
  const now = Math.min(LISTS.length - 1, Math.floor(browser.clock.now / 15_000))
  const { apps, old } = LISTS[now]!
  const here = roll.pick(Object.values(apps))
  browser.tags = { 'legan-places': Object.entries(apps).map(([key, origin]) => `${key}=${origin}`).join(' '), 'legan-other-address': [SITE, apps.task, ...old].filter(origin => origin !== here).join(' ') }
  browser.code = OLD_BUILD && !now && roll.chance(0.7) ? OLD_BUILD : NEW_BUILD
  browser.keptCode = browser.pages.length % 3 === 2 ? OLD_KEPT : NEW_KEPT
  return browser.open(here)
}

test(`${ROUNDS} random rounds at the addresses of two to four apps, while apps open and office. is switched on, lose no text without a yes`, async () => {
  const wrong: string[] = []
  for (let seed = FROM; seed < FROM + ROUNDS; seed++) wrong.push(...(await play(seed, () => {}, openAnApp)).map(line => `seed ${seed}: ${line}`))
  assert.deepEqual(wrong, [])
})
