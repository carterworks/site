// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { afterAll, expect, test } from "vitest";
import {
  checkOptions,
  choose,
  commonsUrl,
  exactFirst,
  fieldsOf,
  findMovie,
  findShow,
  gameCandidates,
  movieCandidates,
  movieId,
  playedBlock,
  playedOf,
  saveCoverFrom,
  seasonId,
  seasonInfo,
  showCandidates,
  splitEntries,
  steamAppIds,
  steamCandidates,
  upsertGame,
  upsertMovie,
  upsertSeason,
  wikidataCandidates,
  wikidataPick,
} from "./add.mjs";

const json = (body) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

/** A fetch stub that answers each URL from `routes`, and fails on any other. */
const stub = (routes) => async (url) => {
  const body = routes(String(url));
  if (body === undefined) throw new Error(`unexpected request ${url}`);
  return json(body);
};

const claimOf = (value) => [{ mainsnak: { datavalue: { value } } }];

const dir = await mkdtemp(join(tmpdir(), "add-test-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

test("movieCandidates keeps feature films and asks iTunes for a large poster", () => {
  expect(
    movieCandidates({
      results: [
        {
          trackName: "Paddington 2",
          releaseDate: "2018-01-12T08:00:00Z",
          kind: "feature-movie",
          artworkUrl100: "https://img/100x100bb.jpg",
        },
        {
          trackName: "Paddington Finds a Pigeon",
          releaseDate: "2020-01-20T08:00:00Z",
          kind: "tv-episode",
        },
      ],
    }),
  ).toEqual([
    {
      title: "Paddington 2",
      year: 2018,
      cover: "https://img/600x900bb.jpg",
    },
  ]);
});

test("findMovie searches iTunes by term in the US store, ranks the exact title first and filters by year", async () => {
  const fetchImpl = stub((url) => {
    expect(url).toContain("term=Frozen&country=US");
    return {
      results: [
        {
          trackName: "Frozen II",
          releaseDate: "2019-11-22",
          kind: "feature-movie",
        },
        {
          trackName: "Frozen",
          releaseDate: "2013-11-27",
          kind: "feature-movie",
        },
      ],
    };
  });
  expect(
    (await findMovie("Frozen", { fetchImpl })).map((c) => c.title),
  ).toEqual(["Frozen", "Frozen II"]);
  expect(
    (await findMovie("Frozen", { fetchImpl, year: 2019 })).map((c) => c.title),
  ).toEqual(["Frozen II"]);
});

test("showCandidates and findShow read TVmaze shows, exact name first", async () => {
  const body = [
    {
      score: 0.9,
      show: {
        id: 1,
        name: "Blue",
        premiered: "2012-05-01",
        image: { original: "b.jpg" },
      },
    },
    {
      score: 0.8,
      show: { id: 82728, name: "Bluey", premiered: "2018-10-01", image: null },
    },
  ];
  expect(showCandidates(body)[0]).toEqual({
    id: 1,
    name: "Blue",
    year: 2012,
    image: "b.jpg",
  });
  const found = await findShow(
    "Bluey",
    stub((url) => {
      expect(url).toBe("https://api.tvmaze.com/search/shows?q=Bluey");
      return body;
    }),
  );
  expect(found.map((c) => c.name)).toEqual(["Bluey", "Blue"]);
});

test("seasonInfo takes the season's count, premiere year and image, falling back to the show's", () => {
  const show = { year: 2018, image: "show.jpg" };
  const seasons = [
    {
      number: 1,
      episodeOrder: 52,
      premiereDate: "2018-08-15",
      image: { original: "s1.jpg" },
    },
    { number: 2, episodeOrder: null, premiereDate: null, image: null },
  ];
  expect(seasonInfo(seasons, 1, show)).toEqual({
    episodes: 52,
    year: 2018,
    image: "s1.jpg",
  });
  expect(seasonInfo(seasons, 2, show)).toEqual({
    episodes: undefined,
    year: 2018,
    image: "show.jpg",
  });
  expect(seasonInfo(seasons, 3, show)).toBeUndefined();
});

test("steamAppIds keeps the apps of a store search, and steamCandidates only the games among them", () => {
  const search = {
    items: [
      { type: "app", name: "Hades", id: 1145360 },
      { type: "sub", name: "Hades bundle", id: 99 },
      { type: "app", name: "Soundtrack", id: 7 },
    ],
  };
  const appids = steamAppIds(search);
  expect(appids).toEqual(["1145360", "7"]);
  const store = new Map([
    ["1145360", { title: "Hades", game: true, cover: "h.jpg" }],
    ["7", { title: "Soundtrack", game: false }],
  ]);
  expect(steamCandidates(appids, store)).toEqual([
    {
      title: "Hades",
      cover: "h.jpg",
      platform: "Steam",
      steam: "https://store.steampowered.com/app/1145360/",
    },
  ]);
});

test("wikidataCandidates reads hits and their claims, and gameCandidates keeps video games with a Commons image", async () => {
  const hits = await wikidataCandidates(
    "Hades",
    stub((url) => {
      if (url.includes("wbsearchentities"))
        return {
          search: [
            { id: "Q1", label: "Hades", description: "2020 video game" },
            { id: "Q2", label: "Hades", description: "Greek myth" },
          ],
        };
      expect(url).toContain("ids=Q1|Q2");
      return {
        entities: {
          Q1: {
            claims: {
              P577: claimOf({ time: "+2020-09-17T00:00:00Z" }),
              P18: claimOf("Hades cover.jpg"),
            },
          },
          Q2: { claims: {} },
        },
      };
    }),
  );
  expect(gameCandidates(hits)).toEqual([
    {
      title: "Hades",
      year: 2020,
      cover:
        "https://commons.wikimedia.org/wiki/Special:FilePath/Hades_cover.jpg?width=480",
    },
  ]);
  expect(commonsUrl(undefined)).toBeUndefined();
});

test("wikidataPick takes the first hit with the external id whose year is within a year of the source's", () => {
  const hits = [
    { id: "Q1", entity: { claims: {} } },
    {
      id: "Q2",
      entity: {
        claims: {
          P4947: claimOf("346648"),
          P577: claimOf({ time: "+2017-11-10T00:00:00Z" }),
        },
      },
    },
  ];
  expect(
    wikidataPick(hits, "P4947", { year: 2018, yearProperty: "P577" })?.id,
  ).toBe("Q2");
  expect(
    wikidataPick(hits, "P4947", { year: 2015, yearProperty: "P577" }),
  ).toBeUndefined();
});

test("ids are the kebab-case title with the year, season or platform as the files write them", () => {
  expect(movieId("Ocean's Twelve", 2004)).toBe("ocean-s-twelve-2004");
  expect(movieId("Monsters, Inc.", 2001)).toBe("monsters-inc-2001");
  expect(seasonId("Avatar: Seven Havens", 1)).toBe(
    "avatar-seven-havens-season-1",
  );
  const yaml = '- id: hades\n  title: "Hades"\n  platform: "Steam"\n';
  const plan = upsertGame(
    yaml,
    { title: "Hades", platform: "Switch" },
    {
      date: "2026-12-10",
      playing: false,
      finished: false,
    },
  );
  expect(plan.id).toBe("hades-switch");
});

test("a new movie goes at the top of movies.yaml in the file's style, with its viewing and link", () => {
  const plan = upsertMovie(
    '- id: dune-2021\n  title: "Dune"\n  year: 2021\n  shelf: finished\n  watched: ["2026-01-02"]\n',
    {
      id: "paddington-2-2018",
      title: "Paddington 2",
      year: 2018,
      tmdb: "https://www.themoviedb.org/movie/346648",
    },
    { date: "2026-12-10", watching: false },
  );
  expect(plan.added).toBe(true);
  expect(plan.entry).toBe(`- id: paddington-2-2018
  title: "Paddington 2"
  year: 2018
  shelf: finished
  watched: ["2026-12-10"]
  tmdb: "https://www.themoviedb.org/movie/346648"
`);
  expect(plan.yaml.startsWith(plan.entry)).toBe(true);
});

test("a movie already on the shelf moves from watching to finished with the date, and is not duplicated", () => {
  const yaml =
    '- id: dune-2021\n  title: "Dune"\n  year: 2021\n  shelf: watching\n  watched: []\n- id: other-2000\n  title: "Other"\n  year: 2000\n  shelf: finished\n  watched: ["2000-01-01"]\n';
  const plan = upsertMovie(
    yaml,
    { id: "dune-2021", title: "Dune", year: 2021, tmdb: "https://x" },
    { date: "2026-12-10", watching: false },
  );
  expect(plan.added).toBe(false);
  expect(plan.was).toContain("shelf: watching");
  expect(plan.yaml).toBe(
    '- id: dune-2021\n  title: "Dune"\n  year: 2021\n  shelf: finished\n  watched: ["2026-12-10"]\n  tmdb: "https://x"\n- id: other-2000\n  title: "Other"\n  year: 2000\n  shelf: finished\n  watched: ["2000-01-01"]\n',
  );
});

test("a viewing within 7 days of one recorded is the same watch; 8 days later is another", () => {
  const yaml =
    '- id: coco-2017\n  title: "Coco"\n  year: 2017\n  shelf: finished\n  watched: ["2026-12-05"]\n';
  const movie = { id: "coco-2017", title: "Coco", year: 2017 };
  const within = upsertMovie(yaml, movie, {
    date: "2026-12-10",
    watching: false,
  });
  expect(within.yaml).toBe(yaml);
  expect(within.note).toContain("within 7 days");
  const exactly = upsertMovie(yaml, movie, {
    date: "2026-12-12",
    watching: false,
  });
  expect(exactly.yaml).toBe(yaml);
  const later = upsertMovie(yaml, movie, {
    date: "2026-12-13",
    watching: false,
  });
  expect(later.yaml).toBe(
    yaml.replace('["2026-12-05"]', '["2026-12-05", "2026-12-13"]'),
  );
  expect(later.note).toBeUndefined();
});

test("a movie added as watching has no viewing yet", () => {
  const plan = upsertMovie(
    "",
    { id: "dune-2021", title: "Dune", year: 2021 },
    { watching: true },
  );
  expect(plan.entry).toBe(
    '- id: dune-2021\n  title: "Dune"\n  year: 2021\n  shelf: watching\n  watched: []\n',
  );
});

test("a new season goes at the top of tv.yaml, finished on the date", () => {
  const plan = upsertSeason(
    '- id: scrubs-season-1\n  series: "Scrubs"\n  season: 1\n  shelf: finished\n',
    {
      id: "bluey-season-1",
      series: "Bluey",
      season: 1,
      episodes: 52,
      year: 2018,
      tmdb: "https://www.themoviedb.org/tv/82728/season/1",
    },
    { watching: false, date: "2026-12-10", dated: false },
  );
  expect(plan.entry).toBe(`- id: bluey-season-1
  series: "Bluey"
  season: 1
  episodes: 52
  year: 2018
  shelf: finished
  finished: "2026-12-10"
  tmdb: "https://www.themoviedb.org/tv/82728/season/1"
`);
});

test("a season being watched starts on --started, or on --date when it has no start", () => {
  const plan = upsertSeason(
    "",
    { id: "x-season-1", series: "X", season: 1 },
    {
      watching: true,
      date: "2026-12-01",
      dated: true,
    },
  );
  expect(plan.entry).toBe(
    '- id: x-season-1\n  series: "X"\n  season: 1\n  shelf: watching\n  started: "2026-12-01"\n',
  );
});

test("a season being watched moves to finished, keeping its start and filling in what it lacks", () => {
  const yaml =
    '- id: x-season-1\n  series: "X"\n  season: 1\n  shelf: watching\n  started: "2026-11-01"\n';
  const plan = upsertSeason(
    yaml,
    { id: "x-season-1", series: "X", season: 1, episodes: 10, year: 2026 },
    {
      watching: false,
      date: "2026-12-10",
      dated: false,
    },
  );
  expect(plan.added).toBe(false);
  expect(plan.yaml).toBe(
    '- id: x-season-1\n  series: "X"\n  season: 1\n  episodes: 10\n  year: 2026\n  shelf: finished\n  started: "2026-11-01"\n  finished: "2026-12-10"\n',
  );
});

test("a finished season keeps its finish date unless --date is given", () => {
  const yaml =
    '- id: x-season-1\n  series: "X"\n  season: 1\n  shelf: finished\n  finished: "2026-01-01"\n';
  const season = { id: "x-season-1", series: "X", season: 1 };
  expect(
    upsertSeason(yaml, season, {
      watching: false,
      date: "2026-12-10",
      dated: false,
    }).yaml,
  ).toBe(yaml);
  expect(
    upsertSeason(yaml, season, {
      watching: false,
      date: "2026-12-10",
      dated: true,
    }).yaml,
  ).toBe(yaml.replace("2026-01-01", "2026-12-10"));
});

test("a new game with hours writes its total, its year's hours and the steam link in games.yaml's style", () => {
  const plan = upsertGame(
    "",
    {
      title: "Hades",
      platform: "Steam",
      steam: "https://store.steampowered.com/app/1145360/",
    },
    { date: "2026-12-10", hours: 4.2, playing: false, finished: false },
  );
  expect(plan.entry).toBe(`- id: hades
  title: "Hades"
  hours: 4.2
  platform: "Steam"
  lastPlayed: "2026-12-10"
  played:
    "2026": { hours: 4.2, last: "2026-12-10" }
  steam: "https://store.steampowered.com/app/1145360/"
`);
});

test("a game with no hours is entered as finished with a played year and no hours", () => {
  const plan = upsertGame(
    "",
    {
      title: "The Legend of Zelda: The Minish Cap",
      platform: "Game Boy Advance",
    },
    { date: "2026-12-10", playing: false, finished: true },
  );
  expect(plan.entry).toBe(`- id: the-legend-of-zelda-the-minish-cap
  title: "The Legend of Zelda: The Minish Cap"
  platform: "Game Boy Advance"
  finished: true
  lastPlayed: "2026-12-10"
  played:
    "2026": { last: "2026-12-10" }
`);
});

test("playing a game already on the file adds to its year and total, found by Steam app, and keeps the rest", () => {
  const yaml = `- id: hades
  title: "Hades"
  hours: 8.3
  platform: "Steam"
  lastPlayed: "2022-10-21"
  played:
    "2022": { hours: 8.3, last: "2022-10-21" }
  steam: "https://store.steampowered.com/app/1145360/"
- id: other
  title: "Other"
  hours: 1.0
  platform: "Steam"
`;
  const plan = upsertGame(
    yaml,
    {
      title: "Hades (renamed)",
      platform: "Steam",
      steam: "https://store.steampowered.com/app/1145360/",
    },
    { date: "2026-12-10", hours: 1.5, playing: false, finished: true },
  );
  expect(plan.added).toBe(false);
  expect(plan.id).toBe("hades");
  expect(plan.yaml).toBe(`- id: hades
  title: "Hades"
  hours: 9.8
  platform: "Steam"
  finished: true
  lastPlayed: "2026-12-10"
  played:
    "2022": { hours: 8.3, last: "2022-10-21" }
    "2026": { hours: 1.5, last: "2026-12-10" }
  steam: "https://store.steampowered.com/app/1145360/"
- id: other
  title: "Other"
  hours: 1.0
  platform: "Steam"
`);
});

test("a year entered without hours is kept as written when a later session adds hours to it", () => {
  const yaml = `- id: minish
  title: "The Legend of Zelda: The Minish Cap"
  platform: "Game Boy Advance"
  finished: true
  lastPlayed: "2026-03-01"
  played:
    "2026": { last: "2026-03-01" }
`;
  const plan = upsertGame(
    yaml,
    {
      title: "The Legend of Zelda: The Minish Cap",
      platform: "Game Boy Advance",
    },
    { date: "2026-03-02", hours: 2, playing: false, finished: false },
  );
  expect(plan.yaml).toBe(`- id: minish
  title: "The Legend of Zelda: The Minish Cap"
  hours: 2.0
  platform: "Game Boy Advance"
  finished: true
  lastPlayed: "2026-03-02"
  played:
    "2026": { hours: 2.0, last: "2026-03-02" }
`);
});

test("playedOf and playedBlock read and write the played years, with or without hours", () => {
  const lines = [
    "- id: g",
    "  played:",
    '    "2023": { hours: 1.5, last: "2023-02" }',
    '    "2024": { last: "2024" }',
  ];
  const played = playedOf(lines);
  expect([...played]).toEqual([
    ["2023", { hours: 1.5, last: "2023-02" }],
    ["2024", { hours: undefined, last: "2024" }],
  ]);
  expect(playedBlock(played)).toEqual([
    "  played:",
    '    "2023": { hours: 1.5, last: "2023-02" }',
    '    "2024": { last: "2024" }',
  ]);
  expect(fieldsOf(lines).played).toBeUndefined();
});

test("splitEntries keeps each entry's lines, and refuses text before the first entry", () => {
  const entries = splitEntries(
    '- id: a\n  title: "A"\n- id: b\n  title: "B"\n',
  );
  expect(entries.map((e) => [e.id, e.lines.length])).toEqual([
    ["a", 2],
    ["b", 2],
  ]);
  expect(() => splitEntries("title: nope\n")).toThrow(/must start with/);
});

test("choose returns the picked candidate and says why it cannot", () => {
  expect(choose(["a", "b"], 2, "none")).toBe("b");
  expect(() => choose(["a"], 2, "none")).toThrow(
    "--pick must be between 1 and 1",
  );
  expect(() => choose([], 1, "iTunes has no movie")).toThrow(
    "iTunes has no movie",
  );
  expect(exactFirst(["Hades II", "Hades"], "hades", (x) => x)).toEqual([
    "Hades",
    "Hades II",
  ]);
});

test("checkOptions refuses an option that does not apply to the kind", () => {
  expect(() => checkOptions("movie", { season: "1", watching: false })).toThrow(
    "--season does not apply to movie",
  );
  expect(() => checkOptions("game", { watching: true })).toThrow(
    "--watching does not apply to game",
  );
  expect(() =>
    checkOptions("tv", { season: "1", started: "2026-01-01" }),
  ).not.toThrow();
});

test("saveCoverFrom saves a URL or a local file as a 480px-wide AVIF", async () => {
  const picture = await sharp({
    create: { width: 1200, height: 1800, channels: 3, background: "#336699" },
  })
    .png()
    .toBuffer();
  const fromUrl = join(dir, "from-url.avif");
  await saveCoverFrom(
    "https://example.test/poster.png",
    pathToFileURL(fromUrl),
    async (url) => {
      expect(url).toBe("https://example.test/poster.png");
      return new Response(picture, { status: 200 });
    },
  );
  expect((await sharp(fromUrl).metadata()).width).toBe(480);
  expect((await sharp(fromUrl).metadata()).format).toBe("heif");

  const source = join(dir, "poster.png");
  await writeFile(source, picture);
  const fromFile = join(dir, "from-file.avif");
  await saveCoverFrom(source, pathToFileURL(fromFile));
  expect((await sharp(fromFile).metadata()).width).toBe(480);
});

test("saveCoverFrom fails on a cover that will not download", async () => {
  await expect(
    saveCoverFrom(
      "https://example.test/missing.png",
      pathToFileURL(join(dir, "x.avif")),
      async () => new Response("", { status: 404 }),
    ),
  ).rejects.toThrow("404 fetching");
});
