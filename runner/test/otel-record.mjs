const size = n => { const out = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) + 128); return Buffer.from([...out, n]) }
const field = (number, value) => { const bytes = Buffer.from(value); return Buffer.concat([size(number * 8 + 2), size(bytes.length), bytes]) }
const attribute = ([key, value]) => field(6, Buffer.concat([field(1, key), field(2, field(1, value))]))

export const logsOf = (...events) => field(1, field(2, Buffer.concat(events.map(({ event = 'grok_code.auth', ...attributes }) =>
  field(2, Buffer.concat([field(12, event), ...Object.entries(attributes).map(attribute)])))))).toString('base64')
