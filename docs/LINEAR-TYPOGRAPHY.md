# Typography and capture quality

We measured the [Linear demo issue list](https://linear.app/demo/team/ENG/active), [issue ENG-126](https://linear.app/demo/issue/ENG-126/account-balance-shows-zero-until-refresh), a [document](https://linear.app/demo/document/welcome-to-linear-readme-6511a44ea20b), a [project](https://linear.app/demo/project/vendor-payments-mobile-experience-48c8ee461d28/overview) and an [initiative](https://linear.app/demo/initiative/intelligent-expense-classification-ebc32d3914a6/overview) on 15 December 2026. We used the same Linux Chromium browser at 1440 × 900 CSS pixels and 2× device density for Linear and the local Storybook.

The [signed-in layout measurements](LINEAR-GRID-AND-RATIOS.md) cover a separate workspace with a 48px rail and an 800px document column. The public demo omits that rail and uses an 840px reading column. Legan keeps the rail and centers the wider column within the remaining space. That shifts the document 24px to the right.

## Results

We entered the demo title and description in an isolated local Storybook issue. The page uses the real editable controls. We supplied the same ID and title through the Issue row Playground. No demo records were edited or added to Legan’s seed data.

| Measurement in CSS pixels | Linear | Legan |
| --- | ---: | ---: |
| Issue row height | 44 | 44 |
| Width of the text ENG-126 | 57.688 | 57.688 |
| Identifier column in the seven-character example | 61 | 61 |
| Width of the row title | 258.5 | 258.5 |
| Issue title top | 112.25 | 112 |
| Visible issue title width | 439.5 | 439.5 |
| Space between title and description | 24 | 24 |
| Document title top | 160.5 | 161 |
| Document reading width | 840 | 840 |

We measured row text with a DOM Range. For the editable issue title, we measured the span of pixels with a green channel below 180 and divided by two. Setting the optical size reduced the title from 453.5px to 440px. The latest grayscale capture measures 439.5px, a one-device-pixel difference from the earlier subpixel capture. Both descriptions break at the same word. Antialiasing varies across operating systems and browsers.

## Use the same type in a control and its reading view

The [type styles](../app/src/design-system/foundations/typography.css) serve the [Text atom](../app/src/design-system/components/primitives/Text/Text.jsx), native editing controls and rich text. Apply a named variant to Text, or the corresponding class to an editable element. A CSS `font` shorthand resets the feature and variation settings, so keep both in the shared style.

| Role | Size / line height | Weight | Letter spacing | OpenType settings |
| --- | --- | ---: | --- | --- |
| Issue, document, project or initiative title | 24 / 32 | 600 | −0.16px | `opsz` 32, `calt` |
| Document section heading | 19 / 28 | 600 | +0.05px | `calt` |
| Description or paragraph | 15 / 24 | 450 | −0.1px | `calt` |
| Project or initiative summary | 15 / 23 | 450 | −0.1px | `calt` |
| Activity heading | 15 / 23 | 600 | normal | default |
| Issue row title | 13 / normal | 500 | normal | default |
| Issue identifier | 13 / normal | 450 | −0.26px | `calt`, `cpsp`, `tnum` |
| Activity and metadata | 12 / 16.8 | 450 | normal | default |

`opsz` selects the display drawing of the letters. `calt` enables contextual alternates, `cpsp` adjusts capital spacing and `tnum` gives digits equal width. The ID reported `font-variant-numeric: normal` in the demo, but its inner span explicitly enabled `tnum` through `font-feature-settings`. Inspect the text node’s immediate parent when remeasuring.

```jsx
<Text as="h1" variant="title" tone="heading">{title}</Text>
<Text variant="id" tone="muted">{issue.id}</Text>
<Textarea bare autoSize className="type-reading" aria-label="Description" />
```

The measured light foregrounds for headings, body text and muted text are `#1B1B1B`, `#2F2F31` and `#5C5C5E` on `#F9F9FA`. The dark values are `#FFFFFF`, `#E3E4E6` and `#959597` on `#121213`. Use the stronger body role for numbers on tinted diff backgrounds. Legan keeps its green accent, product mark and system monospace stack.

## Verify the files and the rendering

The upright and italic [Inter 4.1 files](https://rsms.me/inter/) are self-hosted under the [SIL Open Font License](../app/src/design-system/fonts/Inter-OFL.txt). Their SHA-256 digests match Linear’s [upright](https://static.linear.app/fonts/InterVariable.woff2?v=4.1) and [italic](https://static.linear.app/fonts/InterVariable-Italic.woff2?v=4.1) files byte for byte. The [measured spec](../app/scripts/linear-spec.json) holds the digests and typography. The contract test reads the local files offline.

The Storybook shell and story iframe are separate documents. Both need the font stylesheet. The manager wordmark uses real HTML text alongside the vector mark. A standalone SVG image cannot use the page’s loaded font. The browser test checks the fonts Chromium actually used for the wordmark, navigation and overview heading.

Run these commands from `app/`.

```sh
npm run test:contracts
npm run test:stories
npm run check:parity
node scripts/check-stories.mjs --only '^pages--issue$' --capture /tmp/legan-issue.png
node scripts/check-stories.mjs --only '^pages--my-issues$' --theme dark --capture /tmp/legan-issues-dark.png
```

The capture runner starts Chromium at 2×, matches the viewport density and emulates a desktop mouse. This keeps touch-only controls out of desktop screenshots. Captures omit browser scrollbars, as Playwright does. Interactive previews retain native scrolling. On Linux, viewport emulation alone produced a 2880 × 1800 PNG but the row title measured 261px. With both scales set to 2× it measured 258.5px, matching Linear. The runner waits for fonts and short transitions, uses sRGB with grayscale antialiasing and verifies the PNG dimensions. Compare at the original 1440 × 900 layout size on a 2× screen or inspect the source pixels directly. A 1440px page squeezed into a 720px pane makes a 13px label occupy only 6.5px. Crop the area under review when sharing a narrow preview.

To refresh a measurement, open the public demo and the corresponding Storybook story at the same viewport and zoom. Select the direct text container in DevTools and run this local snippet. It returns style and geometry without capturing the text.

```js
await document.fonts.ready
const element = $0
const css = getComputedStyle(element)
const range = document.createRange()
range.selectNodeContents(element)
const keys = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'fontVariationSettings', 'fontFeatureSettings', 'fontVariantNumeric', 'textRendering',
  'webkitFontSmoothing', 'color']
console.table(Object.fromEntries(keys.map(key => [key, css[key]])))
console.log(element.getBoundingClientRect(), range.getBoundingClientRect(), devicePixelRatio)
```

A DOM Range does not measure a textarea’s value. Use the rendered screenshot for that comparison. Keep reference images in the ignored `app/ref/` directory, outside the Storybook build.
