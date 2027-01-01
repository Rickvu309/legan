import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readThemes } from './token-contract.mjs'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const { roles, shared } = readThemes(read('src/design-system/tokens/tokens.css'))
const resolve = (theme, token) => {
  const value = roles[theme].get(token) ?? shared.get(token)
  const next = /^var\((--[\w-]+)\)$/.exec(value)?.[1]
  return next ? resolve(theme, next) : value
}
const colors = html => Object.fromEntries([...html.matchAll(/<meta name="theme-color"[^>]*prefers-color-scheme: (\w+)\)" content="([^"]+)"/g)].map(m => [m[1], m[2]]))

for (const [page, surface] of [['index', '--panel'], ['login', '--raised'], ['choose', '--raised'], ['oauth', '--raised'], ['unsent', '--brand-page']]) {
  test(`${page}.html reaches the screen's edges, and its status bar starts in the color of its top in each theme`, () => {
    const html = read(page + '.html')
    assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/)
    assert.deepEqual(colors(html), { light: resolve('light', surface), dark: resolve('dark', surface) })
  })
}
