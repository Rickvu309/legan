import { useEffect, useState } from 'react'
import { remote } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import type { Access } from '../calls.ts'

type Answer = Pick<Access, 'mayBuild' | 'mayTest'>

let asked: Promise<Answer> | null = null
let known: Answer | null = null

function ask(): Promise<Answer> {
  if (remote() && asked) return asked
  const answer = factoryApi().access().catch((): Answer => {
    asked = null
    return {}
  }).then(may => {
    known = may
    return may
  })
  asked = answer
  return answer
}

function useAnswer(): Answer | null {
  const [may, setMay] = useState(() => (remote() ? known : null))
  useEffect(() => {
    let here = true
    void ask().then(answer => { if (here) setMay(answer) })
    return () => { here = false }
  }, [])
  return may
}

export function useBuildAnswer(): boolean | null {
  const answer = useAnswer()
  return answer && (answer.mayBuild ?? true)
}

export const useMayBuild = (): boolean => useBuildAnswer() ?? true

export const useMayTest = (): boolean => useAnswer()?.mayTest === true
