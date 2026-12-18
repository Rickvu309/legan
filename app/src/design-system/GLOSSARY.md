# Legan design system

Use these names for parts and states throughout Legan. The [design system guide](README.md) explains how to assemble and test them.

## Composition

| Term | Meaning | Example |
| --- | --- | --- |
| Atom | A single visual primitive or control | Checkbox |
| Molecule | A small group of controls that work together | Row |
| Organism | A complete section or specialized record | IssueRow |
| Template | A reusable arrangement of slots for a screen or flow | Collection |
| Page | A working screen that supplies real records and actions to those slots | My issues |

## Foundations

**Token**:
A named design value (a color, radius, shadow or easing) that parts refer to by its role, never by its look.
_Avoid_: Variable, constant, style value

**Accent**:
The single brand color, jade, used for the primary action, checked controls and keyboard focus.
_Avoid_: Brand color, primary color, green

**Surface**:
A background layer a part sits on. There are three: Shell, Panel and Raised.
_Avoid_: Background, layer, canvas

**Shell**:
The outermost Surface, the app's gray backdrop behind the Rail, Sidebar and Panel.
_Avoid_: App background, chrome

**Panel**:
The main content card that holds a page, and the Surface it provides.
_Avoid_: Main area, content card, page container

**Raised**:
The Surface of menus, dialogs, cards and buttons that sit above a Panel. Its color follows the theme.
_Avoid_: Card background, white, surface (on its own)

**Text role**:
One of four text emphasis levels: Heading, Body, Muted and Caption.
_Avoid_: Text color, gray, subtle

**Line**:
A one-pixel edge: a Rule between areas, a Separator inside a menu, or a Field edge around an input.
_Avoid_: Border, divider, stroke

## Interaction states

**Hover overlay**:
A translucent darkening laid over whatever is under a part while the pointer is on it. Rows and nav items use the light Row overlay; controls use the stronger Control overlay.
_Avoid_: Hover color, hover background, hover-a, hover-b

**Pressed**:
The state of a control that is toggled on or held down, such as the selected Tab or an open Agent button.
_Avoid_: Active, on, active tab

**Current**:
The state of the nav item or rail item for the page being viewed.
_Avoid_: Active, selected nav, highlighted

**Selected**:
A row or card picked for an action. Its fill is a light tint of Legan Green that stays visible when the pointer moves away, and touching selected rows merge into one block. A selected row also shows a checked box. A toggled control is Pressed, not Selected, and keeps a neutral fill.
_Avoid_: Checked, highlighted, active

**Focus ring**:
The thin Accent outline that marks the focused part during keyboard navigation only.
_Avoid_: Outline, focus border, focus state

**Halo**:
The round Hover overlay drawn under a tiny icon control (a status or priority icon) instead of a box around it.
_Avoid_: Hover pad, icon hover background

## Controls

**Control**:
Anything the user presses or changes: Button, Icon button, Tab, Segmented control, Chip, Toggle, Checkbox, Input.
_Avoid_: Widget, element, interactive

**Variant**:
The visual emphasis of a Control: primary, secondary, ghost, danger, and tinted for icon buttons on a Panel.
_Avoid_: Kind, tone, style, type, surface, subtle

**Control size**:
One of sm, md or lg; md is the 28px default.
_Avoid_: Size in pixels, small or medium or large, s24 or s32

**Icon button**:
A round Control that shows only an icon and always has a Tooltip naming it.
_Avoid_: Icon-only button, round button

**Segmented control**:
A gray track of two or three options where the chosen one is a raised white segment; it switches between views of the same content, such as Reading and Layout.
_Avoid_: Toggle group, switcher, button group, tabs

**Chip**:
A small pill that shows a value such as a Label, project or draft, optionally pressable.
_Avoid_: Pill, tag, badge, token

**Label**:
A colored category a user attaches to an issue, shown as a Chip with a dot.
_Avoid_: Tag, category

**Shortcut**:
The keyboard keys for an action, shown as small key caps next to it.
_Avoid_: Hotkey, keybinding, kbd

## Layout

**Frame**:
The template that arranges the Rail, Sidebar and main content. On narrow screens, the Sidebar opens over the content.
_Avoid_: Layout, shell (for the arrangement), chrome

**Collection**

The template that arranges a Panel header, Toolbar, filters, results and optional inspector. Results can be Rows, cards or a board.

**Form dialog**

The template that puts a form and its submit and cancel actions in a Dialog. The caller supplies the fields, validation and save action.

**Split view**:
The template that puts a main column and a Pane side by side, each in its own Panel. The main column keeps its width; the Pane takes the rest.
_Avoid_: Split pane, artifact sidebar, two-column layout

**Pane**:
The right side of a Split view, resized by dragging the edge between the two. Expanded, it fills the Split view and hides the main column; below 804px it covers the main column.
_Avoid_: Drawer, side panel, artifact sidebar, Sidebar (that is the left nav column)

**Rail**:
The narrow icon column on the far left for switching between Home, Inbox, Work, Reviews and Search.
_Avoid_: Navbar, dock, icon bar

**Sidebar**:
The resizable column of nav items between the Rail and the Panel. It can be hidden.
_Avoid_: Navbar, nav panel, left panel

**Peek**:
The Sidebar shown floating over a dimmed page while it is hidden.
_Avoid_: Flyout, drawer, overlay sidebar

**Toolbar**:
The row under the Panel header holding Tabs on the left and view tools on the right.
_Avoid_: Filter bar, action bar

**Group head**:
The gray heading above a set of Rows that names the group, counts it, collapses it and can add to it.
_Avoid_: Section header, group header, column head

**Row**:
One item in a list, 44px tall by default. Its title opens the item and an optional Checkbox selects it.
_Avoid_: List item, line, entry

**Issue row**

A Row that displays an Issue with its identifier, status, priority and the properties chosen for the current view.

**Sub-issue connector**:
The thin elbow line that ties a nested Row to its parent Row.
_Avoid_: Tree line, indent line

## Feedback and identity

**Empty state**:
What a Panel, list or section shows when it has nothing yet. Feature (drawing, title, body, actions) fills a page; compact (a centered caption, drawing optional) fills a pane; inline (one muted line) sits inside a section. Its drawings are the empty illustrations.
_Avoid_: Empty, blank state, zero state, placeholder

**Status**:
Where an issue is in its life (Backlog, Todo, In Progress, In Review, Done, Canceled), shown as a round icon.
_Avoid_: State, stage, progress

**Priority**:
How urgent an issue is (No priority, Urgent, High, Medium, Low), shown as a bar icon.
_Avoid_: Severity, importance

**Avatar**:
The round initials or picture that stands for a person or the agent.
_Avoid_: Profile picture, user icon

**Workspace avatar**:
The rounded square with initials that stands for a workspace.
_Avoid_: Workspace logo, org icon

**Legan logo**:
The Legan mark, a vessel shape, used for the agent and the product.
_Avoid_: Vessel, Legan icon, brand mark

## Overlays

**Overlay**:
Anything that appears above the Frame: Popover, Menu, Dialog, Toast, Tooltip, Peek.
_Avoid_: Modal (for all of them), layer, floating UI

**Popover**:
A Raised box anchored to the Control that opened it.
_Avoid_: Dropdown, floating panel

**Menu**:
A Popover listing actions or options the user picks from.
_Avoid_: Dropdown, context menu (unless it opens on right-click), select

**Dialog**:
A centered Raised box over a dimmed page that asks for a decision or input.
_Avoid_: Modal, popup, sheet

**Toast**:
A short message at the bottom right that confirms something happened.
_Avoid_: Notification, snackbar, alert

**Tooltip**:
A small Raised label that names a Control after the pointer rests on it.
_Avoid_: Tip, hint, title

**Command menu**:
The centered keyboard palette (`⌘ K`) for searching and running commands, supporting nested breadcrumb levels and chord shortcuts (`N then P`).
_Avoid_: Command palette, spotlight, quick switcher

**Context menu**:
A Menu opened at the pointer on right-click (`Shift+F10` from keyboard) for row or card actions.
_Avoid_: Right-click menu, popup menu

**Display popover**:
The view options Popover that switches List and Board layouts, grouping, ordering and visible fields.
_Avoid_: View settings, display menu

**Selection bar**:
The floating bottom bar that appears when one or more rows or cards are selected, offering bulk actions and Esc to clear.
_Avoid_: Bulk bar, action toast

**Shortcut sheet**:
The searchable reference Overlay (`?`) listing keyboard shortcuts by category.
_Avoid_: Cheatsheet, hotkeys dialog

**Date picker**:
The natural-language calendar Popover supporting quick presets ("Tomorrow", "Next Monday") and month selection.
_Avoid_: Calendar modal, date dropdown

## Extended controls and layout

**Split button**:
A primary or secondary Button joined to a chevron Menu trigger with a thin divider.
_Avoid_: Dropdown button, combo button

**Composer**:
The raised multi-line writing card used for Work prompts (with Chat/Code mode pills and model/environment selectors) and issue comments.
_Avoid_: Chat box, prompt input

**Filter bar**:
A row of active compound filter pills (`Field, is / is not, Value, ×`) with an Add filter Menu and Clear control.
_Avoid_: Filter strip, query bar

**Data table**

A set of named columns and records. A column header can sort its records. Group heads organize related records, and row menus offer actions by pointer, keyboard or touch. A table can stack labeled values on a narrow screen.

**Board**:
A horizontal set of status columns holding Raised issue cards, paired with a collapsible Hidden columns rail.
_Avoid_: Kanban, swimlanes

**Property list**:
The right-hand inspector of grouped Property sections (`Properties`, `Labels`, `Project`) on an Issue or Project detail page.
_Avoid_: Metadata sidebar, details panel

**Work**:
Legan's dedicated agent space (corresponding to Linear's Workbench), using the Legan logo and Legan Green accent.
_Avoid_: Workbench

**Health badge**:
A Project health indicator (`On track`, `At risk`, `Off track`, `No updates`) paired with a semantic glyph.
_Avoid_: Status pill, health tag

**Progress ring**:
A compact SVG completion ring showing percentage or fraction (`0/3`) progress on Issues and Projects.
_Avoid_: Donut chart, loader

**Diff view**:
A unified code change card showing additions, deletions and line numbers for Reviews and Work runs.
_Avoid_: Code diff, patch viewer

## Documentation

**Specimen**:
A display of a foundation (swatches, type scale, spacing, easing) used to document it.
_Avoid_: Sample, preview, example

**Story**:
One documented state of a part, rendered on its own.
_Avoid_: Example, demo, case

**Real page**:
A working app screen built only from the design system.
_Avoid_: Mockup, template, screen design
