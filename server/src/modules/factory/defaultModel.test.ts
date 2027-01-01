import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { keepsDefault, pickOf, seenIn, type Ways } from '../runs/testing/defaultModel.ts'
import { setupPresses } from './testing/presses.ts'

const WAYS: Ways = {
  'builds that wait in a press': async isChosen => {
    const s = await setupPresses()
    s.platform.config.router = true
    const first = await s.add()
    const second = await s.add([first])
    const { usualModel, model } = pickOf(isChosen)
    assert.equal((await s.pressAll([first, second], { pick: { ...s.pick, model, ...(usualModel && { usualModel }) } })).status, 200)
    const [row] = await s.pressRows()
    return seenIn((row?.waiting as { pick?: SourcePick }[] | undefined)?.[0]?.pick)
  },
}

for (const [way, seen] of Object.entries(WAYS)) test(`${way}: a model counts as chosen only when the person chose it, and a default stays a default`, () => keepsDefault(seen))
