**Now:** What is true after this change, in one sentence.
**Proof:** What you ran and what you saw, with counts.

## Before / after

Show what a person sees on main and on this branch: two screenshots of the same state, one from each, and one annotated picture of what changed. Run `node ci/proof.mjs --ci --story <story id> --mark '<role> <name> = <note>' --route <path> --pr <number>` and CI takes both, crops them to what each `--mark` names, puts a red number with an arrow at the same spot on both with your note under them, and fills this section, then say in a sentence what to look at. If nothing looks different, write the line "No visible change:" and what changed instead, and delete this sentence.

## What changed

What a reviewer reads first, part by part, with the files that hold it.

## Verification

The commands you ran and what each showed. `node ci/run.mjs changed` at least, and the lanes it skipped.

Fixes `LEG-<n>` when the work has a Linear issue, with its number. Otherwise delete this line.
