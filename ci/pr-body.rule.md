# A pull request body opens with what is now true and shows the change before and after

`ci/pr-body.mjs` checks the body of every pull request, and the `ci` check fails until it passes. `node ci/dev.mjs body new` writes a skeleton that meets this rule once its TODO lines are written, and `node ci/dev.mjs body check` runs the same check on it before `land`, which runs it again. `ci/dev/body.mjs` holds both. CI runs `node ci/pr-body.mjs --pr <number>`, which reads the body from GitHub at the time it runs, so a rerun after editing the body checks the new one.

- The body opens with one of two leads, so a reviewer learns the result and the evidence before any detail. The plain lead is a first line starting with `**Now:**` and a `**Proof:**` line after it. The page lead is the show-legan page: its `**Result.**` line within the first four lines.
- The body has a `## Before / after` section.
- When the branch changes what a person sees, the section holds at least two screenshots, the same state on `main` and on the branch. Each is an image on this repository's `proof` release or one dropped into the pull request on GitHub. One screenshot fails: a reviewer cannot compare it with anything. The line `No visible change: <reason>` also passes, with a reason of at least 12 characters, for a change to a visible file that looks the same.
- When the branch changes nothing a person sees, the section says before and after in words, or holds the `No visible change:` line.
- No sentence of the template is left in the body, and no `LEG-<n>`, `<n>`, TODO, TBD or FIXME.
- No image or path points at this computer (`/home/`, `/Users/`, `/tmp/`, `file://`, a relative image). A reviewer cannot open it. Lines inside fenced code blocks are exempt.

A person sees a file under `site/src/`, and a `.jsx`, `.css`, `.html`, `.mdx`, `.svg`, `.png` or `.webp` file under `app/src/` or `app/.storybook/`. Stories count: Storybook is published at design.legan.app. Test files never count. A change to logic in `.js` or `.ts` files can still change what a person sees, so the author still shows it when it does.

`node ci/proof.mjs --ci --story <story id> [--route <path>] [--drive '<JSON steps ending in a shot>'] --pr <n>` takes both screenshots on CI, through the `proof` task of `.github/workflows/remote.yml`. It builds the merge base with `origin/main` and the branch on a GitHub runner, captures each target on both at the same viewport and theme (a story id or a demo app route takes `:dark` and `:<width>`), and measures each pair: identical, or the share of pixels that differ and where. The workflow only reads; the command then uploads the pictures from your machine with the same `publish` as below and, with `--pr`, replaces the generated part of `## Before / after` (between `<!-- proof:ci -->` and `<!-- /proof:ci -->`, or the old table and pictures), keeping your sentences there and every other section. When every pair is identical it writes `No visible change:` with what it measured. `ci/proof-ci.test.mjs` holds that part.

`node ci/proof.mjs --before <main.png> --after <branch.png>` uploads the screenshots to the `proof` release and prints a Before | After table to paste. Each asset is named after the branch, or `--pr <number>`, and the file's content hash, so a new screenshot never replaces an image an older body links to. A release holds 1000 assets; when `proof` is full, uploads go to `proof-2`, then `proof-3`.

`ci/pr-body.test.mjs` and `ci/proof.test.mjs` hold this rule. Change the code, this file and the tests together.
