import { z } from 'zod'

// A value that must never reach a log line, an error message or a response. It prints as [secret].
export class Secret<T> {
  readonly #value: T
  constructor(value: T) {
    this.#value = value
  }
  reveal(): T {
    return this.#value
  }
  toString(): string {
    return '[secret]'
  }
  toJSON(): string {
    return '[secret]'
  }
  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[secret]'
  }
}

const secret = z.string().min(1).transform(value => new Secret(value))

const schema = z.object({
  DATABASE_URL: secret,
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  // The browser origin allowed to send mutations, for example https://legan.app.
  SITE_ORIGIN: z.url().transform(url => new URL(url).origin),
  FILES_DIR: z.string().min(1).default('data/files'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // Set in deployment: the legan.app Worker sends it as x-legan-edge, so nothing reaches the backend around Cloudflare.
  EDGE_SECRET: z
    .string()
    .optional()
    .refine(value => !value || value.length >= 32, 'must be at least 32 characters')
    .transform(value => (value ? new Secret(value) : null)),
})

export type Config = {
  databaseUrl: Secret<string>
  port: number
  siteOrigin: string
  filesDir: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  // null when unset (tests, local): then no request is checked.
  edgeSecret: Secret<string> | null
}

// Parses the environment once, at start. A bad value stops the process with every problem listed, values left out.
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const problems = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
    throw new Error(`Invalid environment. ${problems.join('; ')}`)
  }
  const e = parsed.data
  return { databaseUrl: e.DATABASE_URL, port: e.PORT, siteOrigin: e.SITE_ORIGIN, filesDir: e.FILES_DIR, logLevel: e.LOG_LEVEL, edgeSecret: e.EDGE_SECRET }
}
