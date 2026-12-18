# Documents, versions and export

A person opens a document Legan wrote, reads and edits it, looks at earlier versions and restores one, and downloads it as Word or PDF.

## Sub-features

- `doc-open` opens a document at `/document/<id>`.
- `doc-history` shows versions under "Show document history" (`?v=history`), and "Restore version".
- `doc-export` downloads it with "Download as Word".

## How to get to it (user POV)

- The answer of a run that wrote `report.md`, or the Documents list at `/documents`.
- Button "Document options", then "Show document history", or "Download", then "Download as Word".

## Driving it with verify-legan

Preconditions: a run that made a document ([start-work.md](./start-work.md)). Get its id with `node ci/verify.mjs records <run> documents title`.

- **Download as Word.** `node ci/verify.mjs drive <run> "go /document/<id>" "see Summary" "downloads" "click button Document options" "click menuitem Download" "click menuitem Download as Word" "see-download docx" "shot document"`. `Summary.docx` lands in the run's scratch folder under `downloads/NN-drive`, outside the evidence, and `steps.json` names its path.
- **History.** `"click button Document options" "click menuitem Show document history" "find listbox Versions" "shot history"`.
- **Typing is saved, even when the page goes.** Steps cannot wait, so pauses come from real steps: `"type Burst one" "press ArrowRight" "type , burst two" "press ArrowRight" "type , burst three" "server documents has burst three"` types in bursts about half a second apart. `"type …" "reload" "drawn" "server documents has …"` leaves within a second. Then open history and check `see-no Not applied`. The `documents` journey does both for a document and a deck. Give each run's text its own words: `server documents has` matches any document of the account.
- **Recently deleted.** Delete a private document through Document options › Delete, then `"server deletedDocuments has <title>"`, `reload`, and `"click button Restore <title>"`. The `documents` journey does this. An entry older than 30 days is removed the next time the app loads.
- **Second view.** Open the `.docx` with LibreOffice (`soffice --headless --convert-to pdf`) when the text matters.

## Gotchas

- Text documents have no "Save version" button. Each save records a version. Right after a run, history holds one version and "Restore version" is disabled, so edit the text and wait for the save before you prove a restore.
- A copy of unsaved content is kept in localStorage under `legan.drafts.documents.<account>` when the page hides, and put back a second after the next load with the line "Restored what you typed in …". Chrome's request blocking and offline mode do not reliably stop a keepalive save sent while the page unloads, so to prove the put-back path, plant that key and load the app.
- Opening a document sends a sync mutation. That is the visit being recorded, not an edit.
- History and export can be turned off in the workspace's document settings. Then the menu items are missing.
