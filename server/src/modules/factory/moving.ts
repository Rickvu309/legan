import type { RunMove } from '../../../../shared/index.ts'

export const isOnTheMove = ({ moving }: { moving?: RunMove | null | undefined }): boolean => moving?.state === 'stopping' || moving?.state === 'starting'
