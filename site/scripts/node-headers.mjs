const UNZIPPED = ['content-encoding', 'content-length']

export function nodeHeaders(response) {
  const cookies = response.headers.getSetCookie()
  return { ...Object.fromEntries([...response.headers].filter(([name]) => !UNZIPPED.includes(name))), ...(cookies.length ? { 'set-cookie': cookies } : {}) }
}
