# Documents, versions and export

A person opens a document Legan wrote, reads and edits it, looks at earlier versions and restores one, and downloads it as Word or PDF.

## Sub-features

- `doc-open` opens a document at `/document/<id>`.
- `doc-history` shows versions under "Version history" (`?v=history`), and "Restore version".
- `doc-export` downloads it with "Download as Word".

## How to get to it (user POV)

- The answer of a run that wrote `report.md`, or the Documents list at `/documents`.
- Button "Document options", then "Version history", or "Download", then "Download as Word".

## Driving it with verify-legan

Preconditions: a run that made a document ([start-work.md](./start-work.md)). Get its id with `node ci/verify.mjs records <run> documents title`.

- **Download as Word.** `node ci/verify.mjs drive <run> "go /document/<id>" "see Summary" "downloads" "click button Document options" "click menuitem Download" "click menuitem Download as Word" "see-download docx" "shot document"`. `Summary.docx` lands in the run's scratch folder under `downloads/NN-drive`, outside the evidence, and `steps.json` names its path.
- **History.** `"click button Document options" "click menuitem Version history" "find listbox Versions" "shot history"`.
- **Restore.** `"go /documents" "drawn" "click button New document" "click menuitem ~New document" "url /document/" "drawn" "click textbox Text" "type First wording" "server documents has First wording" "click button Save version" "find-no button Save version" "click textbox Text" "type  and second wording" "server documents has second wording"`, then `"click button Document options" "click menuitem Version history" "find listbox Versions" "click option ~Version 1" "click button Restore version" "see Version restored" "server documents has no second wording"`.
- **Typing is saved, even when the page goes.** Steps cannot wait, so pauses come from real steps: `"type Burst one" "press ArrowRight" "type , burst two" "press ArrowRight" "type , burst three" "server documents has burst three"` types in bursts about half a second apart. `"type …" "reload" "drawn" "server documents has …"` leaves within a second. Then open history and check `see-no Not applied`. The `documents` journey does both for a document and a deck. Give each run's text its own words: `server documents has` matches any document of the account.
- **Recently deleted.** Delete a private document through Document options › Delete, then `"server deletedDocuments has <title>"`, `reload`, and `"click button Restore <title>"`. The `documents` journey does this. An entry older than 30 days is removed the next time the app loads.
- **Second view.** Open the `.docx` with LibreOffice (`soffice --headless --convert-to pdf`) when the text matters.

## Gotchas

- Autosaves by one person within 10 minutes replace each other in the history. "Save version" keeps one of its own, so press it before the edit that a restore should undo. The numbers depend on when autosaves landed, but version 1 is always from before that edit. `~Version` alone takes the current one, which cannot be restored. Right after a run, history holds one version and "Restore version" is disabled.
- In the Document pane beside a chat, "Download as Word" sits directly in "Document options". The "Download" submenu is on the full page only.
- A copy of unsaved content is kept in localStorage under `legan.drafts.documents.<account>.<tab>` soon after typing and when the page hides, and put back a second after the next load with the line "Restored what you typed in …". Chrome's request blocking and offline mode do not reliably stop a keepalive save sent while the page unloads, so to prove the put-back path, plant that key and load the app.
- Opening a document sends a sync mutation. That is the visit being recorded, not an edit.
- History and export can be turned off in the workspace's document settings. Then the menu items are missing, except the downloads for the owner of the workspace.
