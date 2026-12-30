const Original = Date
const shift = Original.parse('2027-01-01T09:00:00+07:00') - Original.now()
const now = () => Original.now() + shift
globalThis.Date = new Proxy(Original, {
  construct: (target, args, next) => Reflect.construct(target, args.length ? args : [now()], next),
  apply: () => new Original(now()).toString(),
  get: (target, key) => key === 'now' ? now : Reflect.get(target, key),
})
