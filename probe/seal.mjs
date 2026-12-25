import { constants, createCipheriv, publicEncrypt, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SIZE = 48_000
const out = process.argv[2]
let text
try {
  const answer = readFileSync(join(out, 'answer.json'), 'utf8')
  const lines = readFileSync(join(out, 'said.txt'), 'utf8').split('\n')
  const ran = lines.filter(line => /^(pass|FAIL) {2}/.test(line))
  const counts = {}
  for (const line of ran) counts[`${line.slice(0, 4)} ${line.slice(6).split(':')[0]}`] = (counts[`${line.slice(0, 4)} ${line.slice(6).split(':')[0]}`] ?? 0) + 1
  const good = JSON.parse(answer).code === 0
  text = [answer, JSON.stringify(counts), ...ran.filter(line => line.startsWith('FAIL')), ...lines.filter(line => /^ *(perl|entries|raw|codex|looks) *\||^ {9}\|/.test(line)), ...lines.filter(line => /^(✔|Tested with )/.test(line)), ...(good ? ['--- log', ...lines] : ['--- own', readFileSync(join(out, 'own.txt'), 'utf8'), '--- all', ...lines])].join('\n')
} catch (error) {
  text = `no answer ${error.code ?? ''}`
}
const plain = Buffer.alloc(SIZE, ' ')
plain.write(Buffer.byteLength(text) > SIZE - 10 ? `${text.slice(0, 9000)}\n--- cut\n${text.slice(-28000)}` : text)
const [secret, iv] = [randomBytes(32), randomBytes(12)]
const cipher = createCipheriv('aes-256-gcm', secret, iv)
const body = Buffer.concat([cipher.update(plain), cipher.final()])
const lock = publicEncrypt({ key: readFileSync(join(import.meta.dirname, 'public.pem')), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, secret)
console.log(`SEALED ${Buffer.concat([lock, iv, cipher.getAuthTag(), body]).toString('base64')}`)
