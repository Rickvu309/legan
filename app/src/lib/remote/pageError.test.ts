import assert from 'node:assert/strict'
import test from 'node:test'
import { pageReporter } from './pageError.ts'

const origin = 'https://legan.example'
const entry = origin + '/assets/app/index-Aa2b_cd3.js'

test('a page sends only the kind of page and error, scope, build and first app frame', () => {
  const error = new TypeError('person@example.test')
  error.stack = [String(error), '    at https://elsewhere.example/assets/app/index-Abc12_34.js:3:4', '    at https://legan.example/made-up-office/issue/ABC-42:1:2', '    at open (' + entry + ':2:27)', '    at ' + entry + ':4:5'].join('\n')
  const sent: unknown[] = []
  const report = pageReporter(origin, entry, async (url, options) => {
    sent.push([url, options?.referrer, JSON.parse(String(options?.body))])
    return new Response(null, { status: 403 })
  })
  report(error, '/issue/ABC-42', false)
  report(error, '/issue/ABC-43', false)
  assert.deepEqual(sent, [['/api/needs/page-error', '', { page: 'issue', kind: 'TypeError', whole: false, build: 'Aa2b_cd3', file: 'index-Aa2b_cd3.js', line: 2, column: 27 }]])
})

test('reporting stops after three distinct attempts even when sending fails', () => {
  const sent: unknown[] = []
  const report = pageReporter(origin, '', (_url, options) => {
    sent.push(JSON.parse(String(options?.body)))
    if (sent.length === 1) throw new Error()
    return Promise.reject(new Error())
  })
  const error = Object.assign(new Error(), { stack: 'open@' + entry + ':99999999:1' })
  for (const path of ['/private', '/private', '/document/42', '/inbox', '/']) assert.equal(report(error, path, true), undefined)
  assert.deepEqual(sent, ['other', 'document', 'inbox'].map(page => ({ page, kind: 'other', whole: true, build: null, file: null, line: null, column: null })))
})

test('an app file load error keeps stack-like message text out of the report', () => {
  const error = new TypeError('Failed to fetch dynamically imported module\n    at ' + entry + ':7:8')
  error.stack = String(error) + '\nopen@' + entry + ':12:34'
  const sent: unknown[] = []
  pageReporter(origin, entry, async (_url, options) => {
    sent.push(JSON.parse(String(options?.body)))
    return new Response()
  })(error, '/inbox', false)
  assert.deepEqual(sent, [{ page: 'inbox', kind: 'load', whole: false, build: 'Aa2b_cd3', file: 'index-Aa2b_cd3.js', line: 12, column: 34 }])
})

test('a renamed error keeps its multiline message out of the app frame', () => {
  const error = new Error('first line\n    at ' + entry + ':7:8\nlast line')
  error.stack = String(error) + '\n    at ' + entry + ':12:34'
  error.name = 'Renamed'
  const sent: unknown[] = []
  pageReporter(origin, entry, async (_url, options) => {
    sent.push(JSON.parse(String(options?.body)))
    return new Response()
  })(error, '/issue/42', false)
  assert.deepEqual(sent, [{ page: 'issue', kind: 'other', whole: false, build: 'Aa2b_cd3', file: 'index-Aa2b_cd3.js', line: 12, column: 34 }])
})
