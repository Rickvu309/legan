// The Legan design system: the only place pages import UI from.
// Import order is the CSS cascade order: tokens, foundations, layout, components, then shared interaction rules last.
import './tokens/tokens.css'
import './foundations/base.css'
import './foundations/motion.css'
import './layout/List/List.css'
import './components/forms/Input/Input.css'

// Icons
export { Icon, registerIcons } from './icons/Icon.jsx'
export { icons } from './icons/icons.js'

// Components
export { Button } from './components/actions/Button/Button.jsx'
export { IconButton } from './components/actions/IconButton/IconButton.jsx'
export { Kbd } from './components/data-display/Kbd/Kbd.jsx'
export { Chip, LabelChip } from './components/data-display/Chip/Chip.jsx'
export { Tabs } from './components/navigation/Tabs/Tabs.jsx'
export { SegmentedControl } from './components/navigation/SegmentedControl/SegmentedControl.jsx'
export { Toggle } from './components/forms/Toggle/Toggle.jsx'
export { Checkbox } from './components/forms/Checkbox/Checkbox.jsx'
export { Avatar, AvatarStack, WorkspaceAvatar, usePerson } from './components/data-display/Avatar/Avatar.jsx'
export { LeganLogo } from './components/brand/LeganLogo/LeganLogo.jsx'
export { StatusIcon, statusLabel, STATUSES } from './components/data-display/Status/Status.jsx'
export { PriorityIcon, priorityLabel, PRIORITIES } from './components/data-display/Priority/Priority.jsx'
export { Collapse } from './components/disclosure/Collapse/Collapse.jsx'
export { EmptyState } from './components/feedback/EmptyState/EmptyState.jsx'

// Layout
export { Panel, Crumbs } from './layout/Panel/Panel.jsx'
export { GroupHead } from './layout/List/GroupHead.jsx'
export { Sidebar } from './layout/Sidebar/Sidebar.jsx'

// Overlays
export { Popover, usePopover, place } from './overlays/Popover/Popover.jsx'
export { Menu } from './overlays/Menu/Menu.jsx'
export { Dialog } from './overlays/Dialog/Dialog.jsx'
export { OverlayHost, openDialog, closeDialog, toast, useOverlay } from './overlays/OverlayHost/OverlayHost.jsx'
export { Tooltip } from './overlays/Tooltip/Tooltip.jsx'
export { exitGhost, useExit } from './overlays/exit.js'

// Hooks
export { useHotkey } from './hooks/useHotkey.js'

import './foundations/utilities.css'
import './foundations/interaction.css'
