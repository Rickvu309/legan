import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runLane } from './testing/breaks.ts'

test('every guard of lane 10 is noticed when it is gone', async () => assert.deepEqual(await runLane(10, 12), []))
