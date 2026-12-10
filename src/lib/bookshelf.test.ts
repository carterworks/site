import { expect, test } from "vitest";
import {
  bookshelfSections,
  formatAuthors,
  formatReadingDate,
  type Shelf,
} from "./bookshelf";

type Book = {
  id: string;
  shelf: Shelf;
  title?: string;
  series?: string;
  number?: number;
  started?: string;
  finished?: string;
  stopped?: string;
  hidden?: boolean;
};

test("formatReadingDate keeps the precision the date was recorded at", () => {
  expect(formatReadingDate("2026-11-04")).toBe("November 4, 2026");
  expect(formatReadingDate("2026-10")).toBe("October 2026");
  expect(formatReadingDate("2026")).toBe("2026");
});

test("formatReadingDate does not shift a day across time zones", () => {
  expect(formatReadingDate("2026-01-01")).toBe("January 1, 2026");
});

const outline = (books: Book[]) =>
  bookshelfSections(books).map(({ heading, count, books, didNotFinish }) => [
    count === undefined ? heading : `${heading} — ${count}`,
    books.map((book) => book.id),
    didNotFinish.map((book) => book.id),
  ]);

test("bookshelfSections puts reading first, then each year newest first, then the undated", () => {
  expect(
    outline([
      { id: "old", shelf: "finished", finished: "2024-03-02" },
      { id: "undated", shelf: "finished" },
      { id: "october", shelf: "finished", finished: "2026-10" },
      { id: "november", shelf: "finished", finished: "2026-11-04" },
      { id: "now", shelf: "reading" },
    ]),
  ).toEqual([
    ["Currently reading", ["now"], []],
    ["2026 — 2", ["november", "october"], []],
    ["2024 — 1", ["old"], []],
    ["Some time ago", ["undated"], []],
  ]);
});

test("bookshelfSections files a book put down under the year it was started", () => {
  expect(
    outline([
      { id: "read", shelf: "finished", finished: "2026-10" },
      { id: "april", shelf: "did-not-finish", started: "2026-04-11" },
      { id: "june", shelf: "did-not-finish", started: "2026-06-24" },
      { id: "only-dropped", shelf: "did-not-finish", started: "2022-01" },
      { id: "never-dated", shelf: "did-not-finish" },
    ]),
  ).toEqual([
    ["2026 — 1", ["read"], ["june", "april"]],
    ["2022 — 0", [], ["only-dropped"]],
    ["Some time ago", [], ["never-dated"]],
  ]);
});

test("bookshelfSections files a book put down under the year it was stopped, over the year it was started", () => {
  expect(
    outline([
      {
        id: "dropped",
        shelf: "did-not-finish",
        started: "2025-12-20",
        stopped: "2026-01-04",
      },
    ]),
  ).toEqual([["2026 — 0", [], ["dropped"]]]);
});

test("bookshelfSections lists books of a series finished on one day with the later numbers first", () => {
  const book = (title: string, number: number): Book => ({
    id: title,
    title,
    series: "The Murderbot Diaries",
    number,
    shelf: "finished",
    started: "2024-02-28",
    finished: "2024-02-28",
  });
  expect(
    outline([
      book("Rogue Protocol", 3),
      book("Exit Strategy", 4),
      book("Artificial Condition", 2),
    ]),
  ).toEqual([
    [
      "2024 — 3",
      ["Exit Strategy", "Rogue Protocol", "Artificial Condition"],
      [],
    ],
  ]);
});

test("bookshelfSections lists books finished on one day by when they were started, latest first", () => {
  const book = (title: string, started?: string): Book => ({
    id: title,
    title,
    series: "Saga",
    shelf: "finished",
    started,
    finished: "2024-05-07",
  });
  expect(
    outline([
      book("Zenith", "2024-05-04"),
      book("Middle", "2024-05-06"),
      book("Alpha"),
    ]),
  ).toEqual([["2024 — 3", ["Alpha", "Middle", "Zenith"], []]]);
});

test("bookshelfSections leaves out empty sections", () => {
  expect(
    bookshelfSections([{ shelf: "did-not-finish" }]).map(({ id }) => id),
  ).toEqual(["undated"]);
});

test("formatAuthors joins names as an English list", () => {
  expect(formatAuthors(["Dan Wells"])).toBe("Dan Wells");
  expect(formatAuthors(["A", "B", "C"])).toBe("A, B, and C");
});

test("bookshelfSections leaves out a hidden book", () => {
  const sections = bookshelfSections([
    { id: "gone", shelf: "reading", started: "2026-11-01", hidden: true },
    {
      id: "gone-done",
      shelf: "finished",
      finished: "2026-11-04",
      hidden: true,
    },
    {
      id: "gone-dropped",
      shelf: "did-not-finish",
      stopped: "2026",
      hidden: true,
    },
  ]);
  expect(sections).toEqual([]);
});
