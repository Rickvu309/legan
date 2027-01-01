# Legan

- Own the whole problem; fix root causes and shared primitives instead of call-site patches.
- No comments in any file (`node ci/comments.mjs` fails on them).
- Find code with `node ci/dev.mjs find "<query>"`.
- Check locally with `node ci/run.mjs quick`. Static, browser, Storybook, and full-server checks run on CI (`node ci/dev.mjs remote <lane>`).
- Land via `node ci/dev.mjs land`; never push or merge directly to `main`.
- Landing is enough: while the repository variable `LEGAN_AUTO_DEPLOY` is `on`, GitHub puts green `main` live itself. Never deploy, roll back or turn that variable off unless the owner asks.
- Open a pull request only with `node ci/dev.mjs land --no-wait` or `node ci/dev.mjs pull open`, from a body that `node ci/dev.mjs body new` wrote and `node ci/dev.mjs body check` passes. Never open one with `gh pr create` or the pulls API: they skip that check and the pr-body CI job fails.
- A change a person sees gets its before and after pictures before its pull request opens: `node ci/proof.mjs --ci --story <story id> --mark '<role> <name> = <note>'`, with no `--pr`; for the guide or the site `--page docs:/<path>` or `--page site:/<path>` instead of `--story`. If the pictures cannot be taken, push the branch, stop and say so; do not open the pull request without them and do not write "No visible change:".
- Commits and pull requests credit no AI tool: no AI co-author trailers and no "generated with" lines. The pr-body CI job fails them.
