# Decks

A deck is a document of slides. A person opens a deck Legan made, edits a slide's text, saves a version, looks at the version history, and downloads it as PowerPoint.

## Sub-features

- `deck-edit` edits slide fields such as "Slide title" and "Subtitle".
- `deck-version` saves a version with "Save version" and shows "Saved version N".
- `deck-history` lists versions under "Version history" and restores one.
- `deck-export` downloads it with "Download as PowerPoint".

## How to get to it (user POV)

- The answer of a run that wrote `deck.json`, or "New document", then "New deck".
- The deck toolbar: "Save version", "Version history", "Present", and "Document options".

## Driving it with verify-legan

Preconditions: a run with a connected computer. Make a deck with `"go /workbench" "click textbox Ask Legan…" "type [stand-in:deck] Make a two-slide deck" "press Enter" "see Wrote deck.json"`, then get its id with `node ci/verify.mjs records <run> documents title,kind`.

- **Edit and save a version.** `node ci/verify.mjs drive <run> "go /document/<id>" "find listbox Slides" "fill textbox Subtitle = Edited by hand" "click button Save version" "see Saved version" "shot deck-saved"`. `steps.json` shows `POST /api/documents/…/save 200`.
- **History.** `"click button Version history" "find listbox Versions" "shot deck-history"`.
- **PowerPoint.** `"downloads" "click button Document options" "click menuitem Download" "click menuitem Download as PowerPoint" "see-download pptx"`.

## Gotchas

- "Subtitle" exists only on a slide with the Title layout. The stand-in deck's first slide has it.
- The PowerPoint download exists only with a server. The demo app has no Download submenu for decks.
