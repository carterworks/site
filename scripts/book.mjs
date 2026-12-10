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

const DATE_KEYS = ["started", "finished", "stopped"];
const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

const usage = `Usage: node scripts/book.mjs <title or ISBN> [--shelf=finished] [--date=YYYY-MM-DD] [--pick=N] [--cover=URL] [--dry-run]

Finds the book on Fable and puts it on the bookshelf, content/bookshelf.yaml,
with its cover in content/covers/<id>.avif. A book already there moves to the
shelf instead, keeping any edits made to it, and gets a cover if it has none.

  --shelf    finished (default), reading or did-not-finish
  --date     when it was finished, started or put down, as YYYY, YYYY-MM or
             YYYY-MM-DD; today by default
  --pick     take the Nth search result rather than the first
  --cover    the cover image to save, in place of Fable's
  --dry-run  print the entry without writing it or saving its cover`;

/** @typedef {{ title: string, subtitle?: string, authors: { name: string }[], series_title?: string | null, page_count?: number | null, isbn?: string, cover_image?: string | null, url?: string, published_date?: string | null }} FableBook */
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
 * every other line as it was.
 * @param {string} entry
 * @param {Placement} placement
 */
function move(entry, { shelf, date }) {
  const key = SHELVES[shelf];
  const lines = entry
    .replace(/^ {2}shelf: .*$/m, `  shelf: ${shelf}`)
    .split("\n");
  const at = lines.findIndex((line) => line.startsWith(`  ${key}: `));
  if (at >= 0) {
    lines[at] = `  ${key}: ${quote(date)}`;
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
  const taken = (/** @type {string} */ id) =>
    entries.some((entry) => entry.startsWith(`- id: ${id}\n`));
  let id = slug(tidyTitle(book.title));
  if (taken(id)) id = `${id}-${slug(book.authors[0]?.name ?? "")}`;
  const entry = entryFor(book, id, placement);
  return { yaml: entry + yaml, entry, id, was: undefined, added: true };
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
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  const query = positionals.join(" ").trim();
  if (values.help || !query) {
    console.log(usage);
    process.exit(values.help ? 0 : 1);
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
