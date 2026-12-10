export type Shelf = "reading" | "finished" | "did-not-finish";

type Shelved = {
  shelf: Shelf;
  title?: string;
  series?: string;
  number?: number;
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
 * down at no known date. Books that share a date list the one started later
 * first, taking a book with no start to have started that day, then, in a
 * series, the later number. A book put down counts in the year it was stopped,
 * or else started, as Fable records no date for stopping. Empty sections are
 * left out.
 */
export function bookshelfSections<T extends Shelved>(
  books: readonly T[],
): Section<T>[] {
  const on = (shelf: Shelf) => books.filter((book) => book.shelf === shelf);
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

/**
 * The stages a cover sharpens through on its way out of its panel: full
 * colour, twice the cells, four times the cells, then the cover itself, with
 * 0 the panel.
 */
export const WAVE_STAGES = 4;
/** How much of the sweep a cell takes to run through every stage. */
const WAVE_FRONT = 0.4;

/**
 * A cell's stage when the wave is `progress` (0–1) of the way across and
 * reaches the cell at `threshold` (0–1). The sweep overshoots by the front's
 * width, so every cell starts on the panel and ends on the cover.
 */
export function waveStage(progress: number, threshold: number): number {
  if (progress >= 1) return WAVE_STAGES;
  const reached = (progress * (1 + WAVE_FRONT) - threshold) / WAVE_FRONT;
  return Math.min(WAVE_STAGES, Math.max(0, Math.floor(reached * WAVE_STAGES)));
}

/**
 * When the wave reaches each cell of a `size`-square panel, 0–1, in patches
 * about `across` to a side, as the backdrop's dissolve falls between toys. The
 * field is stretched to span 0–1 so the wave starts and ends on time.
 */
export function waveThresholds(size: number, across = 5): Float32Array {
  const noise = simplex(40503);
  const frequency = across / size;
  const field = new Float32Array(size * size);
  for (let y = 0, i = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1, i += 1) {
      field[i] = noise(x * frequency + 12.9898, y * frequency + 78.233);
    }
  }
  const low = Math.min(...field);
  const span = Math.max(Math.max(...field) - low, Number.EPSILON);
  return field.map((value) => (value - low) / span);
}

const GRADIENTS = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const SKEW = 0.5 * (Math.sqrt(3) - 1);
const UNSKEW = (3 - Math.sqrt(3)) / 6;

/** Seeded 2D simplex noise, about −1 to 1. */
function simplex(seed: number) {
  const order = Array.from({ length: 256 }, (_, at) => at);
  let state = seed;
  for (let i = 255; i > 0; i -= 1) {
    state = (state * 16807) % 2147483647;
    const j = state % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const perm = Uint8Array.from({ length: 512 }, (_, at) => order[at & 255]);
  return (x: number, y: number) => {
    const skew = (x + y) * SKEW;
    const i = Math.floor(x + skew);
    const j = Math.floor(y + skew);
    const unskew = (i + j) * UNSKEW;
    const x0 = x - (i - unskew);
    const y0 = y - (j - unskew);
    const [i1, j1] = x0 > y0 ? [1, 0] : [0, 1];
    const ii = i & 255;
    const jj = j & 255;
    const corners = [
      [x0, y0, perm[ii + perm[jj]]],
      [x0 - i1 + UNSKEW, y0 - j1 + UNSKEW, perm[ii + i1 + perm[jj + j1]]],
      [x0 - 1 + 2 * UNSKEW, y0 - 1 + 2 * UNSKEW, perm[ii + 1 + perm[jj + 1]]],
    ];
    let sum = 0;
    for (const [dx, dy, hash] of corners) {
      const falloff = 0.5 - dx * dx - dy * dy;
      if (falloff <= 0) continue;
      const [gx, gy] = GRADIENTS[hash & 7];
      sum += falloff ** 4 * (gx * dx + gy * dy);
    }
    return 70 * sum;
  };
}
