import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFailure } from './site.mjs'

const VITE = `Built the installer for runner 0.2.3
✗ Build failed in 3.47s
error during build:
  Build failed with 1 error:
  [plugin vite:build-html]
  Error: No lazy chunk for page packs settings
      at routePreloads (file:///repo/app/node_modules/.vite-temp/vite.config.js.mjs:692:28)
      at async CAC.<anonymous> (file:///repo/app/node_modules/vite/dist/node/cli.js:1045:3) {
    errors: [Getter/Setter]
  }
file:///repo/site/scripts/build.mjs:146
if (app.status !== 0) throw new Error(\`The app build failed with \${app.status ?? app.signal}\`)
                            ^
Error: The app build failed with 1
    at file:///repo/site/scripts/build.mjs:146:29
Node.js v24.24.0
`

test('a failed site build is named by its error lines, not the tail of the stack', () => {
  const said = buildFailure(VITE)
  assert.match(said, /No lazy chunk for page packs settings/)
  assert.match(said, /\[plugin vite:build-html\]/)
  assert.match(said, /The app build failed with 1/)
  assert.doesNotMatch(said, /Node\.js v24/)
})

test('output with no error line falls back to its last three lines', () => {
  assert.equal(buildFailure('one\ntwo\nthree\nfour\n'), 'two / three / four')
  assert.equal(buildFailure(null), '')
})
