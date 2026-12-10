export type Shelf = "reading" | "finished" | "did-not-finish";

type Shelved = {
  shelf: Shelf;
  title?: string;
  series?: string;
  started?: string;
  finished?: string;
  stopped?: string;
};

export type Section<T> = {
  id: string;
  heading: string;
  /** How many were finished, for a year. */
  count?: number;
  books: T[];
  didNotFinish: T[];
};

/**
 * Reading first, then each year newest first, then what was finished or put
 * down at no known date. Books of a series that share a date list the later
 * ones first. A book put down counts in the year it was stopped,
 * or else started, as Fable records no date for stopping. Empty sections are
 * left out.
 */
export function bookshelfSections<T extends Shelved>(
  books: readonly T[],
): Section<T>[] {
  const on = (shelf: Shelf) => books.filter((book) => book.shelf === shelf);
  const laterInSeries = (a: T, b: T) =>
    a.series && a.series === b.series
      ? (b.title ?? "").localeCompare(a.title ?? "", "en", { numeric: true })
      : 0;
  const newestFirst = (date: (book: T) => string | undefined) => (a: T, b: T) =>
    (date(b) ?? "").localeCompare(date(a) ?? "") || laterInSeries(a, b);
  const finished = on("finished").toSorted(
    newestFirst((book) => book.finished),
  );
  const putDown = (book: T) => book.stopped ?? book.started;
  const dropped = on("did-not-finish").toSorted(newestFirst(putDown));
  const years = [
    ...new Set(
      [
        ...finished.map((book) => book.finished),
        ...dropped.map(putDown),
      ].flatMap((date) => (date ? [date.slice(0, 4)] : [])),
    ),
  ].toSorted((a, b) => b.localeCompare(a));
  const inYear = (date: string | undefined, year?: string) =>
    year ? date?.startsWith(year) === true : !date;
  const section = (id: string, heading: string, year?: string) => {
    const books = finished.filter((book) => inYear(book.finished, year));
    return {
      id,
      heading,
      count: year ? books.length : undefined,
      books,
      didNotFinish: dropped.filter((book) => inYear(putDown(book), year)),
    };
  };

  return [
    {
      id: "reading",
      heading: "Currently reading",
      books: on("reading"),
      didNotFinish: [],
    },
    ...years.map((year) => section(year, year, year)),
    section("undated", "Some time ago"),
  ].filter((section) => section.books.length + section.didNotFinish.length > 0);
}

/** The book being read, or else the one finished last. */
export function latestBook<T extends Shelved>(books: readonly T[]) {
  return (
    books.find((book) => book.shelf === "reading") ??
    books
      .filter((book) => book.shelf === "finished" && book.finished)
      .toSorted((a, b) => b.finished!.localeCompare(a.finished!))[0]
  );
}

export function finishedIn(books: readonly Shelved[], year: number) {
  return books.filter(
    (book) =>
      book.shelf === "finished" && book.finished?.slice(0, 4) === `${year}`,
  ).length;
}

/** Formats a YYYY, YYYY-MM or YYYY-MM-DD date at the precision it was recorded. */
export function formatReadingDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(
    Date.UTC(year, (month ?? 1) - 1, day ?? 1),
  ).toLocaleDateString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: month ? "long" : undefined,
    day: day ? "numeric" : undefined,
  });
}

export function formatAuthors(authors: readonly string[]): string {
  return new Intl.ListFormat("en-US").format(authors);
}

/**
 * The backdrop canvas's attributes a cover copies, so it shows in the same
 * display and pixel shape. Its noise is left out: it drifts for as long as
 * the page is open, and a cover is still.
 */
export const MIRRORED = [
  "data-shape",
  "data-ghost",
  "data-ghost-rise",
  "data-ghost-fall",
  "data-shadow",
  "data-shadow-x",
  "data-shadow-y",
  "data-palette-base",
  "data-palette-ink",
  "data-palette-stops",
  "data-palette-levels",
  "data-palette-dither",
] as const;

type Attributes = Record<string, string | null>;

const luma = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) =>
    Number.parseInt(hex.slice(at, at + 2), 16),
  );
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
};

/**
 * A cover's `<emulated-canvas>` attributes in the backdrop's look. Its cells
 * are a fraction of the backdrop's, so any gap is one pixel. A palette whose
 * ink is darker than its base would show a cover as a negative, so it runs
 * inverted, as the backdrop does for a picture toy.
 */
export function coverLook(read: (name: string) => string | null): Attributes {
  const look: Attributes = Object.fromEntries(
    MIRRORED.map((name) => [name, read(name)]),
  );
  const base = look["data-palette-base"];
  const ink = look["data-palette-ink"];
  const gap = Number.parseFloat(read("data-gap") ?? "0");
  return {
    ...look,
    "data-gap": gap > 0 ? "1" : "0",
    "data-palette-invert": base && ink && luma(ink) < luma(base) ? "" : null,
  };
}

/** The look with its palette off, so a cleared bitmap shows what lies beneath. */
export function revealedLook(look: Attributes): Attributes {
  return Object.fromEntries(
    Object.entries(look).map(([name, value]) => [
      name,
      name.startsWith("data-palette-") ? null : value,
    ]),
  );
}
