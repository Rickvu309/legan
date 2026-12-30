import { confirmDialog, toast } from '../../design-system/index.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { STOPPING } from './hubFacts.ts'

export const stopUsing = (machine: string, name: string): void => void confirmDialog({
  title: `Stop ${name} from using this hub?`, body: STOPPING, confirm: 'Stop using',
  onConfirm: async () => {
    try {
      await hubCalls.stop(machine)
    } catch (error) {
      throw new Error(failedText(error, `Legan couldn’t stop this, so ${name} still uses the hub. Try again.`), { cause: error })
    }
    toast('Computer stopped using the hub')
  },
})

export async function cancelJoin(machine: string): Promise<string | null> {
  try {
    await hubCalls.stop(machine)
    return null
  } catch (error) {
    return failedText(error, 'Legan couldn’t cancel this. Try again.')
  }
}
