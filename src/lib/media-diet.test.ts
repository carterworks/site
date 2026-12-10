import { expect, test } from "vitest";
import {
  type Book,
  bookItem,
  consumedPhrase,
  type Game,
  gameItem,
  mediaDietSections,
  type Movie,
  movieItem,
  type Show,
  showItem,
  tallyItems,
  tallyVariants,
} from "./media-diet";

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);

const outline = (
  library: Partial<{
    books: Book[];
    movies: Movie[];
    shows: Show[];
    games: Game[];
  }>,
) =>
  mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [],
    ...library,
  }).map(({ heading, items, didNotFinish }) => [
    heading,
    ids(items),
    ids(didNotFinish),
  ]);

const book = (id: string, extra: Partial<Book> = {}): Book => ({
  id,
  title: id,
  authors: ["Author"],
  shelf: "finished",
  ...extra,
});
const movie = (id: string, extra: Partial<Movie> = {}): Movie => ({
  id,
  title: id,
  year: 2020,
  shelf: "finished",
  watched: [],
  ...extra,
});
const show = (id: string, extra: Partial<Show> = {}): Show => ({
  id,
  series: id,
  season: 1,
  shelf: "finished",
  ...extra,
});
const game = (id: string, extra: Partial<Game> = {}): Game => ({
  id,
  title: id,
  hours: 11,
  platform: "Steam",
  ...extra,
});

test("mediaDietSections puts what is being read, watched or played first, then each year newest first", () => {
  expect(
    outline({
      books: [
        book("old-book", { finished: "2024-03-02" }),
        book("now-book", { shelf: "reading" }),
      ],
      movies: [
        movie("old-movie", { watched: ["2024-05-01"] }),
        movie("new-movie", { watched: ["2026-02-14"] }),
        movie("now-movie", { shelf: "watching" }),
      ],
      shows: [show("now-show", { shelf: "watching", season: 2 })],
      games: [
        game("old-game", {
          lastPlayed: "2023-06-01",
          hours: 3,
          played: { "2023": { hours: 3, last: "2023-06-01" } },
        }),
        game("now-game", {
          playing: true,
          lastPlayed: "2026-12-10",
          hours: 12,
          played: { "2026": { hours: 12, last: "2026-12-10" } },
        }),
      ],
    }),
  ).toEqual([
    [
      "Currently consuming",
      ["now-book", "now-movie", "now-show", "now-game"],
      [],
    ],
    ["2026—1 movie and 1 game", ["now-game", "new-movie"], []],
    ["2024—1 book and 1 movie", ["old-movie", "old-book"], []],
    ["2023—1 game", ["old-game"], []],
  ]);
});

test("mediaDietSections files what has no date under Some time ago", () => {
  expect(
    outline({
      books: [book("undated-book")],
      movies: [movie("undated-movie")],
      shows: [show("undated-show")],
      games: [game("undated-game")],
    }),
  ).toEqual([
    [
      "Some time ago—1 book, 1 movie, 1 game, and 1 season of TV",
      ["undated-book", "undated-movie", "undated-show", "undated-game"],
      [],
    ],
  ]);
});

test("mediaDietSections mixes every kind in a year on one shelf, newest first", () => {
  expect(
    outline({
      books: [
        book("book-march", { finished: "2026-03-20" }),
        book("book-june", { finished: "2026-06-01" }),
      ],
      movies: [movie("movie-may", { watched: ["2026-05-02"] })],
      shows: [show("show-april", { finished: "2026-04" })],
      games: [
        game("game-july", {
          lastPlayed: "2026-07-04",
          played: { "2026": { hours: 11, last: "2026-07-04" } },
        }),
      ],
    }),
  ).toEqual([
    [
      "2026—2 books, 1 movie, 1 game, and 1 season of TV",
      ["game-july", "book-june", "movie-may", "show-april", "book-march"],
      [],
    ],
  ]);
});

test("mediaDietSections puts a book ahead of anything else finished the same day", () => {
  expect(
    outline({
      movies: [movie("movie", { watched: ["2026-05-02"] })],
      books: [book("book", { finished: "2026-05-02" })],
    }),
  ).toEqual([["2026—1 book and 1 movie", ["book", "movie"], []]]);
});

test("mediaDietSections keeps a year that has only games", () => {
  expect(
    outline({
      movies: [movie("m", { watched: ["2025-06-01"] })],
      games: [
        game("g", {
          lastPlayed: "2024-01",
          played: { "2024": { hours: 11, last: "2024-01" } },
        }),
      ],
    }),
  ).toEqual([
    ["2025—1 movie", ["m"], []],
    ["2024—1 game", ["g"], []],
  ]);
});

test("mediaDietSections lists the books put down in a year after its shelf", () => {
  expect(
    outline({
      books: [
        book("read", { finished: "2026-10" }),
        book("dropped", { shelf: "did-not-finish", started: "2026-04-11" }),
        book("dropped-only", {
          shelf: "did-not-finish",
          started: "2025-02",
        }),
      ],
      movies: [movie("m", { watched: ["2026-06"] })],
    }),
  ).toEqual([
    ["2026—1 book and 1 movie", ["read", "m"], ["dropped"]],
    ["2025", [], ["dropped-only"]],
  ]);
});

test("mediaDietSections sorts seasons of a series finished the same day higher season first", () => {
  expect(
    outline({
      shows: [
        show("alpha-1", { series: "Alpha", season: 1, finished: "2026-05" }),
        show("alpha-3", { series: "Alpha", season: 3, finished: "2026-05" }),
        show("alpha-2", { series: "Alpha", season: 2, finished: "2026-05" }),
        show("beta-1", { series: "Beta", season: 1, finished: "2026-06" }),
      ],
    }),
  ).toEqual([
    ["2026—4 seasons of TV", ["beta-1", "alpha-3", "alpha-2", "alpha-1"], []],
  ]);
});

test("mediaDietSections sorts games last played the same day by hours", () => {
  expect(
    outline({
      games: [
        game("short", {
          lastPlayed: "2026-01",
          hours: 12,
          played: { "2026": { hours: 12, last: "2026-01" } },
        }),
        game("long", {
          lastPlayed: "2026-01",
          hours: 40,
          played: { "2026": { hours: 40, last: "2026-01" } },
        }),
        game("recent", {
          lastPlayed: "2026-07",
          hours: 11,
          played: { "2026": { hours: 11, last: "2026-07" } },
        }),
        game("never", { hours: 500 }),
      ],
    }),
  ).toEqual([
    ["2026—3 games", ["recent", "long", "short"], []],
    ["Some time ago—1 game", ["never"], []],
  ]);
});

test("mediaDietSections leaves a game being played out of its year", () => {
  expect(
    outline({
      games: [game("now", { playing: true, lastPlayed: "2026-12-10" })],
    }),
  ).toEqual([["Currently consuming", ["now"], []]]);
});

test("mediaDietSections leaves out a hidden game, playing or not", () => {
  expect(
    outline({
      games: [
        game("gone", { hidden: true, lastPlayed: "2026-07-04" }),
        game("gone-playing", { hidden: true, playing: true }),
        game("kept", {
          lastPlayed: "2026-07-04",
          played: { "2026": { hours: 11, last: "2026-07-04" } },
        }),
      ],
    }),
  ).toEqual([["2026—1 game", ["kept"], []]]);
});

test("mediaDietSections leaves out an empty Currently consuming and an empty undated section", () => {
  expect(outline({ movies: [movie("m", { watched: ["2026"] })] })).toEqual([
    ["2026—1 movie", ["m"], []],
  ]);
});

test("showItem titles a season by its series, with its number and episodes", () => {
  expect(
    showItem({
      id: "visionquest-season-1",
      series: "VisionQuest",
      season: 1,
      episodes: 10,
      shelf: "watching",
    }),
  ).toEqual({
    id: "visionquest-season-1",
    kind: "tv",
    title: "VisionQuest",
    byline: "Season 1 · 10 episodes",
    cover: "tv/visionquest-season-1",
  });
  expect(showItem(show("one-episode", { episodes: 1 })).byline).toBe(
    "Season 1 · 1 episode",
  );
});

test("mediaDietSections lists a game in each year it has an hour of play in, with that year's hours", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [
      game("two", {
        platform: "PS5",
        hours: 44.3,
        lastPlayed: "2026-11-19",
        played: {
          "2025": { hours: 30.1, last: "2025-11-02" },
          "2026": { hours: 14.2, last: "2026-11-19" },
        },
      }),
    ],
  });
  expect(
    sections.map(({ heading, items }) => [
      heading,
      items.map(({ id, byline }) => [id, byline]),
    ]),
  ).toEqual([
    ["2026—1 game", [["two", "14 hours · PS5"]]],
    ["2025—1 game", [["two", "30 hours · PS5"]]],
  ]);
});

test("mediaDietSections leaves a year with under an hour of play off the shelf", () => {
  expect(
    outline({
      games: [
        game("g", {
          lastPlayed: "2024-05-01",
          hours: 11.8,
          played: {
            "2024": { hours: 11.2, last: "2024-05-01" },
            "2025": { hours: 0.6, last: "2025-03-03" },
          },
        }),
      ],
    }),
  ).toEqual([["2024—1 game", ["g"], []]]);
});

test("mediaDietSections files a game with no year of an hour under Some time ago, by its total", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [
      game("little", {
        platform: "PS5",
        hours: 12,
        lastPlayed: "2025-03-03",
        earlier: 1.4,
        played: { "2025": { hours: 0.6, last: "2025-03-03" } },
      }),
      game("tiny", { hours: 0.8 }),
    ],
  });
  expect(
    sections.map(({ heading, items }) => [
      heading,
      items.map(({ id, byline }) => [id, byline]),
    ]),
  ).toEqual([["Some time ago—1 game", [["little", "12 hours · PS5"]]]]);
});

test("mediaDietSections lists a playing game in Currently consuming and in each year it has play in", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [
      game("now", {
        playing: true,
        hours: 20,
        earlier: 7.6,
        lastPlayed: "2026-12-10",
        played: { "2026": { hours: 12.4, last: "2026-12-10" } },
      }),
      game("new", { playing: true, hours: 3 }),
    ],
  });
  expect(
    sections.map(({ heading, items }) => [
      heading,
      items.map(({ id, byline }) => [id, byline]),
    ]),
  ).toEqual([
    [
      "Currently consuming",
      [
        ["now", "20 hours · Steam"],
        ["new", "3 hours · Steam"],
      ],
    ],
    ["2026—1 game", [["now", "12 hours · Steam"]]],
  ]);
});

test("mediaDietSections dates a game in an older year by its last session that year", () => {
  expect(
    outline({
      games: [
        game("returned", {
          lastPlayed: "2026-02-01",
          hours: 9,
          played: {
            "2024": { hours: 4, last: "2024-08-15" },
            "2026": { hours: 5, last: "2026-02-01" },
          },
        }),
        game("older", {
          lastPlayed: "2026-03-01",
          hours: 9,
          played: {
            "2024": { hours: 12, last: "2024-12-30" },
            "2026": { hours: 7, last: "2026-03-01" },
          },
        }),
      ],
    }),
  ).toEqual([
    ["2026—2 games", ["older", "returned"], []],
    ["2024—2 games", ["older", "returned"], []],
  ]);
});

test("gameItem bylines the hours, rounded to a whole hour, and the platform", () => {
  expect(gameItem(game("a", { hours: 1.4 })).byline).toBe("1 hour · Steam");
  expect(gameItem(game("b", { hours: 2.6, platform: "PS5" })).byline).toBe(
    "3 hours · PS5",
  );
  expect(gameItem(game("c", { hours: 0.2 })).byline).toBe("0 hours · Steam");
  expect(
    gameItem(game("d", { hours: 0.2, steam: "https://s.example" })),
  ).toMatchObject({
    kind: "game",
    href: "https://s.example",
    cover: "games/d",
  });
});

test("movieItem bylines the release year and covers under movies", () => {
  expect(
    movieItem(movie("up", { year: 2009, tmdb: "https://tmdb.example/up" })),
  ).toEqual({
    id: "up",
    kind: "movie",
    title: "up",
    byline: "2009",
    href: "https://tmdb.example/up",
    cover: "movies/up",
  });
});

test("bookItem bylines the authors and links to Fable", () => {
  expect(
    bookItem(
      book("dune", {
        authors: ["Frank Herbert"],
        fable: "https://fable.example/dune",
      }),
    ),
  ).toEqual({
    id: "dune",
    kind: "book",
    title: "dune",
    byline: "Frank Herbert",
    href: "https://fable.example/dune",
    cover: "dune",
  });
});

test("tallyItems counts each kind in books, movies, games, then seasons of TV", () => {
  const kinds = (...list: ("book" | "movie" | "tv" | "game")[]) =>
    list.map((kind) => ({ kind }));
  expect(tallyItems(kinds("tv", "game", "movie", "book", "book", "tv"))).toBe(
    "2 books, 1 movie, 1 game, and 2 seasons of TV",
  );
});

test("tallyItems uses the singular for one of a kind", () => {
  expect(tallyItems([{ kind: "book" }])).toBe("1 book");
  expect(tallyItems([{ kind: "movie" }])).toBe("1 movie");
  expect(tallyItems([{ kind: "game" }])).toBe("1 game");
  expect(tallyItems([{ kind: "tv" }])).toBe("1 season of TV");
});

test("tallyItems leaves out kinds with none, and joins what is left", () => {
  expect(tallyItems([{ kind: "movie" }, { kind: "movie" }])).toBe("2 movies");
  expect(tallyItems([{ kind: "game" }, { kind: "tv" }, { kind: "tv" }])).toBe(
    "1 game and 2 seasons of TV",
  );
  expect(tallyItems([{ kind: "book" }, { kind: "game" }])).toBe(
    "1 book and 1 game",
  );
  expect(tallyItems([])).toBe("");
});

test("mediaDietSections lists a movie in each year it was watched, tallying rewatches within a year", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [
      movie("frozen", {
        year: 2013,
        watched: ["2025-12-24", "2026-01-02", "2026-11-28"],
      }),
      movie("up", { watched: ["2026-06-01"] }),
    ],
    shows: [],
    games: [],
  });
  expect(
    sections.map(({ heading, items }) => [
      heading,
      items.map(({ id, byline }) => [id, byline]),
    ]),
  ).toEqual([
    [
      "2026—2 movies",
      [
        ["frozen", "2013 · 2 times"],
        ["up", "2020"],
      ],
    ],
    ["2025—1 movie", [["frozen", "2013"]]],
  ]);
});

test("mediaDietSections leaves out hidden movies and seasons", () => {
  expect(
    outline({
      movies: [
        movie("shown", { watched: ["2026-01-02"] }),
        movie("gone", { watched: ["2026-01-03"], hidden: true }),
      ],
      shows: [show("gone-season", { finished: "2026-02", hidden: true })],
    }),
  ).toEqual([["2026—1 movie", ["shown"], []]]);
});

test("mediaDietSections sorts a year's games by a month, a day or a year-only last played", () => {
  expect(
    outline({
      games: [
        game("year-only", {
          hours: 5,
          played: { "2023": { hours: 5, last: "2023" } },
        }),
        game("march", {
          hours: 11,
          played: { "2023": { hours: 11, last: "2023-03" } },
        }),
        game("november", {
          hours: 12,
          played: { "2023": { hours: 12, last: "2023-11" } },
        }),
        game("december-day", {
          hours: 3,
          lastPlayed: "2023-12-02",
          played: { "2023": { hours: 3, last: "2023-12-02" } },
        }),
      ],
    }),
  ).toEqual([
    ["2023—4 games", ["december-day", "november", "march", "year-only"], []],
  ]);
});

test("gameItem bylines a finished game with no hours as Finished, and one with neither as its platform", () => {
  expect(
    gameItem(
      game("beaten", { hours: undefined, finished: true, platform: "Switch" }),
    ).byline,
  ).toBe("Finished · Switch");
  expect(
    gameItem(game("unplayed", { hours: undefined, platform: "Switch" })).byline,
  ).toBe("Switch");
  expect(
    gameItem(game("timed", { hours: 4, finished: true, platform: "Switch" }))
      .byline,
  ).toBe("4 hours · Switch");
});

test("mediaDietSections lists a game in a year entered without hours, bylined Finished", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [
      game("minish", {
        hours: undefined,
        platform: "Game Boy Advance",
        finished: true,
        lastPlayed: "2026-03-01",
        played: { "2026": { last: "2026-03-01" } },
      }),
    ],
  });
  expect(
    sections.map(({ heading, items }) => [
      heading,
      items.map(({ id, byline }) => [id, byline]),
    ]),
  ).toEqual([["2026—1 game", [["minish", "Finished · Game Boy Advance"]]]]);
});

test("mediaDietSections files a finished game with no dates under Some time ago", () => {
  expect(
    outline({
      games: [game("beaten", { hours: undefined, finished: true })],
    }),
  ).toEqual([["Some time ago—1 game", ["beaten"], []]]);
});

test("mediaDietSections bylines a year's hours and leaves a year without hours bare", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [
      game("both", {
        platform: "Switch",
        hours: 12,
        played: {
          "2025": { last: "2025-06" },
          "2026": { hours: 12, last: "2026-02-01" },
        },
      }),
    ],
  });
  expect(
    sections.map(({ heading, items }) => [
      heading,
      items.map(({ id, byline }) => [id, byline]),
    ]),
  ).toEqual([
    ["2026—1 game", [["both", "12 hours · Switch"]]],
    ["2025—1 game", [["both", "Switch"]]],
  ]);
});

test("mediaDietSections names a year's games of under 3 hours as briefly played, off its shelf but in its tally", () => {
  const sections = mediaDietSections({
    books: [],
    movies: [],
    shows: [],
    games: [
      game("long", {
        hours: 12,
        lastPlayed: "2026-05-01",
        played: { "2026": { hours: 12, last: "2026-05-01" } },
      }),
      game("short", {
        hours: 2.9,
        lastPlayed: "2026-06-01",
        played: { "2026": { hours: 2.9, last: "2026-06-01" } },
      }),
      game("beaten", {
        finished: true,
        hours: 2,
        lastPlayed: "2026-04-01",
        played: { "2026": { hours: 2, last: "2026-04-01" } },
      }),
      game("old", { hours: 1.5 }),
    ],
  });
  expect(
    sections.map(({ heading, items, briefly }) => [
      heading,
      ids(items),
      ids(briefly),
    ]),
  ).toEqual([
    ["2026—3 games", ["long", "beaten"], ["short"]],
    ["Some time ago—1 game", [], ["old"]],
  ]);
});

test("tallyVariants words the tally for every mix of the kinds present, each saying which it counts", () => {
  const items = [
    { kind: "book" as const },
    { kind: "book" as const },
    { kind: "game" as const },
  ];
  expect(tallyVariants(items)).toEqual([
    { counts: { book: true, game: true }, text: "2 books and 1 game" },
    { counts: { book: true, game: false }, text: "2 books" },
    { counts: { book: false, game: true }, text: "1 game" },
  ]);
  expect(tallyVariants([])).toEqual([]);
});

test("consumedPhrase words a year by what was read, watched and played, leaving out what wasn't", () => {
  const of = (kind: "book" | "movie" | "tv" | "game", count: number) =>
    Array.from({ length: count }, () => ({ kind }));
  expect(
    consumedPhrase([
      ...of("book", 35),
      ...of("movie", 36),
      ...of("tv", 14),
      ...of("game", 26),
    ]),
  ).toBe(
    "read 35 books, watched 36 movies and 14 seasons of TV, and played 26 games",
  );
  expect(consumedPhrase([...of("book", 1), ...of("game", 2)])).toBe(
    "read 1 book and played 2 games",
  );
  expect(consumedPhrase(of("tv", 1))).toBe("watched 1 season of TV");
  expect(consumedPhrase([])).toBeUndefined();
});
