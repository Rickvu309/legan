const making = new Set<string>()

export async function oncePerFile(id: string, format: 'pdf' | undefined, make: (key: string) => Promise<void>) {
  const key = 'download-' + (format ?? 'original') + '-' + id
  if (making.has(key)) return
  making.add(key)
  try {
    await make(key)
  } finally {
    making.delete(key)
  }
}
