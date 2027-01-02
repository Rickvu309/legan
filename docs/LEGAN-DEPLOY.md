# Deploying the Legan backend

Use `node ci/ops.mjs status`, `deploy`, `move`, `restart`, `rollback`, `backup`, and `drill` from a clean checkout of `main`. Never paste secrets into commands, files, PRs, or chat.

## External infrastructure

| Fact | Value |
| --- | --- |
| Railway project | `legan`, id `47929477-d4e1-42a9-98ef-73442ccab8e7`, environment `production` (Hobby plan: no automatic Railway backups; a timer runs `node ci/ops.mjs backup`, see section 4) |
| Services | `api` (`server/Dockerfile`, volume `api-files` at `/data`), `postgres` (Postgres 18, private network) |
| Backend origin | `https://api-production-cd61333c.up.railway.app` (`asia-southeast1`), configured in `site/wrangler.jsonc` |
| Cloudflare Worker | `legan-web` on `legan.app`, `www.legan.app` (sends people to `legan.app`), `office.legan.app`, `task.legan.app` (Office's old address, see Lead task.legan.app to office.legan.app), `factory.legan.app`, `router.legan.app` and `bot.legan.app` (see Open the address of a product): one Worker, one backend, one database (see Move to task.legan.app); Email Routing catch-all on `in.legan.app` forwards to Worker (`wrangler.jsonc` intentionally omits `addresses`) |
| Docs Worker | `legan-docs` on `docs.legan.app` (custom domain), static assets from `docs-site/dist`, configured in `docs-site/wrangler.jsonc` |
| Lab Worker | `legan-lab` on `lab.legan.app` (custom domain), static assets from `site/dist-lab` and no Worker code, configured in `site/lab.wrangler.jsonc` |
| Design Worker | `legan-storybook` on `design.legan.app` (custom domain), static assets from `app/storybook-static` and no Worker code, configured in `app/wrangler.jsonc` |

## Tools

Install Railway CLI (`railway login`, link project `47929477-d4e1-42a9-98ef-73442ccab8e7`), Node 24 (`.node-version`), `openssl`, `gh`, `jq`, and Wrangler (`npx --yes wrangler@4.173.1 login`).

## Variables

| Variable | Where the value comes from | Secret |
| --- | --- | --- |
| `DATABASE_URL` | Set by `railway config apply` as reference to `postgres` | yes |
| `SITE_ORIGIN` | Set by `railway config apply` to `https://legan.app`. Install commands and Telegram hooks use it | no |
| `TASK_ORIGIN` | Set by `railway config apply` to `https://task.legan.app`; apply it only after that domain is live. At `legan.app` the server takes every address from `server/src/platform/products.json`; this value changes nothing there while the list has the same address. An address that the list lacks would be accepted too. A backend older than that list reads it, so it stays set for a rollback. Elsewhere it is the address that links in emails and Telegram messages open, and equals `SITE_ORIGIN` when it is not set | no |
| `FACTORY_ORIGIN` | Set by `railway config apply` to `https://factory.legan.app`; apply it only after that domain is live. Kept for a rollback, like `TASK_ORIGIN`. Elsewhere nobody can save at the Factory's address when it is not set | no |
| `INVITES_OPEN_FOR` | Set by hand on `api` to workspace ids separated by commas or `all`. An empty or unset value closes invitations everywhere. Owners and admins can still see and withdraw invitations. The server reads the setting when it starts. Except for `all`, a value that is not a workspace id stops the server from starting. Never write the value in this repository | no |
| `FACTORY_MEMBERS_FOR` | Set by hand on `api` to workspace ids separated by commas or `all`. An empty or unset value means only the owner of each workspace has the software factory, and nobody can give it to a member. In a listed workspace admins have it, and members have it when an owner or admin gives it to them. The server reads the setting when it starts. Except for `all`, a value that is not a workspace id stops the server from starting. Never write the value in this repository | no |
| `FACTORY_BUILDERS` | Set by hand on `api` to `all`, or to the ids of the workspaces that may build in the software factory, with commas between them. Not set or empty, nobody may build. Except for `all`, a value that is not an id stops the server from starting. The server reads it when it starts, and a build that still waits for a workspace taken off the list is stopped. Never write the value in this repository | no |
| `FACTORY_LIMIT_HOLD` | Set by hand on `api`: the ids of the workspaces whose waiting builds are held when a build of the same press on the same AI account stops at a plan limit, with commas between them. Not set or empty, every build starts and stops by itself. A value that is not an id stops the server from starting. The server reads it when it starts, and ends the holds of a workspace taken off the list. The way back is to empty the value. Go back to an older server version only when no run waits with the cause `plan_limit` any more. Never write the value in this repository | no |
| `WINDOWS_TRIES` | Set by hand on `api`, only for a try by hand: the ids of the workspaces whose Windows computers get documents and chats, with commas between them. Not set or empty, no Windows computer gets them, and the work waits and says why. A value that is not an id stops the server from starting. The server reads it when it starts. The app goes on saying that no work starts on Windows. Never write the value in this repository | no |
| `HOST` | Set by `railway config apply` to `0.0.0.0` | no |
| `FILES_DIR` | Set by `railway config apply` to `/data/files` | no |
| `LOG_LEVEL` | Set by `railway config apply` to `info` | no |
| `DECK_ENGINE` | `on` or `off`, in small letters; any other value stops the server from starting. When it is not set, the server's own default counts: `on`. `railway config apply` sets it to `on`. To go back, set it to `off` on `api` in Railway: the server restarts, new decks come from the old engine, and every deck stays readable. Change it in `.railway/railway.ts` too, or the next apply turns the engine on again | no |
| `ROUTER` | `on` or `off`, in small letters; any other value stops the server from starting. `on`: one rule on the server decides which AI account and computer each job uses. `off`: the request decides, as before the rule, and a computer has no limit of jobs at once. When it is not set, the server's own default counts: `on`. `railway config apply` sets it to `on`. To go back, set it to `off` on `api` in Railway: the server restarts, and a job that already has a target keeps it. Change it in `.railway/railway.ts` too, or the next apply turns the rule on again | no |
| `GROK_BUILD` | Set on `api` in Railway. The default `off` closes Grok Build for everyone. With `list`, only workspaces in `GROK_BUILD_ACCOUNTS` can use it. With `on`, listed workspaces keep access and other workspaces qualify when the workspace and the account of the person who starts the work were both created at or after the time in `GROK_BUILD_OPENS`. Any other value stops the server from starting. | no |
| `GROK_BUILD_ACCOUNTS` | Workspace IDs separated by commas. An empty list gives no exceptions. An invalid ID stops the server from starting. Keep the list out of the repository. | no |
| `GROK_BUILD_OPENS` | ISO 8601 timestamp with a time zone and up to millisecond precision. The server refuses to start if the time is invalid or if it is missing when `GROK_BUILD` is `on`. | no |
| `CODEX_OUTSIDE_TEXT` | `off`, `list` or `on`; default `off`; any other value stops the server from starting. Who may give Codex work with a file or text from someone else: nobody, the workspaces in `CODEX_OUTSIDE_TEXT_ACCOUNTS`, or everyone. A computer also needs the versions and the system in `outsideFrom` of `server/src/platform/agents/agentList.ts` | no |
| `CODEX_OUTSIDE_TEXT_ACCOUNTS` | Workspace ids (`acct_…`) with commas between them, read when `CODEX_OUTSIDE_TEXT` is `list`. The server reads it when it starts. Keep them out of the repository | no |
| `OWN_SOURCES` | `off`, `list` or `on`; default `off`; any other value stops the server from starting. Who may use an AI address with a key of their own, which they add on their computer with `legan source add`: nobody, the workspaces in `OWN_SOURCES_ACCOUNTS`, or everybody. Needs `ROUTER` on. Set it on `api` in Railway. For a workspace that may not use them, those addresses are on no page and no job is sent to one; work that was already sent to one waits and says why. Open it in this order: the parts that send jobs to such an address are live; `list`, with workspaces of our own only, until each kind has worked once with a real address; `sources: true` in `site/scripts/published.mjs` and `ownSources` in `docs-site/src/held.mjs`, with the site and the docs deployed; only then `on`. Switched on earlier, Privacy is untrue, because it doesn't yet say what Legan stores about an address. `railway config apply` leaves it alone | no |
| `OWN_SOURCES_ACCOUNTS` | Workspace ids (`acct_…`) with commas between them, read when `OWN_SOURCES` is `list`. The server reads it when it starts. Keep them out of the repository | no |
| `DECKS_WORKING`, `DECKS_AWAKE` | Defaults 2 and 8. How many deck calls run at once at the most, and how many idle deck processes stay ready. Each process holds about 240 MB | no |
| `DECK_MEMORY_MB` | Default 700. A deck process that passes it is ended, and the deck stays as it was before that call | no |
| `DECKS_TOGETHER_MB` | Default 1940. What all deck processes together may use. A running call counts with all of `DECK_MEMORY_MB`, an idle process with what it holds. Without room for a new call, the processes that have been idle longest end first; if that is not enough, the call waits its turn. With both defaults up to 2 calls run at once, in at most 2 processes: each run has its own, and showing, checking and exporting decks share one. For 3 at once set this to 2100 and `DECKS_WORKING` to 3, on a server with about 200 MB more. A value below `DECK_MEMORY_MB` stops the server from starting. Raise it only with a larger server: the default leaves about 200 MB of 8 GB beside the server, the file readers and the converters | no |
| `HUB` | `off`, `list` or `on`; default `off`; any other value stops the server from starting. Who may turn a hub on or join one: nobody, the workspaces in `HUB_ACCOUNTS`, or everybody. Set it on `api` in Railway. Off also stops the computers that joined already, and `railway config apply` leaves it alone | no |
| `HUB_ACCOUNTS` | Workspace ids (`acct_…`) with commas between them, read when `HUB` is `list`. Keep them out of the repository | no |
| `RUNNER_HOST` | Set by hand on `api`: the name at which this server serves connected computers without the Worker, for example `runner.legan.app`. There it answers only the requests of a runner that carry a valid device token, and 404 to everything else. Not set or empty, that name is served to nobody. It has to begin with `runner`. The server refuses to start when it doesn’t, when it is an address people open or the host of `BACKEND_ORIGIN`, or when `BACKEND_ORIGIN` is not set. The name needs a domain on `api` and a proxied DNS record with no Worker route | no |
| `RUNNER_HOST_TOLD` | `on` or `off`; default `off`; any other value stops the server from starting. `on`: computers are told of `RUNNER_HOST` by their polls at the usual address. Needs `RUNNER_HOST`. Turn it on only when that name answers. `off` brings every computer back to the usual address within the hour; to do it at once, also empty `RUNNER_HOST`, after this one | no |
| `MCP` | `off`, `list` or `on`; default `off`; any other value stops the server from starting. Who may connect an outside agent, such as Claude Code or Cursor: nobody, the workspaces in `MCP_ACCOUNTS`, or everybody. No agent can connect yet, whatever the value. Set it on `api` in Railway; `railway config apply` leaves it alone | no |
| `MCP_ACCOUNTS` | Workspace ids (`acct_…`) with commas between them, read when `MCP` is `list`; the server refuses to start when `MCP` is `list` and this is empty. A value that is not an id stops the server from starting. Keep them out of the repository | no |
| `MCP_HOST` | Set by hand on `api`: the name at which this server will serve outside agents without the Worker, for example `mcp.legan.app`. Nothing is served there yet. It has to begin with `mcp` and lie under `SITE_ORIGIN`. The server refuses to start when it doesn’t, when it is an address people open or the host of `BACKEND_ORIGIN`, or when `BACKEND_ORIGIN` is not set | no |
| `SUBAGENTS` | `off`, `list` or `on`; default `off`; any other value stops the server from starting. Whose agents may find, read, message and start the person’s own chats: nobody’s, those of the workspaces in `SUBAGENTS_ACCOUNTS`, or everybody’s. Turning it on also fills the search of these chats in the background. Agents of every AI can then find and read these chats, ask them something, let them review a text, give them work and start sub-agents; with Codex this works on macOS and Linux only, and with Grok Build on Linux only. Each person decides in **Settings**, **AI & agents** how much of this their agents may do. Set it on `api` in Railway; `railway config apply` leaves it alone | no |
| `MESSAGES_NOW` | `off` or `on`; default `off`; any other value stops the server from starting. `on`: a message the person writes while an agent works can go to that agent at once. This needs a runner and an agent that take messages; other messages wait until the work ends. It counts for work that is handed out after the change. Turn it on only when the page that shows these messages is live. Turn it on only when no server from before this setting runs any more: such a server doesn’t know these messages when a chat is deleted or a person leaves. To go back, set it to `off`: no new message goes in, those that no computer has yet wait in the chat again within seconds, and those a computer has end with that work. Before you roll the server back to a version from before this setting, set it to `off` first and wait until the work that runs in chats has ended. Set it on `api` in Railway; `railway config apply` leaves it alone | no |
| `SUBAGENTS_ACCOUNTS` | Workspace ids (`acct_…`) with commas between them, read when `SUBAGENTS` is `list`; the server refuses to start when `SUBAGENTS` is `list` and this is empty. A value that is not an id stops the server from starting. Keep them out of the repository | no |
| `OFFICE` | `off`, `list` or `on`; default `on`; any other value stops the server from starting. Who can open Office: nobody, the workspaces in `OFFICE_ACCOUNTS`, or everybody. Where it is closed, people land in Factory after login, and Office pages say that Office is in private beta. Settings, members and billing stay open, and no record is changed or deleted. It hides pages and is no security boundary: the API goes on serving people their own records. To go back, set it to `on` or remove it: the server restarts, and a page that is open keeps the old answer until it is loaded again or access is checked again. Set it on `api` in Railway; `railway config apply` leaves it alone | no |
| `OFFICE_ACCOUNTS` | Workspace ids (`acct_…`) with commas between them, read when `OFFICE` is `list`; the server refuses to start when `OFFICE` is `list` and this is empty. A value that is not an id stops the server from starting. Keep them out of the repository | no |
| `BACKEND_ORIGIN` | Set by hand on `api` before `RUNNER_HOST` or `MCP_HOST`: the same value as `BACKEND_ORIGIN` in `site/wrangler.jsonc`. The server only compares it with `RUNNER_HOST` and `MCP_HOST` | no |
| `PORT` | Set by Railway (default 8787) | no |
| `RAILWAY_GIT_COMMIT_SHA` | Set by Railway from GitHub build | no |
| `LEGAN_VERSION` | Set to deployed commit during deploy | no |
| `EDGE_SECRET` | `openssl rand -hex 32`; shared with `legan-web` Worker | yes |
| `RESEND_API_KEY` | Resend Sending key scoped to `legan.app` (paired with `MAIL_FROM`) | yes |
| `TASK_RESEND_API_KEY` | Resend Sending key scoped to `in.legan.app` (paired with `TASK_EMAIL_FROM`) | yes |
| `MAIL_FROM` | Verified sender on `legan.app`, e.g. `Legan <sign-in@legan.app>` | no |
| `CHANNELS_EMAIL_SECRET` | `openssl rand -hex 32`; shared with `legan-web` Worker for inbound email HMAC | yes |
| `CHANNELS_TOKEN_KEY` | `openssl rand -base64 32`; seals Telegram bot tokens (AES-256-GCM; losing it invalidates connected bots) | yes |
| `CHANNELS_WORK_PER_HOUR`, `CHANNELS_CHAT_TURNS_PER_HOUR` | Defaults 20 and 60. How many pieces of work, and how many chat turns, one account can start in an hour by email and Telegram. Messages above it wait | no |
| `BOT_THREAD` | `off`, `list` or `on`; any other value stops the server from starting. Not set, it is `off`: a plain message on Telegram becomes a piece of work. `list` gives the conversation to the accounts in `BOT_THREAD_ACCOUNTS`, `on` to everyone. Set by hand on `api` | no |
| `BOT_THREAD_ACCOUNTS` | Set by hand on `api`: the ids of the workspaces that have the conversation while `BOT_THREAD` is `list`, with commas between them. A value that is not an id stops the server from starting. Never write the value in this repository | no |
| `BOT_NOTICES` | `on` or `off`; any other value stops the server from starting. Not set, it is `on`: Legan tells a person on Telegram or by email when work needs them, is finished or has failed. It does not depend on `BOT_THREAD`. With `off`, set by hand on `api`, nothing leaves by itself: no notice, no daily message and no question about the time zone. Notices are still written to the conversation, and answers still go out. What was written meanwhile is not sent when it is `on` again | no |
| `TELEGRAM_BUTTONS` | `off` or `on`; any other value stops the server from starting. Not set, it is `off`. `off`: a message in Telegram has at most the link "Open", questions are answered in words, and a press on an older button changes nothing and says so. `on`: questions and notices have buttons, and Telegram is asked to send presses for each bot connected earlier too: one bot every 5 seconds, and no waiting message is lost. Set by hand on `api` | no |
| `TASK_EMAIL_DOMAIN` | Defaults to `in.legan.app` | no |
| `TASK_EMAIL_FROM` | Verified sender on `TASK_EMAIL_DOMAIN`, e.g. `Legan <task@in.legan.app>` | no |
| `LEGAN_LOOPBACK_PROXIES` | Never set in production. Tests set it to `on` to use proxies on loopback addresses. The server refuses to start with it unless `SITE_ORIGIN` and `TASK_ORIGIN` are localhost | no |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Unset while using `/data/files`; set all five together when switching to Cloudflare R2 | yes |

## 2. Deploy

**Before the first deploy with `runs/038_saving_index.sql`**, see [Building the result index early](#building-the-result-index-early) if the runs table is large.

Run `node ci/ops.mjs deploy` from a clean checkout of `main` (or `git switch --detach <commit>` followed by `node ci/ops.mjs deploy --commit <commit>` for a specific commit). Deploy settling waits for 6 new answers in a row at each address, about 2 minutes, because Cloudflare edge PoPs serve old and new Worker assets briefly during rollout. An old answer starts the count again. Add-only migrations stay safe across rolling deploys.

Every request to a public address counts against Cloudflare's 100,000 a day for the whole account, other projects included.

- `deploy` reads the day's count from Cloudflare first and refuses when the count plus 1,000, for a deploy and its way back, would pass 100,000. `--past-budget` goes on anyway, for a repair that cannot wait, and is logged in `past-budget.jsonl` in the release folder. If the count can't be read, `deploy` says so and goes on.
- `deploy`, `rollback`, `move`, the smoke check and the live check stop at the first 429 with Error 1027. Do not run them again before 00:00 UTC. The ways back still work: `move next back`, and `move on` once a split has begun, store their value without asking the pages, because storing costs no request. They say that it is not confirmed; look after 00:00 UTC with `node ci/ops.mjs move`.
- When a site version requires a signed runner list, keep that runner's `list.json` and `signature.json` under `runner/<version>/` in the release folder on both deploy computers. Use the same absolute `LEGAN_RELEASES` path across checkouts, or the default `~/legan-releases`. Deploy and rollback verify the files against the selected build. A missing pair needs GitHub access to download the assets of release `runner-<version>`. If GitHub is unavailable, copy the pair from the other computer and retry. Deploy and rollback check a copied pair the same way. A deploy leaves `runner/` as it is.
- Open pages still ask for the files of the release before. `site/scripts/carry.mjs` takes them from the release folder on the computer that deploys: `~/legan-releases`, or the folder `LEGAN_RELEASES` names. Each deploy deletes what no live page can need any more and prints the size of the folder. The carry fetches a file from the live site only when that folder lacks it, once per file, so the first deploy from a new computer sends several hundred requests. If the live site answers 429 or 5xx, or its `/version.json` names no files although this computer has published a release, the deploy fails before the upload.

The site's build, and the deploy again after the carry, ask a local Wrangler which built files Cloudflare would serve without our Worker:

- "/name.hash.js skips the Worker and is not one of the free files", in the `site-deploy` log: the carry brought an older release's file that is on no list, and the site was not deployed. Add its pattern, such as `/name.*`, to `run_worker_first` in `site/wrangler.jsonc` in a pull request, land it and deploy again. A renamed file's old pattern stays on the list until 24 hours after the release that renamed it.
- The check adds about 10 seconds to each build. When Wrangler cannot be downloaded, the build stops with "This is not a routing fault", at once or after 2 minutes, and never waits longer than about 4. `rollback` runs the older commit's check too and goes on without it when it could not run, but `wrangler deploy` needs the same download anyway.
- To let the Worker serve every file again, run `node ci/ops.mjs rollback --to <the commit before the change> --site`, then revert the pull request. Setting `run_worker_first` to `true` does not pass the check.

The tools look at every open address of the product list (`server/src/platform/products.json`), old addresses included, and name the one that is wrong. `status` and the smoke check print one line for each: it opens, it saves, and it never redirects `/api`. The list and `site/wrangler.jsonc` are read at the live site's commit, and an address counts only once both have it. A commit from before the list names its addresses in `site/wrangler.jsonc` alone. A redirect on `/api` is always an error; a problem there stops a deploy only once people are sent there. After every backend deploy, a change with the real `Origin` must be accepted at each address, or the deploy stops and names the rollback to run.

### Automatic production releases

The Production workflow on GitHub Actions is the one place that releases while the repository variable `LEGAN_AUTO_DEPLOY` is `on`. People and agents only land pull requests.

1. A green `ci` run on `main` starts it. A timer starts it twice an hour as well, for the case that GitHub drops an event.
2. The product and the docs each have one queue, and a running release always finishes first. An automatic release starts at the earliest 45 minutes after the last attempt ended, so the backend goes away briefly about once an hour. Railway cannot run two copies of a service that has a volume.
3. The run takes the newest green commit of `main`, so everything that landed since goes live together. It builds and tests the site without access to production.
4. A fresh runner takes a database dump when there are migrations, checks the dump, and runs the whole release as a dry run.
5. Only then it records a pause, releases, runs the smoke check, compares the live versions with the plan and ends the pause.

| What went wrong | What happens |
|---|---|
| A failure before production changed | The next run tries again |
| A failure after that, or a run that was cut off | Releases pause until a person resumes them |
| Production went back to an older commit by hand | Releases pause until a person resumes them |
| A migration can lose data or break writes | Nothing is released until a person approves that commit |

Each of these opens or updates the issue "Production releases of the product need attention" (or "of the docs"). The next good release closes it.

A migration waits for approval when it drops or renames a table or column, deletes rows, changes the type of a column, adds a required column with no default, runs generated SQL, or has a `Destructive-migration` line. `losses` in `ci/ops/release/schema.mjs` holds these rules. Every other migration goes live by itself, after the dump.

To act by hand, choose Production, Run workflow, main, then an operation and a component:

| Operation | What it does |
|---|---|
| `plan` | Prints what would be released. Reads public versions only |
| `rehearse` | Builds, tests and runs Wrangler as a dry run, without production secrets |
| `verify` | Tests the logins, Railway SSH and the backup folder. Changes nothing |
| `release` | Releases the newest green commit now. Does nothing while releases are paused |
| `pause` | Stops releases of that component until `resume` |
| `resume` | Releases the newest green commit and ends the pause |
| `approve` | Releases the full SHA you reviewed, with its migrations, and ends a pause |
| `rollback` | Product only. Takes a dump, goes back to an earlier green full SHA and stays paused |

While `LEGAN_AUTO_DEPLOY` is `on`, `node ci/ops.mjs deploy` with no options asks GitHub for a `release`. Every other command that changes the live site is refused on a computer, because the lock on that computer cannot see GitHub. For such work, run `gh variable set LEGAN_AUTO_DEPLOY --body off`, wait until no Production run is in progress, do the work, then set it to `on` again. If GitHub does not answer, the commands print a note and go on, so a rollback still works.

Keep the GitHub environment `production` restricted to the branch `main`. Set its variable `CLOUDFLARE_ACCOUNT_ID` and its secrets `CLOUDFLARE_API_TOKEN` and `RAILWAY_API_TOKEN`. Cloudflare needs access to the Legan Workers, custom domains, account analytics and the private R2 bucket `legan-production-releases`. The Railway workspace token needs deployment, SSH, workspace key registration and volume file access to the production project. Only the release step receives them, and the docs receive no Railway token. Never store interactive login sessions here. Whoever can land on `main` can change what runs with these tokens, so the rules of the branch are what protects them.

The dry run and the release each register an SSH key named `legan-release-<run>-<attempt>` and remove it. After a forced stop, look in Railway for a key that was left. `.railway/known_hosts` holds the SSH host key of Railway, which Railway does not publish. When Railway changes it, a release that needs a backup stops before production changes and says so. Compare the new key from two networks, then replace the line. R2 holds release files and the pause only, so go on with the independent daily backups.

To start: run `plan` and `rehearse` for both components, then `verify`, with the variable `off`. Check that Railway and Cloudflare have no Git trigger of their own. Both components start paused, so choose `resume` for each and watch it. When both are good, set the variable to `on`.

### Building the result index early

On a busy PostgreSQL 18 database, the migration can hold up writes to `runs_runs` while it builds the index. To shorten that wait, build it ahead of the deploy. Skip this step on a new database. These commands assume the server's `search_path` resolves `runs_runs` to `public.runs_runs`.

Connect to the intended database as the migration role. With autocommit on, run this statement alone, outside any transaction.

```sql
create index concurrently if not exists runs_runs_saving on public.runs_runs (saving_since) where saving_since is not null;
```

Run this check even if PostgreSQL says the index already exists. An interrupted build can leave the right name on an unusable index.

```sql
do $$
begin
  if not exists (
    select 1 from pg_index
    where indexrelid = to_regclass('public.runs_runs_saving')
      and indrelid = 'public.runs_runs'::regclass and indrelid = 'runs_runs'::regclass
      and indisvalid and indisready and indislive
      and pg_get_indexdef(indexrelid) = 'CREATE INDEX runs_runs_saving ON public.runs_runs USING btree (saving_since) WHERE (saving_since IS NOT NULL)'
  ) then
    raise exception 'Stop the deploy. The result saving index is missing, unsuitable or incomplete.';
  end if;
end
$$;
```

If either command fails, stop and have the database operator inspect the build. Once both succeed, deploy normally. Migration `038_saving_index.sql` still takes a lock and records its own completion.

Check which other migrations are pending before scheduling the deploy. If `039_plan_limit_cause.sql` is pending, allow time for it to check every row in `runs_runs`. It can block reads and writes until the migration transaction commits, even with the index in place.

## Move to task.legan.app

`TASK_MOVE` says whether `legan.app` sends people to `task.legan.app`. It is a secret on the Worker, not a variable in `site/wrangler.jsonc`, so a later deploy or rollback never changes it. It has four states: never set, `on`, `split` (see Give each app its own address), and `back`, which `node ci/ops.mjs move off` writes so that the app can fetch text left at the new address. `node ci/ops.mjs move` says which state is live, or that it is changing.

1. Deploy before the move: `node ci/ops.mjs deploy`. The first deploy creates the domain and its certificate. The deploy waits up to 10 minutes for it, then goes on without it. A computer that asked for the address too early can remember "not found" for 30 minutes.
2. Check the new address: `node ci/ops.mjs move`. A note that nobody can save at `task.legan.app` is expected here.
3. Set `TASK_ORIGIN` to `https://task.legan.app` on the backend (see Variables). The backend restarts.
4. Check saving: `node ci/ops.mjs move` must show `pass  Office`. Then run `node ci/dev.mjs live --address task`, which walks the new address signed in.
5. Turn it on: `node ci/ops.mjs move on`. It refuses unless the new address opens and saves, waits until every answer agrees, and runs the smoke check.
6. Check: `node ci/dev.mjs live`. It follows old links from `legan.app`, signed out and signed in, then walks the address people use now.

To go back: `node ci/ops.mjs move off`. It needs only a Wrangler sign-in: no build, no pull request, no green `main`. Cloudflare takes the change in seconds, and the command then watches for 2 minutes. People already at `task.legan.app` can keep working there.

Four traps:

- A site deploy replaces the Worker's whole list of addresses. A rollback to a commit whose `site/wrangler.jsonc` lacks `task.legan.app` removes that address, so `rollback` refuses it while the move is on: run `node ci/ops.mjs move off` first. After that it still needs `--lose-new-address`, because people have sign-ins and unsent text there.
- A backend rollback through Railway also restores that deployment's variables. If it ran before step 3, `TASK_ORIGIN` is gone and nobody can save at `task.legan.app`. Once the move has been on, `rollback` therefore redeploys the old commit with `TASK_ORIGIN` set, which takes a few minutes longer. It refuses a commit that doesn't know `TASK_ORIGIN`. A backend that reads the product list needs no variable, so there Railway's own rollback is used. `--lose-new-address` skips both protections. Afterwards `rollback` checks saving and says to set `TASK_ORIGIN` again if it is missing.
- The same holds for `factory.legan.app` and every address opened later: a rollback to a commit that lacks it removes that address. `rollback` names each one the commit lacks. While the split is on it refuses such a site, and a backend that doesn't accept changes from the address: run `node ci/ops.mjs move on` first. `--lose-new-address` does not skip this.
- A Worker that doesn't know the three addresses reads `split` as never set, or serves the Factory at `legan.app`. `rollback` refuses such a commit while the split is on: run `node ci/ops.mjs move on` first.
- Once a split has been on, the server counts nobody as signed in when the Worker doesn't tell it where people sign in. A Worker from before `SPLIT_SINCE` never does, so `rollback` refuses such a site commit unless you pass `--sign-everyone-out`. The way back is any newer Worker, or `node ci/ops.mjs move on` when the split itself is the problem: old sign-ins count again at once.

### Give each app its own address

`split` comes after `on`. It keeps one Worker, one build and one backend, and gives each app its own address. `legan.app` keeps the landing page, a sign-in page and a page to choose an app:

| Page | `legan.app` | `task.legan.app` | `factory.legan.app` |
| --- | --- | --- | --- |
| `/`, signed out | The landing page | Its own `/login` | Its own `/login` |
| `/`, signed in | The page to choose an app | The task app | The Factory |
| `/<workspace>` | The page to choose an app, after sign-in | The task app | The Factory |
| `/login` | Its own | Its own | Its own |
| `/logout` | Ends at its own `/login` | Goes on to `legan.app` | Goes on to `legan.app` |
| The Factory's pages | Go to `factory.legan.app` | Go to `factory.legan.app` | Served |
| Every other page of the app | Goes to `task.legan.app` | Served | Goes to `task.legan.app` |

Since the switch below, `office.legan.app` has the part of `task.legan.app` in this table, and `task.legan.app` sends every page there. Every other app with an address of its own works like the Factory here. Before the split, `factory.legan.app` sends every page to the same page at `task.legan.app`. The Factory's pages are the ones whose first part after the workspace is in the Factory's `pages` in the product list. A test fails when a Factory route is missing there. `/api`, `/assets/app/`, `/version.json`, the install scripts and `/runner` never redirect, at any address, in any state. Connected computers keep using `legan.app`. No address fetches unsent text from another.

1. Deploy: `node ci/ops.mjs deploy`. The first deploy creates the domain `factory.legan.app` and its certificate. It waits up to 10 minutes for them, then goes on without them. A computer that asked for the address too early can remember "not found" for 30 minutes.
2. Check the address: `node ci/ops.mjs move`. A note that nobody can save at `factory.legan.app` is expected here.
3. Set `FACTORY_ORIGIN` to `https://factory.legan.app` on the backend (see Variables). The backend restarts. The Worker has its own `FACTORY_ORIGIN` in `site/wrangler.jsonc`, so there is nothing to set there.
4. Check saving: `node ci/ops.mjs move` must show `pass  Factory` and say that the move is on.
5. Split: `node ci/ops.mjs move split`. It refuses unless the move is on and all three addresses open and save. The split starts only after the backend and the site both know whose browser it is (#1123): it refuses an older one, and while the split is on `rollback` refuses to go back past it. It first stores the backend's time as `SPLIT_SINCE`: in the split only a sign-in at `legan.app` after that time counts, so everyone signs in once more. Repeating the command while the split is on keeps the time. Then it waits until every answer agrees and runs the smoke check.
6. Sign the check account in again, because its stored session is from before the split. Run `node ci/verify.mjs live mint --site https://legan.app --email <the check account's address> --out <file>` and type the mailed code. The check account's mailbox is a test address at the mail service, so the code can be read there with the `resend` command, installed under Node 26 on the deploy machine, and nobody has to wait for a person; never write that address into this repository. Then run the `gh secret set LEGAN_LIVE_SESSION --env live-check < <file> && rm <file>` line it prints. That one secret is enough for all three addresses, and it goes on working after `node ci/ops.mjs move on`.
7. Check: `node ci/dev.mjs live`. It follows links between the three addresses, signed out and signed in, then walks the task app. `node ci/dev.mjs live --address factory` opens the Factory alone.

In the split the browser sends the cookie `__Secure-legan_family` to every name under `legan.app`. Any new name receives it too, which matters most if one ever points to an outside service. The cookie opens nothing by itself.

To go back: `node ci/ops.mjs move on`. From the split it runs no check first, so it also works when an address is broken. When the site's commit or the state of the move cannot be read, it asks Cloudflare whether a split has begun and goes back if one has. It says the move is on only after reading that from the answers. `node ci/ops.mjs move on --dry-run` shows the plan and changes nothing. `node ci/ops.mjs move off` works from the split too.

### Lead task.legan.app to office.legan.app

The main app gets a new address in three releases, so that the server and the Worker know it before anyone is sent there. The product list names it as `nextAddress`. `NEXT_ADDRESS` says whether people are sent there. It is a secret on the Worker, like `TASK_MOVE`, so a deploy or a rollback never changes it. It is never set, `on` or `back`. Any other value reads as never set.

| | `task.legan.app` | `office.legan.app` |
| --- | --- | --- |
| Never set | The task app | Every page goes to the same page at `task.legan.app` |
| `on` | Every page goes to the same page at `office.legan.app` | The task app |
| `back` | The task app, which also asks for text left at `office.legan.app` | Every page goes to the same page at `task.legan.app` |

In every state both answer `/api`, `/kept`, `/app/unsent`, `/version.json`, the install scripts and `/runner` themselves. A tab that is open at `task.legan.app` goes on saving there.

1. Deploy the backend and the site: `node ci/ops.mjs deploy`. The first deploy creates the domain `office.legan.app` and its certificate. It waits up to 10 minutes for them, then goes on without them. A computer that asked for the address too early can remember "not found" for 30 minutes. Check that `status` prints `next address: nobody was ever sent to office.legan.app`.
2. Look at the plan: `node ci/ops.mjs move next on --dry-run`. It refuses unless the split is on, `office.legan.app` answers with a valid certificate and saves, its `/kept` opens only for our other addresses, and both the live Worker and the live backend know it.
3. At least twelve hours before the switch: `node ci/ops.mjs move next ready`. It makes the same checks and writes `back`: people stay at `task.legan.app`, and every page they open from now on knows `office.legan.app`. A tab from before this step doesn't. Logging out in such a tab after the switch ends every sign-in, but it neither asks about nor deletes text typed at `office.legan.app`. That text stays in the browser under the account that typed it: no other account sees it, and it is there again after signing in. The copy of the workspace at `office.legan.app` stays too, until another account signs in there in that browser.
4. Switch: `node ci/ops.mjs move next on`. It waits until every answer agrees and runs the smoke check. It is a step of a release that a person starts, never of a script that runs by itself.
5. Check: `node ci/dev.mjs live`.
6. Release the change that made `office.legan.app` the `address` in the product list and `task.legan.app` an old address. From then on new mail and Telegram links name it. `deploy` refuses that commit until the switch is on.

To go back before step 6: `node ci/ops.mjs move next back`. Text typed at `office.legan.app` comes along to `task.legan.app`. After step 6 it refuses: first roll that release back with `node ci/ops.mjs rollback --to <the commit that was live just before step 6>`, then run it. While the pages show that the switch is on, `rollback` refuses a site or a backend that lacks `office.legan.app`, also with `--lose-new-address`.

When the pages say nobody is sent to `office.legan.app`, `rollback` also asks Cloudflare whether `NEXT_ADDRESS` is stored. If it is, `rollback` looks at the pages for about a minute more, because an answer can still be an old one. It can take four minutes when nothing answers. Let it finish. If they don't confirm `back`, the backend never goes back alone. The way out is to take both parts back together to a commit from before `office.legan.app`, with `--lose-new-address`: the site goes first, and the backend waits until 24 answers in a row, over two minutes, lead nobody to `office.legan.app`. If the command stops before that, run it again: it makes the same check. `NEXT_ADDRESS` stays stored as it was, also when it says `on`. The next `deploy` that brings the switch stores `back` first, if it can read which commit the live site runs. Until then the older site ignores it. If the command says that `task.legan.app` doesn't answer this computer at all, try from another network.

- Never run two release commands at once. Each one reads the state before it changes something. Start no second one while a `rollback` is unfinished. `deploy`, `rollback`, `restart` and `move` hold a lock while they run, so a second one on the same computer refuses and names the first. The lock is one file for all checkouts, `~/.config/legan/release.lock`. It covers one computer only: a command on another computer doesn't see it. Dry runs and commands that only print need no lock. After a command was cut off, the lock stays, and the next command says how to remove it.
- Never delete `NEXT_ADDRESS`. Store `back` with `node ci/ops.mjs move next back`. A deleted one reads as never set, and then `rollback` believes that nobody was ever sent to `office.legan.app`.
- If a backend that doesn't know `office.legan.app` ever stands under a site that sends people there, nobody without a session can sign in to the main app. Before step 6: `node ci/ops.mjs move next back`, then `node ci/ops.mjs deploy --backend`. After step 6 only `node ci/ops.mjs deploy --backend` helps.
- If only `office.legan.app` answers with an error, `node ci/ops.mjs move next back` still brings people home. It then waits 10 minutes for an answer it can't get and ends with exit 1. Check with `node ci/ops.mjs move`.

`deploy` refuses a release that brings a new address of the main app until the live site and the live backend both know that address and the switch is on. First put one commit live on both parts whose list has it as `nextAddress`. When `NEXT_ADDRESS` is still stored from before and the live site is older than the switch, `deploy` first stores `back`, so that the new site doesn't send people away by an old value. When the live site's commit can't be read, `deploy` leaves the value as it is and says so, because people may be at `office.legan.app` by it. While a value is stored, it refuses to put the site first over a backend that doesn't know `office.legan.app`, also when the live site already knows the switch: run `node ci/ops.mjs deploy --backend` first, then `deploy` again.

Nothing refuses a rollback in Railway's own page, or `NEXT_ADDRESS` written by hand. Once a workspace has been shared, never choose a build without `server/shared-workspaces-v1` by hand, including with `railway up server` or a direct rollback call. Use only `node ci/ops.mjs rollback` and `node ci/ops.mjs move next`. What it does and how to get out is in the list above.

`task.legan.app` stays a domain of the Worker after the switch. Unsent text, sign-ins and old links are there.

### Open the address of a product

A product that isn't the main app gets its own address in two releases, so that the server and the Worker know it before anyone is sent there. The product list says which one it is:

| | The address | Its pages, such as `/router` |
| --- | --- | --- |
| `"open": false` | No domain | In Office |
| `"open": false, "ready": true` | Every page goes to the same page of Office | In Office |
| `"open": true` | The product | At its address |

A ready address answers `/api`, `/kept`, `/app/unsent`, `/version.json`, the install scripts and `/runner` itself. No page links to it. Office and the Factory ask it for unsent text one second after they start. That is one more request to the Worker for each ready address, once an hour in each browser.

A browser keeps its copy of `/kept` for an hour, under a name made from the page, its headers and the whole list of addresses. Every release or switch that changes one of them changes the name, so a page opened after it asks for the new copy. A page from before goes on with the old one. So an address that left the list can still be shown inside an older page of ours for up to an hour, plus the time that page stays open, whatever the switch says. Never give such an address or its domain to anyone else on the switch alone: keep it ours and on the Worker.

1. Release the list with `"ready": true` and the domain in `site/wrangler.jsonc`: `node ci/ops.mjs deploy --dry-run`, then without `--dry-run`. The first deploy creates the domain and its certificate. It waits for the address like for the others, at most 10 minutes, then prints a note and goes on. So a green deploy doesn't prove that the address is up: step 2 does.
2. Check with `node ci/ops.mjs status`. The line `Router, ready` must say that `router.legan.app` goes to `office.legan.app`, saves and never redirects `/api`. A computer that asked for the address too early can remember "not found" for 30 minutes.
3. Release the change that says `"open": true`: again first with `--dry-run`. It can follow as soon as step 2 is right. `deploy` refuses while the address doesn't lead to Office yet or, when the site goes first, while the live server doesn't know it. A tab that was open before reads the addresses again when a person logs out there, so it reaches the new one too.
4. Check with `node ci/ops.mjs status`: `router.legan.app` opens.

To go back: `node ci/ops.mjs rollback --to <the commit of step 1 or a later one before step 3> --dry-run`, then without `--dry-run`. The address leads to Office again. Messages and comments typed there come to Office a second after it starts, a half-written issue or document at the start after that. Until then they are at `/app/unsent` of that address, and logging out names them. A rollback past step 1 is refused while the product is open and names the commit to go to first. After that it needs `--lose-new-address`, because people may still have unsent text there. After a rollback of only the backend past step 1, nobody can sign in at `/app/unsent` of that address, but Office still brings the text over.

## Deploy the docs

The docs at `docs.legan.app` deploy on their own; the backend deploy does not touch them. From a clean checkout of `main`, run `bun install --frozen-lockfile --cwd app`, then in `docs-site/` run `bun install` and `bun run deploy`. It builds and checks the site, carries the hashed files the live docs still use (`docs-site/scripts/carry.mjs`, so pages open during the rollout keep loading), then runs `npx --yes wrangler@4.173.1 deploy`. Check with `curl -I https://docs.legan.app/` (200 with the security headers) and `curl -H 'Accept: text/markdown' https://docs.legan.app/` (Markdown). `curl -s https://docs.legan.app/version.json` names your commit with `"dirty":false`. To roll back, run `npx --yes wrangler@4.173.1 rollback` in `docs-site/`, or `rollback <version id>` for an earlier version (`npx --yes wrangler@4.173.1 versions list` names them). It puts the files, the Worker and `run_worker_first` of that version back without a build or the routing check. The next deploy from `main` brings the change back, so correct `main` first. Setting `run_worker_first` to `true` does not pass the check. Add a renamed page's old URL to `docs-site/worker/redirects.js`.

## Deploy Design

The design system at `design.legan.app` deploys on its own. It never changes `legan.app`, and the deploy of `legan.app` never changes it.

1. Use a clean checkout of green `main`. Run `bun install --frozen-lockfile --cwd app`.
2. In `app/`, run `bun run deploy`. It builds the Storybook into `storybook-static`, then runs `npx --yes wrangler@4.173.1 deploy`.
3. Check it: `curl -sI https://design.legan.app/` answers 200. `curl -s https://design.legan.app/version.json` names your commit with `"dirty":false`.

To roll back, run `npx --yes wrangler@4.173.1 rollback` in `app/`.

## Open or close a page of the site

Every deploy of `legan.app` ships what is on `main`, so a page that is not ready is held. `PUBLISHED` in `site/scripts/published.mjs` has one line per group of pages. `home` is the new home page, at `/` and `/home`; while it is held, `/` is the present page. `legal` is `/privacy` and `/terms`. `products` is the page of each product, at `/office`, `/factory`, `/router` and `/bot`; while it is held, the home page links to Docs for each product.

- To open a page, change its line to `true` in a pull request, land it, and deploy. The footer links, the links under the sign-in form and the sitemap follow the same line. Release the Lab again after that, because its footer has the links too.
- Before you open `home` or `products`, run `node site/scripts/outside.mjs`. It asks every outside address these pages link to, and names each one that does not answer 200.
- To take it back, change the line to `false` and deploy.
- While a page is held, its address answers 404 like any unknown page. The build also writes the site with every page open into `site/dist-open`, which CI checks and no Worker ships. It also writes `site/dist-former`, the site with `home` closed. CI checks that too, so the way back works.
- A page with an unfilled place, such as `[OWNER: date]`, cannot be opened: the build stops and names it.
- A part of a page can wait too: a `section`, `p` or `span` with `data-when="hub"` shows when `hub` is `true`. It is what Privacy and Terms say about a hub, so open it when somebody can have one. `notices` and `conversation` are what Privacy says about deleting messages and about what Legan remembers. Publish these sections and the matching guide pages in `docs-site/src/held.mjs` before turning on `BOT_NOTICES` or `BOT_THREAD`. Check that Privacy is live and that people can delete messages first. `mailNotices` is what Privacy says about notices by mail, so open it before anyone can choose them. `dailyNote` is what Privacy says about the daily note. It is open from the deploy that brings the note; open the line of the same name in `docs-site/src/held.mjs` after that deploy.
- `site/scripts/times.mjs` reads every time on the Privacy page from the code. A place such as `[LEG-373: days]` fills itself when that issue's file is on `main`.

## Deploy the Lab

The page at `lab.legan.app` deploys on its own. It never changes `legan.app`, and the deploy of `legan.app` never changes it. The build writes its own date after "Nothing to try yet, as of", so deploy the Lab whenever you deploy the docs.

**Before the first deploy**, the word `lab` must be reserved on the live server (LEG-381), and nobody may open the address. A computer that asks too early can remember "not found" for 30 minutes. The deploy creates the name and its certificate, so wait until Cloudflare lists the custom domain as active before you open it.

1. Use a clean checkout of green `main`. Run `bun install --frozen-lockfile --cwd app`. The build reads the tokens and icons there, but does not build the app.
2. Write down the commit of the main site: `curl -s https://legan.app/version.json`.
3. In `site/`, run `bun run deploy:lab`. It builds `dist-lab`, runs the Lab's unit test, then runs Wrangler with `--config lab.wrangler.jsonc`.
4. Check the Lab: `curl -s https://lab.legan.app/version.json` names your commit with `"dirty":false`, `curl -sI https://lab.legan.app/` answers 200, and `curl -sI https://lab.legan.app/missing` answers 404.
5. Check that `https://legan.app/version.json` still names the commit from step 2.
6. Take the pictures on CI: `node ci/dev.mjs remote drive --site https://lab.legan.app 'width 390' 'open /' 'shot lab-390' 'width 1440' 'open /' 'shot lab-1440'`.

To roll back, run `npx --yes wrangler@4.173.1 rollback --config lab.wrangler.jsonc` in `site/`. The first release has nothing to go back to: remove the custom domain from the `legan-lab` Worker in Cloudflare instead.

To add an experiment, add an entry to `site/src/lab-entries.json` and deploy again. `site/scripts/lab.mjs` holds the fields and what each stage needs, and an entry that breaks them stops the build. The Lab's product names and addresses are in the same file.

## 3. Roll back

Run `node ci/ops.mjs rollback --to <commit>`. Rollbacks fail closed if a destructive migration ran since the target commit; restore from backup instead (section 4.4). The build of a commit with `site/scripts/check-routing.mjs` stops a rollback of the site if files would start or skip the Worker wrongly, but not if the check says it could not run. The rollback runs the check again after it carried the live release's files into the build. There it only names wrong files and goes on: a bad release may have brought them.

When the live backend and `origin/main` both limit a workspace to one member, `rollback` and `deploy` run without asking Postgres. When `/api/health` gives no commit, they go by the last commit that Railway served, so both also work while Postgres is down. Otherwise, including when Git cannot confirm that limit, `rollback` asks Postgres whether any workspace has ever been shared. A database restored from before the first sharing correctly answers “never shared” for that database.

A forward `deploy` skips this question. Without that limit, it asks when the target does not follow both live commits, when either of them cannot be read, or when either part was rolled back, also when only one part is deployed. The rule that `deploy` never rolls a part back still applies.

If Postgres confirms sharing, each target commit must contain `server/shared-workspaces-v1`, the mark of a build checked for shared workspaces. This applies to `--site` and `--backend` alone too. With `--previous`, the site and backend can have different targets. If either target lacks the mark, choose a checked commit with `rollback --to` or `deploy --commit`. If Git cannot read its tree, use a checkout with the target commit. The same checks apply to `--dry-run`.

If the database check cannot give a clear answer, both commands stop. Restore access and try again. Pass `--i-accept-unverified-workspace-sharing` only when the person responsible for the release has agreed after considering what the check protects. Never put this flag in a script. It applies only to an unavailable or unclear database answer. Once Postgres confirms sharing, the marker is required even with the flag.

The app keeps unsent text on people's devices. A version from before the app kept text it can't read deletes such text when it starts. So `rollback` refuses to put such a site live once a version with a newer form of unsent text was live, also when that version was already rolled back. It names what people would lose, and goes on only with `--lose-unsent-text`. When the site's release history can't tell, it goes by the newest form on `main` and says so. A rollback of the backend alone is never refused for this. When you give unsent text a new form (a new field, value, kind of draft or store), add its name to `app/src/lib/remote/storedForm.json` in the same change. A test fails until you do. It can't see a new shape inside a name that is already there: give such a shape a new name. It also can't see a new field beside `format` and `changes` in the wrapper around stored changes: add that name to `wrapper` in the file and to `WRAPPER` in `stored.test.ts`. A new store must be in `STORES` in `onDevice.ts` and in the file. A test finds stores whose key is written out in the code, but not one whose key is put together from parts. Don't change `BEFORE_FORM` in `ci/ops/release/unsent.mjs`: it lists what versions from before that file wrote.

## 4. Back up and restore

Railway Hobby has no automatic backups. A timer on the build computer copies the files and the database into `~/legan-backups` every day, readable only by its owner. Run `node ci/ops.mjs backup check` before every release: it prints the age of the newest copy of each and fails when one is missing or older than two days. It also names every copy on this computer that is older than 30 days, and fails. It deletes nothing, and it doesn't look at the database volume. Nothing else tells you about a missed copy.

- A copy gets its final name only when every file or the whole dump matches its hash. A failed one keeps `.partial` or `.mismatch` in its name, never counts as the newest, and goes after 7 days.
- The privacy page promises that no copy is older than 30 days (`site/src/copy-days.json`). Each run deletes every copy older than 25 days, also when the new copy then fails. The five days between leave room for four missed runs in a row.
- The newest good copy of each kind stays until day 28 while new ones fail, then it goes too. In those three days one missed run still keeps the promise, two don't.
- A copy dated more than a day in the future, or on a day that doesn't exist, never counts as the newest and is never deleted; everything else goes by its age. Each run and `backup check` name it and fail until you have looked at it and removed it by hand. Such a run still makes its new copy and ends with exit code 3, and the timer doesn't start it again. On the volume only names are compared, so a day that doesn't exist can count there: never make a dump there by hand under a `legan-…Z.dump` name.
- A copy with no date in its name, such as `legan-before-move.dump`, is never deleted, named or counted, and the list of erased accounts doesn't wait for it. Whoever makes one deletes it within 30 days.
- When the clocks of this computer and the server are more than a day apart, a run copies and deletes nothing, here or on the volume, and fails. Correct the clock. When the server doesn't answer, a run goes by the clock of this computer.
- The database volume keeps the newest 7 dumps. Only the daily database run deletes there, by the same 25 and 28 days, and only when it reaches the server. While it can't, old copies stay there longer.
- While the build computer is off, nothing is deleted, here or on the database volume. After five missed runs in a row a copy can get older than 30 days. A missed run starts by itself when the computer is back; run `node ci/ops.mjs backup check` then.
- Raw mail (`channels/email/`) is not copied. What a mail became is in the database and the account's files.
- By hand: `node ci/ops.mjs backup db`, `node ci/ops.mjs backup files`, `node ci/ops.mjs backup check <files folder>` (every hash of one copy) and `node ci/ops.mjs drill`.

### 4.1 Install the timer

The units are in `ci/ops/timer/`. They run from a checkout of their own, so no other work changes what they run.

1. `git clone https://github.com/rickvu309/legan ~/legan-ops`
2. In `~/legan-ops`: `railway link --project 47929477-d4e1-42a9-98ef-73442ccab8e7 --environment production`. The computer must be signed in to Railway.
3. Tell the timer where `node` 24 and `railway` are: `mkdir -p ~/.config/legan && echo "PATH=$(dirname "$(command -v node)"):$(dirname "$(command -v railway)"):/usr/bin:/bin" > ~/.config/legan/backup.env`. Run it in a shell where `command -v` finds both.
4. `mkdir -p ~/.config/systemd/user && cp ~/legan-ops/ci/ops/timer/legan-backup@.* ~/.config/systemd/user/ && systemctl --user daemon-reload`
5. Dry run, before any timer is on: `systemctl --user start legan-backup@db.service && systemctl --user start legan-backup@files.service`, then `node ci/ops.mjs backup check`. The first run deletes copies older than 25 days.
6. Turn it on: `systemctl --user enable --now legan-backup@db.timer legan-backup@files.timer`. The timers run only while the computer is on; `loginctl enable-linger` keeps them running after a logout. A missed run starts when the computer is back.

See that it ran: `systemctl --user list-timers 'legan-backup@*'` and `journalctl --user -u 'legan-backup@*' --since yesterday`. The log holds counts, sizes and hashes, no names of files.

Way back: `systemctl --user disable --now legan-backup@db.timer legan-backup@files.timer`. The copies stay, and nothing deletes them by age from then on. When `ci/ops/backup.mjs`, `ci/ops/data/` or `.railway/pg-backup.sh` changes on `main`, run `git -C ~/legan-ops pull --ff-only`; when a unit changes, repeat step 4.

### 4.4 Restore the database

Restart every server after restoring a database so that no project history from before the restore stays in memory.

Overwrites the live database with the dump:

1. Copy the dump you want to restore out of the backup folder: `mkdir -p -m 700 ~/legan-restore && cp ~/legan-backups/<name>.dump ~/legan-restore/`. If it is only on the database volume, download it there: `railway volume files --volume postgres-volume download /legan-backups/<name>.dump ~/legan-restore/<name>.dump`. The backup in this step deletes dumps older than 25 days, here and on the volume, and that can be this one. Then back up: `node ci/ops.mjs backup db`.
2. Upload the dump: `railway volume files --volume postgres-volume upload ~/legan-restore/<name>.dump /legan-backups/<name>.dump`. Delete `~/legan-restore` when the restore is done.
3. Stop the backend: `railway down --service api --yes`.
4. Restore (`pg_restore --clean --if-exists --single-transaction`):
   `railway ssh --service postgres -- "echo $(base64 -w0 .railway/pg-restore.sh) | base64 -d | sh -s -- /legan-backups/<name>.dump railway"`
5. Restore the target service build (`node ci/ops.mjs rollback --to <commit>`, or `node ci/ops.mjs deploy` for current `main`), then run the smoke check. When `rollback` answers "Nothing to roll back" and the backend is still down, start that commit again: `git switch --detach <sha> && node ci/ops.mjs deploy --commit <sha> --backup-taken <name>.dump`. `rollback` can ask for `--backup-taken` too. The dump must be from the last 24 hours: if the one you restored is older, make one now with `node ci/ops.mjs backup db`. `rollback` and `deploy` print the command with the addresses of the commit they put live: use that one, with the two commits filled in. A bare `node ci/smoke.mjs https://legan.app` reads the list of this checkout, and so does `ci/verify/live.mjs`. After a rollback that list can differ from the live one.
6. As soon as the backend is up, run `node ci/ops.mjs erase --again`. A dump brings back every account erased after it was made; this erases them again. Do the same after files are put back from a copy.

### 4.5 Erase an account

`node ci/ops.mjs erase` erases one account when its owner asks. It prints the names of tables and counts, never content. The person writes from their sign-in address; look up the id with `select id from identity_accounts where email = '<address>'` in the live database.

Who may run it:

- Without a flag, anyone who runs ops, on live, at any time. It only counts.
- With `--rehearse`, the same. It erases in a restored copy, never in the live database.
- With `--confirm`, on a person's account: only with the owner's own word for that one account. Nobody else can give it. A person's request to be erased goes to the owner.
- With `--confirm`, on a test account made for a proof: with the word of whoever leads the release, one account at a time, after a backup, and with the counts from the run without a flag shown first.
- `--again` belongs to the erase it follows and needs no new word.

The steps:

1. Count: `node ci/ops.mjs erase <account id>`. It only reads.
2. Take a fresh copy: `node ci/ops.mjs backup db`.
3. Rehearse: `node ci/ops.mjs erase <account id> --rehearse`. It restores the newest dump on the volume into the scratch database `legan_erase_rehearsal`, erases the account there, checks that every other account kept its rows, and drops the scratch database. It refuses a dump older than 24 hours. Run one rehearsal at a time: two share the scratch database. It has no bot key and an empty folder for files, so it reaches neither Telegram nor the live files. It says so when the dump does not hold the account.

   The check fails, and names the table, when the erase deletes a row that is not the account's. In a table with an `account_id` it counts the rows of all other accounts before and after. In a table without one, such as the events of a run, it does two things: the rows gone from the whole table must be exactly the rows found for this account, and no other account may lose a row that the same rule finds for it. A row that belongs to no account at all, and that a wrong rule takes only for this account, still passes: read the counts.
4. Erase: `node ci/ops.mjs erase <account id> --confirm <sign-in address>`. It refuses without a rehearsal in the last 24 hours, or when the account does not sign in with that address. An address the person only sends mail from does not count. There is no way back but a restore of the whole database.
5. The next day, on the date step 4 prints: `node ci/ops.mjs erase --again`. It must find 0 rows. This removes what a request wrote that was already past its session check when step 4 began, such as a slow upload. When it finds rows, it prints the date to run it again.

Step 4 signs the person out, tells Telegram to forget their bot, stops their runs and waits up to 30 seconds for their computers to say so, then cuts the computers off. It first removes raw mail files already waiting for removal. The printed count leaves these out. If one cannot be removed, the erase stops and the rows stay.

The erase deletes the account's rows and queues each raw mail file for removal in one transaction. After that transaction commits, it checks each file under its lock and removes it only if no row still names it. It removes the account's folder, waits 10 seconds and looks again for late writes. If the transaction rolls back, the erase leaves the files of that pass alone. When it stops half way, run the same command again.

If a raw mail file cannot be removed after the commit, the erase continues. A line starting with `not done` gives the number of files the server will keep trying to remove. The same prefix marks other unfinished work, such as a bot that Telegram was not told to forget.

When a run fails, it names the step it was in and the cause, says whether a deploy replaced the server meanwhile, and says whether it is safe to run again. It hides what may be a key, an address or a person's text, and counts the lines it does not show. It never tries again by itself. A failed rehearsal drops the scratch database. When the command itself is stopped, the scratch database stays, with a copy of all data, until the next rehearsal replaces and drops it: rehearse again at once.

`~/legan-backups/erased.json` keeps the ids of erased accounts and times, no address. The privacy page promises 30 days, so an entry goes after 25, and only when no copy from before the erasure is left here or on the volume. Entries go only in the daily database run: in the files run the server names no oldest dump. `node ci/ops.mjs backup check` says how many entries are older than 30 days, without their ids, and fails. When `--again` finds rows, the days start again. When the file is damaged, every run stops before it copies or deletes anything. Without this file `--again` fails.

A new table without an `account_id` column stops this command and fails `server/src/erase.test.ts` until its module says what the table holds: `rows` or `keeps` in the `erase` part of what the module's `index.ts` returns.

The existing `channels.raw_file` messages must survive the erase so the server can finish removing files. They carry only the file key, an inbound row id and the ordering flag.

A new outbox topic must carry the account id, or an address in `address`, in its payload. Otherwise the erase does not find its messages, and no test catches that.

Tell the person what stays: recovery copies of the database and the files for up to 30 days; mails already sent, which the mail service keeps for 30 days and up to 7 more in its own backups; pull requests on GitHub; task folders on their own computers; and what their browser has stored.

One row can stay that no longer leads to anyone: a stranger's held mail whose text the time limit has already deleted. It keeps the mail's message id, its status and times, but no address and no text.

## Drill log

| Date (UTC) | Who | Dump | sha256 | Result |
| --- | --- | --- | --- | --- |
| 2026-12-16 | Lead agent | `legan-20261216T220405Z.dump` (55,875 B) | `2c8dd95d5a5b4dd6fd507868c0589bbfcc4c79b61338b1615cf80d396b03b420` | Restored into `legan_restore_drill` (10 migrations, 29 tables), dropped. |
| 2026-12-17 | Lead agent | `legan-20261217T033941Z.dump` (133,232 B) | `f46f723528e419e0035313ba406027d43a5914b48de7ec2ad4695222ed7ea420` | Restored into `legan_restore_drill` (12 migrations, 31 tables with real data), dropped. |
