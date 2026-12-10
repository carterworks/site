import {
  bookshelfSections,
  formatAuthors,
  type Shelf as BookShelf,
} from "./bookshelf";

type Watch = "watching" | "finished";

export type Book = {
  id: string;
  title: string;
  authors: readonly string[];
  shelf: BookShelf;
  series?: string;
  number?: number;
  started?: string;
  finished?: string;
  stopped?: string;
  fable?: string;
  hidden?: boolean;
};

export type Movie = {
  id: string;
  title: string;
  year: number;
  shelf: Watch;
  watched: readonly string[];
  tmdb?: string;
  hidden?: boolean;
};

export type Show = {
  id: string;
  series: string;
  season: number;
  episodes?: number;
  year?: number;
  shelf: Watch;
  started?: string;
  finished?: string;
  tmdb?: string;
  hidden?: boolean;
};

export type Played = { hours?: number; last: string };

export type Game = {
  id: string;
  title: string;
  hours?: number;
  platform: string;
  playing?: boolean;
  finished?: boolean;
  lastPlayed?: string;
  earlier?: number;
  played?: Record<string, Played>;
  steam?: string;
  hidden?: boolean;
};

export type Kind = "book" | "movie" | "tv" | "game";

export type ShelfItem = {
  id: string;
  kind: Kind;
  title: string;
  byline: string;
  href?: string;
  cover?: string;
};

export type Section = {
  id: string;
  heading: string;
  items: ShelfItem[];
  /** Games played under `BRIEF_HOURS` that year and not finished, named rather than shelved. */
  briefly: ShelfItem[];
  didNotFinish: ShelfItem[];
};

export const BRIEF_HOURS = 3;

/** The one width covers are encoded at, so a strip's thumbnail and its shelf tile are the same file. */
export const COVER_WIDTH = 240;

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const KIND_NOUNS: readonly [Kind, string, string][] = [
  ["book", "book", "books"],
  ["movie", "movie", "movies"],
  ["game", "game", "games"],
  ["tv", "season of TV", "seasons of TV"],
];

/** A year's heading tally, such as "3 books and 1 movie"; empty when nothing is shown. */
export function tallyItems(items: readonly Pick<ShelfItem, "kind">[]): string {
  const tallies = KIND_NOUNS.flatMap(([kind, one, many]) => {
    const count = items.filter((item) => item.kind === kind).length;
    return count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];
  });
  return new Intl.ListFormat("en-US").format(tallies);
}

/**
 * What was read, watched and played, such as "read 3 books and played 1
 * game"; undefined when nothing was.
 */
export function consumedPhrase(
  items: readonly Pick<ShelfItem, "kind">[],
): string | undefined {
  const verbs = [
    ["read", ["book"]],
    ["watched", ["movie", "tv"]],
    ["played", ["game"]],
  ] as const;
  const clauses = verbs.flatMap(([verb, kinds]) => {
    const tally = tallyItems(
      items.filter((item) => (kinds as readonly Kind[]).includes(item.kind)),
    );
    return tally === "" ? [] : [`${verb} ${tally}`];
  });
  return clauses.length === 0
    ? undefined
    : new Intl.ListFormat("en-US").format(clauses);
}

/**
 * The tally worded for every mix of the kinds present that leaves one in, the
 * mix with all of them first, so a filter can show the one for the kinds it
 * shows. `counts` names each kind present and whether this wording counts it.
 */
export function tallyVariants(items: readonly Pick<ShelfItem, "kind">[]) {
  const present = KIND_NOUNS.map(([kind]) => kind).filter((kind) =>
    items.some((item) => item.kind === kind),
  );
  return Array.from({ length: 2 ** present.length - 1 }, (_, at) => {
    const mask = 2 ** present.length - 1 - at;
    const counts = Object.fromEntries(
      present.map((kind, bit) => [
        kind,
        (mask >> (present.length - 1 - bit)) % 2 === 1,
      ]),
    ) as Partial<Record<Kind, boolean>>;
    return {
      counts,
      text: tallyItems(items.filter((item) => counts[item.kind])),
    };
  });
}

const headed = (heading: string, items: readonly ShelfItem[]) => {
  const tally = tallyItems(items);
  return tally === "" ? heading : `${heading}—${tally}`;
};

const yearOf = (date: string | undefined) => date?.slice(0, 4);

const within = (date: string | undefined, year: string | undefined) =>
  year === undefined ? date === undefined : yearOf(date) === year;

const newestFirst =
  <T>(
    date: (item: T) => string | undefined,
    tieBreak: (a: T, b: T) => number = () => 0,
  ) =>
  (a: T, b: T) =>
    (date(b) ?? "").localeCompare(date(a) ?? "") || tieBreak(a, b);

const bySeason = newestFirst<Show>(
  (show) => show.finished,
  (a, b) => a.series.localeCompare(b.series) || b.season - a.season,
);
const byMovieDate = newestFirst<Movie>((movie) => movie.watched.at(-1));
const byGameDate = newestFirst<Game>(
  (game) => game.lastPlayed,
  (a, b) => (b.hours ?? 0) - (a.hours ?? 0),
);
const byGameHours = (a: Game, b: Game) => (b.hours ?? 0) - (a.hours ?? 0);

/** Hours a game was played in a year; undefined for a year entered without them. */
const yearHours = (game: Game, year: string) => game.played?.[year]?.hours;

const hoursIn = (game: Game, year: string) => yearHours(game, year) ?? 0;

/** The years a game has an hour or more of play in, or that were entered without hours. */
const shownYears = (game: Game) =>
  Object.keys(game.played ?? {}).filter((year) => {
    const hours = yearHours(game, year);
    return hours === undefined || hours >= 1;
  });

/** A game's date within a year: its last played date if that is in the year, else the year's last session. */
const dateIn = (game: Game, year: string) =>
  yearOf(game.lastPlayed) === year
    ? game.lastPlayed
    : game.played?.[year]?.last;

export function bookItem(book: Book): ShelfItem {
  return {
    id: book.id,
    kind: "book",
    title: book.title,
    byline: formatAuthors(book.authors),
    href: book.fable,
    cover: book.id,
  };
}

/** `times` is how often it was watched in the year it is listed under. */
export function movieItem(movie: Movie, times = 1): ShelfItem {
  return {
    id: movie.id,
    kind: "movie",
    title: movie.title,
    byline: times > 1 ? `${movie.year} · ${times} times` : `${movie.year}`,
    href: movie.tmdb,
    cover: `movies/${movie.id}`,
  };
}

export function showItem(show: Show): ShelfItem {
  const episodes =
    show.episodes === undefined ? "" : ` · ${plural(show.episodes, "episode")}`;
  return {
    id: show.id,
    kind: "tv",
    title: show.series,
    byline: `Season ${show.season}${episodes}`,
    href: show.tmdb,
    cover: `tv/${show.id}`,
  };
}

/** `year` is the year it is listed under, whose hours it bylines; else its total. */
export function gameItem(game: Game, year?: string): ShelfItem {
  const hours = year === undefined ? game.hours : yearHours(game, year);
  const byline =
    hours !== undefined
      ? `${plural(Math.round(hours), "hour")} · ${game.platform}`
      : game.finished
        ? `Finished · ${game.platform}`
        : game.platform;
  return {
    id: game.id,
    kind: "game",
    title: game.title,
    byline,
    href: game.steam,
    cover: `games/${game.id}`,
  };
}

/**
 * What is being read, watched or played first, then each year newest first,
 * then what has no year of an hour or more of play. Each year is one shelf,
 * newest first, with the books put down that year after it. A game is on the
 * shelf of each year it has an hour or more of play in, bylined with that
 * year's hours. Books on the same date keep the order `bookshelfSections`
 * gives them, ahead of anything else that day. Empty sections are left out.
 */
export function mediaDietSections(library: {
  books: readonly Book[];
  movies: readonly Movie[];
  shows: readonly Show[];
  games: readonly Game[];
}): Section[] {
  const books = bookshelfSections(library.books);
  const movies = library.movies.filter((movie) => !movie.hidden);
  const shows = library.shows.filter((show) => !show.hidden);
  const bookSection = (id: string) =>
    books.find((section) => section.id === id);
  const finishedMovies = movies
    .filter((movie) => movie.shelf === "finished")
    .toSorted(byMovieDate);
  const finishedShows = shows
    .filter((show) => show.shelf === "finished")
    .toSorted(bySeason);
  const games = library.games.filter((game) => !game.hidden);
  const undatedGames = games
    .filter(
      (game) =>
        !game.playing &&
        shownYears(game).length === 0 &&
        (game.finished === true || (game.hours ?? 0) >= 1),
    )
    .toSorted(byGameHours);
  const years = [
    ...new Set([
      ...books
        .filter((section) => section.count !== undefined)
        .map((section) => section.id),
      ...finishedMovies.flatMap((movie) => movie.watched.map(yearOf)),
      ...finishedShows.map((show) => yearOf(show.finished)),
      ...games.flatMap(shownYears),
    ]),
  ]
    .filter((year): year is string => year !== undefined)
    .toSorted((a, b) => b.localeCompare(a));

  const section = (
    id: string,
    heading: string,
    year: string | undefined,
  ): Section => {
    const shelf = bookSection(year ?? "undated");
    const dated = (date: string | undefined, item: ShelfItem) => ({
      date: date ?? "",
      item,
    });
    const items = [
      ...(shelf?.books ?? []).map((book) =>
        dated(book.finished, bookItem(book)),
      ),
      ...finishedMovies.flatMap((movie) => {
        const watches =
          year === undefined
            ? movie.watched.length === 0
              ? [undefined]
              : []
            : movie.watched.filter((date) => within(date, year));
        return watches.length === 0
          ? []
          : [dated(watches.at(-1), movieItem(movie, watches.length))];
      }),
      ...finishedShows
        .filter((show) => within(show.finished, year))
        .map((show) => dated(show.finished, showItem(show))),
      ...(year === undefined
        ? undatedGames.map((game) => dated(undefined, gameItem(game)))
        : games
            .filter((game) => shownYears(game).includes(year))
            .toSorted(
              (a, b) =>
                (dateIn(b, year) ?? "").localeCompare(dateIn(a, year) ?? "") ||
                hoursIn(b, year) - hoursIn(a, year),
            )
            .map((game) => dated(dateIn(game, year), gameItem(game, year)))),
    ]
      .toSorted((a, b) => b.date.localeCompare(a.date))
      .map(({ item }) => item);
    const brief = (item: ShelfItem) => {
      const game = item.kind === "game" && games.find((g) => g.id === item.id);
      if (!game || game.finished) return false;
      const hours = year === undefined ? game.hours : yearHours(game, year);
      return hours !== undefined && hours < BRIEF_HOURS;
    };
    return {
      id,
      heading: headed(heading, items),
      items: items.filter((item) => !brief(item)),
      briefly: items.filter(brief),
      didNotFinish: (shelf?.didNotFinish ?? []).map(bookItem),
    };
  };

  const consuming: Section = {
    id: "now",
    heading: "Currently consuming",
    items: [
      ...(bookSection("reading")?.books ?? []).map(bookItem),
      ...movies
        .filter((movie) => movie.shelf === "watching")
        .toSorted(byMovieDate)
        .map((movie) => movieItem(movie)),
      ...shows
        .filter((show) => show.shelf === "watching")
        .toSorted(bySeason)
        .map(showItem),
      ...games
        .filter((game) => game.playing)
        .toSorted(byGameDate)
        .map((game) => gameItem(game)),
    ],
    briefly: [],
    didNotFinish: [],
  };

  return [
    consuming,
    ...years.map((year) => section(year, year, year)),
    section("undated", "Some time ago", undefined),
  ].filter(
    (section) =>
      section.items.length +
        section.briefly.length +
        section.didNotFinish.length >
      0,
  );
}
