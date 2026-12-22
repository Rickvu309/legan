# Legan

- Own the whole problem; fix root causes and shared primitives instead of call-site patches.
- No comments in any file (`node ci/comments.mjs` fails on them).
- Find code with `node ci/dev.mjs find "<query>"`.
- Check locally with `node ci/run.mjs quick` and `node ci/run.mjs changed`. Heavy browser, Storybook, and full-server checks run on CI (`node ci/dev.mjs remote <lane>`).
- Land via `node ci/dev.mjs land`; never push or merge directly to `main`.
- Commits and pull requests credit no AI tool: no AI co-author trailers and no "generated with" lines. The pr-body CI job fails them.
