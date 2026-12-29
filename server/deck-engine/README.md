# The deck engine

Legan's decks are built, drawn and exported with parts of [AirDesign](https://github.com/rickvu309/airdesign), copied at the commit in `source.json`. AirDesign is under the MIT License. Its licence, its notice and the licences of what it carries travel inside the package. `THIRD-PARTY-NOTICES` holds the notice of every npm package in the built files. The build collects them, and stops if one has none.

- `source.json` names the AirDesign commit.
- `entries/` is what Legan adds: the small interface the server uses (`engine.d.ts`), page numbers, slides drawn as HTML, a check for charts drawn by hand, and the shapes.
- `patches/` holds changes to AirDesign's own files. `native-charts.patch` makes column, bar and line chart blocks real PowerPoint charts. `text-fits-in-office.patch` asks PowerPoint for kerning, which the engine measures with, and gives wrapped text 1% more width, so a line breaks where the engine broke it. `actual-values.patch` keeps the actual number of a target-against-actual chart clear of a plan mark close to it, inside the bar or after the mark, unless a person changed the number, the bar or the mark. `build.mjs` itself changes one line of the kit: a signed number such as "- 35" is words, not a list.
- `build.mjs` builds `../vendor/legan-deck-engine.tgz`, the package the server installs. The same commit and entries always give the same bytes. It writes the package's hash into `../bun.lock`, because Bun installs by that hash.

## Left out

- The AWS, Azure, Google Cloud, Kubernetes and brand logo icons, and the logo set. AirDesign's notice keeps them out of its licence. The build stops if one gets in.
- `sharp`, which brings an LGPL library. Pictures are read with `@napi-rs/canvas`.
- Liberation Sans Narrow, which is under the GPL.
- The preset shape tables from ECMA-376, whose terms AirDesign's notice calls unsettled. `entries/shapes.ts` draws the shapes Legan uses from its own geometry.
- Font downloads. The package carries Carlito and Geist, and any other font a deck names becomes the house font.
- Tests, sample decks and AirDesign's own review records.

## Update

1. Put the new commit in `source.json`.
2. Run `node server/deck-engine/build.mjs`. It needs git, pnpm and the network. It keeps its checkout in `~/.cache/legan-deck-engine`; set `LEGAN_AIRDESIGN` to use another clean checkout of that commit.
3. If a patch no longer applies, fix the patch.
4. In `server/`, run `bun install`, then the server tests.
