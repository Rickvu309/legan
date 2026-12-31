export function hearing(t, store, everyMs = 20) {
  const timer = setInterval(() => {
    const mark = store.waiting()
    if (mark && mark !== store.confirmed()) store.confirm(mark)
  }, everyMs).unref()
  t.after(() => clearInterval(timer))
}
