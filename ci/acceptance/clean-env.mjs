const FROM_THE_SESSION = /^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX|LEGAN|ACCEPTANCE)/i

export const cleanEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !FROM_THE_SESSION.test(name)))
