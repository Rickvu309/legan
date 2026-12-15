// Cross-area entry points. An area assigns its implementation at module load,
// for example in src/pages/issue/index.jsx:  actions.newIssue = (opts) => openDialog(...)
// Callers use optional chaining: actions.newIssue?.()
export const actions = {
  newIssue: null,        // (opts?: { team, status, project, parent, mode: 'issue'|'chat'|'action' }) => void
  newProject: null,      // () => void, opens the new project dialog
  workspaceMenu: null,   // (popover) => element, opened from the rail avatar (render <Menu anchor={popover.anchor} onClose={popover.close} .../>)
  homeMenu: null,        // (popover) => element, the "More" menu in the Home sidebar header
  moreMenu: null,        // (popover) => element, the "More" item in the Home sidebar
  commandMenu: null,     // () => void, Cmd+K
  shortcuts: null,       // () => void, "?" help
  NotFound: null,        // component shown for unknown routes (2.73)
  askLegan: null,        // (prompt?: string, context?) => void, opens the agent panel / workbench
}
