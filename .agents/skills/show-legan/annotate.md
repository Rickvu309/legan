# Annotate a screen for a person

An annotated picture is evidence for one claim on a Show page. Make it with `verify-legan`'s drive (see [its SKILL.md](../verify-legan/SKILL.md)): drive to the state the claim is about, add annotations, then take the shot. Annotations collect for the next `shot` and are gone after it.

| Say | Step | Draws |
| --- | --- | --- |
| "This control is the point" | `mark button Done = Closes the dialog once the computer is ready` | a ring on the control and the note in a numbered label beside it, joined by an arrow |
| "The person clicks here", "look here" | `point button Start chat = Sends the message to the computer` | a mouse pointer on the control; the note is optional |
| "This opens that", "this moved there" | `arrow button New chat -> button ~Create new = Both open the composer` | an arrow from the first control to the second, the note near its middle; the note is optional |

`->` separates the two controls, so a name may hold "to". All three take `in <role> <name>: …` to look inside one region. A note is at most 90 characters: say what the person should see, with the measured change when there is one ("Says the computer is connected, was blank").

Crop close: `"shot connected of dialog Add computer"` keeps 24 px around the control, then grows inside the window to hold the labels. Put at most four annotations in a picture; a fifth goes in a second picture. When the step's `ok` line says a label covers content or an annotation, crop wider or annotate less.

```sh
node ci/dev.mjs remote drive "sign-in" "go /work?home=work" "click button Add computer" "in dialog Add computer: mark radio Windows = Picks the install command for a Windows computer" "shot windows of dialog Add computer"
```

The drive writes `NN-windows.png` and `NN-windows.notes.md`, one line per annotation, numbered as the picture numbers them. The notes file is the text a person who cannot see the picture reads: use it as the leaf's `detail`. Open the picture: each ring, pointer and arrow sits on what its note names, and each note is true.

For a before and after, run the same steps from a worktree of the base commit (`git worktree add <dir> origin/main`, then the same `remote drive` there) and on this change, and put the two pictures under one claim. `node ci/proof.mjs --ci` does both on CI and marks where a pair differs for you.
