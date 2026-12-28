import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'

const read = path => readFileSync(path, 'utf8')
const normalize = value => String(value ?? '').toLowerCase().replace(/[\s_.-]/g, '')

const EXTRA_CATALOG = {
  'provider/DesignSystemProvider.tsx': {
    title: 'Utilities/Provider',
    layer: 'Utilities',
    description: 'Configure theme, router links, people and workspace defaults for design system parts.',
    example: `import { DesignSystemProvider, useDesignSystem } from '../../design-system'\n\nexport default function Example({ children }) {\n  return <DesignSystemProvider theme="light">{children}</DesignSystemProvider>\n}`,
  },
  'foundations/clipboard.ts': {
    title: 'Utilities/Clipboard',
    layer: 'Utilities',
    description: 'Write plain text to the clipboard with a fallback for non-secure contexts.',
    example: `import { Button, copyText } from '../../design-system'\n\nexport default function Example() {\n  return <Button onClick={() => copyText('LEG-42')}>Copy ID</Button>\n}`,
  },
  'tokens/palette.ts': {
    title: 'Utilities/Palette',
    layer: 'Utilities',
    description: 'Shared label and avatar color palettes and hex color validation.',
    example: `import { LABEL_COLORS, AVATAR_COLORS, isHexColor } from '../../design-system'\n\nconst swatch = isHexColor(LABEL_COLORS[0]) ? LABEL_COLORS[0] : AVATAR_COLORS[0]`,
  },
  'overlays/exit.ts': {
    title: 'Hooks/Exit animation',
    layer: 'Hooks',
    description: 'Keep exiting overlays and ghost elements mounted until their CSS exit transition completes.',
    example: `import { useExit } from '../../design-system'\n\nexport default function Example({ open }) {\n  const { mounted, exiting } = useExit(open)\n  return mounted ? <div data-exiting={exiting || undefined} /> : null\n}`,
  },
  'overlays/layers.ts': {
    title: 'Hooks/Layers',
    layer: 'Hooks',
    description: 'Register an overlay in the Escape and outside-click stack so only the top layer dismisses.',
    example: `import { useLayer } from '../../design-system'\n\nexport default function Example({ open, onClose }) {\n  useLayer(open, onClose)\n  return null\n}`,
  },
  'hooks/useHotkey.ts': {
    title: 'Hooks/Hotkey',
    layer: 'Hooks',
    description: 'Bind single keys, modifier combos or chords while ignoring active text inputs.',
    example: `import { useHotkey } from '../../design-system'\n\nexport default function Example({ onCreate }) {\n  useHotkey('c', onCreate)\n  return null\n}`,
  },
  'hooks/useFlip.ts': {
    title: 'Hooks/Flip',
    layer: 'Hooks',
    description: 'Animate list and layout reorders smoothly using FLIP measurements.',
    example: `import { useRef } from 'react'\nimport { useFlip } from '../../design-system'\n\nexport default function Example({ items }) {\n  const ref = useRef(null)\n  useFlip(ref, items.map(item => item.id).join(','))\n  return <div ref={ref} />\n}`,
  },
  'hooks/useDelayedPending.ts': {
    title: 'Hooks/Delayed pending',
    layer: 'Hooks',
    description: 'Delay loading indicators briefly so fast actions do not flash a spinner.',
    example: `import { Spinner, useDelayedPending } from '../../design-system'\n\nexport default function Example({ busy }) {\n  const show = useDelayedPending(busy)\n  return show ? <Spinner /> : null\n}`,
  },
}

const CSS_CLASS_DOCS = {
  '.type-title': '24px semibold document or issue title with optical sizing.',
  '.type-reading': '15px comfortable body prose with relaxed leading.',
  '.type-section': '15px semibold section heading for timelines and panels.',
  '.type-editor-heading': '19px semibold heading inside rich document editors.',
  '.type-caption': '12px muted caption and event timestamp typography.',
  '.type-id': '13px tabular monospace-aligned issue identifier.',
  '.type-card-id': '12px tabular identifier for board cards.',
  '.spacer': 'Flexible flex: 1 spacer to push trailing actions apart.',
  '.sr-only': 'Visually hidden text available to screen readers.',
  '.halo': 'Circular hover highlight behind compact inline icon controls.',
}

const PART_SUMMARIES = {
  'Button': 'Action trigger with primary, secondary, ghost and danger kinds.',
  'IconButton': 'Compact icon-only button with an accessible label and tooltip.',
  'SplitButton': 'Primary action paired with an attached dropdown menu.',
  'ButtonGroup': 'Segmented row of joined action buttons.',
  'Input': 'Single-line text input and multiline auto-sizing Textarea.',
  'ColorField': 'Hex color input paired with shared palette swatches.',
  'Field': 'Form label, hint, required marker and validation error wrapper.',
  'Toggle': 'Accessible on/off switch for boolean preferences.',
  'Checkbox': 'Tri-state checkbox for row selection and forms.',
  'Select': 'Trigger pill opening a searchable radio Menu of options.',
  'PrefixInput': 'Text input with leading icon or text prefix, suffix and clear button.',
  'FilterBar': 'Active filter pills bar with operator toggles and add/clear actions.',
  'Composer': 'Message, comment or reply editor with mode switcher and Cmd+Enter submit.',
  'Tabs': 'Horizontal view switcher with counts and roving arrow-key focus.',
  'SegmentedControl': 'Compact pill or bar switcher for mutually exclusive modes.',
  'PageOutline': 'On this page outline of a long page that marks the section being read.',
  'PagerLinks': 'Previous and next page links at the end of a docs page.',
  'Cards': 'Two-column grid of linked cards, each with a title, an icon and one line.',
  'Kbd': 'Keyboard shortcut keycap formatted for macOS and Windows.',
  'Chip': 'Compact metadata pill with optional icon, dot or interactive click.',
  'Badge': 'Small inline count or status label badge.',
  'Avatar': 'Person, workspace or stacked avatar resolved from DesignSystemProvider.',
  'StatusIcon': 'Semantic workflow status glyph and label helpers.',
  'PriorityIcon': 'Issue priority level icon and label helpers.',
  'ProgressRing': 'Circular progress ring for sub-issues and milestones.',
  'HealthBadge': 'Project health pill for On track, At risk and Off track states.',
  'Sparkline': 'Compact inline progress trend line with optional target series.',
  'RelationChip': 'Linked issue pill showing parent, blocker or related status.',
  'MentionChip': 'Inline person or entity mention pill.',
  'ResourceLink': 'External document or URL attachment link chip.',
  'CodeBlock': 'Formatted code block with copy button and InlineCode.',
  'Steps': 'Numbered steps joined by a thin rule, each with a heading and body.',
  'Collapse': 'Animated disclosure container for collapsible list groups.',
  'EmptyState': 'Illustrated feature, compact or inline empty state with shortcut chords.',
  'Skeleton': 'Shimmer loading placeholders for rows, cards and text blocks.',
  'Spinner': 'Compact animated loading indicator.',
  'Banner': 'Full-width top notice banner for workspace or connection alerts.',
  'Callout': 'Inline informational, warning or error callout box.',
  'LeganLogo': 'Legan vessel brand mark.',
  'Frame': 'Top-level application shell with rail, sidebar and main panel.',
  'Collection': 'Standard list, table or board page template with header, tabs, search, tools and footer.',
  'FormDialog': 'Validated modal form dialog with Cancel and primary submit actions.',
  'DetailView': 'Two-column detail page with a 610px reading column and a 363px inspector that folds behind a toggle in narrow containers.',
  'ActionMenu': 'More button with its Menu: aria-haspopup, aria-expanded, focus return and click isolation inside clickable rows.',
  'ConfirmDialog': 'Confirmation dialog and confirmDialog helper: Enter confirms, Escape cancels, danger focuses Cancel, async onConfirm shows pending.',
  'Rail': 'Primary vertical workspace icon navigation rail.',
  'Panel': 'Main content surface with header bar, toolbar and scrollable body.',
  'Row': '44px interactive list row with checkbox selection, leading glyph and trailing metadata.',
  'IssueRow': 'Specialized issue list row with priority, aligned ID column, status, labels and assignee.',
  'GroupHead': 'Collapsible section header with glyph, count and quick-add button.',
  'Sidebar': 'Collapsible navigation sidebar with sections and responsive mobile drawer.',
  'Board': 'Horizontal kanban board with columns, cards and hidden columns rail.',
  'PropertyList': 'Right-hand detail inspector with grouped PropertySection and PropertyRow items.',
  'ActivityTimeline': 'Chronological feed of events and threaded comment cards.',
  'DataTable': 'Sortable table with group headers, context row actions and mobile stacking.',
  'SettingsList': '640px Linear settings column with SettingsPage, SettingsSection, SettingsCard and SettingsRow.',
  'DocumentCard': 'Preview card and responsive grid for workspace documents.',
  'DiffView': 'Unified or side-by-side text diff viewer.',
  'WorkSession': 'Agent run cards, step timeline, approval prompts and session tree.',
  'Timeline': 'Roadmap timeline rows, bars and milestone markers.',
  'Popover': 'Anchored floating surface with collision flipping and layer dismissal.',
  'Menu': 'Keyboard-navigable action menu with search, sections, checkmarks and submenus.',
  'ContextMenu': 'Right-click and Shift+F10 context menu wrapper around rows or cards.',
  'Dialog': 'Modal dialog with focus trap, Escape dismissal and footer actions.',
  'OverlayHost': 'Global host for openDialog, closeDialog, toast and copyWithToast.',
  'Tooltip': 'Delayed hover and focus hint with optional keyboard shortcut keycaps.',
  'HoverCard': 'Rich hover preview card anchored to a trigger.',
  'CommandMenu': 'Global Cmd+K searchable command palette.',
  'ShortcutSheet': 'Keyboard shortcut reference dialog.',
  'DisplayPopover': 'View options popover for list/board layout, grouping, ordering and visible fields.',
  'SelectionBar': 'Floating bottom bulk-action toolbar for selected items.',
  'DatePicker': 'Calendar date picker and preset popover.',
  'Icon': 'Shared SVG icon primitive backed by icons.js.',
}

const INTENTS = [
  { keywords: ['kanban', 'board', 'columns', 'cards', 'swimlane'], exports: ['Board', 'BoardColumn', 'BoardCard', 'BoardHiddenRail'] },
  { keywords: ['modal', 'dialog', 'popup', 'confirm', 'prompt', 'form'], exports: ['Dialog', 'FormDialog', 'ConfirmDialog', 'confirmDialog'] },
  { keywords: ['confirm', 'confirmation', 'delete', 'destructive', 'remove', 'archive', 'discard', 'areyousure'], exports: ['ConfirmDialog', 'confirmDialog'] },
  { keywords: ['more', 'kebab', 'overflow', 'ellipsis', 'rowactions', 'actionmenu', 'actions'], exports: ['ActionMenu'] },
  { keywords: ['detail', 'record', 'twocolumn', 'reading', 'inspector'], exports: ['DetailView'] },
  { keywords: ['dropdown', 'menu', 'context', 'options', 'picker', 'combobox', 'select'], exports: ['Menu', 'ActionMenu', 'ContextMenu', 'Select', 'Popover', 'FilterMenu', 'DisplayPopover', 'DatePopover'] },
  { keywords: ['bulk', 'multiselect', 'batch', 'selection'], exports: ['SelectionBar', 'Checkbox'] },
  { keywords: ['inspector', 'properties', 'metadata', 'details', 'attributes'], exports: ['DetailView', 'PropertyList', 'PropertySection', 'PropertyRow'] },
  { keywords: ['drawer', 'sidebar', 'nav', 'navigation', 'rail'], exports: ['Sidebar', 'Rail', 'Frame'] },
  { keywords: ['toast', 'notification', 'snackbar', 'alert', 'notice', 'warning', 'feedback'], exports: ['OverlayHost', 'toast', 'copyWithToast', 'Banner', 'Callout'] },
  { keywords: ['loading', 'spinner', 'shimmer', 'placeholder', 'pending', 'async', 'skeleton'], exports: ['Skeleton', 'SkeletonRow', 'SkeletonCard', 'Spinner', 'useDelayedPending'] },
  { keywords: ['hotkey', 'shortcut', 'keyboard', 'keybind', 'keys', 'command'], exports: ['useHotkey', 'Kbd', 'ShortcutSheet', 'CommandMenu', 'EmptyChord'] },
  { keywords: ['table', 'grid', 'spreadsheet', 'sortable', 'datagrid'], exports: ['DataTable', 'ColumnHeader'] },
  { keywords: ['empty', 'zero', 'blank', 'onboarding', 'nostate'], exports: ['EmptyState', 'EmptyChord', 'EmptyIllustration'] },
  { keywords: ['search', 'filter', 'query', 'find', 'facet'], exports: ['FilterBar', 'FilterMenu', 'PrefixInput', 'CommandMenu'] },
  { keywords: ['settings', 'preferences', 'config', 'configuration', 'account'], exports: ['SettingsPage', 'SettingsSection', 'SettingsCard', 'SettingsRow', 'Toggle'] },
  { keywords: ['comment', 'activity', 'timeline', 'feed', 'reply', 'composer', 'chat'], exports: ['ActivityTimeline', 'ActivityItem', 'Composer'] },
  { keywords: ['roadmap', 'gantt', 'milestone', 'schedule'], exports: ['Timeline', 'TimelineRow', 'TimelineBar', 'MilestoneMarker'] },
  { keywords: ['list', 'rows', 'issues', 'group', 'collapsible', 'accordion', 'disclosure'], exports: ['Collection', 'Row', 'IssueRow', 'GroupHead', 'Collapse'] },
  { keywords: ['tabs', 'switcher', 'segmented', 'breadcrumb', 'crumbs', 'header', 'page'], exports: ['Tabs', 'SegmentedControl', 'Panel', 'Crumbs', 'Collection'] },
  { keywords: ['button', 'action', 'cta', 'click', 'submit'], exports: ['Button', 'IconButton', 'SplitButton', 'ButtonGroup'] },
  { keywords: ['input', 'field', 'textarea', 'switch', 'toggle', 'color', 'date', 'calendar'], exports: ['Input', 'Textarea', 'Field', 'PrefixInput', 'Toggle', 'Checkbox', 'ColorField', 'DatePicker'] },
  { keywords: ['tag', 'pill', 'chip', 'badge', 'label', 'status', 'priority', 'health', 'avatar', 'progress', 'chart', 'sparkline', 'code', 'diff'], exports: ['Chip', 'LabelChip', 'Badge', 'StatusIcon', 'PriorityIcon', 'HealthBadge', 'Avatar', 'AvatarStack', 'ProgressRing', 'Sparkline', 'CodeBlock', 'DiffView'] },
  { keywords: ['tooltip', 'hover', 'preview', 'hint'], exports: ['Tooltip', 'HoverCard'] },
  { keywords: ['copy', 'clipboard'], exports: ['copyText', 'copyWithToast'] },
  { keywords: ['docs', 'documentation', 'steps', 'howto', 'outline', 'toc', 'pager', 'cards', 'article'], exports: ['Steps', 'Step', 'PageOutline', 'PagerLinks', 'Cards', 'Card', 'Callout', 'Kbd'] },
  { keywords: ['typography', 'font', 'heading', 'prose', 'text', 'layout', 'spacing'], exports: ['Text', 'Stack', 'Inline', 'Divider', '.type-title', '.type-reading', '.type-section', '.type-caption', '.type-id'] },
]

const ICON_TAGS = {
  addReaction: ['emoji', 'react', 'smile', 'feedback'],
  agent: ['ai', 'assistant', 'legan', 'bot'],
  agentPanel: ['ai', 'drawer', 'assistant', 'panel'],
  alert: ['warning', 'caution', 'attention', 'notice'],
  alertCircle: ['error', 'warning', 'danger', 'issue'],
  arrowLeft: ['back', 'previous', 'navigate', 'left'],
  arrowRight: ['next', 'forward', 'navigate', 'right', 'go'],
  attach: ['paperclip', 'upload', 'file', 'attachment'],
  automations: ['workflow', 'rules', 'trigger', 'bolt'],
  back: ['return', 'previous', 'arrow', 'undo'],
  bell: ['notification', 'alert', 'reminder', 'subscribe'],
  book: ['docs', 'documentation', 'guide', 'read'],
  bot: ['ai', 'agent', 'legan', 'automation'],
  calendar: ['date', 'due', 'schedule', 'deadline'],
  caretDown: ['expand', 'dropdown', 'collapse', 'triangle'],
  caretRight: ['collapsed', 'chevron', 'tree', 'triangle'],
  chat: ['message', 'comment', 'conversation', 'discuss'],
  check: ['done', 'complete', 'tick', 'confirm', 'selected'],
  checkCircle: ['done', 'success', 'verified', 'approved'],
  checkSel: ['selected', 'checkbox', 'tick'],
  chevronDown: ['dropdown', 'select', 'expand', 'down'],
  chevronRight: ['next', 'drill', 'forward', 'right'],
  chevronUp: ['previous', 'collapse', 'up'],
  clock: ['time', 'history', 'recent', 'pending', 'schedule'],
  close: ['x', 'dismiss', 'cancel', 'clear', 'remove'],
  compose: ['edit', 'write', 'draft', 'duplicate', 'create'],
  computerAdd: ['device', 'machine', 'runner', 'connect'],
  connection: ['integration', 'sync', 'plug', 'api'],
  copy: ['duplicate', 'clipboard', 'clone'],
  customize: ['sliders', 'personalize', 'layout', 'sidebar'],
  details: ['inspector', 'sidebar', 'info', 'properties'],
  detailsTop: ['inspector', 'header', 'properties'],
  display: ['view', 'options', 'layout', 'columns', 'sliders'],
  docLink: ['attachment', 'document', 'reference'],
  docRow: ['document', 'page', 'note'],
  documents: ['docs', 'files', 'pages', 'notes', 'wiki'],
  draftDoc: ['draft', 'document', 'review'],
  edit: ['pencil', 'modify', 'rename', 'write'],
  file: ['document', 'page', 'record', 'sheet'],
  filter: ['funnel', 'refine', 'narrow', 'search'],
  finance: ['billing', 'money', 'invoice', 'payment', 'dollar'],
  folder: ['directory', 'group', 'collection', 'category'],
  gear: ['settings', 'preferences', 'config', 'options'],
  help: ['question', 'support', 'faq', 'info'],
  home: ['dashboard', 'start', 'overview'],
  info: ['information', 'about', 'help', 'details'],
  initiatives: ['goals', 'roadmap', 'strategy', 'okr'],
  insights: ['analytics', 'metrics', 'chart', 'stats', 'report'],
  issue: ['task', 'ticket', 'work', 'item'],
  issues: ['tasks', 'tickets', 'backlog', 'work'],
  keyboard: ['shortcuts', 'hotkeys', 'keys'],
  leave: ['logout', 'signout', 'exit'],
  link: ['url', 'chain', 'copy', 'share', 'hyperlink'],
  mail: ['email', 'message', 'inbox', 'envelope'],
  members: ['people', 'users', 'team', 'collaborators'],
  more: ['ellipsis', 'menu', 'actions', 'dots', 'overflow'],
  orderDirection: ['sort', 'order', 'ascending', 'descending'],
  pencil: ['edit', 'rename', 'write', 'modify'],
  people: ['users', 'members', 'team', 'directory'],
  person: ['user', 'assignee', 'owner', 'profile', 'account'],
  pin: ['sticky', 'bookmark', 'attach', 'favorite'],
  plus: ['add', 'new', 'create'],
  plusSmall: ['add', 'new', 'create', 'compact'],
  priorityHigh: ['priority', 'high', 'important'],
  priorityLow: ['priority', 'low'],
  priorityMedium: ['priority', 'medium', 'normal'],
  priorityNone: ['priority', 'none'],
  priorityUrgent: ['priority', 'urgent', 'critical'],
  project: ['cube', 'workspace', 'folder', 'deliverable'],
  projects: ['cubes', 'deliverables', 'portfolio'],
  railHome: ['home', 'navigation', 'rail'],
  railInbox: ['inbox', 'notifications', 'rail'],
  railReviews: ['reviews', 'approvals', 'rail'],
  railSearch: ['search', 'find', 'lookup', 'rail'],
  railSettings: ['settings', 'preferences', 'config', 'gear', 'rail'],
  railWorkbench: ['work', 'agent', 'sessions', 'rail'],
  reply: ['respond', 'thread', 'comment'],
  search: ['find', 'filter', 'lookup', 'magnifier'],
  search16: ['find', 'filter', 'lookup', 'magnifier'],
  selectCaret: ['dropdown', 'picker', 'select'],
  send: ['submit', 'post', 'deliver', 'arrow'],
  server: ['backend', 'host', 'infrastructure', 'runner'],
  shield: ['security', 'permissions', 'privacy', 'auth', 'lock'],
  sidebar: ['panel', 'drawer', 'toggle', 'layout'],
  sparkle: ['ai', 'magic', 'legan', 'generate', 'smart'],
  star: ['favorite', 'bookmark', 'save'],
  statusBacklog: ['status', 'backlog', 'unstarted'],
  statusCanceled: ['status', 'canceled', 'closed'],
  statusDone: ['status', 'done', 'completed', 'closed'],
  statusInProgress: ['status', 'progress', 'active', 'started'],
  statusInReview: ['status', 'review', 'pending'],
  statusTodo: ['status', 'todo', 'open'],
  statusTriage: ['status', 'triage', 'incoming'],
  tag: ['label', 'category', 'badge'],
  teamClient: ['team', 'client', 'group'],
  teamIssues: ['team', 'issues', 'tasks'],
  teamMarketing: ['team', 'marketing', 'group'],
  teamOps: ['team', 'operations', 'group'],
  teams: ['groups', 'departments', 'organization'],
  telegram: ['chat', 'messaging', 'channel', 'integration'],
  trash: ['delete', 'remove', 'bin', 'discard', 'destroy'],
  triage: ['intake', 'incoming', 'sort', 'inbox'],
  user: ['person', 'assignee', 'profile', 'unassigned'],
  vessel: ['brand', 'logo', 'legan'],
  views: ['table', 'saved', 'filters', 'list', 'layers'],
}

export function createParser(app) {
  const require = createRequire(join(app, 'package.json'))
  const { parse } = require('@babel/parser')
  return (code, sourceFilename) => parse(code, { sourceType: 'module', plugins: syntaxOf(sourceFilename), sourceFilename }).program
}

const CODE = /\.[jt]sx?$/
const STORY = /\.stories\.[jt]sx?$/
const syntaxOf = file => /\.tsx$/.test(file ?? '') ? ['jsx', 'typescript'] : /\.[cm]?ts$/.test(file ?? '') ? ['typescript'] : ['jsx']
const TYPED = new Set(['TSSatisfiesExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression'])
const untyped = node => TYPED.has(node?.type) ? untyped(node.expression) : node

function walkFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walkFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

function propKey(node) {
  if (!node) return null
  if (node.type === 'Identifier') return node.name
  if (node.type === 'StringLiteral') return node.value
  return null
}

function staticValue(node, source) {
  if (!node) return undefined
  switch (node.type) {
    case 'StringLiteral': return node.value
    case 'NumericLiteral': return node.value
    case 'BooleanLiteral': return node.value
    case 'NullLiteral': return null
    case 'TemplateLiteral':
      return node.expressions.length === 0 ? node.quasis[0].value.cooked : source.slice(node.start, node.end)
    case 'UnaryExpression':
      if (node.operator === '-' && node.argument.type === 'NumericLiteral') return -node.argument.value
      return source.slice(node.start, node.end)
    case 'ArrayExpression': {
      const items = node.elements.map(el => staticValue(el, source))
      return items.every(v => v !== undefined) ? items : source.slice(node.start, node.end)
    }
    case 'ObjectExpression': {
      const entries = node.properties
        .filter(p => p.type === 'ObjectProperty' && !p.computed)
        .map(p => [propKey(p.key), staticValue(p.value, source)])
      return Object.fromEntries(entries)
    }
    default:
      return source ? source.slice(node.start, node.end) : undefined
  }
}

function formatDefault(node, source) {
  if (!node) return undefined
  switch (node.type) {
    case 'StringLiteral': return JSON.stringify(node.value)
    case 'NumericLiteral': return String(node.value)
    case 'BooleanLiteral': return String(node.value)
    case 'NullLiteral': return 'null'
    case 'ArrayExpression': return node.elements.length === 0 ? '[]' : source.slice(node.start, node.end)
    case 'ObjectExpression': return node.properties.length === 0 ? '{}' : source.slice(node.start, node.end)
    default: return source.slice(node.start, node.end)
  }
}

function inferType(name, defaultNode) {
  if (defaultNode) {
    if (defaultNode.type === 'BooleanLiteral') return 'boolean'
    if (defaultNode.type === 'NumericLiteral') return 'number'
    if (defaultNode.type === 'StringLiteral') return 'string'
    if (defaultNode.type === 'ArrayExpression') return 'array'
    if (defaultNode.type === 'ObjectExpression') return 'object'
  }
  if (/^on[A-Z]/.test(name)) return 'function'
  if (/^(is|has|show|hide|disabled|loading|checked|selected|open|bare|inline|clearable|required|wrap|wide|flush|compact|contained|sortable|stackOnNarrow|showActions|autoFocus|autoSize|danger|pressed|faded|focused|selecting|truncate|tabular)$/.test(name)) return 'boolean'
  if (name === 'children') return 'ReactNode'
  if (name === 'className' || name === 'id' || name === 'title' || name === 'label' || name === 'ariaLabel' || name === 'aria-label' || name === 'placeholder' || name === 'href') return 'string'
  return 'any'
}

function declaredMembers(annotation, program) {
  let type = annotation?.typeAnnotation
  if (type?.type === 'TSTypeReference' && type.typeName?.type === 'Identifier') {
    const name = type.typeName.name
    const found = program.body.map(node => node.type === 'ExportNamedDeclaration' && node.declaration ? node.declaration : node)
      .find(node => (node.type === 'TSInterfaceDeclaration' || node.type === 'TSTypeAliasDeclaration') && node.id?.name === name)
    type = found?.type === 'TSInterfaceDeclaration' ? found.body : found?.typeAnnotation
  }
  const members = type?.type === 'TSTypeLiteral' ? type.members : type?.type === 'TSInterfaceBody' ? type.body : []
  return new Map(members.filter(m => m.type === 'TSPropertySignature' && m.typeAnnotation).map(m => [propKey(m.key), m]))
}

function extractObjectPatternProps(pattern, source, program) {
  if (pattern?.type === 'Identifier' && program) return [...declaredMembers(pattern.typeAnnotation, program)].map(([name, member]) => ({
    name,
    type: source.slice(member.typeAnnotation.typeAnnotation.start, member.typeAnnotation.typeAnnotation.end),
    default: undefined,
    required: !member.optional,
    description: '',
  }))
  if (!pattern || pattern.type !== 'ObjectPattern') return []
  const declared = program ? declaredMembers(pattern.typeAnnotation, program) : new Map()
  const props = []
  for (const item of pattern.properties) {
    if (item.type !== 'ObjectProperty') continue
    const name = propKey(item.key)
    if (!name) continue
    let defaultNode = null
    if (item.value.type === 'AssignmentPattern') defaultNode = item.value.right
    const member = declared.get(name)
    const written = member?.typeAnnotation.typeAnnotation
    props.push({
      name,
      type: written ? source.slice(written.start, written.end) : inferType(name, defaultNode),
      default: defaultNode ? formatDefault(defaultNode, source) : undefined,
      required: member ? !member.optional && !defaultNode : false,
      description: '',
    })
  }
  return props
}

function factoryResult(name, program) {
  const factory = program?.body.find(node => node.type === 'FunctionDeclaration' && node.id?.name === name)
  return factory?.body.body.find(statement => statement.type === 'ReturnStatement')?.argument ?? null
}

function unwrapComponentFn(expr, program) {
  if (!expr) return null
  if (expr.type === 'FunctionExpression' || expr.type === 'ArrowFunctionExpression') return expr
  if (expr.type === 'CallExpression') {
    const calleeName = expr.callee.type === 'Identifier' ? expr.callee.name
      : expr.callee.type === 'MemberExpression' ? expr.callee.property?.name : null
    if (calleeName === 'forwardRef' || calleeName === 'memo' || calleeName === 'assign') {
      return unwrapComponentFn(expr.arguments[0])
    }
    if (expr.callee.type === 'Identifier') return unwrapComponentFn(factoryResult(calleeName, program))
  }
  return null
}

function extractComponentProps(source, filePath, parse) {
  const program = parse(source, filePath)
  const map = new Map()
  for (const node of program.body) {
    if (node.type !== 'ExportNamedDeclaration' || !node.declaration) continue
    const decl = node.declaration
    if (decl.type === 'FunctionDeclaration' && decl.id) {
      map.set(decl.id.name, extractObjectPatternProps(decl.params[0], source, program))
    } else if (decl.type === 'VariableDeclaration') {
      for (const item of decl.declarations) {
        if (item.id.type !== 'Identifier') continue
        const fn = unwrapComponentFn(item.init, program)
        if (fn) map.set(item.id.name, extractObjectPatternProps(fn.params[0], source, program))
      }
    }
  }
  return map
}

function extractStoryMeta(source, filePath, parse) {
  const program = parse(source, filePath)
  const stories = []
  let metaObj = null
  const decls = new Map()
  for (const node of program.body) {
    if (node.type === 'VariableDeclaration') {
      for (const d of node.declarations) {
        if (d.id.type === 'Identifier' && untyped(d.init)?.type === 'ObjectExpression') decls.set(d.id.name, untyped(d.init))
      }
    }
    if (node.type === 'ExportDefaultDeclaration') {
      const declared = untyped(node.declaration)
      metaObj = declared.type === 'ObjectExpression' ? declared
        : declared.type === 'Identifier' ? decls.get(declared.name) : null
    }
    if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration?.type === 'VariableDeclaration') {
        for (const d of node.declaration.declarations) {
          if (d.id.type === 'Identifier' && d.id.name !== '__namedExportsOrder') stories.push(d.id.name)
        }
      } else if (node.declaration?.type === 'FunctionDeclaration' && node.declaration.id) {
        stories.push(node.declaration.id.name)
      } else if (node.specifiers?.length) {
        for (const spec of node.specifiers) {
          const name = spec.exported.name ?? spec.exported.value
          if (name && name !== '__namedExportsOrder') stories.push(name)
        }
      }
    }
  }
  if (!metaObj) return { description: '', component: null, argTypes: {}, stories }
  const field = (obj, name) => obj?.properties?.find(p => p.type === 'ObjectProperty' && !p.computed && propKey(p.key) === name)?.value
  const params = field(metaObj, 'parameters')
  const docs = params?.type === 'ObjectExpression' ? field(params, 'docs') : null
  const descObj = docs?.type === 'ObjectExpression' ? field(docs, 'description') : null
  const descNode = descObj?.type === 'ObjectExpression' ? field(descObj, 'component') : null
  const description = typeof staticValue(descNode, source) === 'string' ? staticValue(descNode, source) : ''
  const compNode = field(metaObj, 'component')
  const component = compNode?.type === 'Identifier' ? compNode.name : null
  const argTypesNode = field(metaObj, 'argTypes')
  const argTypes = {}
  if (argTypesNode?.type === 'ObjectExpression') {
    for (const prop of argTypesNode.properties) {
      if (prop.type !== 'ObjectProperty' || prop.computed || prop.value.type !== 'ObjectExpression') continue
      const key = propKey(prop.key)
      if (!key) continue
      const val = prop.value
      const tableNode = field(val, 'table')
      const disabled = tableNode?.type === 'ObjectExpression' && staticValue(field(tableNode, 'disable'), source) === true
      const optionsVal = staticValue(field(val, 'options'), source)
      const controlVal = staticValue(field(val, 'control'), source)
      const descVal = staticValue(field(val, 'description'), source)
      argTypes[key] = {
        disabled,
        options: Array.isArray(optionsVal) ? optionsVal : undefined,
        control: typeof controlVal === 'string' ? controlVal : controlVal?.type,
        description: typeof descVal === 'string' ? descVal : '',
      }
    }
  }
  return { description, component, argTypes, stories }
}

function firstSentence(text) {
  if (!text) return ''
  const clean = text.replace(/\s+/g, ' ').trim()
  const match = clean.match(/^(.+?[.!?])(?:\s|$)/)
  const line = match ? match[1] : clean
  return line.length > 110 ? line.slice(0, 107).toWellFormed().trimEnd() + '...' : line
}

function parseCssClasses(ds) {
  const result = []
  const sources = [
    { file: 'foundations/typography.css', title: 'Utilities/Typography', group: 'typography' },
    { file: 'foundations/utilities.css', title: 'Utilities/Classes', group: 'utilities' },
  ]
  for (const entry of sources) {
    const full = join(ds, entry.file)
    if (!existsSync(full)) continue
    const css = read(full)
    const names = [...new Set([...css.matchAll(/(\.(?:type-[a-z-]+|spacer|sr-only|halo))\b/g)].map(m => m[1]))]
    if (!names.length) continue
    result.push({
      title: entry.title,
      layer: 'Utilities',
      kind: 'css',
      exports: names,
      sourceFile: entry.file,
      description: entry.group === 'typography'
        ? 'Typography utility classes for titles, reading prose, sections, captions and tabular IDs.'
        : 'Layout and accessibility CSS classes (.spacer, .sr-only, .halo).',
      uses: [],
      usedBy: [],
      stories: [],
      classDocs: Object.fromEntries(names.map(name => [name, CSS_CLASS_DOCS[name] || 'Shared utility class.'])),
    })
  }
  return result
}

function mapExportLocations(app, parse) {
  const ds = join(app, 'src/design-system')
  const entry = join(ds, 'index.ts')
  const program = parse(read(entry), entry)
  const byExport = new Map()
  const byFile = new Map()
  for (const node of program.body) {
    if (node.type !== 'ExportNamedDeclaration' || !node.source || node.exportKind === 'type') continue
    const rel = node.source.value.replace(/^\.\//, '')
    const names = node.specifiers.map(s => s.exported.name ?? s.exported.value)
    if (!byFile.has(rel)) byFile.set(rel, [])
    byFile.get(rel).push(...names)
    for (const name of names) byExport.set(name, rel)
  }
  return { byExport, byFile }
}

export async function readFullCatalog(app, readParts, { details = true, layer } = {}) {
  const ds = join(app, 'src/design-system')
  const parse = createParser(app)
  const { byExport, byFile } = mapExportLocations(app, parse)
  const baseCatalog = readParts()
  const indexedExports = new Set()
  const items = []

  for (const [title, info] of Object.entries(baseCatalog)) {
    for (const exp of info.exports) indexedExports.add(exp)
    const partLayer = title.split('/')[0]
    if (layer && normalize(layer) !== normalize(partLayer)) continue
    const primaryFile = info.exports.map(exp => byExport.get(exp)).find(Boolean)
    const dir = primaryFile ? join(ds, dirname(primaryFile)) : null
    let storyMeta = { description: '', component: null, argTypes: {}, stories: [] }
    if (details && dir && existsSync(dir)) {
      const storyFile = readdirSync(dir).find(f => STORY.test(f))
      if (storyFile) {
        const fullStory = join(dir, storyFile)
        const storySrc = read(fullStory)
        if (storySrc.includes('description')) {
          storyMeta = extractStoryMeta(storySrc, fullStory, parse)
        }
      }
    }
    const shortName = title.split('/').at(-1)
    const fallbackSummary = PART_SUMMARIES[info.exports[0]] || PART_SUMMARIES[shortName] || `${shortName} component in ${partLayer}.`
    const description = storyMeta.description || fallbackSummary
    items.push({
      title,
      layer: partLayer,
      ...info,
      sourceFile: primaryFile || null,
      description: firstSentence(description),
      fullDescription: description,
      stories: storyMeta.stories,
    })
  }

  for (const [relFile, names] of byFile.entries()) {
    const missing = names.filter(name => !indexedExports.has(name))
    if (!missing.length) continue
    const meta = EXTRA_CATALOG[relFile] || {
      title: 'Utilities/' + relFile.replace(/\.[^.]+$/, '').split('/').at(-1),
      layer: 'Utilities',
      description: `Design system module ${relFile}.`,
    }
    items.push({
      title: meta.title,
      layer: meta.layer,
      id: null,
      exports: missing,
      uses: [],
      usedBy: [],
      example: null,
      sourceFile: relFile,
      description: firstSentence(meta.description),
      fullDescription: meta.description,
      stories: [],
      inlineExample: meta.example || null,
    })
  }

  items.push(...parseCssClasses(ds))
  return items
}

export function intentScore(part, intent) {
  const needle = normalize(intent)
  if (!needle) return 0
  const names = new Set(part.exports.map(normalize))
  let score = 0
  for (const group of INTENTS) {
    if (!group.exports.some(exp => names.has(normalize(exp)))) continue
    score += group.keywords.filter(kw => needle.includes(normalize(kw)) || normalize(kw).includes(needle)).length
  }
  return score
}

export function matchesIntent(part, intent) {
  const needle = normalize(intent)
  if (!needle) return true
  const matchedExports = new Set()
  for (const group of INTENTS) {
    if (group.keywords.some(kw => normalize(kw).includes(needle) || needle.includes(normalize(kw)))) {
      for (const exp of group.exports) matchedExports.add(normalize(exp))
    }
  }
  if (part.exports.some(exp => matchedExports.has(normalize(exp)))) return true
  return [part.title, part.description, ...part.exports].some(v => normalize(v).includes(needle))
}

export function findProductUsages(app, targetExports, parse, limit = 3) {
  const pagesDir = join(app, 'src/pages')
  const wanted = new Set(targetExports)
  if (!wanted.size || limit === 0) return []
  const names = [...wanted]
  const files = walkFiles(pagesDir)
    .filter(f => CODE.test(f) && !STORY.test(f))
    .sort()
  const usages = []
  for (const file of files) {
    const source = read(file)
    if (!source.includes('design-system')) continue
    if (!source.includes('\\') && !names.some(name => source.includes(name))) continue
    let program
    try { program = parse(source, file) } catch { continue }
    for (const node of program.body) {
      if (node.type !== 'ImportDeclaration') continue
      const spec = node.source.value
      if (!spec.endsWith('/design-system') && !spec.endsWith('/design-system/index.ts')) continue
      const imported = node.specifiers
        .filter(s => s.type === 'ImportSpecifier')
        .map(s => s.imported.name ?? s.imported.value)
        .filter(name => wanted.has(name))
      if (imported.length) {
        usages.push({
          file: relative(app, file).split(sep).join('/'),
          line: node.loc.start.line,
          imports: imported,
        })
        if (usages.length === limit) return usages
      }
    }
  }
  return usages.slice(0, limit)
}

function mergeProps(sourceProps, argTypes) {
  const byName = new Map()
  for (const prop of sourceProps) byName.set(prop.name, { ...prop })
  for (const [name, meta] of Object.entries(argTypes)) {
    if (meta.disabled) {
      byName.delete(name)
      continue
    }
    const existing = byName.get(name) || { name, type: inferType(name, null), default: undefined, required: false, description: '' }
    if (meta.options) {
      existing.options = meta.options
      existing.type = meta.options.map(v => JSON.stringify(v)).join(' | ')
    } else if (meta.control) {
      const map = { boolean: 'boolean', text: 'string', number: 'number', range: 'number', object: 'object', color: 'string' }
      if (map[meta.control] && existing.type === 'any') existing.type = map[meta.control]
    }
    if (meta.description) existing.description = meta.description
    byName.set(name, existing)
  }
  return [...byName.values()]
}

export function introspectPart(app, part, requestedName, { details = true } = {}) {
  const ds = join(app, 'src/design-system')
  const parse = createParser(app)
  const requestedExport = part.exports.find(exp => normalize(exp) === normalize(requestedName)) || part.exports[0]
  const sourcePath = part.sourceFile ? join(ds, part.sourceFile) : null
  const source = sourcePath && existsSync(sourcePath) ? read(sourcePath) : ''

  if (part.kind === 'css') {
    const className = requestedExport.startsWith('.') ? requestedExport : '.' + requestedExport
    const code = part.title === 'Utilities/Typography'
      ? `<h1 className="${className.slice(1)}">Page title</h1>`
      : `<div className="${className.slice(1)}" />`
    return {
      title: part.title,
      layer: part.layer,
      description: part.classDocs?.[className] || part.description,
      importLine: 'Global CSS class from src/design-system (loaded by design-system entry)',
      exports: part.exports,
      props: part.exports.map(cls => ({
        name: cls,
        type: 'className',
        default: undefined,
        required: false,
        description: part.classDocs?.[cls] || '',
      })),
      stories: [],
      uses: [],
      usedBy: [],
      usages: [],
      docs: 'https://design.legan.app/?path=/docs/foundations-typography--docs',
      sourceFile: 'src/design-system/' + part.sourceFile,
      source,
      code,
    }
  }

  let storyMeta = { description: '', component: null, argTypes: {}, stories: [] }
  let description = part.fullDescription || part.description
  let sourceProps = []
  if (sourcePath && existsSync(sourcePath)) {
    const dir = dirname(sourcePath)
    const storyFile = readdirSync(dir).find(f => STORY.test(f))
    if (storyFile) {
      const fullStory = join(dir, storyFile)
      const storySrc = read(fullStory)
      storyMeta = extractStoryMeta(storySrc, fullStory, parse)
      if (part.id && storySrc.includes('description') && storyMeta.description) description = storyMeta.description
    }
    const allComponentProps = new Map()
    for (const file of readdirSync(dir).filter(f => CODE.test(f) && !STORY.test(f))) {
      const full = join(dir, file)
      try {
        for (const [k, v] of extractComponentProps(read(full), full, parse)) allComponentProps.set(k, v)
      } catch {}
    }
    sourceProps = allComponentProps.get(requestedExport)
      || allComponentProps.get(storyMeta.component)
      || allComponentProps.get(part.exports[0])
      || []
  }

  const useArgTypes = !storyMeta.component || storyMeta.component === requestedExport || !part.exports.some(exp => normalize(exp) === normalize(requestedName))
  const props = mergeProps(sourceProps, useArgTypes ? storyMeta.argTypes : {})
  const importExports = part.exports.filter(exp => !exp.startsWith('.'))
  const importLine = `import { ${importExports.join(', ')} } from '../../design-system'`
  const code = part.example
    ? read(join(app, '.storybook/examples', part.example))
      .replace(/(from\s+['"])\.\.\/\.\.\/src\/design-system(?=['"])/g, '$1../../design-system').trim()
    : (part.inlineExample || importLine)
  if (!details) return { props, source, code }

  const prioritizedExports = part.exports.some(exp => normalize(exp) === normalize(requestedName))
    ? [requestedExport]
    : part.exports
  const usages = findProductUsages(app, prioritizedExports, parse, 3)
  const fallbackUsages = usages.length || prioritizedExports.length === part.exports.length ? usages : findProductUsages(app, part.exports, parse, 3)

  return {
    title: part.title,
    layer: part.layer,
    id: part.id,
    description,
    importLine,
    exports: part.exports,
    props,
    stories: storyMeta.stories,
    uses: part.uses || [],
    usedBy: part.usedBy || [],
    usages: fallbackUsages,
    docs: part.id ? 'https://design.legan.app/?path=/docs/' + part.id : 'https://design.legan.app/',
    sourceFile: part.sourceFile ? 'src/design-system/' + part.sourceFile : null,
    source,
    code,
  }
}

function readSpecimenRoles(app, parse) {
  const roles = new Map()
  const categories = new Map()
  const specimensPath = join(app, 'src/design-system/docs/Specimens.tsx')
  const tokenValuesPath = join(app, 'src/design-system/docs/tokenValues.ts')

  const groupToCategory = {
    'Surfaces': 'surface',
    'Text': 'text',
    'Interaction': 'interaction',
    'Borders': 'border',
    'Actions': 'accent',
    'Status': 'status',
    'Feedback and labels': 'status',
    'Documents and overlays': 'surface',
    'Charts': 'color',
  }

  if (existsSync(specimensPath)) {
    const src = read(specimensPath)
    const program = parse(src, specimensPath)
    for (const node of program.body) {
      const decls = node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'VariableDeclaration'
        ? node.declaration.declarations
        : node.type === 'VariableDeclaration' ? node.declarations : []
      for (const decl of decls) {
        if (decl.id.type !== 'Identifier') continue
        const name = decl.id.name
        const val = staticValue(decl.init, src)
        if (name === 'COLORS' && Array.isArray(val)) {
          for (const group of val) {
            if (!Array.isArray(group) || !Array.isArray(group[1])) continue
            const cat = groupToCategory[group[0]] || 'color'
            for (const entry of group[1]) {
              if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
              roles.set(entry[0], entry[1])
              categories.set(entry[0], cat)
            }
          }
        } else if (name === 'sizes' && Array.isArray(val)) {
          for (const entry of val) {
            if (Array.isArray(entry) && typeof entry[0] === 'string') {
              roles.set(entry[0], entry[1])
              categories.set(entry[0], 'geometry')
            }
          }
        } else if (name === 'radii' && Array.isArray(val)) {
          for (const entry of val) {
            if (Array.isArray(entry) && typeof entry[0] === 'string') {
              roles.set(entry[0], entry[1] + ' radius')
              categories.set(entry[0], 'radius')
            }
          }
        } else if (name === 'shadows' && Array.isArray(val)) {
          for (const entry of val) {
            if (Array.isArray(entry) && typeof entry[0] === 'string') {
              roles.set(entry[0], entry[1] + ' elevation')
              categories.set(entry[0], 'shadow')
            }
          }
        }
      }
    }
  }

  if (existsSync(tokenValuesPath)) {
    const src = read(tokenValuesPath)
    const program = parse(src, tokenValuesPath)
    for (const node of program.body) {
      const decls = node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'VariableDeclaration'
        ? node.declaration.declarations : []
      for (const decl of decls) {
        if (decl.id.type !== 'Identifier') continue
        if (decl.id.name === 'curves' || decl.id.name === 'durations') {
          const val = staticValue(decl.init, src)
          if (Array.isArray(val)) {
            for (const entry of val) {
              if (Array.isArray(entry) && typeof entry[0] === 'string') {
                roles.set(entry[0], entry[1])
                categories.set(entry[0], 'motion')
              }
            }
          }
        }
      }
    }
  }

  return { roles, categories }
}

function classifyToken(name, fallbackCategories) {
  if (fallbackCategories.has(name)) return fallbackCategories.get(name)
  if (name.startsWith('--space-')) return 'spacing'
  if (name.startsWith('--r-')) return 'radius'
  if (name.startsWith('--shadow-')) return 'shadow'
  if (name.startsWith('--z-')) return 'z'
  if (name.startsWith('--ease-') || name.startsWith('--duration-') || name.startsWith('--speed-')) return 'motion'
  if (/^--(font|text|leading|weight|type|optical|features|tracking)-/.test(name)) return 'type'
  if (name === '--row-focus-edge') return 'border'
  if (/^--(hover|press|pressed|selected|current|row-highlight|row-focus|selection)/.test(name)) return 'interaction'
  if (/^--(rule|separator|field|hairline|control-off|tree-line|key-edge|selected-line|selected-edge)/.test(name)) return 'border'
  if (/^--(control|panel|toolbar|group|row|issue-key|rail|board|menu|command)-/.test(name)) return 'geometry'
  if (/^--(accent|destructive|on-accent)/.test(name)) return 'accent'
  if (/^--(status|urgent|review|pending|error|warning|skipped|idle|favorite)/.test(name)) return 'status'
  if (/^--(shell|panel|raised|group-surface|paper|viewer|scrim)/.test(name)) return 'surface'
  if (/^--(ink|heading|body|muted|caption|on-)/.test(name)) return 'text'
  return 'color'
}

function fallbackTokenRole(name, value, category) {
  if (name.startsWith('--space-')) return `Spacing step (${value})`
  if (name.startsWith('--z-')) return `Z-index layer ${name.slice(4)}`
  if (name.startsWith('--text-')) return `Font size ${name.slice(7)}`
  if (name.startsWith('--weight-')) return `Font weight ${name.slice(9)}`
  if (name.startsWith('--leading-')) return `Line height ${name.slice(10)}`
  if (name.startsWith('--font-')) return name === '--font-mono' ? 'Monospace font stack' : 'Primary UI font stack'
  if (name.startsWith('--type-')) return `Composite typography shorthand for ${name.slice(7)}`
  if (name.startsWith('--tracking-')) return `Letter spacing for ${name.slice(11)}`
  if (name.startsWith('--features-')) return `OpenType features for ${name.slice(11)}`
  if (name === '--optical-title') return 'Optical size axis for titles'
  if (name === '--ease-spring') return 'Spring easing curve'
  if (name === '--duration-spring') return 'Spring transition duration'
  if (name === '--row-focus') return 'Keyboard-focused row surface'
  if (name === '--row-focus-edge') return 'Keyboard-focused row border'
  if (name === '--selected-line') return 'Selected row divider'
  if (name === '--shadow-bar') return 'Floating toolbar shadow'
  if (name === '--group-glyph-gap') return 'Gap between group icon and label'
  if (name === '--issue-key-width') return 'Aligned width for issue IDs'
  return category[0].toUpperCase() + category.slice(1) + ' token'
}

function resolveCssValue(raw, map, seen = new Set()) {
  if (!raw || !raw.includes('var(')) return raw
  const resolved = raw.replace(/var\(\s*(--[a-z0-9-]+)\s*\)/gi, (_, ref) => {
    if (seen.has(ref) || !map.has(ref)) return `var(${ref})`
    const next = new Set(seen)
    next.add(ref)
    return resolveCssValue(map.get(ref), map, next)
  })
  const calc = resolved.match(/^calc\(\s*(-?[\d.]+)px\s*\+\s*(-?[\d.]+)px\s*\)$/i)
  if (calc) return `${parseFloat(calc[1]) + parseFloat(calc[2])}px`
  return resolved
}

export async function readSemanticTokens(app, readThemes) {
  const parse = createParser(app)
  const css = read(join(app, 'src/design-system/tokens/tokens.css'))
  const { shared, roles: themes } = readThemes(css)
  const { roles, categories } = readSpecimenRoles(app, parse)
  const lightMap = new Map([...shared, ...themes.light])
  const darkMap = new Map([...shared, ...themes.dark])
  const items = []

  for (const [name, value] of shared) {
    const resolved = resolveCssValue(value, lightMap)
    const category = classifyToken(name, categories)
    const role = roles.get(name) || fallbackTokenRole(name, resolved, category)
    items.push({
      name,
      value,
      ...(resolved !== value ? { resolved } : {}),
      category,
      role,
    })
  }
  for (const [name, light] of themes.light) {
    const dark = themes.dark.get(name)
    const resolvedLight = resolveCssValue(light, lightMap)
    const resolvedDark = resolveCssValue(dark, darkMap)
    const category = classifyToken(name, categories)
    const role = roles.get(name) || fallbackTokenRole(name, resolvedLight, category)
    items.push({
      name,
      light,
      dark,
      ...(resolvedLight !== light ? { resolvedLight } : {}),
      ...(resolvedDark !== dark ? { resolvedDark } : {}),
      category,
      role,
    })
  }
  return items
}

export const TOKEN_CATEGORIES = [
  'surface', 'text', 'border', 'interaction', 'accent', 'status',
  'spacing', 'type', 'radius', 'shadow', 'z', 'motion', 'geometry', 'color',
]

export function filterTokens(list, query = '', category) {
  if (category && !TOKEN_CATEGORIES.includes(category.toLowerCase())) {
    throw new Error('Use --category ' + TOKEN_CATEGORIES.join(', ') + '.')
  }
  const cat = category?.toLowerCase()
  const raw = query.trim().toLowerCase()
  return list.filter(token => {
    if (cat && token.category !== cat) return false
    if (!raw) return true
    const haystack = [
      token.name,
      token.category,
      token.role,
      token.value,
      token.resolved,
      token.light,
      token.dark,
      token.resolvedLight,
      token.resolvedDark,
    ].filter(Boolean).map(v => String(v).toLowerCase())
    if (haystack.some(v => v.includes(raw))) return true
    if (/^#?[0-9a-f]{6}$/i.test(raw)) {
      const hex = raw.startsWith('#') ? raw : '#' + raw
      return haystack.some(v => v.includes(hex))
    }
    return false
  })
}

export function searchSemanticIcons(iconNames, query = '') {
  const raw = query.trim().toLowerCase()
  const norm = normalize(raw)
  const catalog = iconNames.map(name => ({
    name,
    tags: ICON_TAGS[name] || [],
  }))
  if (!raw) return catalog
  return catalog.filter(entry =>
    entry.name.toLowerCase().includes(raw)
    || normalize(entry.name).includes(norm)
    || entry.tags.some(tag => tag.toLowerCase().includes(raw) || normalize(tag).includes(norm)),
  )
}
