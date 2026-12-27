const NO_COMPUTER = 'mach_00000000000000000000000000'
const PARTS = {
  '/factory': [['the Factory is off in its settings', data => data.enabled], ['builds are not open for it', data => data.mayBuild]],
  '/bot/state': [['Bot is not open for it', data => data.on]],
  [`/machines/${NO_COMPUTER}/hub/usage?from=2026-01-01`]: [['hubs are not open for it', data => data.error?.code !== 'hub_closed']],
}

export async function notReady(ask) {
  const missing = []
  for (const [path, parts] of Object.entries(PARTS)) {
    const { status, data } = await ask(path)
    if (![200, 403, 404].includes(status) || !data) throw new Error(`the server answered ${status} to ${path.split('?')[0]}; is the page signed in?`)
    missing.push(...parts.filter(([, isOpen]) => !isOpen(data)).map(([what]) => what))
  }
  return missing
}
