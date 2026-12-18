# Sign in and first workspace

A person types an email address on `/login`, enters the six-digit code from the email, names a workspace, and lands in the app at `/<slug>`. A signed-out visit to a workspace address goes to `/login?next=…` first.

## Sub-features

- `sign-in-code` signs in with the code from the email.
- `sign-in-workspace` names the first workspace and sets its address.
- `sign-in-return` sends a signed-out visitor to `/login?next=…` and back after sign-in.
- `sign-out` logs out from the workspace menu.

## How to get to it (user POV)

- Open `legan.app/login`, or any workspace address while signed out.
- The landing page's primary action leads to `/login`.
- Log out: the workspace menu at the top of the rail, then "Log out".

## Driving it with verify-legan

Preconditions: a run that doctor passes.

- **Sign in a new account.** `node ci/verify.mjs drive <run> --fresh "sign-in" "shot home"`. It fills textbox "Email address", clicks "Continue with email", fills textbox "Sign-in code" with the code from the captured mail, fills "Workspace name" and clicks "Create workspace". `steps.json` shows `POST /api/auth/start 204`, `POST /api/auth/verify 200` and `POST /api/auth/workspace 201`, and the picture shows the app with the rail.
- **Second view.** `node ci/verify.mjs doctor <run>` prints `ok the saved session is signed in`.
- **Return after sign-in.** `node ci/verify.mjs drive <run> --fresh "open /<slug>/workbench" "url /login?next=" "shot redirected"`. The address holds `next=`.
- **Log out.** `node ci/verify.mjs drive <run> "go /workbench" "click button ~Workspace menu for" "click menuitem ~Log out" "url /login" "shot signed-out"`.

## Gotchas

- Typing six digits submits the code by itself. "Continue" may be gone before you click it; the `sign-in` step handles both.
- An account that already has a workspace skips the workspace step.
- The code never leaves the stack. It is read from the mail capture inside the step and is not printed or saved.
- `--fresh` starts a new account. Records from the old account are not visible to it.
