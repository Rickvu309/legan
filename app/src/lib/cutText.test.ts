import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cutText } from './cutText.ts'

const WORDS = ['🙏', '👩🏽‍💻', '👨‍👩‍👧‍👦', '🇻🇳', '1️⃣', 'Công văn', 'Công văn'.normalize('NFD'), 'Ữ Ậ Ễ Ộ'.normalize('NFD'), 'a\u0323\u0302\u0301', 'memo', ' ']
const letters = (text: string) => [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment)

test('every cut keeps whole characters, at each length and for each kind of text', () => {
  const texts = WORDS.flatMap(word => [`${word} `.repeat(6), word.repeat(6), `Please read this ${word}${word} thanks`])
  for (const text of texts) {
    for (let most = 1; most <= text.length; most++) {
      const cut = cutText(text, most)
      assert.ok(cut.isWellFormed() && cut.length <= most, `${JSON.stringify(text)} at ${most}`)
      let kept = ''
      for (const letter of letters(text)) {
        if (kept.length + letter.length >= most) break
        kept += letter
      }
      assert.equal(cut, text.length <= most ? text : `${kept.trimEnd()}…`, `${JSON.stringify(text)} at ${most}`)
    }
  }
})

test('plain text is cut where it always was', () => {
  assert.equal(cutText('Short', 10), 'Short')
  assert.equal(cutText('Exactly ten', 11), 'Exactly ten')
  assert.equal(cutText('Write the memo', 8), 'Write t…')
  assert.equal(cutText('Write the memo', 7), 'Write…')
})
