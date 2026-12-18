# Settings

A person renames the workspace and its address, edits their profile, manages computers, and turns channels on. Workspace pages open as full pages; personal pages open in a "Settings" dialog.

## Sub-features

- `settings-workspace` renames the workspace and changes its URL.
- `settings-account` edits "Full name" and "Username".
- `settings-computers` lists computers and removes one.
- `settings-hidden` hides pages that need features the server does not have yet.

## How to get to it (user POV)

- The workspace menu, then "Workspace settings", or `/settings`.
- `/settings/workspace`, `/settings/account`, `/settings/agents/computer`, `/settings/members`, `/settings/connections`.

## Driving it with verify-legan

Preconditions: a signed-in run. Computers needs [connect-computer.md](./connect-computer.md) first.

- **Rename the workspace.** `node ci/verify.mjs drive <run> "go /settings/workspace" "fill textbox Workspace name = Verify Coffee" "press Enter" "see Workspace renamed"`. `steps.json` shows `PATCH /api/auth/workspace 200`.
- **Computers.** `"go /settings/agents/computer" "see Verify computer" "see Online" "shot computers"`.
- **Account.** `"go /settings/account" "find dialog Settings" "find textbox Full name" "shot account"`.
- **Hidden pages.** `"go /settings/billing"` lands elsewhere with a server; check with `see-no Billing`.

## Gotchas

- Fields commit on Enter or when they lose focus. A picture taken before either shows an unsaved value.
- Changing the workspace URL changes every address after it. Read the new slug from the address bar, then use `open /<new-slug>/…`.
