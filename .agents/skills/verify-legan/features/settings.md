# Settings

A person renames the workspace and its address, edits their profile, and sets how Legan looks and notifies. Every settings page is a full page with its own sidebar, in four groups: My account, Workspace, Office and Factory. Members, Teams and Computers in that sidebar open `/members`, `/teams` and Router. Email and Telegram are under Bot.

## Sub-features

- `settings-workspace` renames the workspace and changes its URL.
- `settings-account` edits "Full name" and "Username".
- `settings-hidden` hides pages that need features the server does not have yet.

## How to get to it (user POV)

- The workspace menu, then "Workspace settings", or `/settings`.
- `/settings/workspace`, `/settings/account` (called "Profile"), `/settings/connections`. `/settings/members` leads to `/members`, `/settings/members/<id>` to `/person/<id>` and `/settings/teams` to `/teams`. A team's settings stay at `/settings/teams/<id>`.

## Driving it with verify-legan

Preconditions: a signed-in run.

- **Rename the workspace.** `node ci/verify.mjs drive <run> "go /settings/workspace" "fill textbox Workspace name = Verify Coffee" "press Enter" "see Workspace renamed"`. `steps.json` shows `PATCH /api/auth/workspace 200`.
- **Computers.** `"go /settings/agents/computer" "url /router"`. [connect-computer.md](./connect-computer.md) drives that page.
- **Account.** `"go /settings/account" "drawn" "find textbox Full name" "find textbox Username"`.
- **Hidden pages.** `"go /settings/billing" "url /workspace" "see-no Billing"`. The `hidden-pages` journey drives the rest.

## Gotchas

- The Profile page shows Legan's support address, and `evidence --check` refuses a folder that holds an address outside the test domains. A shot saves the names on the whole page, so take none there, cropped or not.
- Fields commit on Enter or when they lose focus. A picture taken before either shows an unsaved value.
- Only an owner can change the workspace name and address. Others see them as plain text.
- Changing the workspace URL changes every address after it. Read the new slug from the address bar, then use `open /<new-slug>/…`.
