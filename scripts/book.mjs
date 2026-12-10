import { access, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";

const DATA = new URL("../content/bookshelf.yaml", import.meta.url);
/** Twice the width the page shows a cover at. */
const COVER_WIDTH = 480;
const SEARCH = "https://api.fable.co/api/search";

/** The date each shelf records. */
export const SHELVES = {
  finished: "finished",
  reading: "started",
  "did-not-finish": "stopped",
};

/** Fable's lists that the bookshelf follows, and the shelf each one is. Want to Read is left out. */
export const LISTS = {
  "Currently Reading": "reading",
  Finished: "finished",
  "Did Not Finish": "did-not-finish",
};

/** A book only moves forward along these, so a finished book stays finished. */
const RANK = /** @type {Record<string, number>} */ ({
  reading: 0,
  "did-not-finish": 1,
  finished: 2,
});

const DATE_KEYS = ["started", "finished", "stopped"];
const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

const usage = `Usage: node scripts/book.mjs <title or ISBN> [--shelf=finished] [--date=YYYY-MM-DD] [--pick=N] [--cover=URL] [--dry-run]
       node scripts/book.mjs --sync [--dry-run]

Finds the book on Fable and puts it on the bookshelf, content/bookshelf.yaml,
with its cover in content/covers/<id>.avif. A book already there moves to the
shelf instead, keeping any edits made to it, and gets a cover if it has none.

  --shelf    finished (default), reading or did-not-finish
  --date     when it was finished, started or put down, as YYYY, YYYY-MM or
             YYYY-MM-DD; today by default
  --pick     take the Nth search result rather than the first
  --cover    the cover image to save, in place of Fable's
  --dry-run  print the entry without writing it or saving its cover

  --sync     bring the bookshelf up to date with Fable's Currently Reading,
             Finished and Did Not Finish lists, read from FABLE_LISTS_URL: a
             book not on the shelf is added with its date and cover, and one
             on an earlier shelf moves forward. Dates already set are kept,
             hidden entries are never touched, and Want to Read is ignored.
  --dry-run  with --sync, print the changes without writing them or saving
             any covers`;

/** @typedef {{ title: string, subtitle?: string, authors: { name: string }[], series_title?: string | null, page_count?: number | null, isbn?: string, cover_image?: string | null, url?: string, published_date?: string | null, started_reading_at?: string | null, started_reading_date_type?: string | null, finished_reading_at?: string | null, finished_reading_date_type?: string | null }} FableBook */
/** @typedef {{ shelf: keyof typeof SHELVES, date: string }} Placement */

/** @param {string} text */
export const slug = (text) =>
  text
    .normalize("NFKD")
    .replace(/[^\x00-\x7f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Today in the reader's time zone, which is the day they finished it. */
export function today(now = new Date()) {
  const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const quote = (/** @type {string} */ text) => JSON.stringify(text);

/**
 * The title as the bookshelf writes it: without Fable's "(Series, #2)" tag,
 * which the series field holds, and with typographic apostrophes.
 * @param {string} title
 */
export const tidyTitle = (title) =>
  title.replace(/\s*\([^()]*#[\d.]+\)$/, "").replaceAll("'", "’");

/**
 * The book's entry, in the file's field order.
 * @param {FableBook} book
 * @param {string} id
 * @param {Placement} placement
 */
export function entryFor(book, id, { shelf, date }) {
  return [
    `- id: ${id}`,
    `  title: ${quote(tidyTitle(book.title))}`,
    book.subtitle !== book.title &&
      book.subtitle &&
      `  subtitle: ${quote(book.subtitle)}`,
    `  authors: [${book.authors.map(({ name }) => quote(name)).join(", ")}]`,
    book.series_title && `  series: ${quote(book.series_title)}`,
    `  shelf: ${shelf}`,
    `  ${SHELVES[shelf]}: ${quote(date)}`,
    book.page_count && `  pages: ${book.page_count}`,
    book.isbn && `  isbn: ${quote(book.isbn)}`,
    book.url && `  fable: ${quote(book.url)}`,
  ]
    .filter(Boolean)
    .map((line) => `${line}\n`)
    .join("");
}

/**
 * Moves an entry to the shelf, with its date beside its other dates, leaving
 * every other line as it was. `keepDate` leaves a date already there alone.
 * @param {string} entry
 * @param {Placement} placement
 * @param {{ keepDate?: boolean }} [options]
 */
function move(entry, { shelf, date }, { keepDate = false } = {}) {
  const key = SHELVES[shelf];
  const lines = entry
    .replace(/^ {2}shelf: .*$/m, `  shelf: ${shelf}`)
    .split("\n");
  const at = lines.findIndex((line) => line.startsWith(`  ${key}: `));
  if (at >= 0) {
    if (!keepDate) lines[at] = `  ${key}: ${quote(date)}`;
  } else {
    const after = lines.findLastIndex((line) =>
      ["shelf", ...DATE_KEYS].some((name) => line.startsWith(`  ${name}: `)),
    );
    lines.splice(after + 1, 0, `  ${key}: ${quote(date)}`);
  }
  return lines.join("\n");
}

/**
 * Puts the book on the shelf: a new entry at the top of the file, or the
 * existing one, matched by ISBN or Fable link, moved.
 * @param {string} yaml
 * @param {FableBook} book
 * @param {Placement} placement
 */
export function shelve(yaml, book, placement) {
  const entries = yaml.split(/^(?=- id: )/m);
  const same = (/** @type {string} */ entry) =>
    (book.isbn && entry.includes(`  isbn: ${quote(book.isbn)}\n`)) ||
    (book.url && entry.includes(`  fable: ${quote(book.url)}\n`));
  const at = entries.findIndex(same);
  if (at >= 0) {
    const was = entries[at];
    const entry = move(was, placement);
    entries[at] = entry;
    const id = /^- id: (.*)$/m.exec(was)?.[1] ?? "";
    return { yaml: entries.join(""), entry, id, was, added: false };
  }
  const id = newId(entries, book);
  const entry = entryFor(book, id, placement);
  return { yaml: entry + yaml, entry, id, was: undefined, added: true };
}

/**
 * The id a new book gets: its title's slug, with its first author's added when
 * another entry already has that id.
 * @param {string[]} entries
 * @param {FableBook} book
 */
function newId(entries, book) {
  const id = slug(tidyTitle(book.title));
  const taken = entries.some((entry) => entry.startsWith(`- id: ${id}\n`));
  return taken ? `${id}-${slug(book.authors[0]?.name ?? "")}` : id;
}

/** @param {string} entry @param {string} name @param {string | null | undefined} value */
const has = (entry, name, value) =>
  value != null && entry.includes(`\n  ${name}: ${quote(value)}\n`);

/** @param {string} entry */
const isHidden = (entry) => /^  hidden: true$/m.test(entry);

/**
 * The entry a listed book belongs to: by Fable link, then ISBN, then id. An id
 * only counts for an entry that names no other Fable link or ISBN, so a
 * different book with the same title is never taken for it.
 * @param {string[]} entries
 * @param {FableBook} book
 */
function matchIndex(entries, book) {
  const byFable = entries.findIndex((entry) => has(entry, "fable", book.url));
  if (byFable >= 0) return byFable;
  const byIsbn = entries.findIndex((entry) => has(entry, "isbn", book.isbn));
  if (byIsbn >= 0) return byIsbn;
  const id = slug(tidyTitle(book.title));
  return entries.findIndex(
    (entry) =>
      entry.startsWith(`- id: ${id}\n`) && !/^  (fable|isbn): /m.test(entry),
  );
}

/**
 * A Fable date at the precision Fable records it, or today when it has none.
 * @param {string | null | undefined} value
 * @param {string | null | undefined} type
 * @param {Date} [now]
 */
export function fableDate(value, type, now = new Date()) {
  if (!value) return today(now);
  return value.slice(0, { year: 4, "year-month": 7 }[type ?? ""] ?? 10);
}

/**
 * The date a listed book goes on its shelf with. Fable records no date for
 * giving up on a book, so that one is today.
 * @param {FableBook} book
 * @param {keyof typeof SHELVES} shelf
 * @param {Date} now
 */
function datedBy(book, shelf, now) {
  if (shelf === "reading")
    return fableDate(
      book.started_reading_at,
      book.started_reading_date_type,
      now,
    );
  if (shelf === "finished")
    return fableDate(
      book.finished_reading_at,
      book.finished_reading_date_type,
      now,
    );
  return today(now);
}

/**
 * Brings the bookshelf in line with the listed books: one not on the shelf is
 * added, and one on an earlier shelf moves forward. A date already on an entry
 * is kept, and a hidden entry is never touched.
 * @param {string} yaml
 * @param {{ shelf: keyof typeof SHELVES, book: FableBook }[]} listed
 * @param {Date} [now]
 */
export function syncShelves(yaml, listed, now = new Date()) {
  let entries = yaml.split(/^(?=- id: )/m);
  /** @type {{ id: string, title: string, from?: string, to: string, entry: string, cover?: string | null }[]} */
  const changes = [];
  let hidden = 0;
  for (const { shelf, book } of listed) {
    const date = datedBy(book, shelf, now);
    const title = tidyTitle(book.title);
    const at = matchIndex(entries, book);
    if (at < 0) {
      const id = newId(entries, book);
      const entry = entryFor(book, id, { shelf, date });
      entries = [entry, ...entries];
      changes.push({ id, title, to: shelf, entry, cover: book.cover_image });
      continue;
    }
    const was = entries[at];
    if (isHidden(was)) {
      hidden += 1;
      continue;
    }
    const from = /^  shelf: (.*)$/m.exec(was)?.[1] ?? "";
    if (RANK[shelf] <= (RANK[from] ?? -1)) continue;
    const entry = move(was, { shelf, date }, { keepDate: true });
    entries[at] = entry;
    const id = /^- id: (.*)$/m.exec(was)?.[1] ?? "";
    changes.push({ id, title, from, to: shelf, entry });
  }
  return { yaml: entries.join(""), changes, hidden };
}

/** @param {string} id */
export const coverFile = (id) =>
  new URL(`../content/covers/${id}.avif`, import.meta.url);

/**
 * Downloads a cover and stores it in the repo, so the site never fetches it.
 * @param {string} url
 * @param {URL} file
 */
export async function saveCover(url, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
  await sharp(await response.arrayBuffer())
    .resize({ width: COVER_WIDTH, withoutEnlargement: true })
    .avif({ quality: 60 })
    .toFile(file.pathname);
}

/**
 * Every item of a paged Fable response, following `next` to the last page.
 * @param {string} url
 * @returns {Promise<any[]>}
 */
async function pages(url) {
  const results = [];
  for (let next = url; next;) {
    const response = await fetch(next);
    if (!response.ok)
      throw new Error(`Fable request failed: ${response.status}`);
    const page = await response.json();
    results.push(...page.results);
    next = page.next;
  }
  return results;
}

/**
 * The books on the lists the bookshelf follows, each with the shelf its list is.
 * @param {string} base FABLE_LISTS_URL, ending in a slash
 * @returns {Promise<{ shelf: keyof typeof SHELVES, book: FableBook }[]>}
 */
export async function listedBooks(base) {
  const found = [];
  for (const list of await pages(base)) {
    const shelf = LISTS[/** @type {keyof typeof LISTS} */ (list.name)];
    if (!shelf) continue;
    for (const { book } of await pages(`${base}${list.id}/books/?limit=500`))
      found.push({ shelf, book });
  }
  return found;
}

/**
 * Runs --sync: reads Fable's lists, prints each change, and, unless it is a
 * dry run, saves the covers of books added and then writes the bookshelf.
 * @param {string} base
 * @param {{ dryRun?: boolean, now?: Date, io?: Partial<typeof defaultIo>, log?: (line: string) => void }} [options]
 */
export async function runSync(base, options = {}) {
  const { dryRun = false, now = new Date(), log = console.log } = options;
  const io = { ...defaultIo, ...options.io };
  const before = await io.read();
  const { yaml, changes, hidden } = syncShelves(
    before,
    await listedBooks(base),
    now,
  );
  for (const change of changes) {
    const what = change.from
      ? `Moving ${change.id} from ${change.from} to ${change.to}`
      : `Adding ${change.id}${change.cover ? "" : " (no cover)"}`;
    log(`${what}:\n${change.entry}`);
  }
  const adds = changes.filter((change) => !change.from).length;
  const summary = `Fable sync: ${adds} to add, ${changes.length - adds} to move, ${hidden} hidden left alone`;
  if (dryRun) {
    log(`${summary}; dry run, nothing written`);
    return;
  }
  for (const change of changes) {
    if (change.from || !change.cover) continue;
    const file = coverFile(change.id);
    if (!(await io.exists(file))) {
      await io.saveCover(change.cover, file);
      log(`Saved content/covers/${change.id}.avif`);
    }
  }
  const wrote = yaml !== before;
  if (wrote) await io.write(yaml);
  log(
    `${summary}; ${wrote ? "wrote content/bookshelf.yaml" : "nothing written"}`,
  );
}

const defaultIo = {
  read: () => readFile(DATA, "utf8"),
  write: (/** @type {string} */ yaml) => writeFile(DATA, yaml),
  exists: (/** @type {URL} */ file) =>
    access(file).then(
      () => true,
      () => false,
    ),
  saveCover,
};

/** @param {string} query @returns {Promise<FableBook[]>} */
async function search(query) {
  const url = `${SEARCH}?auto=${encodeURIComponent(query)}&type=book&limit=5&offset=0`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Fable search failed: ${response.status}`);
  return (await response.json()).response.books;
}

/** @param {FableBook} book */
const describe = (book) =>
  [
    book.title,
    `by ${book.authors.map(({ name }) => name).join(", ")}`,
    book.published_date?.slice(0, 4),
    book.page_count && `${book.page_count} pages`,
    !book.cover_image && "no cover",
  ]
    .filter(Boolean)
    .join(", ");

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      shelf: { type: "string", default: "finished" },
      date: { type: "string" },
      pick: { type: "string", default: "1" },
      cover: { type: "string" },
      sync: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (values.sync) {
    if (positionals.length > 0) throw new Error("--sync takes no title");
    const base = process.env.FABLE_LISTS_URL;
    if (!base) throw new Error("FABLE_LISTS_URL is not set");
    await runSync(base.endsWith("/") ? base : `${base}/`, {
      dryRun: values["dry-run"],
    });
    return;
  }
  const query = positionals.join(" ").trim();
  if (!query) {
    console.log(usage);
    process.exit(1);
  }
  const shelf = /** @type {keyof typeof SHELVES} */ (values.shelf);
  const date = values.date ?? today();
  const pick = Number(values.pick);
  if (!Object.hasOwn(SHELVES, shelf)) {
    throw new Error(
      `--shelf must be one of ${Object.keys(SHELVES).join(", ")}`,
    );
  }
  if (!DATE.test(date))
    throw new Error("--date must be YYYY, YYYY-MM or YYYY-MM-DD");

  const results = await search(query);
  if (results.length === 0)
    throw new Error(`Fable has no book matching "${query}"`);
  results.forEach((book, at) =>
    console.log(`${at + 1 === pick ? "→" : " "} ${at + 1}. ${describe(book)}`),
  );
  const book = results[pick - 1];
  if (!book) throw new Error(`--pick must be between 1 and ${results.length}`);

  const { yaml, entry, id, was, added } = shelve(
    await readFile(DATA, "utf8"),
    book,
    { shelf, date },
  );
  if (was) console.log(`\nAlready on the bookshelf as:\n${was}`);
  console.log(`\n${added ? "Adding" : "Changing it to"}:\n${entry}`);
  const file = coverFile(id);
  const hasCover = await access(file).then(
    () => true,
    () => false,
  );
  const cover = values.cover ?? (hasCover ? undefined : book.cover_image);
  if (cover) console.log(`Cover: ${cover}`);
  else if (!hasCover) console.log("No cover: pass one with --cover=URL");
  if (values["dry-run"]) {
    console.log("Dry run: nothing written");
    return;
  }
  await writeFile(DATA, yaml);
  console.log("Wrote content/bookshelf.yaml");
  if (cover) {
    await saveCover(cover, file);
    console.log(`Saved content/covers/${id}.avif`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
