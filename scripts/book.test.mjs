// @vitest-environment node
import { expect, test } from "vitest";
import {
  coverFile,
  entryFor,
  shelve,
  slug,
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
