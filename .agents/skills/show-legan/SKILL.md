---
name: show-legan
description: "Show a person one page that answers their question about Legan: a decision at the top, two to four branches split on one axis, and the evidence under each branch, as Markdown and a picture. Use when the owner or the lead asks which option you pick, how part of Legan works, or whether finished work is done and right, in chat, in Linear or at the top of a PR, including the annotated screenshot a visible change needs."
---

# Show Legan

Every Show output is one page: the answer to the person's question at the top, an issue tree of two to four branches split on one axis, and the evidence under each branch. The picture is for skimming. The Markdown holds each claim's detail and evidence.

## Pick the job

| The person asks | Kind | The first split |
| --- | --- | --- |
| "What will you do?" "Which option?" | `decide` | `options`; mark the one you pick `"chosen": true` |
| "How does this work?" | `explain` | `steps` in time order (`"loop": true` when the last feeds the first), or `parts` |
| "Is it done and right?" | `assure` | `reasons`, each resting on evidence: a CI run first (the `journeys` lane uploads its evidence), a local `verify-legan` run when CI cannot show it; a PR opens with this kind |

Start from the question the person asked, in their words. "Can a new account connect a computer?" stays that question; never swap it for the title of what you built. The answer replies to it directly: "Yes", "Partly" or "No", then why.

## Write for the person reading it

The owner skims the picture and reads the Markdown, never the code. A claim is all the picture shows, so it stands alone. Add a `detail` whenever the claim alone would make them ask "so what?" or "how?".

Write plainly, like one person talking to another. Name the thing before you explain it, give the mechanism instead of a label, keep one name per thing, and keep each sentence to one or two commas. The tool refuses code, paths, file names and PR numbers in claims; they belong in the evidence.

| Layer | Instead of | Write |
| --- | --- | --- |
| Claim | Pairing flow passes e2e on stand-in stack | A new account connected a computer from the composer |
| Detail | connect-computer step reads LEGAN_CODE | The step copies the code the dialog shows and pairs the real runner with it. |

## Write the tree

```json
{
  "kind": "assure",
  "question": "Can a new account connect a computer and get work done?",
  "answer": {
    "claim": "Yes, a new account connected a computer and its first request finished",
    "group": { "axis": "reasons", "covers": "the computer, the request and the server copy" },
    "children": [
      {
        "claim": "The dialog said the computer is connected",
        "evidence": [{ "ref": "~/tmp/legan-verify/v-1a2b3c/01-drive/01-connected.png", "source": "Observed", "verdict": "passed" }]
      },
      {
        "claim": "The server lists the run as done",
        "evidence": [{ "ref": "~/tmp/legan-verify/v-1a2b3c/01-drive/proof.md", "source": "Observed", "verdict": "passed" }]
      }
    ]
  }
}
```

```sh
node .agents/skills/show-legan/bin/show-legan.mjs tree.json [--out <dir>]
```

It writes `tree.md`, `tree.html` and `tree.png` and prints the verdict and any faults in the picture. Exit 0 means no refusal and no fault. A refusal names the rule, the box (A, B1, B1a) and what to change.

Evidence `source` is `Proposal` (an idea), `Prototype` (tried under a setup, such as the stand-in agent) or `Observed` (the real app, the code, a check). A box resting only on `Proposal` draws dashed: not built yet. `ref` is a file in the repo, a file under `~`, a file with a line (`ci/verify/core/supervisor.mjs:120`), or an `https` link. Every ref must open. An `assure` tree needs a verdict on every piece: `passed`, `open` or `failed`. The answer takes its weakest leaf.

The tool cannot see whether a split truly has no overlap, whether a claim is true, or whether a plain word is still jargon to the owner. That is your judgment: name the axis and what it covers honestly, and read every claim against its evidence before you show the page.

## When the evidence is a screen

A leaf about something a person sees rests on a picture of it, made with [annotate.md](annotate.md). Crop it close to the part that matters, so the picture shows that spot and not the whole screen.

## Put it where it is read

A PR body opens with the page:

```markdown
**<the answer>**

<tree.md>
```

GitHub does not show local pictures. Publish `tree.png` and the annotated shots with `node ci/proof.mjs <tree.png> <shot.png> …`, and paste the lines it prints under the answer. For the pair under `## Before / after`, let CI take both pictures: `node ci/proof.mjs --ci --story <story id> --route <path> --pr <n>` fills the section, and when a pair differs in 3% of its pixels or less it adds `marked-<name>.png` under the table: the after picture with each changed area ringed and numbered, as the notes line lists them, while the before and after stay as taken; `--before <base.png> --after <change.png>` publishes a pair you already have. A story is shot at rest, before its play runs, and when that pair is identical CI shoots it again after the play and reports the played pair if it differs, so an open menu or a filled field shows without asking; add `:played` (`--story <id>:played`) only when the pair at rest differs for another reason and you want the played one. If the play stops on one side, that side is still shot where it stopped and the line, manifest and table say "before: the play stopped at ...", so nobody adds a failing line to a play to get a picture any more. `node ci/pr-body.mjs <body.md>` checks the body the way CI does, and the rule is in [ci/pr-body.rule.md](../../../ci/pr-body.rule.md). Outside a PR, such as in Linear, upload with `prepare_file_upload` and paste the markdown it returns.

## Done when

The answer replies to the person's question, the tool printed a verdict and no faults, and you opened the PNG and read it as a design.
