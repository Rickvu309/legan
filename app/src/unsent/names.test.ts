import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nameOf } from './names.ts'

const named = (id: string) => nameOf({ store: 'composerDrafts', id, text: 'Words' })

test('text kept from a field, a comment that was being edited and a title say what they are', () => {
  assert.deepEqual(['factory:field:projects:p:name', 'factory:field:factoryPhases:phs-1:name', 'factory:edit:requirements:r-1', 'factory:comment-edit:c-1:m-1', 'factory:title:requirement:f-1', 'factory:p'].map(named),
    ['Edit in the Factory', 'Edit in the Factory', 'Edit in the Factory', 'Edit to a comment in the Factory', 'Title in the Factory', 'Message to Legan in the Factory'])
})
