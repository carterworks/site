export type Shelf = "reading" | "finished" | "did-not-finish";

type Shelved = {
  shelf: Shelf;
  title?: string;
  series?: string;
  number?: number;
  started?: string;
  finished?: string;
  stopped?: string;
  hidden?: boolean;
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
 * down at no known date. Books that share a date list the one started later
 * first, taking a book with no start to have started that day, then, in a
 * series, the later number. A book put down counts in the year it was stopped,
 * or else started, as Fable records no date for stopping. Empty sections are
 * left out.
 */
export function bookshelfSections<T extends Shelved>(
  books: readonly T[],
): Section<T>[] {
  const on = (shelf: Shelf) =>
    books.filter((book) => book.shelf === shelf && !book.hidden);
  const laterInSeries = (a: T, b: T) =>
    a.series === b.series && a.number !== undefined && b.number !== undefined
      ? b.number - a.number
      : 0;
  const newestFirst = (date: (book: T) => string | undefined) => {
    const started = (book: T) => book.started ?? date(book) ?? "";
    return (a: T, b: T) =>
      (date(b) ?? "").localeCompare(date(a) ?? "") ||
      started(b).localeCompare(started(a)) ||
      laterInSeries(a, b);
  };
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
