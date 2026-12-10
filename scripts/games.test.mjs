// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import {
  backfillGames,
  dayStart,
  fieldsOf,
  heroicCatalog,
  heroicPlaytime,
  mergeLogs,
  minutesByYear,
  parseGameLog,
  parseGames,
  applyYearInReview,
  mergeReviews,
  newReviewGames,
  parseVdf,
  placeTenths,
  playedOf,
  profileGames,
  profileUrl,
  reviewSummary,
  sortGames,
  steamPlaytime,
  syncGames,
  writeGames,
  yearInReview,
  yearLast,
  yearSeconds,
} from "./games.mjs";

const at = (y, m, d) => Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000);

const game = (id) =>
  [
    `- id: ${id}`,
    `  title: "${id}"`,
    `  hours: 10.0`,
    `  platform: "Steam"`,
    `  lastPlayed: "2026-01-01"`,
    `  steam: "https://store.steampowered.com/app/620/"`,
  ].join("\n") + "\n";

const steam = (appid, minutes, lastPlayed = "2026-12-01") => ({
  platform: "Steam",
  ref: appid,
  title: `Game ${appid}`,
  game: true,
  minutes,
  lastPlayed,
});

const sync = (yaml, sources, options) =>
  writeGames(syncGames(parseGames(yaml), sources, options).entries);

test("parseVdf reads nested blocks and escaped quotes", () => {
  expect(
    parseVdf(`"root"
{
\t"name"\t\t"say \\"hi\\""
\t"inner"
\t{
\t\t"Playtime"\t\t"1739"
\t}
}`),
  ).toEqual({
    root: { name: 'say "hi"', inner: { Playtime: "1739" } },
  });
});

test("steamPlaytime reads minutes and the local day of LastPlayed, skipping apps never played", () => {
  const vdf = `"UserLocalConfigStore"
{
  "Software" { "Valve" { "Steam" {
    "apps" {
      "1478500" { "LastPlayed" "${at(2026, 12, 10)}" "Playtime" "1739" }
      "620" { "Playtime" "0" }
      "0" { "Playtime" "5" "LastPlayed" "0" }
    }
  } } }
}`;
  expect(steamPlaytime(vdf)).toEqual([
    { appid: "0", minutes: 5, lastPlayed: undefined },
    { appid: "1478500", minutes: 1739, lastPlayed: "2026-12-10" },
  ]);
});

test("heroicPlaytime reads minutes and the local day of lastPlayed", () => {
  expect(
    heroicPlaytime({
      2049187585: {
        firstPlayed: "2026-06-19T15:17:07.905Z",
        lastPlayed: new Date(2026, 8, 14, 12).toISOString(),
        totalPlayed: 927,
      },
      unplayed: { totalPlayed: 0 },
    }),
  ).toEqual([
    { appName: "2049187585", minutes: 927, lastPlayed: "2026-09-14" },
  ]);
});

test("heroicCatalog maps app names to GOG and Epic titles", () => {
  const catalog = heroicCatalog(
    { games: [{ app_name: 2049187585, title: "Control Ultimate Edition" }] },
    { library: [{ app_name: "abc", title: "Absolute Drift" }] },
  );
  expect(catalog.get("2049187585")).toMatchObject({
    title: "Control Ultimate Edition",
    platform: "GOG",
  });
  expect(catalog.get("abc")).toMatchObject({
    title: "Absolute Drift",
    platform: "Epic",
  });
});

test("a session 29 minutes past the recorded hours leaves the game alone", () => {
  const yaml = game("a");
  expect(sync(yaml, [steam("620", 10 * 60 + 29)])).toBe(yaml);
});

test("a session 30 minutes past the recorded hours redates the game and sets its hours", () => {
  const plan = syncGames(parseGames(game("a")), [
    steam("620", 10 * 60 + 30, "2026-12-09"),
  ]);
  expect(plan.redated).toEqual([
    {
      id: "a",
      title: "a",
      from: "2026-01-01",
      to: "2026-12-09",
      hours: [10, 10.5],
    },
  ]);
  expect(writeGames(plan.entries)).toBe(
    `- id: a\n  title: "a"\n  hours: 10.5\n  platform: "Steam"\n  lastPlayed: "2026-12-09"\n  earlier: 10.0\n  played:\n    "2026": { hours: 0.5, last: "2026-12-09" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
});

test("a game with no date gets one and its hours when it moves", () => {
  const yaml = `- id: a\n  title: "a"\n  hours: 1.0\n  platform: "Steam"\n  steam: "https://store.steampowered.com/app/620/"\n`;
  expect(sync(yaml, [steam("620", 120, "2026-12-09")])).toBe(
    `- id: a\n  title: "a"\n  hours: 2.0\n  platform: "Steam"\n  lastPlayed: "2026-12-09"\n  earlier: 1.0\n  played:\n    "2026": { hours: 1.0, last: "2026-12-09" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
});

test("a game under 60 minutes is not added, and one at 60 is", () => {
  const short = syncGames([], [steam("1", 59)]);
  expect(short.added).toEqual([]);
  const plan = syncGames([], [{ ...steam("1", 60), title: "Short Session" }]);
  expect(plan.added.map(({ id }) => id)).toEqual(["short-session"]);
  expect(writeGames(plan.entries)).toBe(
    `- id: short-session\n  title: "Short Session"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2026-12-01"\n  played:\n    "2026": { hours: 1.0, last: "2026-12-01" }\n  steam: "https://store.steampowered.com/app/1/"\n`,
  );
});

test("a new game that is not a game, is denied or has no title is skipped", () => {
  const plan = syncGames(
    [],
    [
      { ...steam("1", 500), game: false, title: "Steamworks Tools" },
      { ...steam("2", 500), title: "Proton 9.0" },
      { ...steam("3", 500), title: "3DMark Demo" },
      { ...steam("4", 500), title: undefined },
    ],
  );
  expect(plan.added).toEqual([]);
  expect(plan.skipped.map(({ reason }) => reason)).toEqual([
    "not a game",
    "not a game",
    "not a game",
    "not on the Steam store",
  ]);
});

test("a hidden entry is never changed, and its game is never re-added", () => {
  const yaml = `- id: hidden-one\n  title: "Hidden One"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2020-01-01"\n  hidden: true\n  steam: "https://store.steampowered.com/app/620/"\n- id: hidden-title\n  title: "Hidden Title"\n  hours: 1.0\n  platform: "GOG"\n  hidden: true\n`;
  const plan = syncGames(parseGames(yaml), [
    steam("620", 900, "2026-12-09"),
    {
      platform: "GOG",
      ref: "777",
      title: "Hidden Title",
      game: true,
      minutes: 900,
      lastPlayed: "2026-12-09",
    },
  ]);
  expect(plan.redated).toEqual([]);
  expect(plan.added).toEqual([]);
  expect(writeGames(plan.entries)).toBe(yaml);
});

test("entries no source knows about are left exactly as they are", () => {
  const yaml = `- id: hand-added\n  title: "Hand Added"\n  hours: 2.5\n  platform: "Steam"\n  lastPlayed: "2025-05-06"\n- id: xbox-game\n  title: "Xbox Game"\n  hours: 3.0\n  platform: "Xbox"\n  lastPlayed: "2025-05-05"\n`;
  const plan = syncGames(parseGames(yaml), [steam("620", 59, "2026-12-09")]);
  expect(plan.redated).toEqual([]);
  expect(plan.added).toEqual([]);
  expect(writeGames(plan.entries)).toBe(yaml);
});

test("Control is matched by title to a GOG entry with no heroic field, and gets one", () => {
  const yaml = `- id: control-ultimate-edition\n  title: "Control Ultimate Edition"\n  hours: 15.5\n  platform: "GOG"\n`;
  const control = {
    platform: "GOG",
    ref: "2049187585",
    title: "Control Ultimate Edition",
    game: true,
    minutes: 927,
    lastPlayed: "2026-09-14",
  };
  const plan = syncGames(parseGames(yaml), [control]);
  expect(plan.linked).toEqual([
    { id: "control-ultimate-edition", ref: "2049187585" },
  ]);
  expect(plan.redated).toEqual([]);
  expect(writeGames(plan.entries)).toBe(
    `- id: control-ultimate-edition\n  title: "Control Ultimate Edition"\n  hours: 15.5\n  platform: "GOG"\n  heroic: "2049187585"\n`,
  );
  const again = syncGames(parseGames(writeGames(plan.entries)), [control]);
  expect(again.linked).toEqual([]);
  expect(writeGames(again.entries)).toBe(writeGames(plan.entries));
});

test("a Heroic game added as new is named by its launcher, with no steam link", () => {
  const plan = syncGames(
    [],
    [
      {
        platform: "Epic",
        ref: "qfUoLxCm7qfa39XbgBWYJs",
        title: "Some Sideload",
        game: true,
        minutes: 917,
        lastPlayed: "2026-09-19",
      },
    ],
  );
  expect(writeGames(plan.entries)).toBe(
    `- id: some-sideload\n  title: "Some Sideload"\n  hours: 15.3\n  platform: "Epic"\n  lastPlayed: "2026-09-19"\n  played:\n    "2026": { hours: 15.3, last: "2026-09-19" }\n  heroic: "qfUoLxCm7qfa39XbgBWYJs"\n`,
  );
});

test("a new game takes a platform-suffixed id when its title is already taken", () => {
  const yaml = `- id: doom\n  title: "Doom"\n  hours: 1.0\n  platform: "Steam"\n  steam: "https://store.steampowered.com/app/1/"\n`;
  const plan = syncGames(parseGames(yaml), [
    {
      platform: "GOG",
      ref: "9",
      title: "Doom",
      game: true,
      minutes: 90,
      lastPlayed: "2026-01-02",
    },
  ]);
  expect(plan.added.map(({ id }) => id)).toEqual(["doom-gog"]);
});

test("entries are newest first, undated last, and ties keep their order", () => {
  const yaml = `- id: undated\n  title: "u"\n  hours: 1.0\n  platform: "Steam"\n- id: older\n  title: "o"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2020-01-01"\n- id: tie-first\n  title: "t"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2024-01-01"\n- id: tie-second\n  title: "t"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2024-01-01"\n- id: newest\n  title: "n"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2026-01-01"\n`;
  expect(
    sortGames(parseGames(yaml)).map((entry) => fieldsOf(entry).id),
  ).toEqual(["newest", "tie-first", "tie-second", "older", "undated"]);
});

test("hidden is written after the fields it follows, and preserved fields keep their place", () => {
  const yaml = `- id: a\n  title: "a"\n  hours: 1.0\n  platform: "Steam"\n  playing: true\n  steam: "https://store.steampowered.com/app/620/"\n  notes: "kept"\n`;
  const plan = syncGames(parseGames(yaml), [steam("620", 200, "2026-12-09")]);
  expect(writeGames(plan.entries)).toBe(
    `- id: a\n  title: "a"\n  hours: 3.3\n  platform: "Steam"\n  playing: true\n  lastPlayed: "2026-12-09"\n  earlier: 1.0\n  played:\n    "2026": { hours: 2.3, last: "2026-12-09" }\n  steam: "https://store.steampowered.com/app/620/"\n  notes: "kept"\n`,
  );
});

test("a round trip of the real content/games.yaml is byte-identical and already sorted", async () => {
  const text = await readFile(
    new URL("../content/games.yaml", import.meta.url),
    "utf8",
  );
  const entries = parseGames(text);
  expect(entries.length).toBeGreaterThan(0);
  expect(writeGames(entries)).toBe(text);
  expect(writeGames(sortGames(entries))).toBe(text);
  const sync = syncGames(entries, []);
  expect(writeGames(sync.entries)).toBe(text);
});

const stamp = (y, mo, d, h = 0, mi = 0, sec = 0) =>
  [y, mo, d].map((n) => String(n).padStart(2, "0")).join("-") +
  ` ${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
const logged = (at, body) => `[${at}] ${body}`;
const clock = (date) =>
  `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
const spans = (sessions) =>
  sessions.map((session) => [
    session.key,
    clock(session.start),
    clock(session.end),
    session.flags,
  ]);
const play = (log) => mergeLogs([parseGameLog(log)]);

test("parseGameLog runs a session from its first tracked process to its last ending", () => {
  const log = [
    logged(
      stamp(2026, 3, 1, 10),
      "AppID 620 adding PID 1 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 1, 10, 30),
      "AppID 620 adding PID 2 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 1, 11),
      "AppID 620 no longer tracking PID 1, exit code 0",
    ),
    logged(
      stamp(2026, 3, 1, 11, 30),
      "Game 620 going away; no longer tracking PID 2",
    ),
  ].join("\n");
  expect(spans(parseGameLog(log).sessions)).toEqual([
    ["620", "2026-3-1 10:00", "2026-3-1 11:30", ["ended"]],
  ]);
});

test("parseGameLog keys a non-Steam shortcut to the Heroic game its launch line names", () => {
  const shortcut = "10310224647991328768";
  const log = [
    logged(
      stamp(2026, 3, 2, 9),
      `AppID ${shortcut} adding PID 9 as a tracked process "heroic://launch?appName=2049187585&runner=gog"`,
    ),
    logged(
      stamp(2026, 3, 2, 9, 20),
      `AppID ${shortcut} no longer tracking PID 9, exit code 0`,
    ),
    logged(
      stamp(2026, 3, 2, 9, 30),
      "AppID 620 adding PID 4 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 2, 9, 40),
      "AppID 620 no longer tracking PID 4, exit code 0",
    ),
  ].join("\n");
  expect(spans(parseGameLog(log).sessions)).toEqual([
    ["heroic/2049187585", "2026-3-2 9:00", "2026-3-2 9:20", ["ended"]],
    ["620", "2026-3-2 9:30", "2026-3-2 9:40", ["ended"]],
  ]);
});

test("parseGameLog caps a session at 12 hours", () => {
  const log = [
    logged(stamp(2026, 3, 3, 8), "AppID 620 adding PID 5 as a tracked process"),
    logged(
      stamp(2026, 3, 3, 23),
      "AppID 620 no longer tracking PID 5, exit code 0",
    ),
  ].join("\n");
  expect(spans(parseGameLog(log).sessions)).toEqual([
    ["620", "2026-3-3 8:00", "2026-3-3 20:00", ["capped-12h", "ended"]],
  ]);
});

test("parseGameLog ends an open session at the last event of the log, and a Steam restart at its last event", () => {
  const open = [
    logged(
      stamp(2026, 3, 4, 10),
      "AppID 730 adding PID 7 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 4, 10, 30),
      "AppID 620 adding PID 8 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 4, 10, 45),
      "AppID 620 no longer tracking PID 8, exit code 0",
    ),
  ].join("\n");
  expect(spans(parseGameLog(open).sessions)).toEqual([
    ["620", "2026-3-4 10:30", "2026-3-4 10:45", ["ended"]],
    ["730", "2026-3-4 10:00", "2026-3-4 10:45", ["open-at-log-end"]],
  ]);
  const restart = [
    logged(
      stamp(2026, 3, 5, 10),
      "AppID 440 adding PID 3 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 5, 10, 15),
      "AppID 440 adding PID 4 as a tracked process",
    ),
    logged(stamp(2026, 3, 5, 10, 20), "Client version: 1234"),
  ].join("\n");
  expect(spans(parseGameLog(restart).sessions)).toEqual([
    ["440", "2026-3-5 10:00", "2026-3-5 10:15", ["open-at-client-restart"]],
  ]);
});

test("mergeLogs covers from the latest first day of the logs, and drops a session seen twice", () => {
  const log = [
    logged(
      stamp(2026, 3, 1, 10),
      "AppID 620 adding PID 1 as a tracked process",
    ),
    logged(
      stamp(2026, 3, 1, 11),
      "AppID 620 no longer tracking PID 1, exit code 0",
    ),
  ].join("\n");
  const deck = [
    logged(
      stamp(2026, 6, 1, 10),
      "AppID 620 adding PID 1 as a tracked process",
    ),
    logged(
      stamp(2026, 6, 1, 11),
      "AppID 620 no longer tracking PID 1, exit code 0",
    ),
  ].join("\n");
  const merged = mergeLogs([
    parseGameLog(log),
    parseGameLog(log),
    parseGameLog(deck),
  ]);
  expect(merged.from).toBe("2026-06-01");
  expect(merged.sessions.get("620")?.length).toBe(2);
  expect(mergeLogs([parseGameLog(log), parseGameLog("")]).from).toBe(
    "2026-03-01",
  );
});

test("minutesByYear splits a session at New Year and reads only what starts on or after `since`", () => {
  const sessions = parseGameLog(
    [
      logged(
        stamp(2025, 12, 31, 23),
        "AppID 620 adding PID 1 as a tracked process",
      ),
      logged(
        stamp(2026, 1, 1, 1),
        "AppID 620 no longer tracking PID 1, exit code 0",
      ),
      logged(
        stamp(2026, 2, 2, 12),
        "AppID 620 adding PID 2 as a tracked process",
      ),
      logged(
        stamp(2026, 2, 2, 12, 30),
        "AppID 620 no longer tracking PID 2, exit code 0",
      ),
    ].join("\n"),
  ).sessions;
  expect(minutesByYear(sessions)).toEqual(
    new Map([
      ["2025", { minutes: 60, last: "2025-12-31" }],
      ["2026", { minutes: 90, last: "2026-02-02" }],
    ]),
  );
  expect(minutesByYear(sessions, "2026-02-01")).toEqual(
    new Map([["2026", { minutes: 30, last: "2026-02-02" }]]),
  );
});

test("dayStart pads a yaml date to its first day", () => {
  expect(dayStart("2026")).toBe("2026-01-01");
  expect(dayStart("2026-03")).toBe("2026-03-01");
  expect(dayStart("2026-03-05")).toBe("2026-03-05");
});

test("placeTenths puts all of the play in the year of its day without logs", () => {
  expect(placeTenths({ tenths: 25, day: "2026-05-01" })).toEqual({
    years: new Map([["2026", { tenths: 25, last: "2026-05-01" }]]),
    earlier: 0,
  });
});

test("placeTenths follows logs, and what they do not show is earlier", () => {
  const logs = new Map([["2026", { minutes: 60, last: "2026-03-01" }]]);
  expect(placeTenths({ tenths: 100, day: "2026-03-09", logged: logs })).toEqual(
    {
      years: new Map([["2026", { tenths: 10, last: "2026-03-09" }]]),
      earlier: 90,
    },
  );
});

test("placeTenths scales logs that show more than the total down to it", () => {
  const logs = new Map([
    ["2025", { minutes: 300, last: "2025-12-31" }],
    ["2026", { minutes: 300, last: "2026-02-02" }],
  ]);
  expect(placeTenths({ tenths: 50, day: "2026-02-02", logged: logs })).toEqual({
    years: new Map([
      ["2025", { tenths: 25, last: "2025-12-31" }],
      ["2026", { tenths: 25, last: "2026-02-02" }],
    ]),
    earlier: 0,
  });
});

test("the play since a sync follows the logs when they cover it, and the launcher's year when they do not", () => {
  const logs = play(
    [
      logged(
        stamp(2026, 3, 10, 12),
        "AppID 620 adding PID 1 as a tracked process",
      ),
      logged(
        stamp(2026, 3, 10, 13),
        "AppID 620 no longer tracking PID 1, exit code 0",
      ),
      logged(
        stamp(2026, 3, 20, 12),
        "AppID 620 adding PID 2 as a tracked process",
      ),
      logged(
        stamp(2026, 3, 20, 12, 30),
        "AppID 620 no longer tracking PID 2, exit code 0",
      ),
    ].join("\n"),
  );
  const yaml = `- id: a\n  title: "a"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2026-02-01"\n  played:\n    "2026": { hours: 1.0, last: "2026-02-01" }\n  steam: "https://store.steampowered.com/app/620/"\n`;
  const source = steam("620", 150, "2026-03-20");
  expect(
    writeGames(syncGames(parseGames(yaml), [source], { logs }).entries),
  ).toBe(
    `- id: a\n  title: "a"\n  hours: 2.5\n  platform: "Steam"\n  lastPlayed: "2026-03-20"\n  played:\n    "2026": { hours: 2.5, last: "2026-03-20" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
  const beforeLogs = play(
    logged(
      stamp(2026, 3, 10, 12),
      "AppID 620 adding PID 1 as a tracked process",
    ) +
      "\n" +
      logged(
        stamp(2026, 3, 10, 13),
        "AppID 620 no longer tracking PID 1, exit code 0",
      ),
  );
  const undated = `- id: a\n  title: "a"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2025-06-01"\n  played:\n    "2025": { hours: 1.0, last: "2025-06-01" }\n  steam: "https://store.steampowered.com/app/620/"\n`;
  expect(
    writeGames(
      syncGames(parseGames(undated), [source], { logs: beforeLogs }).entries,
    ),
  ).toBe(
    `- id: a\n  title: "a"\n  hours: 2.5\n  platform: "Steam"\n  lastPlayed: "2026-03-20"\n  played:\n    "2025": { hours: 1.0, last: "2025-06-01" }\n    "2026": { hours: 1.5, last: "2026-03-20" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
});

test("a game new to the yaml takes its hours from the logs, with the rest earlier", () => {
  const logs = play(
    [
      logged(
        stamp(2026, 3, 10, 12),
        "AppID 620 adding PID 1 as a tracked process",
      ),
      logged(
        stamp(2026, 3, 10, 13),
        "AppID 620 no longer tracking PID 1, exit code 0",
      ),
    ].join("\n"),
  );
  const plan = syncGames(
    [],
    [{ ...steam("620", 300, "2026-03-10"), title: "Half Known" }],
    { logs },
  );
  expect(writeGames(plan.entries)).toBe(
    `- id: half-known\n  title: "Half Known"\n  hours: 5.0\n  platform: "Steam"\n  lastPlayed: "2026-03-10"\n  earlier: 4.0\n  played:\n    "2026": { hours: 1.0, last: "2026-03-10" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
});

test("the one-off backfill places pre-log games in their last played year, and the rest from the logs", () => {
  const logs = play(
    [
      logged(
        stamp(2026, 3, 10, 12),
        "AppID 620 adding PID 1 as a tracked process",
      ),
      logged(
        stamp(2026, 3, 10, 13),
        "AppID 620 no longer tracking PID 1, exit code 0",
      ),
      logged(
        stamp(2026, 3, 12, 12),
        "AppID 620 adding PID 2 as a tracked process",
      ),
      logged(
        stamp(2026, 3, 12, 14),
        "AppID 620 no longer tracking PID 2, exit code 0",
      ),
      logged(
        stamp(2026, 3, 20, 12),
        "AppID 620 adding PID 3 as a tracked process",
      ),
      logged(
        stamp(2026, 3, 20, 12, 10),
        "AppID 620 no longer tracking PID 3, exit code 0",
      ),
    ].join("\n"),
  );
  const yaml = [
    `- id: old\n  title: "Old"\n  hours: 5.0\n  platform: "Steam"\n  lastPlayed: "2025-03-01"\n  steam: "https://store.steampowered.com/app/9/"\n`,
    `- id: recent\n  title: "Recent"\n  hours: 3.0\n  platform: "Steam"\n  lastPlayed: "2026-03-20"\n  steam: "https://store.steampowered.com/app/620/"\n`,
    `- id: never-logged\n  title: "Never"\n  hours: 4.0\n  platform: "Steam"\n  lastPlayed: "2026-05-01"\n  steam: "https://store.steampowered.com/app/10/"\n`,
    `- id: undated\n  title: "Undated"\n  hours: 2.0\n  platform: "Steam"\n  steam: "https://store.steampowered.com/app/11/"\n`,
  ].join("");
  const { entries, redated } = backfillGames(parseGames(yaml), logs);
  expect(redated).toEqual([
    { id: "recent", from: "2026-03-20", to: "2026-03-12" },
  ]);
  expect(writeGames(entries)).toBe(
    `- id: old\n  title: "Old"\n  hours: 5.0\n  platform: "Steam"\n  lastPlayed: "2025-03-01"\n  played:\n    "2025": { hours: 5.0, last: "2025-03-01" }\n  steam: "https://store.steampowered.com/app/9/"\n` +
      `- id: recent\n  title: "Recent"\n  hours: 3.0\n  platform: "Steam"\n  lastPlayed: "2026-03-12"\n  played:\n    "2026": { hours: 3.0, last: "2026-03-12" }\n  steam: "https://store.steampowered.com/app/620/"\n` +
      `- id: never-logged\n  title: "Never"\n  hours: 4.0\n  platform: "Steam"\n  lastPlayed: "2026-05-01"\n  played:\n    "2026": { hours: 4.0, last: "2026-05-01" }\n  steam: "https://store.steampowered.com/app/10/"\n` +
      `- id: undated\n  title: "Undated"\n  hours: 2.0\n  platform: "Steam"\n  steam: "https://store.steampowered.com/app/11/"\n`,
  );
});

test("playedOf reads back the years and earlier time that writeGames wrote", () => {
  const [entry] = parseGames(
    `- id: a\n  title: "a"\n  hours: 9.0\n  platform: "Steam"\n  lastPlayed: "2026-05-01"\n  earlier: 3.5\n  played:\n    "2025": { hours: 2.0, last: "2025-01-02" }\n    "2026": { hours: 3.5, last: "2026-05-01" }\n`,
  );
  expect(playedOf(entry)).toEqual({
    years: new Map([
      ["2025", { tenths: 20, last: "2025-01-02" }],
      ["2026", { tenths: 35, last: "2026-05-01" }],
    ]),
    earlier: 35,
  });
  expect(fieldsOf(entry).earlier).toBe(3.5);
});

const reviewData = {
  years: {
    2022: {
      totalSeconds: 36000,
      games: [
        {
          appid: 620,
          name: "Portal 2",
          seconds: 7200,
          percent: 20,
          months: [
            { month: "2022-03", seconds: 3600 },
            { month: "2022-05", seconds: 3600 },
          ],
        },
        {
          appid: 1118310,
          name: "RetroArch",
          seconds: 3600,
          percent: 10,
          months: null,
        },
      ],
    },
    2023: {
      totalSeconds: 36000,
      games: [
        {
          appid: 620,
          name: "Portal 2",
          seconds: null,
          percent: 5,
          months: null,
        },
      ],
    },
  },
};

const portalYaml = (lastPlayed, hours, played = "") =>
  [
    "- id: portal-2",
    '  title: "Portal 2"',
    `  hours: ${hours.toFixed(1)}`,
    '  platform: "Steam"',
    `  lastPlayed: "${lastPlayed}"`,
    ...(played ? ["  played:", played] : []),
    '  steam: "https://store.steampowered.com/app/620/"',
    "",
  ].join("\n");

test("yearSeconds takes the seconds, else the months, else the percent of the total", () => {
  expect(yearSeconds({ seconds: 7200, percent: 1, months: null }, 36000)).toBe(
    7200,
  );
  expect(
    yearSeconds(
      {
        seconds: null,
        percent: 1,
        months: [
          { month: "2024-01", seconds: 600 },
          { month: "2024-02", seconds: 900 },
        ],
      },
      36000,
    ),
  ).toBe(1500);
  expect(yearSeconds({ seconds: null, percent: 5, months: null }, 36000)).toBe(
    1800,
  );
});

test("yearLast is the last month with seconds, or the year when there are none", () => {
  expect(
    yearLast(
      {
        months: [
          { month: "2024-01", seconds: 600 },
          { month: "2024-09", seconds: 0 },
          { month: "2024-03", seconds: 5 },
        ],
      },
      "2024",
    ),
  ).toBe("2024-03");
  expect(yearLast({ months: null }, "2023")).toBe("2023");
});

test("yearInReview gives each game its tenths and last day per year", () => {
  const reviews = yearInReview(reviewData);
  expect(reviews.get("2022").get("620")).toEqual({
    name: "Portal 2",
    tenths: 20,
    last: "2022-05",
  });
  expect(reviews.get("2023").get("620")).toEqual({
    name: "Portal 2",
    tenths: 5,
    last: "2023",
  });
});

test("Year in Review replaces the played years it covers, including guessed ones, and the rest is earlier", () => {
  const entries = parseGames(
    portalYaml(
      "2024-06-01",
      10,
      '    "2021": { hours: 1.0, last: "2021-01-01" }\n    "2022": { hours: 3.0, last: "2022-01-01" }',
    ),
  );
  const { entries: out, updated } = applyYearInReview(
    entries,
    yearInReview(reviewData),
  );
  expect(updated).toEqual(["portal-2"]);
  expect(playedOf(out[0]).years).toEqual(
    new Map([
      ["2021", { tenths: 10, last: "2021-01-01" }],
      ["2022", { tenths: 20, last: "2022-05" }],
      ["2023", { tenths: 5, last: "2023" }],
    ]),
  );
  expect(fieldsOf(out[0]).earlier).toBe(6.5);
  expect(writeGames(out)).toContain(
    '    "2022": { hours: 2.0, last: "2022-05" }\n',
  );
});

test("a game the review does not list in a review year loses its guessed played hours there", () => {
  const entries = parseGames(
    portalYaml(
      "2024-06-01",
      10,
      '    "2022": { hours: 4.0, last: "2022-01-01" }',
    ),
  );
  const reviews = yearInReview({
    years: {
      2022: {
        totalSeconds: 36000,
        games: [
          {
            appid: 1118310,
            name: "RetroArch",
            seconds: 3600,
            percent: 10,
            months: null,
          },
        ],
      },
    },
  });
  const { entries: out } = applyYearInReview(entries, reviews);
  expect(playedOf(out[0]).years.has("2022")).toBe(false);
  expect(fieldsOf(out[0]).earlier).toBe(10);
});

test("the hours left over go to the year of the last played date when it is before the review", () => {
  const entries = parseGames(portalYaml("2019-07-04", 2.5));
  const reviews = yearInReview({ years: { 2022: reviewData.years[2022] } });
  const { entries: out } = applyYearInReview(entries, reviews);
  expect(playedOf(out[0]).years.get("2019")).toEqual({
    tenths: 5,
    last: "2019-07-04",
  });
  expect(fieldsOf(out[0]).earlier).toBeUndefined();
});

test("the hours left over are earlier when that year already has play", () => {
  const entries = parseGames(
    portalYaml(
      "2019-07-04",
      2.5,
      '    "2019": { hours: 0.2, last: "2019-01-01" }',
    ),
  );
  const reviews = yearInReview({ years: { 2022: reviewData.years[2022] } });
  const { entries: out } = applyYearInReview(entries, reviews);
  expect(playedOf(out[0]).years.get("2019")).toEqual({
    tenths: 2,
    last: "2019-01-01",
  });
  expect(fieldsOf(out[0]).earlier).toBe(0.3);
});

test("a negative remainder is clamped to no earlier time and reported", () => {
  const entries = parseGames(portalYaml("2024-06-01", 1));
  const { negative, entries: out } = applyYearInReview(
    entries,
    yearInReview(reviewData),
  );
  expect(negative).toEqual([
    { id: "portal-2", title: "Portal 2", hours: -1.5 },
  ]);
  expect(fieldsOf(out[0]).earlier).toBeUndefined();
});

test("a game in the review that the yaml lacks is added with its store title and cover", () => {
  const entries = parseGames(portalYaml("2024-06-01", 1));
  const reviews = yearInReview({
    years: {
      2022: {
        totalSeconds: 36000,
        games: [
          {
            appid: 1091500,
            name: "Cyberpunk 2077",
            seconds: 36000,
            percent: 100,
            months: null,
          },
        ],
      },
    },
  });
  const { entries: out, added } = applyYearInReview(entries, reviews, {
    details: new Map([
      [
        "1091500",
        {
          title: "Cyberpunk 2077",
          game: true,
          cover: "https://example.test/c.jpg",
        },
      ],
    ]),
    lifetime: new Map([
      ["1091500", { minutes: 1200, lastPlayed: "2022-11-20" }],
    ]),
  });
  expect(added.map(({ id, cover }) => [id, cover])).toEqual([
    ["cyberpunk-2077", "https://example.test/c.jpg"],
  ]);
  const cyberpunk = out.find(
    (entry) => fieldsOf(entry).id === "cyberpunk-2077",
  );
  expect(fieldsOf(cyberpunk)).toMatchObject({
    title: "Cyberpunk 2077",
    hours: 20,
    lastPlayed: "2022-11-20",
    platform: "Steam",
  });
  expect(playedOf(cyberpunk).years).toEqual(
    new Map([["2022", { tenths: 100, last: "2022-11-20" }]]),
  );
  expect(fieldsOf(cyberpunk).earlier).toBe(10);
  expect(fieldsOf(cyberpunk).steam).toBe(
    "https://store.steampowered.com/app/1091500/",
  );
});

test("a review game that is not a game, is denied, or has no store title is skipped", () => {
  const reviews = yearInReview({
    years: {
      2022: {
        totalSeconds: 36000,
        games: [
          {
            appid: 1118310,
            name: "RetroArch",
            seconds: 36000,
            percent: 100,
            months: null,
          },
          {
            appid: 9,
            name: "Tool",
            seconds: 36000,
            percent: 100,
            months: null,
          },
          {
            appid: 10,
            name: "Gone",
            seconds: 36000,
            percent: 100,
            months: null,
          },
        ],
      },
    },
  });
  const { added, skipped } = applyYearInReview([], reviews, {
    details: new Map([
      ["1118310", { title: "RetroArch", game: true }],
      ["9", { title: "Tool", game: false }],
    ]),
  });
  expect(added).toEqual([]);
  expect(skipped).toEqual([
    { title: "RetroArch", reason: "not a game" },
    { title: "Tool", reason: "not a game" },
    { title: "10", reason: "not on the Steam store" },
  ]);
});

test("a hidden entry is never changed, and its game is never re-added", () => {
  const text = portalYaml("2024-06-01", 1).replace(
    "  steam:",
    "  hidden: true\n  steam:",
  );
  const entries = parseGames(text);
  const reviews = yearInReview(reviewData);
  const {
    entries: out,
    added,
    updated,
  } = applyYearInReview(entries, reviews, {
    details: new Map([["1118310", { title: "RetroArch", game: true }]]),
  });
  expect(writeGames(out)).toBe(text);
  expect(updated).toEqual([]);
  expect(added).toEqual([]);
  expect(newReviewGames(reviews, new Set(["620"]))).toEqual(["1118310"]);
});

test("mergeReviews lets a later export replace a year of an earlier one", () => {
  const merged = mergeReviews([
    yearInReview(reviewData),
    yearInReview({ years: { 2023: { totalSeconds: 36000, games: [] } } }),
  ]);
  expect([...merged.keys()]).toEqual(["2022", "2023"]);
  expect(merged.get("2023").size).toBe(0);
});

const replayStats = {
  total_stats: {
    total_playtime_seconds: 36000,
    total_playtime_percentagex100: 10000,
    total_sessions: 10,
  },
  game_summary: [
    { appid: 620, total_playtime_percentagex100: 2000, total_sessions: 4 },
    { appid: 1091500, total_playtime_percentagex100: 8000, total_sessions: 6 },
  ],
  games: [
    {
      appid: 1091500,
      stats: { total_playtime_seconds: 28800, total_sessions: 6 },
    },
  ],
  months: [
    {
      rtime_month: 1735689600,
      appid: [
        { appid: 620, stats: { total_playtime_seconds: 7200 } },
        { appid: 1091500, stats: { total_playtime_seconds: 0 } },
      ],
    },
    {
      rtime_month: 1738368000,
      appid: [{ appid: 1091500, stats: { total_playtime_seconds: 28800 } }],
    },
  ],
};

const replaySummary2025 = {
  years: {
    2025: {
      totalSeconds: 36000,
      totalSessions: 10,
      games: [
        {
          appid: 620,
          percent: 20,
          sessions: 4,
          seconds: null,
          months: [{ month: "2025-01", seconds: 7200 }],
        },
        {
          appid: 1091500,
          percent: 80,
          sessions: 6,
          seconds: 28800,
          months: [{ month: "2025-02", seconds: 28800 }],
        },
      ],
    },
  },
};

test("a raw playtime_stats, the page's year object and its whole dataset normalize to one summary", () => {
  const page = { year: 2025, privacy_state: 3, playtime_stats: replayStats };
  const dataset = {
    yearinreview_63858937_2025: JSON.stringify(page),
    unrelated: "x",
  };
  expect(
    reviewSummary(replayStats, { fileName: "/x/steam-replay-2025.json" }),
  ).toEqual(replaySummary2025);
  expect(reviewSummary(replayStats, { year: "2025" })).toEqual(
    replaySummary2025,
  );
  expect(reviewSummary(page)).toEqual(replaySummary2025);
  expect(reviewSummary(dataset)).toEqual(replaySummary2025);
  expect(reviewSummary({ yearinreview_63858937_2025: page })).toEqual(
    replaySummary2025,
  );
  expect(yearInReview(reviewSummary(dataset))).toEqual(
    yearInReview(replaySummary2025),
  );
});

test("a summary is read as it is, and a dataset takes every year it has", () => {
  expect(reviewSummary(reviewData)).toBe(reviewData);
  const dataset = {
    yearinreview_1_2024: JSON.stringify({
      year: 2024,
      playtime_stats: replayStats,
    }),
    yearinreview_1_2025: { year: 2025, playtime_stats: replayStats },
  };
  expect(Object.keys(reviewSummary(dataset).years)).toEqual(["2024", "2025"]);
});

test("a bare playtime_stats needs its year, and a page's year must match --year", () => {
  expect(() => reviewSummary(replayStats)).toThrow("--year=YYYY");
  expect(() =>
    reviewSummary(
      { year: 2025, playtime_stats: replayStats },
      { year: "2024" },
    ),
  ).toThrow("does not match");
  expect(() => reviewSummary({ hello: 1 })).toThrow(
    "not a Steam Year in Review",
  );
});

test("a played year with no hours keeps its last day, and a finished game's fields are kept, through a review", () => {
  const text = `- id: a\n  title: "A"\n  platform: "Steam"\n  finished: true\n  lastPlayed: "2026-12-10"\n  played:\n    "2026": { last: "2026-12-10" }\n  steam: "https://store.steampowered.com/app/620/"\n`;
  const entries = parseGames(text);
  expect(writeGames(entries)).toBe(text);
  expect(playedOf(entries[0]).years).toEqual(
    new Map([["2026", { tenths: undefined, last: "2026-12-10" }]]),
  );
  const {
    entries: out,
    updated,
    negative,
  } = applyYearInReview(entries, yearInReview(reviewData));
  expect(updated).toEqual(["a"]);
  expect(negative).toEqual([]);
  expect(writeGames(out)).toBe(
    `- id: a\n  title: "A"\n  platform: "Steam"\n  finished: true\n  lastPlayed: "2026-12-10"\n  played:\n    "2022": { hours: 2.0, last: "2022-05" }\n    "2023": { hours: 0.5, last: "2023" }\n    "2026": { last: "2026-12-10" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
});

test("a game with no hours takes the launcher's, written after its title", () => {
  const entries = parseGames(
    `- id: a\n  title: "A"\n  platform: "Steam"\n  finished: true\n  lastPlayed: "2026-01-01"\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
  const plan = syncGames(entries, [
    {
      platform: "Steam",
      ref: "620",
      title: "A",
      game: true,
      minutes: 600,
      lastPlayed: "2026-12-01",
    },
  ]);
  expect(writeGames(plan.entries)).toBe(
    `- id: a\n  title: "A"\n  hours: 10.0\n  platform: "Steam"\n  finished: true\n  lastPlayed: "2026-12-01"\n  played:\n    "2026": { hours: 10.0, last: "2026-12-01" }\n  steam: "https://store.steampowered.com/app/620/"\n`,
  );
});

const playedText = (hours, when) =>
  `${hours} hrs on record<br>\n\t\t\t\t\t\t\t\t\t\t\t\tlast played on ${when}`;
const recentCard = (appid, name, details) =>
  `<div class="recent_game">
  <div class="game_info">
    <div class="game_info_details">
      ${details}
    </div>
    <div class="game_name"><a class="whiteLink" href="https://steamcommunity.com/app/${appid}">${name}</a></div>
  </div>
</div>`;
const profilePage = (...cards) =>
  `<html><body><div class="profile_customization_block">\n<div class="recent_games">\n${cards.join("\n")}\n</div>\n</div></body></html>`;
const fromProfile = (html, today) =>
  profileGames(html, today).map(({ appid, minutes, lastPlayed }) => ({
    platform: "Steam",
    ref: appid,
    title: `Game ${appid}`,
    game: true,
    minutes,
    lastPlayed,
  }));

test("profileGames reads each recent game's app id, name, hours with commas and decimals, and last played day", () => {
  const html = profilePage(
    recentCard("1000001", "Fixture One", playedText("1,234.5", "Dec 9")),
    recentCard(
      "1000002",
      "Fixture &amp; Two",
      playedText("9.4", "Dec 6, 2025"),
    ),
    recentCard(
      "1000003",
      "Fixture Three",
      "29 hrs on record<br>Currently In-Game",
    ),
  );
  expect(profileGames(html, "2026-12-10")).toEqual([
    {
      appid: "1000001",
      name: "Fixture One",
      minutes: 74070,
      lastPlayed: "2026-12-09",
    },
    {
      appid: "1000002",
      name: "Fixture & Two",
      minutes: 564,
      lastPlayed: "2025-12-06",
    },
    {
      appid: "1000003",
      name: "Fixture Three",
      minutes: 1740,
      lastPlayed: "2026-12-10",
    },
  ]);
});

test("a last played date with no year is this year's, or last year's when it would fall after today", () => {
  const html = profilePage(
    recentCard("1000001", "Fixture One", playedText("3", "Dec 30")),
  );
  expect(profileGames(html, "2027-01-02")[0].lastPlayed).toBe("2026-12-30");
  expect(profileGames(html, "2026-12-30")[0].lastPlayed).toBe("2026-12-30");
  expect(profileGames(html, "2026-12-31")[0].lastPlayed).toBe("2026-12-30");
});

test("a public profile with nothing played lately has no games; a private or unknown page is an error", () => {
  expect(
    profileGames(
      '<div class="profile_header_bg"><div class="profile_header">',
      "2026-12-10",
    ),
  ).toEqual([]);
  expect(() =>
    profileGames(
      '<div class="profile_header"><div class="profile_private_info">',
      "2026-12-10",
    ),
  ).toThrow(/private/);
  expect(() =>
    profileGames("<html><body>something else</body></html>", "2026-12-10"),
  ).toThrow(/markup has changed/);
});

test("a recent game missing its hours or its last played date is an error", () => {
  const noHours = profilePage(
    recentCard("1000001", "Fixture One", "last played on Dec 9"),
  );
  const noDate = profilePage(
    recentCard("1000001", "Fixture One", "3 hrs on record"),
  );
  expect(() => profileGames(noHours, "2026-12-10")).toThrow(/not in the form/);
  expect(() => profileGames(noDate, "2026-12-10")).toThrow(/not in the form/);
});

test("a profile game 24 minutes past the recorded hours is left alone, 30 moves it into the year it was last played", () => {
  const yaml = `- id: a\n  title: "a"\n  hours: 10.0\n  platform: "Steam"\n  lastPlayed: "2025-12-20"\n  played:\n    "2025": { hours: 10.0, last: "2025-12-20" }\n  steam: "https://store.steampowered.com/app/1000001/"\n`;
  const page = (hours) =>
    profilePage(recentCard("1000001", "a", playedText(hours, "Jan 2")));
  expect(
    writeGames(
      syncGames(parseGames(yaml), fromProfile(page("10.4"), "2026-01-03"))
        .entries,
    ),
  ).toBe(yaml);
  expect(
    writeGames(
      syncGames(parseGames(yaml), fromProfile(page("10.5"), "2026-01-03"))
        .entries,
    ),
  ).toBe(
    `- id: a\n  title: "a"\n  hours: 10.5\n  platform: "Steam"\n  lastPlayed: "2026-01-02"\n  played:\n    "2025": { hours: 10.0, last: "2025-12-20" }\n    "2026": { hours: 0.5, last: "2026-01-02" }\n  steam: "https://store.steampowered.com/app/1000001/"\n`,
  );
});

test("a profile game of 60 minutes that the yaml lacks is added, and one under 60 is not", () => {
  const plan = syncGames(
    [],
    fromProfile(
      profilePage(
        recentCard("1000001", "Fixture One", playedText("1.0", "Dec 9")),
        recentCard("1000002", "Fixture Two", playedText("0.9", "Dec 9")),
      ),
      "2026-12-10",
    ),
  );
  expect(plan.added.map(({ id }) => id)).toEqual(["game-1000001"]);
  expect(writeGames(plan.entries)).toBe(
    `- id: game-1000001\n  title: "Game 1000001"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2026-12-09"\n  played:\n    "2026": { hours: 1.0, last: "2026-12-09" }\n  steam: "https://store.steampowered.com/app/1000001/"\n`,
  );
});

test("a hidden entry is not changed by a profile game, and its game is not added", () => {
  const yaml = `- id: hidden-one\n  title: "Hidden One"\n  hours: 1.0\n  platform: "Steam"\n  lastPlayed: "2020-01-01"\n  hidden: true\n  steam: "https://store.steampowered.com/app/1000001/"\n`;
  const plan = syncGames(
    parseGames(yaml),
    fromProfile(
      profilePage(
        recentCard("1000001", "Fixture One", playedText("3.0", "Dec 9")),
      ),
      "2026-12-10",
    ),
  );
  expect(plan.redated).toEqual([]);
  expect(plan.added).toEqual([]);
  expect(writeGames(plan.entries)).toBe(yaml);
});

test("profileUrl takes the flag's URL, STEAM_PROFILE_URL for the bare flag, and only a steamcommunity.com URL", () => {
  const url = "https://steamcommunity.com/id/example-profile/";
  expect(profileUrl(url)).toBe(url);
  expect(profileUrl("", { STEAM_PROFILE_URL: url })).toBe(url);
  expect(() => profileUrl("", {})).toThrow(/STEAM_PROFILE_URL/);
  expect(() =>
    profileUrl("http://steamcommunity.com/id/example-profile/"),
  ).toThrow(/steamcommunity/);
  expect(() => profileUrl("https://example.com/id/example-profile/")).toThrow(
    /steamcommunity/,
  );
  expect(() => profileUrl("not a url")).toThrow(/steamcommunity/);
});
