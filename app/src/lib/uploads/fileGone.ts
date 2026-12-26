import { api } from '../remote/index.ts'

type Failure = { status?: number } | null | undefined

let scriptedGone: ((fileId: string) => Promise<boolean>) | null = null
export const scriptFiles = (fn: typeof scriptedGone): void => { scriptedGone = fn }
export const fileGone = (fileId: string): Promise<boolean> => scriptedGone?.(fileId) ?? api().files.text(fileId, { once: true }).then(() => false, (error: Failure) => error?.status === 404)
