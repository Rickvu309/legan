# Project files

A person creates a project, uploads files into its Sources, and opens a file to see the text Legan reads from it. Runs started in the project get the files with "Used by Legan" on in their `inputs/` folder.

## Sub-features

- `project-create` creates a project from the Projects list.
- `files-upload` uploads one or more files with progress, and refuses empty files, files over 50 MB and types it does not list, such as `.exe`.
- `files-preview` shows "Text Legan reads" for a file and the "Used by Legan" switch.
- `files-remove` deletes a file.

## How to get to it (user POV)

- `/projects`, button "New project", then `/project/<id>`.
- In a project, "Add source", then "Upload files…", or drop files on the Sources section.
- Click a file row to preview it.

## Driving it with verify-legan

Preconditions: a signed-in run.

- **Create and upload.** `node ci/verify.mjs drive <run> "go /projects" "click button New project" "fill textbox Project name = Q1 review" "click button Create project" "url /project/" "drawn" "upload ci/verify/fixtures/acceptance/sales-q1.csv" "see Added sales-q1.csv"`. `steps.json` shows `POST /api/files 201`.
- **Preview.** `"click button ~sales-q1.csv 222 B" "find dialog sales-q1.csv" "find region Text Legan reads" "see Cold brew" "find switch Used by Legan" "shot file-preview of dialog sales-q1.csv" "click button Done"`. The picture shows the file's text.
- **Remove.** In the open file, `"click button Delete file" "see File deleted" "server projects has no sales-q1.csv"`.
- **Second view.** Before the removal, `"reload" "drawn" "find button ~sales-q1.csv 222 B" "shot project-after-reload"`, and `node ci/verify.mjs records <run> projects name`.

## Gotchas

- The project id is a slug of its name, so a second "Q1 review" gets another id. Read the address after "Create project".
- The file input is hidden. `upload` sets files on it directly, the way a drop does; it does not open the "Upload files…" picker.
- A file row's name carries its size and use, such as "sales-q1.csv 222 B, used by Legan". Match it with `~sales-q1.csv 222 B`.
- The region "Text Legan reads" is there only when the file has text.
