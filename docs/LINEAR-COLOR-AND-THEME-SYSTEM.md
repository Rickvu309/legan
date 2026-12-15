# Linear 2026 Color, Theme & Micro-Interaction System (Legan Adaptation)

Extracted from the live signed-in Linear 2026 web app (`800` CSS custom properties, `190` keyframes, and `30` easing curves) and mapped to Legan's single **Legan Green** accent (`#288164`).

## 1. Surface & Neutral Architecture (Light vs. Dark)

Linear builds its entire UI on a **3-surface neutral hierarchy** (`Shell → Panel → Raised`) computed in LCH (`hue 282`, ultra-low chroma `0.5`) so grays read crisp without warmth or blue cast.

| Role | Legan Token | Linear Light (measured) | Legan Light | Linear Dark (measured) | Proposed Legan Dark |
| --- | --- | --- | --- | --- | --- |
| Shell (backdrop, rail, sidebar) | `--shell` | `#efeff0` (`lch(94.44% 0.5 282)`) | `#EFEFF0` | `#09090a` | `#09090A` |
| Panel (page card) | `--panel` | `#f9f9fa` (`lch(97.94% 0.5 282)`) | `#F9F9FA` | `#121213` | `#121213` |
| Raised (cards, menus, dialogs) | `--raised` | `#fefeff` / `#ffffff` | `#FFFFFF` | `#1c1c1d` | `#1C1C1D` |
| Rule / hairline border | `--rule` | `#e2e2e2` (`lch(95.24% 0 282)`) | `#E2E2E2` | `#212224` | `#212224` |
| Heading text | `--heading` | `#23252a` (`lch(19.6 1.25 282)`) | `#1B1B1B` | `#ffffff` | `#F5F6F7` |
| Body text | `--body` | `#2f2f31` | `#2F2F31` | `#e2e3e5` | `#E2E3E5` |
| Muted text | `--muted` | `#5b5b5d` (`lch(39.2 1.25 282)`) | `#5C5C5E` | `#97979a` | `#97979A` |
| Caption / faint | `--caption` | `#b0b5c0` / `#626467` | `#626467` | `#6b6f76` | `#6B6F76` |

### 12-Step Neutral Scale (extracted from Linear CSS)
- `--gray1`: `hsl(0, 0%, 99%)`
- `--gray2`: `hsl(0, 0%, 97.3%)`
- `--gray3`: `hsl(0, 0%, 95.1%)`
- `--gray4`: `hsl(0, 0%, 93%)`
- `--gray5`: `hsl(0, 0%, 90.9%)`
- `--gray6`: `hsl(0, 0%, 88.7%)`
- `--gray7`: `hsl(0, 0%, 85.8%)`
- `--gray8`: `hsl(0, 0%, 78%)`
- `--gray9`: `hsl(0, 0%, 56.1%)`
- `--gray10`: `hsl(0, 0%, 52.3%)`

## 2. Accent & Brand Adaptation (Linear Indigo → Legan Green)

Linear uses a single indigo accent (`lch(53 52 287)`). Legan replaces **only** that accent with **Legan Green** (`jade`) across primary actions, row selection, active filter/display pills, keyboard focus rings, unread rail dots, running Work pulses, and chart progress curves:

| Role | Token | Light Value | Proposed Dark Value |
| --- | --- | --- | --- |
| Accent primary | `--accent` | `#288164` | `#3AA882` |
| Accent hover | `--accent-hover` | `#207056` | `#46BA92` |
| Accent wash / chip tint | `--accent-tint` | `#ECF2EF` | `rgba(58, 168, 130, 0.14)` |
| Selected row surface | `--selected` | `#DDEAE5` | `rgba(58, 168, 130, 0.20)` |

## 3. Semantic & Status Colors

| Signal | Token | Value | Usage |
| --- | --- | --- | --- |
| On track / Done / Diff added | `--review` | `#44BC58` | Project health On track, Review ready, Diff additions (`color-mix` wash) |
| In Progress / At risk | `--pending` | `#F0BF00` | Issue In Progress, Project health At risk, warning banners |
| Off track / Error / Diff removed | `--error` | `#F34E52` | Off track health, Blocked by relation, validation errors, Diff deletions |
| Destructive action | `--destructive` | `#8E2730` | Delete buttons, Danger zone (`--destructive-hover: #7A2029`) |
| Neutral status / No updates | `--status` | `#95A2B3` | Backlog/Canceled icons, No updates dashed ring, subtle carets |

## 4. Hover, Press & Elevation Mechanics

- **Translucent hover overlays** ensure hover always reads darker than whatever surface sits underneath:
  - `--hover-row: rgba(13, 16, 22, .04)` (list rows, sidebar nav, property rows)
  - `--hover-control: rgba(13, 16, 22, .07)` (buttons, icon buttons, halos)
  - `--press: rgba(13, 16, 22, .10)` (active press state)
- **Hover timing**: `0s` fade-in (instant tactile response), `150ms` fade-out (`--duration-base` on `--ease-quad-out`).
- **Press scale**: `scale(0.97)` on standard buttons, `scale(0.94)` on tiny icon controls.
- **Shadows (Light)**:
  - `--shadow-control`: `0 3px 6px -2px rgba(0, 0, 0, .02), 0 1px 1px rgba(0, 0, 0, .04)`
  - `--shadow-menu`: `0 0 0 .5px rgba(0, 0, 0, .12), 0 4px 16px -2px rgba(0, 0, 0, .10), 0 2px 4px rgba(0, 0, 0, .04)`
  - `--shadow-dialog`: `0 0 0 .5px rgba(0, 0, 0, .1), 0 16px 48px -8px rgba(0, 0, 0, .18), 0 4px 12px rgba(0, 0, 0, .06)`
- **Shadows (Dark, extracted from Linear)**:
  - `--shadow-control-dark`: `0 4px 4px -1px rgba(0, 0, 0, .04), 0 1px 1px 0 rgba(0, 0, 0, .08)`
- **Cursor**: `default` arrow across controls and navigation links for desktop-app feel; `text` on editable inputs.
- **Fine-pointer guard**: hover treatments stay gated on `(any-hover: hover) and (any-pointer: fine)` so touch devices never get sticky hover states.

## 5. Micro-Interaction & Copywriting Playbook

1. **Keyboard-instant overlays (`[data-instant]`)**: Popovers, menus, dialogs and collapses triggered via keyboard skip enter animations; pointer-triggered layers animate in `150–250ms` using `--ease-out` / `--ease-expo-out`.
2. **Focus ring modality (`[data-focus=key]`)**: `1px` `--accent` ring appears only after `Tab` or arrow-key navigation, never on pointer click.
3. **Tooltip warm-up group**: First tooltip waits `1000ms`; once visible, hovering neighbouring controls opens their tooltips immediately (`0ms`).
4. **Hover-targeted shortcuts**: Hovering a list row or board card targets `S` (Status), `A` (Assignee), `P` (Priority), `L` (Labels), `X` (Select) without needing a click first.
5. **Copy voice**: Short, sentence case, verb-first menu labels (`Change status…`, `Assign to…`, `Create new issue`), relative timestamps (`5h ago`, `Dec 15`, `2d ago`), no em dashes, and **Work** everywhere Linear says Workbench.
