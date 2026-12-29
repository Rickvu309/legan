export const JOINER = '\u2060'
const OPENS = 'Here is what Legan asks of you in this folder.\n\n'
const ALONE = /(?<![A-Za-z0-9])@|@(?![A-Za-z0-9])/g

export const grokPrompt = text => OPENS + text.replace(ALONE, `@${JOINER}`)

export const isSigned = text => new RegExp(ALONE.source).test(text)

export const readLine = line => line.includes(JOINER) || line.includes('\\u2060')
  ? JSON.parse(line, (_key, value) => typeof value === 'string' ? value.replaceAll(JOINER, '') : value)
  : JSON.parse(line)
