<a href="https://layerwise.app"><img src="https://layerwise.app/powered-by.png" alt="Powered by Layerwise" width="174" height="28" /></a>

# Plotline

An analytics dashboard for small teams. It shows what changed in your numbers, when it changed, and which part of the business accounts for it.

- **Drag across a dip or a peak**, and Plotline explains it with steps that add up exactly.
- **One time ruler** moves every chart on the page, with the period before, or the year before, drawn behind.
- **Notes sit on the timeline** and show on every chart that covers their dates.
- **Every number opens** to its formula, its filters, and its rows.

Open `/try` for the full app on sample data. It needs no account, and it stays in your browser.

## Run it

```bash
pnpm install
pnpm db:migrate     # Create the local database
pnpm dev
```

| Command | What it does |
| --- | --- |
| `pnpm test` | Runs the tests for permissions, data rules, dates, and the math |
| `pnpm check-types` and `pnpm lint` | Check types and code style |
| `pnpm build` | Builds for Cloudflare Workers |
| `pnpm sample` | Rebuilds the landing page's numbers after you edit the sample |
| `pnpm db:generate --name <change>` | Writes a migration after you edit `src/db/schema.ts` |

## Change the sample data

The sample is Skerry Line, a fictional ferry company with 5 routes, 4 boats, and 9 harbors. Its whole story is in 1 file: `src/sample/skerry-line.ts`.

1. Edit a route, a fare, a date, or an event in `src/sample/skerry-line.ts`. For example, change `events.storm.name`.
2. Run `pnpm sample`.
3. Run `pnpm test`. The tests check that each event can still be found in the data. If you move or remove one, update `tests/try-mode.test.ts` too.

The change shows on the landing page, in try mode, and in "Load the sample data". Two places keep an older copy:

- **A browser that already opened try mode.** Choose **Reset** there to load the new sample. On a phone, it is in the workspace menu.
- **A workspace that already loaded the sample.** Delete its 3 tables, then load the sample again. A load that stopped partway starts over with the new sample.

The sample's metrics, dashboards, and notes are in `src/sample/workspace.ts`. `public/og-image.jpg`, the picture in link previews, is a screenshot, so replace it by hand.

## Add your own data

A table has 1 date column, up to 12 categories, and up to 12 numbers. Money and other numbers are stored as whole units, such as cents, so sums are exact.

**Upload a CSV.** Plotline guesses each column's type, and you can change it. It lists every row it can't read before it saves anything. An upload can add rows, replace the table, or update rows that share a key.

**Send rows.** Create a key under **Data → Keys**, then:

```bash
curl -X POST https://your-plotline/api/rows \
  -H 'Authorization: Bearer YOUR_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "table": "Bookings",
    "batch": "2026-10-18",
    "rows": [{ "Travel date": "2026-10-18", "Route": "Norhaven–Orra", "Passengers": 4, "Revenue": "90.00" }]
  }'
```

A batch counts once, so it is safe to send the same one again. The key is shown once, and only its hash is stored.

Uploads and replacements can be undone for 24 hours.

**If an upload stops.** Large files and the sample travel in parts, 4 at a time. Nothing shows until every part is in, and then all of it appears at once. If the page closes or the connection drops, the workspace offers to finish or discard the upload:

- Finishing sends only the missing parts. Each part counts once, even from 2 windows.
- This browser keeps the file until the upload is finished. In another browser, choose the same file again.
- Adding the same rows to a table a second time asks first.
- An upload nobody finishes is cleared after 24 hours, the next time someone adds data.

## Limits

Change these in `src/config.ts`.

| Limit | Value |
| --- | --- |
| Tables in a workspace | 10 |
| Rows in a workspace | 200,000 |
| Rows in 1 API request | 5,000 |
| Rows in 1 part of an upload | 10,000 |
| Parts sent at once | 4 |
| Requests per minute for each key | 60 |
| Emails per day for each workspace, invitations included | 50 |
| Addresses for 1 emailed dashboard | 10 |

Layerwise has its own daily email limits by plan. On the Free plan, that is 20 app emails a day.

## How the numbers work

**Explanations.** Plotline compares the days you pick with the period before, the same days a year earlier, or dates you choose. Each part's step is its exact share of the change, including parts that are new or gone. A ratio's change is split into 2: how much each part's own rate moved, and how much the mix between parts moved. Plotline says a part "accounts for" a change. It can't tell you the cause.

- "A year earlier" is 52 weeks, so weekdays line up.
- With fewer than 7 days picked, "the period before" is the same days a week earlier.

**Unusual days.** Plotline compares each day with the same weekday in the previous 8 weeks. It marks the day when the gap to their middle value is more than 3.5 times their usual spread and at least 15% of that middle value.

**Missing days.** A day with no rows is a gap, not a 0. A day that isn't over is drawn as a hollow dot.

## Who can do what

| | Owner | Editor | Viewer |
| --- | --- | --- | --- |
| See dashboards, data, and explanations | Yes | Yes | Yes |
| Change data, metrics, dashboards, and notes | Yes | Yes | No |
| Create keys and share links, and email a dashboard | Yes | Yes | No |
| Invite people, change settings, and delete the workspace | Yes | No | No |

The server checks the role on every action, in `src/server/ops.ts`. A share link opens 1 dashboard, read-only, with only the filters you allow. It can have a password and an end date.

## Where things are

| Path | What is there |
| --- | --- |
| `src/core/` | Dates, metrics, explanations, CSV, and unusual days, with no browser or server code |
| `src/server/` | Every server action, its role, and the data engine. Uploads that can stop and continue are in `imports.ts` and `sample.ts` |
| `src/client/` | The live workspace, try mode, and the shared time ruler |
| `src/components/chart/` | The charts |
| `src/sample/` | Skerry Line |
| `src/routes/` | The pages |
| `DESIGN.md`, `src/styles/design-system.css` | The look: colors, type, and rules for charts |

Set the site's name, description, and custom domain in `src/lib/site.ts`. The local preview never sends real email. Messages and sign-in codes appear under **Email → Local** in Layerwise.

## Credits

**Fonts.** Fira Sans and Fira Sans Condensed, by The Mozilla Foundation, Telefónica S.A., and Carrois. License: [SIL Open Font License 1.1](https://openfontlicense.org). They come from the `@fontsource` packages and are served with the app.

**Icons.** [Lucide](https://lucide.dev), ISC License.

**Photos.** All 3 are by Willem van de Poll, 1934, from the Dutch National Archives (Nationaal Archief) through Wikimedia Commons. License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). They are cropped and resized.

| File in `public/photos/` | Source |
| --- | --- |
| `crossing-*.webp` | [A small ferry with 2 cars crosses the water, 254-2765](https://commons.wikimedia.org/wiki/File:Veerpontje_met_twee_auto%27s_steekt_het_water_over,_Bestanddeelnr_254-2765.jpg) |
| `loading-*.webp` | [A car boards a small ferry, 254-2815](https://commons.wikimedia.org/wiki/File:Auto_gaat_aan_boord_van_een_veerpontje,_Bestanddeelnr_254-2815.jpg) |
| `harbor-*.webp` | [Small boats off the coast of Skye, 254-2816](https://commons.wikimedia.org/wiki/File:Bootjes_voor_de_kust_van_Skye,_Bestanddeelnr_254-2816.jpg) |

Skerry Line, its people, places, and numbers are fictional.
