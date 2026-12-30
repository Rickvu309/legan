const Original = Date
const shift = Original.parse('2027-01-01T09:00:00+07:00') - Original.now()
const read = Original.now
const now = () => read() + shift
Original.now = now
globalThis.Date = new Proxy(Original, {
  construct: (target, args, next) => Reflect.construct(target, args.length ? args : [now()], next),
  apply: () => new Original(now()).toString(),
})
