import { provideIcons } from './icons/Icon.tsx'
import { dialogIcons } from './icons/dialog-icons.ts'

provideIcons(dialogIcons)

export { Button } from './components/actions/Button/Button.tsx'
export { Spinner } from './components/feedback/Spinner/Spinner.tsx'
export { Dialog } from './overlays/Dialog/Dialog.tsx'
