import { useState } from 'react'
import { Button, toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import { refusalOf } from '../kit/refusal.ts'

export function GoOn({ hold }: { hold: string }) {
  const [asked, setAsked] = useState<string | null>(null)
  const go = async () => {
    setAsked(hold)
    try {
      await factoryApi().goOn(hold, { requestId: newRequestId('go-on') })
      toast('Legan goes on with the waiting builds')
    } catch (error) {
      setAsked(null)
      toast(refusalOf(error), { tone: 'error' })
    }
  }
  return <Button size="sm" loading={asked === hold} onClick={() => void go()}>Go on</Button>
}
