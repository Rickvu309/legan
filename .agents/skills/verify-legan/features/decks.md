# Decks

A deck is a document of slides. A person opens a deck Legan made, edits a slide's text, saves a version, looks at the version history, and downloads it as PowerPoint.

## Sub-features

- `deck-edit` edits slide fields such as "Slide title" and "Subtitle".
- `deck-version` saves a version with "Save version" and shows "Version N saved".
- `deck-history` lists versions under "Version history" and restores one.
- `deck-export` downloads it with "Download as PowerPoint".

## How to get to it (user POV)

- The answer of a run that wrote `deck.json`, or "New document", then "New deck".
- The deck toolbar: "Save version", "Version history" and "Present". "Document options" sits beside the title.

## Driving it with verify-legan

Preconditions: a signed-in run. `"go /documents" "drawn" "click button New document" "click menuitem ~New deck" "click menuitem Blank" "url /document/" "drawn"` makes a deck with no computer. With a connected computer, make one with `"go /work?home=work" "click textbox Message Legan" "type [stand-in:deck] Make a two-slide deck" "press Enter" "see Wrote deck.json"`, then get its id with `node ci/verify.mjs records <run> documents title,kind`.

- **Edit and save a version.** `node ci/verify.mjs drive <run> "go /document/<id>" "find listbox Slides" "fill textbox Subtitle = Edited by hand" "click button Save version" "find-no button Save version" "see saved" "shot deck-saved"`. `steps.json` shows `POST /api/documents/…/save 200`.
- **History.** `"click button Version history" "find listbox Versions" "shot deck-history"`.
- **PowerPoint.** `"downloads" "click button Document options" "click menuitem Download" "click menuitem Download as PowerPoint" "see-download pptx"`.

## Gotchas

- "Subtitle" exists only on a slide with the Title layout. The stand-in deck's first slide has it.
- A designed deck has no "Subtitle" field and no "Save version" button. Its slides are edited through "Edit this slide".
