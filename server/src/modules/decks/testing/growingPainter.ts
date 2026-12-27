const STEP = 8_000_000
const MOST = 80
const held: Uint8Array[] = []

function grow() {
  const growing = setInterval(() => {
    if (held.push(new Uint8Array(STEP).fill(1)) >= MOST) clearInterval(growing)
  }, 5)
}

process.send = () => {
  if (!held.length) grow()
  return true
}
