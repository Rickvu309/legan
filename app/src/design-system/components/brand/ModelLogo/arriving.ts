import { useEffect, useState } from 'react'

export function arriving<T>(load: () => Promise<T>): () => T | null {
  let here: T | null = null
  let loading: Promise<T> | null = null
  const arrive = () => (loading ??= load().then(came => (here = came)))
  return function useArrived() {
    const [shown, setShown] = useState(here !== null)
    useEffect(() => {
      if (here === null) void arrive().then(() => setShown(true))
    }, [shown])
    return here
  }
}
