// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import {
  fieldsOf,
  jellyfinMovieViews,
  jellyfinTv,
  parseEntries,
  plexMovieViews,
  plexTv,
  seasonsOf,
  syncMovies,
  syncSeasons,
  writeEntries,
} from "./watched.mjs";

const at = (y, m, d) => Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000);
const iso = (y, m, d) => new Date(y, m - 1, d, 12).toISOString();
const movieFile = new URL("../content/movies.yaml", import.meta.url);
const tvFile = new URL("../content/tv.yaml", import.meta.url);

const movie = (id, tmdb, watched, title = id) =>
  [
    `- id: ${id}`,
    `  title: "${title}"`,
    `  year: 2000`,
    `  shelf: finished`,
    `  watched: [${watched.map((d) => `"${d}"`).join(", ")}]`,
    `  tmdb: "https://www.themoviedb.org/movie/${tmdb}"`,
  ].join("\n") + "\n";

const plexPlay = (title, date, ratingKey) => ({
  type: "movie",
  title,
  viewedAt: at(...date),
  thumb: `/library/metadata/${ratingKey}/thumb/1`,
});
const plexMovie = (ratingKey, title, year, tmdb) => ({
  ratingKey,
  title,
  year,
  Guid: [{ id: "imdb://tt0000000" }, { id: `tmdb://${tmdb}` }],
});

test("plexMovieViews matches each play to its library movie by rating key, for the tmdb id, year and poster", () => {
  expect(
    plexMovieViews(
      [plexPlay("Coco", [2026, 10, 19], 42)],
      [plexMovie(42, "Coco", 2017, 354912)],
    ),
  ).toEqual([
    {
      server: "plex",
      tmdb: "354912",
      title: "Coco",
      year: 2017,
      date: "2026-10-19",
      poster: { server: "plex", path: "/library/metadata/42/thumb/1" },
    },
  ]);
  const [unmatched] = plexMovieViews(
    [plexPlay("Home Video", [2026, 1, 2], 9)],
    [],
  );
  expect(unmatched).toMatchObject({
    tmdb: undefined,
    title: "Home Video",
    year: undefined,
  });
});

test("jellyfinMovieViews counts only Played items with a last played date", () => {
  const views = jellyfinMovieViews([
    {
      Name: "Coco",
      ProductionYear: 2017,
      ProviderIds: { Tmdb: "354912" },
      Id: "a",
      UserData: { Played: true, LastPlayedDate: iso(2026, 10, 19) },
    },
    {
      Name: "Eternity",
      Id: "b",
      UserData: { Played: false, LastPlayedDate: iso(2026, 10, 16) },
    },
    { Name: "Unfinished", Id: "c", UserData: { Played: true } },
  ]);
  expect(views.map((view) => [view.title, view.date])).toEqual([
    ["Coco", "2026-10-19"],
  ]);
  expect(views[0].tmdb).toBe("354912");
});

test("a new viewing is added beside an old one, and one within 7 days is absorbed", () => {
  const text = movie("frozen-2013", "109445", ["2026-11-28"], "Frozen");
  const views = [
    {
      server: "plex",
      tmdb: "109445",
      title: "Frozen",
      year: 2013,
      date: "2026-11-30",
    },
    {
      server: "plex",
      tmdb: "109445",
      title: "Frozen",
      year: 2013,
      date: "2026-12-05",
    },
    {
      server: "jellyfin",
      tmdb: "109445",
      title: "Frozen",
      year: 2013,
      date: "2026-12-06",
    },
    {
      server: "plex",
      tmdb: "109445",
      title: "Frozen",
      year: 2013,
      date: "2026-01-02",
    },
  ];
  const result = syncMovies(text, views);
  expect(result.changes).toEqual([
    {
      kind: "watch",
      id: "frozen-2013",
      title: "Frozen",
      dates: ["2026-01-02", "2026-12-06"],
    },
  ]);
  expect(fieldsOf(parseEntries(result.text)[0]).watched).toEqual([
    "2026-01-02",
    "2026-11-28",
    "2026-12-06",
  ]);
});

test("a movie with no tmdb id on the same title and year is matched to the same entry", () => {
  const text = movie("coco-2017", "354912", ["2025-09-20"]);
  const result = syncMovies(text, [
    {
      server: "jellyfin",
      title: "Coco",
      year: 2017,
      date: "2026-10-19",
      poster: { server: "jellyfin", path: "x" },
    },
    {
      server: "plex",
      tmdb: "354912",
      title: "Coco",
      year: 2017,
      date: "2026-10-19",
    },
  ]);
  expect(result.added).toEqual([]);
  expect(result.changes).toHaveLength(1);
  expect(fieldsOf(parseEntries(result.text)[0]).watched).toEqual([
    "2025-09-20",
    "2026-10-19",
  ]);
});

test("a play with no year and no id is matched to its entry by title", () => {
  const text = movie("eternity-2025", "1259102", ["2026-10-01"], "Eternity");
  const result = syncMovies(text, [
    {
      server: "plex",
      title: "Eternity",
      date: "2026-10-16",
      poster: { server: "plex", path: "/e" },
    },
  ]);
  expect(result.added).toEqual([]);
  expect(result.skipped).toEqual([]);
  expect(result.changes).toEqual([
    {
      kind: "watch",
      id: "eternity-2025",
      title: "Eternity",
      dates: ["2026-10-16"],
    },
  ]);
});

test("a new movie is added finished with its tmdb link, and needs a poster", () => {
  const text = movie("star-wars-1977", "11", ["2026-11-10"], "Star Wars");
  const views = [
    {
      server: "plex",
      tmdb: "1091",
      title: "The Thing",
      year: 1982,
      date: "2026-12-01",
      poster: { server: "plex", path: "/t" },
    },
    {
      server: "plex",
      tmdb: "2",
      title: "No Poster",
      year: 1999,
      date: "2026-12-02",
    },
  ];
  const result = syncMovies(text, views);
  expect(result.added).toEqual([
    {
      key: "movie:tmdb:1091",
      id: "the-thing-1982",
      title: "The Thing",
      year: 1982,
      poster: { server: "plex", path: "/t" },
      folder: "movies",
    },
  ]);
  expect(result.skipped).toEqual(["No Poster: no poster on the server"]);
  const entries = parseEntries(result.text).map(fieldsOf);
  expect(entries.map((entry) => entry.id)).toEqual([
    "the-thing-1982",
    "star-wars-1977",
  ]);
  expect(entries[0]).toEqual({
    id: "the-thing-1982",
    title: "The Thing",
    year: 1982,
    shelf: "finished",
    watched: ["2026-12-01"],
    tmdb: "https://www.themoviedb.org/movie/1091",
  });
});

test("hidden movies are never changed or re-added", () => {
  const text = movie("the-empire-strikes-back-1980", "1891", []).replace(
    `  tmdb:`,
    `  hidden: true\n  tmdb:`,
  );
  const result = syncMovies(text, [
    {
      server: "plex",
      tmdb: "1891",
      title: "The Empire Strikes Back",
      year: 1980,
      date: "2026-12-01",
      poster: { server: "plex", path: "/e" },
    },
    {
      server: "jellyfin",
      tmdb: "1891",
      title: "The Empire Strikes Back",
      year: 1980,
      date: "2026-12-01",
    },
  ]);
  expect(result.changes).toEqual([]);
  expect(result.text).toBe(text);
});

test("movies come out newest watched first, undated last, ties in order", () => {
  const text = [
    movie("a", "1", ["2026-01-01"]),
    movie("b", "2", ["2026-03-01"]),
    movie("c", "3", ["2026-01-01"]),
    movie("d", "4", []),
  ].join("");
  const result = syncMovies(text, []);
  expect(parseEntries(result.text).map((entry) => fieldsOf(entry).id)).toEqual([
    "b",
    "a",
    "c",
    "d",
  ]);
  expect(result.reordered).toBe(true);
});

const plexShows = [
  {
    ratingKey: 7,
    title: "The Traitors (2023)",
    year: 2023,
    Guid: [{ id: "tmdb://215943" }],
  },
];
const plexEp = (season, index, grandparentTitle = "The Traitors (2023)") => ({
  grandparentRatingKey: 7,
  grandparentTitle,
  parentIndex: season,
  index,
});

test("a season is complete only when every library episode is played on either server", () => {
  const plex = plexTv({
    shows: plexShows,
    episodes: [plexEp(1, 1), plexEp(1, 2), plexEp(1, 3), plexEp(0, 1)],
    plays: [
      { ...plexEp(1, 1), viewedAt: at(2026, 11, 11) },
      { ...plexEp(1, 2), viewedAt: at(2026, 11, 12) },
    ],
  });
  const jelly = jellyfinTv({
    series: [
      {
        Id: "s",
        Name: "The Traitors",
        ProductionYear: 2023,
        ProviderIds: { Tmdb: "215943" },
      },
    ],
    episodes: [
      {
        SeriesId: "s",
        ParentIndexNumber: 1,
        IndexNumber: 3,
        UserData: { Played: true, LastPlayedDate: iso(2026, 12, 6) },
      },
      { SeriesId: "s", ParentIndexNumber: 1, IndexNumber: 4, IsMissing: true },
    ],
  });
  const [season] = seasonsOf({
    library: [...plex.library, ...jelly.library],
    plays: [...plex.plays, ...jelly.plays],
    posters: [],
  });
  expect(season).toMatchObject({
    name: "The Traitors",
    year: 2023,
    tmdb: "215943",
    season: 1,
    total: 3,
    complete: true,
    started: "2026-11-11",
    finished: "2026-12-06",
  });
});

test("a Plex play dated with the bulk import date counts as played but not as a date", () => {
  const plex = plexTv({
    shows: plexShows,
    episodes: [plexEp(2, 1), plexEp(2, 2)],
    plays: [
      { ...plexEp(2, 1), viewedAt: at(2025, 3, 10) },
      { ...plexEp(2, 2), viewedAt: at(2025, 3, 10) },
    ],
  });
  const [season] = seasonsOf(plex);
  expect(season).toMatchObject({
    complete: true,
    started: undefined,
    finished: undefined,
  });
});

test("episodes outside the library's numbered seasons are not counted", () => {
  const plex = plexTv({
    shows: plexShows,
    episodes: [plexEp(0, 1), plexEp(1, 1)],
    plays: [{ ...plexEp(0, 1), viewedAt: at(2026, 1, 1) }],
  });
  expect(seasonsOf(plex).map((season) => season.season)).toEqual([1]);
});

const tvText = [
  "- id: the-traitors-season-1",
  "  series: The Traitors",
  "  season: 1",
  "  episodes: 3",
  "  year: 2023",
  "  shelf: finished",
  '  tmdb: "https://www.themoviedb.org/tv/215943/season/1"',
  "- id: scrubs-season-1",
  "  series: Scrubs",
  "  season: 1",
  "  episodes: 9",
  "  year: 2026",
  "  shelf: watching",
  '  tmdb: "https://www.themoviedb.org/tv/295778/season/1"',
  "- id: hidden-show-season-1",
  "  series: Hidden Show",
  "  season: 1",
  "  episodes: 2",
  "  year: 2020",
  "  shelf: watching",
  "  hidden: true",
  '  tmdb: "https://www.themoviedb.org/tv/1/season/1"',
  "",
].join("\n");

const season = (over) => ({
  key: "k",
  name: "X",
  year: 2020,
  tmdb: "1",
  season: 1,
  total: 3,
  complete: true,
  started: "2026-01-01",
  finished: "2026-01-02",
  poster: { server: "plex", path: "/p" },
  ...over,
});

test("syncSeasons dates an undated finished season, finishes a watching one, adds new complete seasons, and skips the rest", () => {
  const result = syncSeasons(tvText, [
    season({
      name: "The Traitors",
      tmdb: "215943",
      started: "2026-11-11",
      finished: "2026-12-06",
    }),
    season({
      name: "Scrubs",
      tmdb: "295778",
      started: "2026-10-22",
      finished: "2026-10-23",
      key: "scrubs",
    }),
    season({
      name: "Hidden Show",
      tmdb: "1",
      key: "hidden",
      started: "2026-05-01",
      finished: "2026-05-02",
    }),
    season({
      name: "Squatters",
      tmdb: "294242",
      year: 2025,
      season: 1,
      total: 14,
      started: "2026-09-07",
      finished: "2026-09-25",
      key: "squatters",
    }),
    season({ name: "Lone Show", tmdb: "9", total: 1, key: "lone" }),
    season({
      name: "Posterless",
      tmdb: "8",
      year: 2024,
      key: "posterless",
      poster: undefined,
    }),
  ]);
  const entries = parseEntries(result.text);
  expect(result.changes).toEqual([
    {
      kind: "date",
      id: "the-traitors-season-1",
      label: "The Traitors season 1",
      dates: ["2026-11-11", "2026-12-06"],
    },
    {
      kind: "finish",
      id: "scrubs-season-1",
      label: "Scrubs season 1",
      dates: ["2026-10-22", "2026-10-23"],
    },
    {
      kind: "add",
      id: "squatters-season-1",
      label: "Squatters season 1",
      dates: ["2026-09-07", "2026-09-25"],
    },
  ]);
  expect(result.skipped).toEqual([
    "Posterless season 1: no poster on the server",
  ]);
  expect(result.added).toEqual([
    {
      key: "squatters",
      id: "squatters-season-1",
      poster: { server: "plex", path: "/p" },
      folder: "tv",
    },
  ]);
  const byId = Object.fromEntries(
    entries.map((entry) => [fieldsOf(entry).id, fieldsOf(entry)]),
  );
  expect(byId["hidden-show-season-1"].shelf).toBe("watching");
  expect(byId["hidden-show-season-1"].started).toBeUndefined();
  expect(byId["scrubs-season-1"].shelf).toBe("finished");
  expect(byId["scrubs-season-1"].finished).toBe("2026-10-23");
  expect(byId["squatters-season-1"]).toMatchObject({
    series: "Squatters",
    season: 1,
    episodes: 14,
    year: 2025,
    shelf: "finished",
    tmdb: "https://www.themoviedb.org/tv/294242/season/1",
  });
  expect(entries.map((entry) => fieldsOf(entry).id)).toEqual([
    "the-traitors-season-1",
    "scrubs-season-1",
    "squatters-season-1",
    "hidden-show-season-1",
  ]);
});

test("a season whose only dates are the bulk import stays undated", () => {
  const result = syncSeasons(tvText, [
    season({
      name: "The Traitors",
      tmdb: "215943",
      started: undefined,
      finished: undefined,
    }),
  ]);
  expect(result.changes).toEqual([]);
  expect(result.text).toBe(
    writeEntries(parseEntries(tvText)).replace(/^$/, ""),
  );
});

test("an incomplete season is never added or changed", () => {
  const result = syncSeasons(tvText, [
    season({
      name: "Scrubs",
      tmdb: "295778",
      complete: false,
      started: undefined,
      finished: undefined,
    }),
    season({
      name: "Newish",
      tmdb: "5",
      key: "newish",
      complete: false,
      started: undefined,
      finished: undefined,
    }),
  ]);
  expect(result.changes).toEqual([]);
  expect(result.added).toEqual([]);
});

test("the real yaml files round-trip byte-identical", async () => {
  for (const file of [movieFile, tvFile]) {
    const text = await readFile(file, "utf8");
    expect(writeEntries(parseEntries(text))).toBe(text);
  }
});

test("syncing the real movies from their own watched dates changes nothing", async () => {
  const text = await readFile(movieFile, "utf8");
  const views = parseEntries(text).flatMap((entry) => {
    const fields = fieldsOf(entry);
    const tmdb = /\/movie\/(\d+)/.exec(fields.tmdb)?.[1];
    return fields.watched.map((date) => ({
      server: "plex",
      tmdb,
      title: fields.title,
      year: fields.year,
      date,
    }));
  });
  const result = syncMovies(text, views);
  expect(result.changes).toEqual([]);
  expect(result.added).toEqual([]);
  expect(result.text).toBe(text);
});
