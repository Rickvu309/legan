import { Folded } from './Folded.tsx'
import { plainText } from './words.ts'

export const Claim = ({ text, lead }: { text: string; lead?: string }) => <Folded text={plainText(text)} lead={lead} />
