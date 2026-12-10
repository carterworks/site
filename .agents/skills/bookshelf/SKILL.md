---
name: bookshelf
description: Put a book on carter.works/media-diet. Use when the user says they finished, started, or gave up on a book.
---

# Bookshelf

[`scripts/book.mjs`](../../../scripts/book.mjs) finds the book on Fable, writes it into `content/bookshelf.yaml` and saves its cover to `content/covers/<id>.avif`; `--help` lists its flags. A book already there moves to the new shelf, keeping its other lines.

1. **Dry run.** Run `node scripts/book.mjs "<title> <author>" --shelf=<shelf> --dry-run`, with the author when they gave one. The shelf follows their words: finished is `finished` (the default), started or reading is `reading`, gave up or put down is `did-not-finish`. Pass `--date` only when they named a day, month or year; the date otherwise is today. Done when the run prints the entry it would write.
2. **Confirm the match.** Fable's search always returns its nearest books, so the `→` line must be the book they named, by title and author. When it isn't, rerun with `--pick=N` for the right result, or a sharper query. When it prints `No cover`, ask them for a cover image's URL and rerun with `--cover=<url>`. When the output shows `Already on the bookshelf as:` with a `finished` date and they say they finished it again, ask them before changing it: an entry holds one finish. Done when the entry is the right book with the right shelf and date.
3. **Write.** Rerun the confirmed command without `--dry-run`. When the book is in a series, give it `series:` if Fable left it out, and `number:` after it with the book's place in the series (2.5 for a novella between 2 and 3); the page orders a series by it, and `src/lib/bookshelf-data.test.ts` checks each series was read in order. Done when the entry has both.
4. **Build.** Run `pnpm build`. Done when it completes.
5. **Ship.** On a new branch named `bookshelf/<id>`, commit the entry and its cover with the `commit` skill and open a pull request with the `file-pr` skill; merging to `main` deploys. Done when you have handed them the pull request's link.
