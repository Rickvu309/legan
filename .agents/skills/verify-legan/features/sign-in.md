# Sign in and first workspace

A person types an email address on `/login`, enters the six-digit code from the email, names a workspace, and lands in the app at `/<slug>/workspace`. A signed-out visit to a workspace address goes to `/login?next=…` first.

## Sub-features

- `sign-in-code` signs in with the code from the email.
- `sign-in-workspace` names the first workspace. Its address is made from the name, and a "Workspace address" field appears only when the server refuses that address.
- `sign-in-return` sends a signed-out visitor to `/login?next=…` and back after sign-in.
- `sign-out` logs out from the workspace menu.

## How to get to it (user POV)

- Open `legan.app/login`, or any workspace address while signed out.
- The landing page's "Log in" link leads to `/login`. Its primary action, "Get started", leads to `/signup`, which takes the same code.
- Log out: the workspace menu at the top of the rail, then "Log out".

## Driving it with verify-legan

Preconditions: a run that doctor passes.

- **Sign in a new account.** `node ci/verify.mjs drive <run> --fresh "sign-in" "shot home"`. It fills textbox "Email address", clicks "Continue with email", fills textbox "Sign-in code" with the code from the captured mail, fills "Workspace name" and clicks "Create workspace". `steps.json` shows `POST /api/auth/start 204`, `POST /api/auth/verify 200` and `POST /api/auth/workspace 201`, and the picture shows the app with the rail.
- **Second view.** `node ci/verify.mjs doctor <run>` prints `ok the saved session is signed in`.
- **Return after sign-in.** After a log out in the same drive, `"go /issues" "url /login?next=" "mail-later" "sign-in-here" "url /issues" "drawn" "shot returned"`. `mail-later` lets the limit on sign-in mail pass, and `sign-in-here` signs the same account in on the page that is open.
- **Log out.** `node ci/verify.mjs drive <run> "go /workspace" "click button ~Workspace menu" "click menuitem ~Log out" "url /login" "find textbox Email address" "shot signed-out"`.

## Gotchas

- Return to a page with the rail, such as `/issues`. `sign-in-here` waits for the rail, so on the welcome screen of `/work` it times out although the person is signed in.
- Typing six digits submits the code by itself. "Continue" may be gone before you click it; the `sign-in` step handles both.
- An account that already has a workspace skips the workspace step. A new account with an invitation is asked to join first; the `invitations` journey drives that.
- With the apps split over their own addresses, `legan.app` leads to a page to choose a product instead. The `move-split` journey drives that.
- The code never leaves the stack. It is read from the mail capture inside the step and is not printed or saved.
- `--fresh` starts a new account. Records from the old account are not visible to it.
