# Project files

A person creates a project, uploads source files into its Resources, and opens a file to see the text Legan reads from it. Runs started in the project get these files in their `inputs/` folder.

## Sub-features

- `project-create` creates a project from the Projects list.
- `files-upload` uploads one or more files with progress, and refuses empty files and executables.
- `files-preview` shows "Text Legan reads" for a file and the "Used by Legan" switch.
- `files-remove` deletes a file.

## How to get to it (user POV)

- `/projects`, button "New project", then `/project/<id>`.
- In a project, "Add resource", then "Upload files…", or drop files on the Resources section.
- Click a file row to preview it.

## Driving it with verify-legan

Preconditions: a signed-in run, and a small file such as a CSV in a scratch folder.

- **Create and upload.** `node ci/verify.mjs drive <run> "go /projects" "click button New project" "fill textbox Project name = Q1 review" "click button Create project" "url /project/" "upload /tmp/sales-q1.csv" "see Added sales-q1.csv"`. `steps.json` shows `POST /api/files 201`.
- **Preview.** `"click button ~sales-q1.csv," "find dialog sales-q1.csv" "see January" "shot file-preview of dialog sales-q1.csv" "click button Done"`. The picture shows the file's text.
- **Second view.** `"reload" "find button ~sales-q1.csv," "shot project-after-reload"`, and `node ci/verify.mjs records <run> projects name`.

## Gotchas

- The project id is a slug of its name, so a second "Q1 review" gets another id. Read the address after "Create project".
- The file input is hidden. `upload` sets files on it directly, the way a drop does; it does not open the "Upload files…" picker.
- A file row's name carries its size, such as "sales-q1.csv, 52 B". Match it with `~sales-q1.csv,`.
- The preview text has no region name in the accessibility tree. Check it with `see <text from the file>`.
