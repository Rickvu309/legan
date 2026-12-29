const FROM_THE_SESSION = /^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX|LEGAN|ACCEPTANCE|GROK|XAI)/i
const SIGN_IN = /^(?:(?:ANTHROPIC|OPENAI)_.*|CLAUDE_CONFIG_DIR|CODEX_HOME)$/i

export const cleanEnv = (env = process.env, { real = false } = {}) => Object.fromEntries(Object.entries(env).filter(([name]) => !FROM_THE_SESSION.test(name) || (real && SIGN_IN.test(name))))
