import './tokens/tokens.css'
import './foundations/base.css'
import './foundations/typography.css'
import './foundations/motion.css'
import './foundations/touch.css'
import './overlays/modality.ts'
import { provideIcons } from './icons/Icon.tsx'
import { signinIcons } from './icons/signin-icons.ts'

provideIcons(signinIcons)

export type SigninIcon = keyof typeof signinIcons

export { DesignSystemProvider } from './provider/DesignSystemProvider.tsx'
export { Text } from './components/primitives/Text/Text.tsx'
export { Stack, Inline } from './components/primitives/Stack/Stack.tsx'
export { Button } from './components/actions/Button/Button.tsx'
export { Input } from './components/forms/Input/Input.tsx'
export { Field } from './components/forms/Field/Field.tsx'
export { Checkbox } from './components/forms/Checkbox/Checkbox.tsx'
export { PrefixInput } from './components/forms/PrefixInput/PrefixInput.tsx'
export { Icon } from './icons/Icon.tsx'
export { Kbd } from './components/data-display/Kbd/Kbd.tsx'
export { Badge } from './components/data-display/Badge/Badge.tsx'
export { useHotkey } from './hooks/useHotkey.ts'
export { choices } from './hooks/choice.ts'
export { findsIn } from './foundations/fold.ts'
export { Spinner } from './components/feedback/Spinner/Spinner.tsx'
export { SettingsCard, SettingsRow } from './layout/SettingsList/SettingsList.tsx'
export { Popover, usePopover } from './overlays/Popover/Popover.tsx'
export { LeganLogo } from './components/brand/LeganLogo/LeganLogo.tsx'

import './foundations/press.css'
