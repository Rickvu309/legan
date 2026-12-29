export function askBeforeClosing(unsaved: () => boolean) {
  const ask = (event: BeforeUnloadEvent) => { if (unsaved()) event.preventDefault() }
  addEventListener('beforeunload', ask)
  return () => removeEventListener('beforeunload', ask)
}
