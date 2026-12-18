# Annotate a screen for a person

An annotated picture is evidence for one claim on a Show page. Make it with `verify-legan`'s drive (`$V`, see [its SKILL.md](../verify-legan/SKILL.md)) on a run that doctor passes.

1. Drive to the state the claim is about.
2. Add one `mark` per point you make: `"mark <role> <name> = <the note>"`. Each mark draws a numbered red ring on that control. Keep the note to what the person should see, with the measured change when there is one: "Says the computer is connected (was blank)".
3. Take the picture cropped to the part that matters: `"shot <name> of <role> <name>"`, such as `"shot connected of dialog Add computer"`. The crop keeps 24 px around the control so it can be placed.

```sh
node $V drive <run> "go /workbench" "click button More destinations" "click menuitem ~Add computer" "connect-computer" "see Claude Code is ready" "mark button Done = Done closes the dialog once the computer is ready" "shot connected of dialog Add computer"
```

The drive writes `NN-connected.png` with the rings and `NN-connected.notes.md` with the numbered notes. Open the picture: each ring sits on what its note names, and each note is true. Use the PNG as the leaf's evidence and the notes as its `detail`.

For a before and after, run the same steps on a run launched from the base commit (check out the base in another worktree and `node ci/verify.mjs stack up` there), then on this change, and put the two pictures under one claim.
