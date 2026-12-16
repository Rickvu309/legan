// Cross-area entry points. An area assigns its implementation at module load,
// for example in src/pages/issue/index.jsx:  actions.newIssue = (opts) => openDialog(...)
// Callers use optional chaining: actions.newIssue?.()
export const actions = {
  newIssue: null,        // (opts?: { team, status, project, parent, mode: 'issue'|'chat'|'action' }) => void
  newProject: null,      // (opts?: { team, initiative }) => void
  newDocument: null,     // () => void, uses the current team or workspace
  workspaceMenu: null,   // (popover) => element, opened from the rail avatar (render <Menu anchor={popover.anchor} onClose={popover.close} .../>)
  homeMenu: null,        // (popover) => element, the "More" menu in the Home sidebar header
  teamMenu: null,      // add or open a team from Your teams
  moreMenu: null,        // (popover) => element, the "More" item in the Home sidebar
  commandMenu: null,     // () => void, Cmd+K
  shortcuts: null,       // () => void, "?" help
  NotFound: null,        // component shown for unknown routes (2.73)
  startWork: null,       // ({ issue, prompt, project, document }) => agent session id: delegate an issue to Legan, or start from Work
  askLegan: null,        // (prompt?: string, context?) => true when the agent panel opened
}
