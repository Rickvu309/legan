**Now:** What is true after this change, in one sentence.
**Proof:** What you ran and what you saw, with counts.

## Before / after

Show what a person sees on main and on this branch: two screenshots of the same state, one from each, and one annotated picture of what changed. Before the pull request opens, run `node ci/proof.mjs --ci --story <story id> --mark '<role> <name> = <note>' --route <path>` and CI takes both, crops them to what each `--mark` names, puts a red number with an arrow at the same spot on both with your note under them, and prints this section to paste, then say in a sentence what to look at. On a pull request that is already open, add `--pr <number>` and it fills the section itself. If nothing looks different, write the line "No visible change:" and what changed instead, and delete this sentence.

## What changed

What a reviewer reads first, part by part, with the files that hold it.

## Verification

The commands you ran and what each showed. `node ci/run.mjs quick` at least. CI runs the lanes that check selects.

Fixes `LEG-<n>` when the work has a Linear issue, with its number. Otherwise delete this line.
