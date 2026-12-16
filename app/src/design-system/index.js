// The Legan design system: the only place pages import UI from.
// Import order is the CSS cascade order: tokens, foundations, layout, components, then shared interaction rules last.
import './tokens/tokens.css'
import './foundations/base.css'
import './foundations/typography.css'
import './foundations/motion.css'

// Provider (decouples design system from app state; supports Light/Dark theme)
export { DesignSystemProvider, useDesignSystem } from './provider/DesignSystemProvider.jsx'

export { copyText } from './foundations/clipboard.js'
export { LABEL_COLORS, AVATAR_COLORS, isHexColor } from './tokens/palette.js'

// Icons
export { Icon, registerIcons } from './icons/Icon.jsx'
export { icons } from './icons/icons.js'

// Primitives (Atoms)
export { Text } from './components/primitives/Text/Text.jsx'
export { Stack, Inline } from './components/primitives/Stack/Stack.jsx'
export { Divider } from './components/primitives/Divider/Divider.jsx'

// Actions
export { Button } from './components/actions/Button/Button.jsx'
export { IconButton } from './components/actions/IconButton/IconButton.jsx'
export { SplitButton } from './components/actions/SplitButton/SplitButton.jsx'
export { ButtonGroup } from './components/actions/ButtonGroup/ButtonGroup.jsx'

// Forms
export { Input, Textarea } from './components/forms/Input/Input.jsx'
export { ColorField, ColorSwatches } from './components/forms/ColorField/ColorField.jsx'
export { Field } from './components/forms/Field/Field.jsx'
export { Toggle } from './components/forms/Toggle/Toggle.jsx'
export { Checkbox } from './components/forms/Checkbox/Checkbox.jsx'
export { Select } from './components/forms/Select/Select.jsx'
export { PrefixInput } from './components/forms/PrefixInput/PrefixInput.jsx'
export { FilterBar, FilterMenu } from './components/forms/FilterBar/FilterBar.jsx'
export { Composer } from './components/forms/Composer/Composer.jsx'

// Navigation
export { Tabs } from './components/navigation/Tabs/Tabs.jsx'
export { SegmentedControl } from './components/navigation/SegmentedControl/SegmentedControl.jsx'

// Data display
export { Kbd } from './components/data-display/Kbd/Kbd.jsx'
export { Chip, LabelChip } from './components/data-display/Chip/Chip.jsx'
export { Badge } from './components/data-display/Badge/Badge.jsx'
export { Avatar, AvatarStack, WorkspaceAvatar, usePerson } from './components/data-display/Avatar/Avatar.jsx'
export { StatusIcon, statusLabel, STATUSES } from './components/data-display/Status/Status.jsx'
export { PriorityIcon, priorityLabel, PRIORITIES } from './components/data-display/Priority/Priority.jsx'
export { ProgressRing } from './components/data-display/ProgressRing/ProgressRing.jsx'
export { HealthBadge, HEALTH_STATES, healthLabel } from './components/data-display/HealthBadge/HealthBadge.jsx'
export { Sparkline } from './components/data-display/Sparkline/Sparkline.jsx'
export { RelationChip, RELATION_TYPES } from './components/data-display/RelationChip/RelationChip.jsx'
export { MentionChip } from './components/data-display/MentionChip/MentionChip.jsx'
export { ResourceLink } from './components/data-display/ResourceLink/ResourceLink.jsx'
export { CodeBlock, InlineCode } from './components/data-display/CodeBlock/CodeBlock.jsx'

// Disclosure & feedback
export { Collapse } from './components/disclosure/Collapse/Collapse.jsx'
export { EmptyState, EmptyChord } from './components/feedback/EmptyState/EmptyState.jsx'
export { EmptyIllustration, EMPTY_ILLUSTRATIONS } from './components/feedback/EmptyState/EmptyIllustrations.jsx'
export { Skeleton, SkeletonRow, SkeletonCard } from './components/feedback/Skeleton/Skeleton.jsx'
export { Spinner } from './components/feedback/Spinner/Spinner.jsx'
export { Banner } from './components/feedback/Banner/Banner.jsx'
export { Callout } from './components/feedback/Callout/Callout.jsx'

// Brand
export { LeganLogo } from './components/brand/LeganLogo/LeganLogo.jsx'

// Templates
export { Frame } from './templates/Frame/Frame.jsx'
export { Collection } from './templates/Collection/Collection.jsx'
export { FormDialog } from './templates/FormDialog/FormDialog.jsx'

// Layout
export { Rail } from './layout/Rail/Rail.jsx'
export { Panel, Crumbs } from './layout/Panel/Panel.jsx'
export { Row } from './layout/Row/Row.jsx'
export { IssueRow } from './layout/IssueRow/IssueRow.jsx'
export { GroupHead } from './layout/List/GroupHead.jsx'
export { Sidebar } from './layout/Sidebar/Sidebar.jsx'
export { Board, BoardColumn, BoardCard, BoardHiddenRail } from './layout/Board/Board.jsx'
export { PropertyList, PropertySection, PropertyRow } from './layout/PropertyList/PropertyList.jsx'
export { ActivityTimeline, ActivityItem } from './layout/ActivityTimeline/ActivityTimeline.jsx'
export { DataTable, ColumnHeader } from './layout/DataTable/DataTable.jsx'
export { SettingsSection, SettingsCard, SettingsRow, SettingsPage } from './layout/SettingsList/SettingsList.jsx'
export { DocumentCard, DocumentCardGrid } from './layout/DocumentCard/DocumentCard.jsx'
export { DiffView } from './layout/DiffView/DiffView.jsx'
export { WorkSessionItem, WorkSessionPreview, WorkSessionTree, WorkSessionGroup, WorkSessionFold, WorkSessionTip, WorkSpinner, RunStep, ApprovalCard } from './layout/WorkSession/WorkSession.jsx'
export { Timeline, TimelineRow, TimelineBar, MilestoneMarker } from './layout/Timeline/Timeline.jsx'

// Overlays
export { Popover, usePopover, place } from './overlays/Popover/Popover.jsx'
export { Menu } from './overlays/Menu/Menu.jsx'
export { ContextMenu } from './overlays/ContextMenu/ContextMenu.jsx'
export { Dialog } from './overlays/Dialog/Dialog.jsx'
export { OverlayHost, openDialog, closeDialog, toast, copyWithToast, useOverlay } from './overlays/OverlayHost/OverlayHost.jsx'
export { Tooltip } from './overlays/Tooltip/Tooltip.jsx'
export { HoverCard } from './overlays/HoverCard/HoverCard.jsx'
export { CommandMenu, CommandShortcut } from './overlays/CommandMenu/CommandMenu.jsx'
export { ShortcutSheet } from './overlays/ShortcutSheet/ShortcutSheet.jsx'
export { DisplayPopover } from './overlays/DisplayPopover/DisplayPopover.jsx'
export { SelectionBar } from './overlays/SelectionBar/SelectionBar.jsx'
export { DatePicker, DatePopover, parseDate, toDate, formatDate, DEFAULT_PRESETS } from './overlays/DatePicker/DatePicker.jsx'
export { exitGhost, useExit } from './overlays/exit.js'

// Hooks
export { useLayer } from './overlays/layers.js'
export { useHotkey } from './hooks/useHotkey.js'
export { useFlip } from './hooks/useFlip.js'
export { useDelayedPending } from './hooks/useDelayedPending.js'

import './foundations/utilities.css'
import './foundations/interaction.css'
