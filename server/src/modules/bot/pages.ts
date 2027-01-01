import { createHash } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Env } from '../../platform/index.ts'

const MAX_BODY_BYTES = 16 * 1024

export type Asks = { ask: string; effect: string; press: string }

export type Told = { title: string; text: string }

export const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

const STYLE = 'body{margin:0;min-height:100svh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;color:#1b1b1f;background:#fbfbfc}main{max-width:26rem;padding:2rem}h1{font-size:1.25rem;line-height:1.3;margin:0 0 .5rem}p{margin:0 0 1.25rem;color:#5c5c66}button{touch-action:manipulation;-webkit-tap-highlight-color:transparent;font:inherit;font-weight:500;min-height:44px;padding:0 1.25rem;border:0;border-radius:8px;color:#fff;background:#1b1b1f}button:active{opacity:.8}button:focus-visible{outline:2px solid #5b6ee1;outline-offset:2px}@media(prefers-color-scheme:dark){body{color:#f0f0f3;background:#141416}p{color:#a5a5b0}button{color:#141416;background:#f0f0f3}}'

const page = (title: string, text: string, more = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${title}</h1><p>${text}</p>${more}</main></body></html>`

const show = (ctx: Context<Env>, html: string, status: 200 | 413 = 200) =>
  ctx.html(html, status, {
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex',
  })

export function pressPage(app: Hono<Env>, path: string, asks: (token: string) => Asks, press: (token: string) => Promise<Told>): void {
  app.get(path, ctx => {
    const { ask, effect, press: button } = asks(ctx.req.query('t') ?? '')
    return show(ctx, page(ask, effect, `<form method="post"><button>${button}</button></form>`))
  })
  app.post(path, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: ctx => show(ctx as Context<Env>, page('This request is too large.', 'Nothing was changed.'), 413) }), async ctx => {
    const { title, text } = await press(ctx.req.query('t') ?? '')
    return show(ctx, page(title, text))
  })
}
