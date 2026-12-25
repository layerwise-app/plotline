# Plotline design

Plotline looks like a well-set statistical atlas: white paper, near-black ink, and one cobalt. The charts carry the page, and everything around them stays quiet. Values live in `src/styles/design-system.css`; shared utilities live in `src/styles/app.css`.

## Color

| Token | Light | Dark | Means |
| --- | --- | --- | --- |
| `--background` | `#ffffff` | `#101319` | Paper |
| `--foreground` | `#14171c` | `#e9ebf0` | Ink: text, rules, axes, waterfall steps |
| `--now`, `--primary` | `#1f3fd6` | `#7f9bff` | The current period, links, the main action |
| `--before` | `#9aa0ab` | `#6b7382` | The period it is compared with |
| `--wash` | `#e9edfc` | `#1b2340` | Days under the pointer or being explained |
| `--destructive` | `#b3261e` | `#ff8a7a` | A change for the worse, errors, deleting |
| `--cat-1` to `--cat-6` | 6 hues | 6 hues | Categories only |

- Cobalt always means "now". Don't use it to decorate.
- Only a change for the worse gets color. A change for the better stays in ink, and a sign shows the direction, so meaning never depends on color.
- The 6 category hues were checked for color blindness in each theme. They go to categories in alphabetical order, so a filter never repaints the ones that stay. Past 6, the rest fold into gray.
- The dark theme has its own steps. It is not an inversion.
- Body text has at least 4.5:1 contrast.

## Type

- **Fira Sans** for text and numbers, with tabular figures (`.figures`) wherever numbers line up or change.
- **Fira Sans Condensed** for axis labels, notes on charts, and small captions (`.eyebrow`, `font-narrow`).
- Headings are semibold. The page title states the finding when there is one: "Revenue fell 26% last week".

## Charts

- Labels sit on the line, the stack, or the bar. There are no legends.
- Axes have 3 to 5 round steps and hairline rules. Bars and totals start at 0. Lines of ratios and averages may leave 0 out.
- The current period is a 2.25 px cobalt line, and the period before is a 1.25 px gray one behind it.
- A partial day is a hollow dot on a dotted line. A missing day is a small cross on the axis. A real 0 is a point at 0.
- A ring marks an unusual day.
- Notes hang from the top edge: a dot for 1 day, a bracket for several. When their words compete for room, the note nearest the largest change goes first, then the newest. Every dot and bracket opens its note.
- When a page shows 2 sets of dates, each heading names its own. The ruler's dates are cobalt, and any others are ink.
- Waterfall steps are ink: filled for a decrease and outlined for an increase. Totals are gray and cobalt.
- Every chart has a table view, a CSV, a PNG, and an SVG.

## Layout and components

- Structure comes from rules, not boxes: a 3 px ink rule on top of the page, a 1 px ink rule over a section, and hairlines between rows. No cards.
- Corners are 2 to 4 px. Only things that float, such as menus and readings, have a shadow.
- A number that opens has a dotted underline.
- The time ruler stays at the bottom, within thumb reach on a phone. Panels open beside the page on a wide screen and above the ruler on a phone.
- Focus is a 2 px cobalt outline with a 2 px gap, on everything.

## Motion

Charts glide after the ruler and settle in about 90 ms. Panels slide in over 160 ms. Nothing else moves, and with reduced motion nothing does.

## Photos

Black-and-white photos by Willem van de Poll, all from one trip through Scotland in 1934. Keep new ones to the same light and grain, or replace the whole set.

## Words

Short sentences, American English, numerals for every number, and dates such as May 14, 2026. An explanation says "accounts for", never "caused".
