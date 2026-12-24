import assert from 'node:assert/strict'
import test from 'node:test'
import { failure } from './data/railway.mjs'

const told = (stderr, stdout = '', more = {}) => failure('railway ssh --service api', { code: 1, stdout, stderr, timedOut: false, ...more }, 15)

test('a failed command carries the last lines that say what went wrong', () => {
  assert.equal(told('pg_restore: error: could not open input file\n'), 'railway ssh --service api exited with 1: pg_restore: error: could not open input file')
  const many = Array.from({ length: 9 }, (_, i) => `error: number ${i}`).join('\n')
  assert.equal(told(many), 'railway ssh --service api exited with 1: error: number 6 | error: number 7 | error: number 8')
  assert.equal(told('', 'sh: 1: cd: cannot cd to /app\n'), 'railway ssh --service api exited with 1: sh: 1: cd: cannot cd to /app')
  assert.equal(told('Connection closed by remote host', '', { code: null, timedOut: true }), 'railway ssh --service api did not finish within 15 minutes: Connection closed by remote host')
})

test('a failed command without a message says so', () => {
  assert.equal(told(' \n\n'), 'railway ssh --service api exited with 1 and wrote no message')
  assert.equal(told('ERR Using SSH key from file /home/someone/.ssh/railway.pub: some-name\n'), 'railway ssh --service api exited with 1 and wrote no message')
})

test('a line that is not clearly about a failure is counted, never shown', () => {
  const text = told('', 'row acct_01A file_01A abc 12\nDear An, here is my salary\n')
  assert.equal(text, 'railway ssh --service api exited with 1 and wrote 2 lines that are not shown, because they may hold personal data')
  assert.match(told('error: it broke\nDear An\n'), /exited with 1: error: it broke \(1 other line not shown\)$/)
})

test('keys, addresses, paths and quoted text never appear', () => {
  const secrets = {
    'error: cannot connect to postgres://legan:hunter2@db.example.com:5432/legan': ['hunter2', 'db.example.com'],
    'error: password=hunter2 was refused': ['hunter2'],
    'error: PGPASSWORD="two words" was refused': ['two', 'words'],
    'error: Authorization: Bearer abc.def was refused': ['abc.def'],
    'error: request to https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/deleteWebhook failed': ['123456789', 'AAHdq'],
    'error: token 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw is wrong': ['123456789', 'AAHdq'],
    'error: key sk-ant-oat01-Planted9 was refused': ['Planted9', 'sk-ant'],
    'error: Qm9keTpwbGFudGVkMTIz was refused': ['Qm9keTpw'],
    'error: an@khachhang.vn is unknown': ['khachhang'],
    'error: connect ECONNREFUSED 100.64.0.7:5432': ['100.64.0.7'],
    'error: connect ECONNREFUSED fd12:3456:789a::1:5432': ['fd12', '789a'],
    'error: no route to machine.tail1234.ts.net': ['tail1234', 'machine'],
    'error: no such file /home/someone/.ssh/id': ['someone'],
    'error: invalid input syntax for type json: "my salary is 10"': ['salary'],
    "error: bad value 'my salary is 10'": ['salary'],
    'error: bad value “my salary is 10”': ['salary'],
  }
  for (const [line, hidden] of Object.entries(secrets)) {
    const text = told(line)
    assert.match(text, /exited with 1: error: /, line)
    for (const secret of hidden) assert.ok(!text.includes(secret), `${secret} in ${text}`)
  }
})

test('the rows that Postgres quotes in its details are left out, over several lines', () => {
  const text = told([
    'pg_restore: error: COPY failed for table "channels_inbound": ERROR:  duplicate key value violates unique constraint "channels_inbound_pkey"',
    'DETAIL:  Failing row contains (1, private error text,',
    'second private error line',
    ').',
    'CONTEXT:  COPY channels_inbound, line 3: "private error"',
    'pg_restore: error: worker process failed',
  ].join('\n'))
  assert.equal(text, 'railway ssh --service api exited with 1: pg_restore: error: COPY failed for table "channels_inbound": ERROR: duplicate key value violates unique constraint "channels_inbound_pkey" | pg_restore: error: worker process failed (4 other lines not shown)')
})

test('of a log line only the event is shown', () => {
  const text = told('', '{"level":"error","event":"db.failed","error":{"message":"private words"}}\n')
  assert.equal(text, 'railway ssh --service api exited with 1: log error db.failed')
})

test('a very long line is cut', () => {
  assert.ok(told(`error: ${'word '.repeat(200)}`).length < 360)
})
