// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import {
  coverFile,
  entryFor,
  fableDate,
  listedBooks,
  runSync,
  shelve,
  slug,
  syncShelves,
  tidyTitle,
  today,
} from "./book.mjs";

const windAndTruth = {
  title: "Wind and Truth",
  authors: [{ name: "Brandon Sanderson" }],
  page_count: 1248,
  isbn: "9781250319173",
  cover_image: "https://cdn.fable.co/covers/9781250319173.jpg",
  url: "https://fable.co/book/wind-and-truth-by-brandon-sanderson-9781250319173",
};

const shelf = `- id: the-martian
  title: "The Martian"
  authors: ["Andy Weir"]
  shelf: finished
  finished: "2026-10-08"
`;

test("entryFor writes the book in the file's field order, with the shelf's own date", () => {
  expect(
    entryFor(windAndTruth, "wind-and-truth", {
      shelf: "finished",
      date: "2026-12-09",
    }),
  ).toBe(`- id: wind-and-truth
  title: "Wind and Truth"
  authors: ["Brandon Sanderson"]
  shelf: finished
  finished: "2026-12-09"
  pages: 1248
  isbn: "9781250319173"
  fable: "https://fable.co/book/wind-and-truth-by-brandon-sanderson-9781250319173"
`);
});

test("entryFor leaves out a subtitle that only repeats the title", () => {
  const entry = entryFor(
    { ...windAndTruth, subtitle: windAndTruth.title },
    "wind-and-truth",
    { shelf: "finished", date: "2026" },
  );
  expect(entry).not.toContain("subtitle");
});

test("tidyTitle drops Fable's series tag and curls apostrophes", () => {
  expect(tidyTitle("Ghost Story (The Dresden Files, #13)")).toBe("Ghost Story");
  expect(tidyTitle("This Inevitable Ruin (Dungeon Crawler Carl #7)")).toBe(
    "This Inevitable Ruin",
  );
  expect(tidyTitle("We Are Legion (We Are Bob) (Bobiverse, #1)")).toBe(
    "We Are Legion (We Are Bob)",
  );
  expect(tidyTitle("Carl's Doomsday Scenario")).toBe(
    "Carl’s Doomsday Scenario",
  );
});

test("entryFor records when a book was started or put down", () => {
  const reading = entryFor(windAndTruth, "w", {
    shelf: "reading",
    date: "2026-12",
  });
  const dropped = entryFor(windAndTruth, "w", {
    shelf: "did-not-finish",
    date: "2026",
  });
  expect(reading).toContain('  shelf: reading\n  started: "2026-12"\n');
  expect(dropped).toContain('  shelf: did-not-finish\n  stopped: "2026"\n');
});

test("shelve adds a new book at the top of the file", () => {
  const { yaml, added, id } = shelve(shelf, windAndTruth, {
    shelf: "finished",
    date: "2026-12-09",
  });
  expect(added).toBe(true);
  expect(id).toBe("wind-and-truth");
  expect(yaml.startsWith("- id: wind-and-truth\n")).toBe(true);
  expect(yaml.endsWith(shelf)).toBe(true);
});

test("shelve leaves Fable's series tag out of a new book's id", () => {
  const { id } = shelve(
    shelf,
    { ...windAndTruth, title: "Wind and Truth (The Stormlight Archive, #5)" },
    { shelf: "finished", date: "2026" },
  );
  expect(id).toBe("wind-and-truth");
});

test("shelve gives a book whose title is taken an id with its author", () => {
  const { entry, id } = shelve(
    shelf,
    { ...windAndTruth, title: "The Martian" },
    {
      shelf: "finished",
      date: "2026",
    },
  );
  expect(entry.startsWith("- id: the-martian-brandon-sanderson\n")).toBe(true);
  expect(id).toBe("the-martian-brandon-sanderson");
});

test("shelve moves a book already on the shelf and keeps its edits", () => {
  const reading = `- id: wind-and-truth
  title: "Wind and Truth (edited)"
  authors: ["Brandon Sanderson"]
  shelf: reading
  started: "2026-11-20"
  isbn: "9781250319173"
`;
  const { yaml, added, was, id } = shelve(reading + shelf, windAndTruth, {
    shelf: "finished",
    date: "2026-12-09",
  });
  expect(added).toBe(false);
  expect(was).toBe(reading);
  expect(id).toBe("wind-and-truth");
  expect(yaml).toBe(
    `- id: wind-and-truth
  title: "Wind and Truth (edited)"
  authors: ["Brandon Sanderson"]
  shelf: finished
  started: "2026-11-20"
  finished: "2026-12-09"
  isbn: "9781250319173"
` + shelf,
  );
});

test("shelve updates a date the shelf already records", () => {
  const moved = shelve(
    `- id: x\n  shelf: finished\n  finished: "2025"\n  isbn: "9781250319173"\n`,
    windAndTruth,
    { shelf: "finished", date: "2026-01-02" },
  );
  expect(moved.yaml).toBe(
    `- id: x\n  shelf: finished\n  finished: "2026-01-02"\n  isbn: "9781250319173"\n`,
  );
});

test("slug matches the ids the import made", () => {
  expect(slug("Heaven Official's Blessing")).toBe("heaven-official-s-blessing");
  expect(
    slug("Tristan Strong Punches a Hole in the Sky (Tristan Strong, #1)"),
  ).toBe("tristan-strong-punches-a-hole-in-the-sky-tristan-strong-1");
});

test("coverFile keeps a book's cover beside the bookshelf, named for its id", () => {
  expect(coverFile("the-martian").pathname).toMatch(
    /\/content\/covers\/the-martian\.avif$/,
  );
});

test("today is the local calendar date", () => {
  expect(today(new Date(2026, 0, 2, 23, 30))).toBe("2026-01-02");
});

const BASE = "https://fable.test/lists/";
const NOW = new Date(2026, 11, 10, 12);

afterEach(() => vi.unstubAllGlobals());

/** Serves each URL in `routes` as a Fable page, and fails any other. */
function stubFable(routes) {
  vi.stubGlobal("fetch", async (url) => {
    const body = routes.get(url);
    if (!body) return new Response("no such page", { status: 404 });
    return Response.json(body);
  });
}

/** The pages of one list: the first at `first`, then each `next` link on. */
function pagesAt(first, pages) {
  const at = (n) =>
    n === 0 ? first : `${first}${first.includes("?") ? "&" : "?"}page=${n + 1}`;
  return pages.map((results, n) => [
    at(n),
    { results, next: n + 1 < pages.length ? at(n + 1) : null },
  ]);
}

const listBooks = (id) => `${BASE}${id}/books/?limit=500`;

/** A Fable list entry for a made-up book. */
const listed = (title, isbn, extra = {}) => ({
  book: {
    title,
    subtitle: title,
    authors: [{ name: "Ann Author" }],
    isbn,
    url: `https://fable.test/book/${slug(title)}-${isbn}`,
    page_count: 300,
    cover_image: `https://covers.test/${isbn}.jpg`,
    ...extra,
  },
});

const sanderson = {
  title: "Wind and Truth",
  authors: [{ name: "Brandon Sanderson" }],
  page_count: 1248,
  isbn: "9781250319173",
  cover_image: "https://cdn.fable.co/covers/9781250319173.jpg",
  url: "https://fable.co/book/wind-and-truth-by-brandon-sanderson-9781250319173",
};

test("listedBooks follows next links through the lists index and every list", async () => {
  stubFable(
    new Map([
      ...pagesAt(BASE, [
        [{ id: "list-reading", name: "Currently Reading" }],
        [{ id: "list-finished", name: "Finished" }],
      ]),
      ...pagesAt(listBooks("list-reading"), [
        [listed("Reading One", "9780000000001")],
      ]),
      ...pagesAt(listBooks("list-finished"), [
        [listed("Done One", "9780000000002")],
        [listed("Done Two", "9780000000003")],
      ]),
    ]),
  );
  const found = await listedBooks(BASE);
  expect(found.map(({ shelf, book }) => [shelf, book.title])).toEqual([
    ["reading", "Reading One"],
    ["finished", "Done One"],
    ["finished", "Done Two"],
  ]);
});

test("listedBooks maps the three shelves and ignores Want to Read", async () => {
  stubFable(
    new Map([
      ...pagesAt(BASE, [
        [
          { id: "list-want", name: "Want to Read" },
          { id: "list-dnf", name: "Did Not Finish" },
          { id: "list-finished", name: "Finished" },
          { id: "list-reading", name: "Currently Reading" },
        ],
      ]),
      ...pagesAt(listBooks("list-want"), [[listed("Wanted", "9780000000004")]]),
      ...pagesAt(listBooks("list-dnf"), [[listed("Dropped", "9780000000005")]]),
      ...pagesAt(listBooks("list-finished"), [
        [listed("Done", "9780000000006")],
      ]),
      ...pagesAt(listBooks("list-reading"), [
        [listed("Reading", "9780000000007")],
      ]),
    ]),
  );
  const shelves = (await listedBooks(BASE)).map(({ shelf }) => shelf);
  expect(shelves).toEqual(["did-not-finish", "finished", "reading"]);
});

test("fableDate keeps the precision Fable records and falls back to today", () => {
  expect(fableDate("2026-10-01", "year-month", NOW)).toBe("2026-10");
  expect(fableDate("2026-11-04", "full", NOW)).toBe("2026-11-04");
  expect(fableDate(null, "full", NOW)).toBe("2026-12-10");
  expect(fableDate("2026-10-01", undefined, NOW)).toBe("2026-10-01");
});

test("syncShelves adds a listed book in entryFor's format, with Fable's date", () => {
  const { yaml, changes } = syncShelves(
    shelf,
    [
      {
        shelf: "finished",
        book: {
          ...sanderson,
          finished_reading_at: "2026-11-04",
          finished_reading_date_type: "full",
        },
      },
    ],
    NOW,
  );
  const entry = `- id: wind-and-truth
  title: "Wind and Truth"
  authors: ["Brandon Sanderson"]
  shelf: finished
  finished: "2026-11-04"
  pages: 1248
  isbn: "9781250319173"
  fable: "https://fable.co/book/wind-and-truth-by-brandon-sanderson-9781250319173"
`;
  expect(changes).toEqual([
    {
      id: "wind-and-truth",
      title: "Wind and Truth",
      to: "finished",
      entry,
      cover: sanderson.cover_image,
    },
  ]);
  expect(yaml).toBe(entry + shelf);
});

test("syncShelves dates a new book at the precision Fable gives, or today", () => {
  const { changes } = syncShelves(
    "",
    [
      {
        shelf: "finished",
        book: listed("Dated", "9780000000010", {
          finished_reading_at: "2026-10-01",
          finished_reading_date_type: "year-month",
        }).book,
      },
      { shelf: "finished", book: listed("Undated", "9780000000011").book },
      {
        shelf: "reading",
        book: listed("Starting", "9780000000012", {
          started_reading_at: "2026-12-09",
          started_reading_date_type: "full",
        }).book,
      },
    ],
    NOW,
  );
  expect(changes.map(({ entry }) => entry.split("\n")[4])).toEqual([
    '  finished: "2026-10"',
    '  finished: "2026-12-10"',
    '  started: "2026-12-09"',
  ]);
});

test("syncShelves moves a book forward, keeping its dates and hand-written lines", () => {
  const reading = `- id: wind-and-truth
  title: "Wind and Truth (edited)"
  authors: ["Brandon Sanderson"]
  series: "The Stormlight Archive"
  number: 5
  shelf: reading
  started: "2026-11-20"
  isbn: "9781250319173"
  fable: "https://fable.co/book/wind-and-truth-by-brandon-sanderson-9781250319173"
`;
  const { yaml, changes, hidden } = syncShelves(
    reading,
    [
      {
        shelf: "finished",
        book: {
          ...sanderson,
          started_reading_at: "2026-11-25",
          started_reading_date_type: "full",
          finished_reading_at: "2026-12-01",
          finished_reading_date_type: "full",
        },
      },
    ],
    NOW,
  );
  expect(hidden).toBe(0);
  expect(changes).toMatchObject([
    { id: "wind-and-truth", from: "reading", to: "finished" },
  ]);
  expect(yaml).toBe(`- id: wind-and-truth
  title: "Wind and Truth (edited)"
  authors: ["Brandon Sanderson"]
  series: "The Stormlight Archive"
  number: 5
  shelf: finished
  started: "2026-11-20"
  finished: "2026-12-01"
  isbn: "9781250319173"
  fable: "https://fable.co/book/wind-and-truth-by-brandon-sanderson-9781250319173"
`);
});

test("syncShelves never overwrites a date the entry already has", () => {
  const reading = `- id: wind-and-truth\n  shelf: reading\n  started: "2026-11-20"\n  finished: "2026-10"\n  isbn: "9781250319173"\n`;
  const { yaml } = syncShelves(
    reading,
    [
      {
        shelf: "finished",
        book: {
          ...sanderson,
          finished_reading_at: "2026-12-01",
          finished_reading_date_type: "full",
        },
      },
    ],
    NOW,
  );
  expect(yaml).toBe(
    `- id: wind-and-truth\n  shelf: finished\n  started: "2026-11-20"\n  finished: "2026-10"\n  isbn: "9781250319173"\n`,
  );
});

test("syncShelves never moves a book backward, and a finished book stays finished", () => {
  const yaml = `- id: done\n  shelf: finished\n  finished: "2026-01"\n  isbn: "9780000000020"\n- id: dropped\n  shelf: did-not-finish\n  stopped: "2026"\n  isbn: "9780000000021"\n`;
  const { yaml: after, changes } = syncShelves(
    yaml,
    [
      { shelf: "reading", book: listed("Done", "9780000000020").book },
      { shelf: "reading", book: listed("Dropped", "9780000000021").book },
      { shelf: "finished", book: listed("Dropped", "9780000000021").book },
      { shelf: "did-not-finish", book: listed("Done", "9780000000020").book },
    ],
    NOW,
  );
  expect(changes.map(({ id, to }) => [id, to])).toEqual([
    ["dropped", "finished"],
  ]);
  expect(after).toContain(
    '- id: done\n  shelf: finished\n  finished: "2026-01"',
  );
});

test("syncShelves takes the furthest shelf a book is on when Fable lists it twice", () => {
  const yaml = `- id: x\n  shelf: reading\n  started: "2026-12-01"\n  isbn: "9780000000030"\n`;
  const book = listed("X", "9780000000030").book;
  const { yaml: after } = syncShelves(
    yaml,
    [
      { shelf: "reading", book },
      {
        shelf: "finished",
        book: {
          ...book,
          finished_reading_at: "2026-12-05",
          finished_reading_date_type: "full",
        },
      },
    ],
    NOW,
  );
  expect(after).toBe(
    `- id: x\n  shelf: finished\n  started: "2026-12-01"\n  finished: "2026-12-05"\n  isbn: "9780000000030"\n`,
  );
});

test("syncShelves never changes or re-adds a hidden entry", () => {
  const yaml = `- id: heir\n  title: "Heir"\n  shelf: reading\n  started: "2026-11-01"\n  isbn: "9780000000040"\n  fable: "https://fable.test/book/heir"\n  hidden: true\n`;
  const heir = listed("Heir", "9780000000040", {
    url: "https://fable.test/book/heir",
  });
  const {
    yaml: after,
    changes,
    hidden,
  } = syncShelves(
    yaml,
    [
      {
        shelf: "finished",
        book: {
          ...heir.book,
          finished_reading_at: "2026-12-01",
          finished_reading_date_type: "full",
        },
      },
      { shelf: "reading", book: heir.book },
    ],
    NOW,
  );
  expect(changes).toEqual([]);
  expect(hidden).toBe(2);
  expect(after).toBe(yaml);
});

test("syncShelves matches an entry by ISBN when its Fable link differs", () => {
  const yaml = `- id: renamed\n  shelf: reading\n  started: "2026-11-01"\n  isbn: "9780000000050"\n  fable: "https://fable.test/book/old"\n`;
  const book = { ...listed("Other", "9780000000050").book };
  const { yaml: after, changes } = syncShelves(
    yaml,
    [
      {
        shelf: "finished",
        book: {
          ...book,
          finished_reading_at: "2026-12-02",
          finished_reading_date_type: "full",
        },
      },
    ],
    NOW,
  );
  expect(changes).toMatchObject([
    { id: "renamed", from: "reading", to: "finished" },
  ]);
  expect(after).toContain(
    '  shelf: finished\n  started: "2026-11-01"\n  finished: "2026-12-02"\n',
  );
});

test("syncShelves matches by id only for an entry that names no other Fable link or ISBN", () => {
  const yaml = `- id: the-martian\n  title: "The Martian"\n  shelf: reading\n  started: "2026-11-01"\n- id: the-martian-other\n  title: "The Martian"\n  shelf: reading\n  isbn: "9780000000061"\n`;
  const martian = listed("The Martian", "9780000000060");
  const { yaml: after, changes } = syncShelves(
    yaml,
    [
      {
        shelf: "finished",
        book: {
          ...martian.book,
          finished_reading_at: "2026-12-03",
          finished_reading_date_type: "full",
        },
      },
    ],
    NOW,
  );
  expect(changes).toMatchObject([
    { id: "the-martian", from: "reading", to: "finished" },
  ]);
  expect(after).toContain(
    '- id: the-martian-other\n  title: "The Martian"\n  shelf: reading\n  isbn: "9780000000061"\n',
  );
});

test("runSync dry run prints each change and writes nothing", async () => {
  stubFable(
    new Map([
      ...pagesAt(BASE, [[{ id: "list-finished", name: "Finished" }]]),
      ...pagesAt(listBooks("list-finished"), [
        [
          listed("Wind and Truth", "9781250319173", {
            finished_reading_at: "2026-11-04",
            finished_reading_date_type: "full",
          }),
        ],
      ]),
    ]),
  );
  const log = vi.fn();
  const io = {
    read: async () => shelf,
    write: vi.fn(),
    exists: vi.fn(async () => false),
    saveCover: vi.fn(),
  };
  await runSync(BASE, { dryRun: true, now: NOW, io, log });
  expect(io.write).not.toHaveBeenCalled();
  expect(io.saveCover).not.toHaveBeenCalled();
  expect(log).toHaveBeenLastCalledWith(
    "Fable sync: 1 to add, 0 to move, 0 hidden left alone; dry run, nothing written",
  );
  expect(log.mock.calls[0][0]).toContain("Adding wind-and-truth:");
});

test("runSync saves the cover of each new book before it writes the bookshelf", async () => {
  stubFable(
    new Map([
      ...pagesAt(BASE, [[{ id: "list-finished", name: "Finished" }]]),
      ...pagesAt(listBooks("list-finished"), [
        [
          listed("Wind and Truth", "9781250319173", {
            finished_reading_at: "2026-11-04",
            finished_reading_date_type: "full",
          }),
          listed("No Cover", "9780000000070", { cover_image: null }),
        ],
      ]),
    ]),
  );
  const order = [];
  const io = {
    read: async () => shelf,
    write: vi.fn(async () => order.push("write")),
    exists: async () => false,
    saveCover: vi.fn(async (url, file) => order.push(`cover ${url}`)),
  };
  const log = vi.fn();
  await runSync(BASE, { now: NOW, io, log });
  expect(order).toEqual([
    "cover https://covers.test/9781250319173.jpg",
    "write",
  ]);
  expect(log).toHaveBeenLastCalledWith(
    "Fable sync: 2 to add, 0 to move, 0 hidden left alone; wrote content/bookshelf.yaml",
  );
});

test("runSync keeps a cover already on disk and reports a sync with nothing to do", async () => {
  stubFable(
    new Map([
      ...pagesAt(BASE, [[{ id: "list-finished", name: "Finished" }]]),
      ...pagesAt(listBooks("list-finished"), [
        [
          listed("Wind and Truth", "9781250319173", {
            finished_reading_at: "2026-11-04",
            finished_reading_date_type: "full",
          }),
        ],
      ]),
    ]),
  );
  const io = {
    read: async () => shelf,
    write: vi.fn(),
    exists: async () => true,
    saveCover: vi.fn(),
  };
  const log = vi.fn();
  await runSync(BASE, { now: NOW, io, log });
  expect(io.saveCover).not.toHaveBeenCalled();
  expect(io.write).toHaveBeenCalledTimes(1);
  stubFable(
    new Map([
      ...pagesAt(BASE, [[{ id: "list-finished", name: "Finished" }]]),
      ...pagesAt(listBooks("list-finished"), [
        [listed("The Martian", "9780804139038")],
      ]),
    ]),
  );
  const quiet = vi.fn();
  await runSync(BASE, {
    now: NOW,
    io: { ...io, read: async () => shelf, write: vi.fn() },
    log: quiet,
  });
  expect(quiet).toHaveBeenLastCalledWith(
    "Fable sync: 0 to add, 0 to move, 0 hidden left alone; nothing written",
  );
});
