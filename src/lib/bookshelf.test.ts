import { expect, test } from "vitest";
import {
  bookshelfSections,
  coverLook,
  formatAuthors,
  finishedIn,
  formatReadingDate,
  latestBook,
  revealedLook,
  type Shelf,
} from "./bookshelf";

type Book = {
  id: string;
  shelf: Shelf;
  title?: string;
  series?: string;
  started?: string;
  finished?: string;
  stopped?: string;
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

test("bookshelfSections lists books of a series finished on one day with the later ones first", () => {
  const book = (title: string): Book => ({
    id: title,
    title,
    series: "Saga",
    shelf: "finished",
    finished: "2026-08-26",
  });
  expect(
    outline([book("Saga 9"), book("Saga"), book("Saga 11"), book("Saga 10")]),
  ).toEqual([["2026 — 4", ["Saga 11", "Saga 10", "Saga 9", "Saga"], []]]);
});

test("bookshelfSections leaves out empty sections", () => {
  expect(
    bookshelfSections([{ shelf: "did-not-finish" }]).map(({ id }) => id),
  ).toEqual(["undated"]);
});

test("latestBook is the book being read", () => {
  expect(
    latestBook([
      { id: "done", shelf: "finished", finished: "2026-11-04" },
      { id: "now", shelf: "reading", started: "2026-11-10" },
    ])?.id,
  ).toBe("now");
});

test("latestBook is otherwise the book finished last, never one put down", () => {
  expect(
    latestBook([
      { id: "older", shelf: "finished", finished: "2026-03" },
      { id: "dropped", shelf: "did-not-finish", stopped: "2026-12-01" },
      { id: "newer", shelf: "finished", finished: "2026-11-04" },
      { id: "undated", shelf: "finished" },
    ])?.id,
  ).toBe("newer");
});

test("finishedIn counts the books finished in a year", () => {
  const books: Book[] = [
    { id: "a", shelf: "finished", finished: "2026-11-04" },
    { id: "b", shelf: "finished", finished: "2026" },
    { id: "c", shelf: "finished", finished: "2025-12-31" },
    { id: "d", shelf: "did-not-finish", stopped: "2026-02" },
    { id: "e", shelf: "reading", started: "2026-12" },
  ];
  expect(finishedIn(books, 2026)).toBe(2);
});

test("formatAuthors joins names as an English list", () => {
  expect(formatAuthors(["Dan Wells"])).toBe("Dan Wells");
  expect(formatAuthors(["A", "B", "C"])).toBe("A, B, and C");
});

const pocketLcd: Record<string, string> = {
  "data-gap": "2",
  "data-shape": "hex",
  "data-ghost": "70",
  "data-ghost-rise": "45",
  "data-ghost-fall": "30",
  "data-noise": "0",
  "data-shadow": "25",
  "data-shadow-x": "4",
  "data-shadow-y": "4",
  "data-palette-base": "#889d58",
  "data-palette-ink": "#263c2b",
  "data-palette-levels": "4",
};
const reading = (attributes: Record<string, string>) => (name: string) =>
  attributes[name] ?? null;

test("coverLook copies the backdrop's display and shape, with a one-pixel gap", () => {
  expect(coverLook(reading(pocketLcd))).toEqual({
    "data-shape": "hex",
    "data-ghost": "70",
    "data-ghost-rise": "45",
    "data-ghost-fall": "30",
    "data-shadow": "25",
    "data-shadow-x": "4",
    "data-shadow-y": "4",
    "data-palette-base": "#889d58",
    "data-palette-ink": "#263c2b",
    "data-palette-stops": null,
    "data-palette-levels": "4",
    "data-palette-dither": null,
    "data-gap": "1",
    "data-palette-invert": "",
  });
});

test("coverLook leaves out the backdrop's drifting noise", () => {
  expect(coverLook(reading({ "data-noise": "18" }))).not.toHaveProperty(
    "data-noise",
  );
});

test("coverLook keeps a palette whose ink is the lighter colour the right way round", () => {
  const grid = coverLook(
    reading({ "data-palette-base": "#04070a", "data-palette-ink": "#f2fdff" }),
  );
  expect(grid["data-palette-invert"]).toBeNull();
});

test("coverLook draws no gap when the backdrop has none", () => {
  expect(coverLook(reading({ "data-gap": "0" }))["data-gap"]).toBe("0");
});

test("revealedLook turns the palette off and keeps the rest", () => {
  const revealed = revealedLook(coverLook(reading(pocketLcd)));
  expect(revealed["data-palette-base"]).toBeNull();
  expect(revealed["data-palette-invert"]).toBeNull();
  expect(revealed["data-shape"]).toBe("hex");
  expect(revealed["data-gap"]).toBe("1");
});
