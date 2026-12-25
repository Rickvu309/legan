import { useWait } from '../../shell/wait/useWait.tsx'

export const useMissingDocument = (): string => useWait('linked documents', false) ? 'A linked document' : 'A document you can’t open'
