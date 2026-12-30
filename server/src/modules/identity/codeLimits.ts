import { isIPv6 } from 'node:net'
import type { Context } from 'hono'
import type { Env, Platform, Queryable } from '../../platform/index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const UNUSED_CODES = 10
const DAILY_MAIL_WARNING = 50
const WARNING_INTERVAL = DAY
const EMAIL_LIMITS = [
  { window: MINUTE, max: 1 },
  { window: HOUR, max: 5 },
]
const CLIENT_LIMITS = [
  { window: MINUTE, max: 10 },
  { window: HOUR, max: 50 },
]

export function clientAddress(c: Context<Env>): string {
  const ip = c.req.header('x-legan-client-ip')?.trim() ?? ''
  if (!isIPv6(ip)) return ip
  const address = new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1)
  const [left = '', right = ''] = address.split('::')
  const head = left ? left.split(':') : []
  const tail = right ? right.split(':') : []
  const words = [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail]
  if (words.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return words.slice(6).flatMap(word => {
      const value = parseInt(word, 16)
      return [value >> 8, value & 255]
    }).join('.')
  }
  return words.slice(0, 4).join(':') + '::/64'
}

type Attempt = { created_at: Date; closed_reason: string | null }

function retryAfter(rows: Pick<Attempt, 'created_at'>[], limits: typeof EMAIL_LIMITS, now: number): number {
  let wait = 0
  for (const { window, max } of limits) {
    const blocking = rows[max - 1]
    if (blocking) wait = Math.max(wait, blocking.created_at.getTime() + window - now)
  }
  return wait
}

export async function codeWait(tx: Queryable, address: string, clientHash: Buffer | null, now: number) {
  const { rows } = await tx.query<Attempt>(
    `select created_at, closed_reason from identity_sign_ins where email = $1 and created_at > $2 order by created_at desc`,
    [address, new Date(now - DAY)],
  )
  let wait = retryAfter(rows, EMAIL_LIMITS, now)
  const sent = rows.filter(row => row.closed_reason !== 'unsent')
  const tenth = sent[UNUSED_CODES - 1]
  if (tenth && !sent.slice(0, UNUSED_CODES).some(row => row.closed_reason === 'used')) {
    const until = Math.min(tenth.created_at.getTime() + DAY, sent[0]!.created_at.getTime() + HOUR)
    wait = Math.max(wait, until - now)
  }
  let network = 0
  if (clientHash) {
    const byClient = await tx.query<{ created_at: Date }>(`select created_at from identity_sign_ins where client_hash = $1 and created_at > $2 order by created_at desc`, [clientHash, new Date(now - HOUR)])
    network = retryAfter(byClient.rows, CLIENT_LIMITS, now)
  }
  if (!wait && !network) return null
  return { retryAfter: Math.ceil(Math.max(wait, network) / 1000), limit: network > wait ? 'network' : 'email' }
}

export function mailVolume({ clock, db, log }: Platform) {
  let nextWarning = 0
  return async () => {
    const now = clock.now().getTime()
    if (now < nextWarning) return
    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count from identity_sign_ins where created_at > $1 and closed_reason is distinct from 'unsent'`,
      [new Date(now - DAY)],
    )
    const count = rows[0]?.count ?? 0
    if (count >= DAILY_MAIL_WARNING && now >= nextWarning) {
      nextWarning = now + WARNING_INTERVAL
      log.warn('identity.sign_in_volume', { count })
    }
  }
}
