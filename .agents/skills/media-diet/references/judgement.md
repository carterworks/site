# What counts

The page is a record of what the user finished or put real time into, year by year. Every rule below serves one aim: no **noise**. A reader should see each thing once per year it mattered.

## Movies

- **Finished viewings only.** A movie counts in a year when it was watched to the end that year. `watched` holds one date per finished viewing; viewings within 7 days of each other are one viewing.
- **Rewatches** count within a year: three viewings in 2026 shows once, as "· 3 times". A movie watched in two years shows in both.
- **Partial viewings never count.** Showing the kids a film a few minutes at a time, or stopping partway, adds nothing. When the servers record an abandoned or piecemeal viewing as finished, or the user says one didn't count, remove that date; if no finished viewing is left, remove the entry and its cover. _The Empire Strikes Back_ was removed this way.
- Movies have no did-not-finish list.

## TV

- **One entry per season**, listed in the year its last episode was watched (`finished`). `started` and `finished` come from the first and last episode plays.
- A season counts only once **every episode** is played. One-episode "seasons" (specials, a pilot) are skipped.
- **Currently watching** is `shelf: watching` with no `finished`, like VisionQuest. Set it when the user says they started a show; when they finish it, set `finished` and drop `shelf: watching`.
- Undated seasons (from before the servers' history) sit under "Some time ago". Give one a date only when the user says when.
- TV has no did-not-finish list.

## Games

- **Real time, not launches.** A game counts in a year with at least an hour that year (`played.<year>.hours`), and the sync ignores anything under 30 minutes of new play. Steam's Year in Review is the best source for a past year's hours and replaces the estimate.
- **A finished game without hours** (a console or handheld game) has `finished: true` and a `played` year with only `last`, and shows in that year.
- **Currently playing** is `playing: true`. Set it when the user says they're playing; clear it when they say they stopped or finished.
- Hours that can't be placed in a year go in `earlier` and don't show.
- Launchers, tools, demos and party-pack pickers are not games the user played: hide them (`hidden: true`), as _The Jackbox Megapicker_ is.

## Dates

Use the date the user gives. "Just finished" means today. When only a month or a season is known, a plausible day in it is fine and better than none; say which dates you chose so the user can correct them.

## Hide, don't delete

When a script added something wrong, set `hidden: true` instead of deleting the entry: a deleted entry comes back on the next sync, a hidden one never does. Delete only what you added by hand, or a movie whose last finished viewing you removed.

## Privacy

The page is public. Family members' viewing (the kids' history, other Plex accounts) stays off unless the user watched it too and says it counts.
