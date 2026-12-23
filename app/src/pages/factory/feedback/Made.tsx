import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'

export const Made = ({ words, theme }: { words: string; theme: string }) => <>{words} <a className="fb-toast-open" href={hrefTo(recordPath('theme', theme))}>Open</a></>
