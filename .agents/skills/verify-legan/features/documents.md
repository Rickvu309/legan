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
- **Second view.** Open the `.docx` with LibreOffice (`soffice --headless --convert-to pdf`) when the text matters.

## Gotchas

- Text documents have no "Save version" button. Each save records a version. Right after a run, history holds one version and "Restore version" is disabled, so edit the text and wait for the save before you prove a restore.
- Opening a document sends a sync mutation. That is the visit being recorded, not an edit.
- History and export can be turned off in the workspace's document settings. Then the menu items are missing.
