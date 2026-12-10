---
name: media-diet
description: Sync or add the movies, TV and games on carter.works/media-diet, from Plex, Jellyfin, Steam and Heroic or by hand. Use when the user asks to update or sync the media diet, says they finished, started, stopped or rewatched a movie, season or game, or wants something hidden. Books use the bookshelf skill.
---

# Media diet

The page reads `content/bookshelf.yaml` (the `bookshelf` skill), `content/movies.yaml`, `content/tv.yaml` and `content/games.yaml`, and each entry's cover is `content/covers/<movies|tv|games>/<id>.avif`. Every script here only adds and updates, never deletes, so a hand edit sticks; `hidden: true` keeps an entry off the page and out of every script's reach. Each script's `--help` is the source of truth for its flags.

Two syncs share the work:

- **Weekly, on GitHub.** Every Monday `.github/workflows/media-sync.yml` runs `node scripts/book.mjs --sync` (Fable's shelves) and `node scripts/games.mjs --steam-profile` (the public profile's three most recent games), then commits what changed straight to `main` and starts the deploy. Its two URLs are in `fnox.toml`'s default profile, encrypted to a post-quantum age key that is the repo secret `MEDIA_SYNC_AGE_KEY`; fnox can write those but not read them, so the workflow decrypts them with `scripts/secrets.mjs`.
- **Locally, everything.** `pnpm media:sync` (`--dry-run` first; `--help` explains) runs Fable, Steam's whole library and session logs, Heroic, and Plex and Jellyfin, then verifies, builds and commits; on `main` it also pushes. It reads `fnox.toml`'s `local` profile, encrypted to the admin age key, which holds the Fable and Steam URLs again and the Plex and Jellyfin URLs and tokens. When a token stops working, [servers.md](references/servers.md) says where to get a new one; store it with `fnox -c fnox.toml -P local set <NAME> -p local`.

Steps 2 and 4 below are what `pnpm media:sync` runs; follow them by hand when its dry run shows something to correct, and for the Year in Review, the Steam Deck's logs (`--logs=DIR`) and anything no source knows.

Before you write anything, read [judgement.md](references/judgement.md): it says what counts as finished, how rewatches and partial viewings are handled, and when to hide something rather than delete it. Every change you make must pass its rules.

Pick the branch that matches the request:

- **"I finished / started / played X"** — one title the user names: step 1.
- **"Sync the media diet"** — everything since the last sync: steps 2 to 4, skipping any source you can't reach.
- **"Hide X" or "that's wrong"**: set `hidden: true` on the entry, or fix its dates by hand, then step 5.

Every branch ends with steps 5 and 6.

1. **Add one title.** Run `node scripts/add.mjs <movie|tv|game> "<title>" … --dry-run`; `--help` lists the flags. It looks the title up in keyless public catalogues (iTunes, TVmaze, the Steam store, Wikidata), prints the numbered matches, the entry and the cover, and updates an entry that already exists instead of adding a second. Done when the dry run picked the right work (right year, season and platform; `--pick=N` or `--year` fixes a wrong one), shows the dates the user gave (today when they gave none), and has a cover that is box art or a poster; then run it without `--dry-run`. When it finds no cover, or only a screenshot, find the box art or poster with the browser tools and pass its URL or a saved file as `--cover`. "I just played through all of _The Minish Cap_" is `game "The Legend of Zelda: The Minish Cap" --platform="Game Boy Advance" --finished`, with `--hours` only if the user says how long.
2. **Sync games.** On the machine the user plays on, run `node scripts/games.mjs --dry-run`. A game moves only after 30 more minutes of play, so a launch that only checked something does nothing. If they played on the Steam Deck since the last sync, copy its `~/.local/share/Steam/logs/gameprocess_log*.txt` into a scratch folder and add `--logs=<folder>`; without them its hours land in the year Steam last saw it. Done when each change in the dry run is a game they really played; hide any that isn't (a launcher, a tool, a demo), then run it without `--dry-run`.
3. **Import Steam's Year in Review** — only in December or later, once for each year Steam has published and `played` doesn't yet reflect. Steam's per-year hours replace the sync's estimate. Ask the user to open `https://store.steampowered.com/replay/<steamid64>/<year>` signed in and paste `scripts/steam-replay.js` into the console; it downloads `steam-replay-<year>.json` (with the browser tools, run the same script in their tab yourself). Run `node scripts/games.mjs --year-in-review=<file> --dry-run`. Done when the games listed under that year match what the user played, then run it for real.
4. **Sync movies and TV.** Follow [servers.md](references/servers.md) to reach Plex and Jellyfin, then run `node scripts/watched.mjs --dry-run` with the variables it lists set inline on the command. Done when every added viewing or season is one the user finished and every added date is plausible; hide or correct the rest by hand, then run it without `--dry-run`.
5. **Check.** Run `pnpm verify` and `pnpm build`; `src/lib/media-diet-data.test.ts` fails on a missing cover or a duplicate id. Done when both pass.
6. **Ship.** On a new branch named `media-diet/<date>`, commit with the `commit` skill and open a pull request with the `file-pr` skill; merging to `main` deploys. Done when you have handed the user the pull request's link.
