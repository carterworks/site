import { access, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { saveCover, slug, today as dayOf } from "./book.mjs";

const DATA = new URL("../content/games.yaml", import.meta.url);
const STEAM_ACCOUNTS = join(homedir(), ".local/share/Steam/userdata");
const HEROIC = join(homedir(), ".config/heroic");
const STORE_ITEMS =
  "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/";
const STEAM_ASSETS = "https://shared.akamai.steamstatic.com/store_item_assets/";
const LOCAL_LOGS = join(homedir(), ".local/share/Steam/logs");
const LOG_FILES = ["gameprocess_log.previous.txt", "gameprocess_log.txt"];
const SESSION_CAP = 12 * 60 * 60 * 1000;
const HEROIC_LAUNCH = /heroic:\/\/launch\?appName=([^&"\s]+)/;

/** Minutes a session must add to a game before its date and hours move. */
export const THRESHOLD = 30;
const NEW_MINUTES = 60;
/** Minutes a day must reach before it counts as a real session, for redating. */
const REAL_DAY = 30;
/** The store browse API's type for a game. */
const STEAM_GAME = 0;
const NOT_GAMES = [
  /proton/i,
  /steam linux runtime/i,
  /steamworks common redistributables/i,
  /\bdolphin\b/i,
  /3dmark/i,
  /wallpaper engine/i,
  /^steam link$/i,
  /demo/i,
  /^retroarch$/i,
];
/** The order a game's fields are written in; any other field stays where it is. */
const FIELDS = [
  "id",
  "title",
  "hours",
  "platform",
  "playing",
  "finished",
  "lastPlayed",
  "earlier",
  "played",
  "steam",
  "heroic",
  "hidden",
];

const usage = `Usage: node scripts/games.mjs [--dry-run] [--threshold=MIN] [--logs=DIR]... [--year-in-review=FILE]... [--steam-profile[=URL]]

Syncs content/games.yaml with the playtime on this machine, from Steam
(localconfig.vdf) and Heroic (GOG and Epic), or with --steam-profile, from a
public Steam profile page instead. A game played at least
--threshold minutes more than the yaml records takes its hours and last played
date, and the new hours are placed in the years they were played: from Steam's
gameprocess logs when they cover the time since the game's last played date,
otherwise all in the year of the launcher's last played date. A game with at
least 60 minutes that the yaml lacks is added, with its cover in
content/covers/games/<id>.avif. Entries with hidden: true are never changed or
re-added.

  --dry-run        print the changes without writing them
  --threshold=MIN  minutes of new play before a game moves (default 30)
  --logs=DIR       also read the gameprocess logs in DIR, such as a Steam
                   Deck's logs copied over; repeatable. The local Steam logs
                   are always read.
  --year-in-review=FILE
                   a Steam Year in Review, repeatable. FILE is any of: the
                   summary ({"years": {...}}); one year's playtime_stats, or
                   the replay page's yearinreview object around it, whose year
                   is in the file or --year, else the file name's -YYYY.json;
                   or the page's whole #application_config dataset, with every
                   yearinreview_<account>_<year> key. Its years replace the
                   played years the yaml has for them, and the hours left over
                   go to earlier.
  --year=YYYY      the year of a bare playtime_stats file, when its name does
                   not end -YYYY.json
  --steam-profile[=URL]
                   read a public Steam profile page instead of this machine:
                   its recent games (Steam shows three), with their total
                   hours and last played day in UTC. Only that page is read;
                   localconfig.vdf, Heroic and the local logs are skipped (a
                   --logs directory still is). URL is a steamcommunity.com
                   profile; with no URL, STEAM_PROFILE_URL is used. Fails if
                   the page has no recent games block.

To get FILE, open https://store.steampowered.com/replay/<steamid64>/<year>
signed in, paste scripts/steam-replay.js into the console, and save the
steam-replay-<year>.json it downloads. Then run this with --year-in-review.`;

/**
 * A Steam or Heroic record: what a launcher says a game has been played for.
 * @typedef {{ platform?: string, ref: string, title?: string, cover?: string, game: boolean, minutes: number, lastPlayed?: string }} Source
 */
/** @typedef {{ lines: string[] }} Entry */

/**
 * Reads Valve's text VDF format: quoted strings, and blocks in braces.
 * @param {string} text
 * @returns {any}
 */
export function parseVdf(text) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) ?? [];
  let at = 0;
  const unquote = (/** @type {string} */ token) =>
    token.slice(1, -1).replace(/\\(.)/g, (_, c) => (c === "n" ? "\n" : c));
  const block = () => {
    /** @type {Record<string, any>} */
    const out = {};
    while (at < tokens.length && tokens[at] !== "}") {
      const key = unquote(tokens[at++]);
      if (tokens[at] === "{") {
        at++;
        out[key] = block();
        at++;
      } else {
        out[key] = unquote(tokens[at++]);
      }
    }
    return out;
  };
  return block();
}

/**
 * The local calendar day a Steam or Heroic time falls on, as the yaml writes it.
 * @param {number} seconds
 */
const steamDay = (seconds) => dayOf(new Date(seconds * 1000));

/**
 * The games Steam has playtime for, from localconfig.vdf.
 * @param {string} text
 * @returns {{ appid: string, minutes: number, lastPlayed?: string }[]}
 */
export function steamPlaytime(text) {
  const apps =
    parseVdf(text).UserLocalConfigStore?.Software?.Valve?.Steam?.apps ?? {};
  return Object.entries(apps)
    .filter(([, app]) => Number(app.Playtime) > 0)
    .map(([appid, app]) => ({
      appid,
      minutes: Number(app.Playtime),
      lastPlayed:
        Number(app.LastPlayed) > 0
          ? steamDay(Number(app.LastPlayed))
          : undefined,
    }));
}

/**
 * The games Heroic has playtime for, from its timestamp.json.
 * @param {Record<string, { totalPlayed?: number, lastPlayed?: string }>} timestamp
 * @returns {{ appName: string, minutes: number, lastPlayed?: string }[]}
 */
export function heroicPlaytime(timestamp) {
  return Object.entries(timestamp)
    .filter(([, time]) => (time.totalPlayed ?? 0) > 0)
    .map(([appName, time]) => ({
      appName,
      minutes: time.totalPlayed ?? 0,
      lastPlayed: time.lastPlayed
        ? dayOf(new Date(time.lastPlayed))
        : undefined,
    }));
}

/**
 * The titles of Heroic's GOG and Epic games, by app name.
 * @param {any} gog the GOG library cache
 * @param {any} epic the Legendary (Epic) library cache
 * @returns {Map<string, { title: string, platform: string, cover?: string }>}
 */
export function heroicCatalog(gog, epic) {
  const catalog = new Map();
  for (const game of gog.games ?? [])
    catalog.set(String(game.app_name), {
      title: game.title,
      platform: "GOG",
      cover: game.art_square,
    });
  for (const game of epic.library ?? [])
    catalog.set(String(game.app_name), {
      title: game.title,
      platform: "Epic",
      cover: game.art_square,
    });
  return catalog;
}

/** @param {string | undefined} url */
export const steamAppId = (url) => /\/app\/(\d+)\//.exec(url ?? "")?.[1];

/** @param {string} appid */
const steamLink = (appid) => `https://store.steampowered.com/app/${appid}/`;

/** @param {string | undefined} title */
const normalTitle = (title) => (title ?? "").toLowerCase().replace(/\W+/g, "");

/**
 * @param {string} key
 * @param {unknown} value
 */
const render = (key, value) =>
  key === "hours" || key === "earlier"
    ? Number(value).toFixed(1)
    : typeof value === "string"
      ? JSON.stringify(value)
      : String(value);

/**
 * The lines of the played block: one flow-style line per year, oldest first. A
 * year with no `tenths` (no hours recorded for it) keeps only its last day.
 * @param {Map<string, { tenths?: number, last: string }>} years
 * @returns {string[]}
 */
function renderPlayed(years) {
  const lines = [...years]
    .filter(([, year]) => year.tenths === undefined || year.tenths > 0)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([year, { tenths, last }]) =>
      tenths === undefined
        ? `    ${JSON.stringify(year)}: { last: ${JSON.stringify(last)} }`
        : `    ${JSON.stringify(year)}: { hours: ${(tenths / 10).toFixed(1)}, last: ${JSON.stringify(last)} }`,
    );
  return lines.length ? ["  played:", ...lines] : [];
}

/**
 * The entry's played years, in tenths of an hour (undefined for a year with no
 * hours), and its unplaced earlier time.
 * @param {Entry} entry
 */
export function playedOf(entry) {
  /** @type {Map<string, { tenths?: number, last: string }>} */
  const years = new Map();
  for (const line of entry.lines) {
    const match =
      /^ {4}"(\d{4})": \{ (?:hours: ([\d.]+), )?last: "([^"]+)" \}$/.exec(line);
    if (match)
      years.set(match[1], {
        tenths:
          match[2] === undefined
            ? undefined
            : Math.round(Number(match[2]) * 10),
        last: match[3],
      });
  }
  return {
    years,
    earlier: Math.round((fieldsOf(entry).earlier ?? 0) * 10),
  };
}

/**
 * Replaces a field's lines (its block, when it has one) where it is, or puts
 * them beside the fields before it in FIELDS. Empty lines remove the field.
 * @param {Entry} entry
 * @param {string} key
 * @param {string[]} lines
 */
function placeLines(entry, key, lines) {
  const at = entry.lines.findIndex((text) => text.startsWith(`  ${key}:`));
  if (at >= 0) {
    let end = at + 1;
    while (entry.lines[end]?.startsWith("    ")) end++;
    entry.lines.splice(at, end - at, ...lines);
    return;
  }
  if (lines.length === 0) return;
  const before = FIELDS.slice(0, FIELDS.indexOf(key));
  let after = 0;
  for (let index = 0; index < entry.lines.length; index++) {
    const match = /^ {2}(\w+):/.exec(entry.lines[index] ?? "");
    if (!match || !before.includes(match[1])) continue;
    after = index;
    while (entry.lines[after + 1]?.startsWith("    ")) after++;
  }
  entry.lines.splice(after + 1, 0, ...lines);
}

/** @param {string} raw */
function scalar(raw) {
  if (raw.startsWith('"')) return JSON.parse(raw);
  if (raw === "true" || raw === "false") return raw === "true";
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

/**
 * The entry's fields as values, with the id from its first line.
 * @param {Entry} entry
 * @returns {Record<string, any>}
 */
export function fieldsOf(entry) {
  /** @type {Record<string, any>} */
  const fields = {};
  for (const line of entry.lines) {
    const match = /^(?:- | {2})(\w+): (.*)$/.exec(line);
    if (match) fields[match[1]] = scalar(match[2]);
  }
  return fields;
}

/**
 * Sets one of the entry's scalar fields, in place where it is and beside the
 * fields before it in FIELDS when it is new. Any other line is left as it was.
 * @param {Entry} entry
 * @param {string} key
 * @param {unknown} value
 */
export function setField(entry, key, value) {
  placeLines(entry, key, [`  ${key}: ${render(key, value)}`]);
}

/**
 * Sets the played years, or removes the block when there are none.
 * @param {Entry} entry
 * @param {Map<string, { tenths?: number, last: string }>} years
 */
export function setPlayed(entry, years) {
  placeLines(entry, "played", renderPlayed(years));
}

/**
 * Sets the unplaced earlier hours, or removes the field when there are none.
 * @param {Entry} entry
 * @param {number} tenths
 */
export function setEarlier(entry, tenths) {
  placeLines(
    entry,
    "earlier",
    tenths > 0 ? [`  earlier: ${(tenths / 10).toFixed(1)}`] : [],
  );
}

/**
 * A new entry, its fields in FIELDS order.
 * @param {Record<string, any>} fields
 * @returns {Entry}
 */
export function newEntry(fields) {
  const lines = [`- id: ${fields.id}`];
  for (const key of FIELDS.slice(1))
    if (key === "played")
      lines.push(...renderPlayed(fields.played ?? new Map()));
    else if (fields[key] !== undefined)
      lines.push(`  ${key}: ${render(key, fields[key])}`);
  return { lines };
}

/**
 * Splits games.yaml into entries, each kept as its own lines so that writing
 * them back changes nothing the sync does not touch.
 * @param {string} text
 * @returns {Entry[]}
 */
export function parseGames(text) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  /** @type {Entry[]} */
  const entries = [];
  for (const line of lines) {
    if (line.startsWith("- id: ")) entries.push({ lines: [line] });
    else if (entries.at(-1)) entries.at(-1)?.lines.push(line);
    else throw new Error(`games.yaml must start with "- id:", not "${line}"`);
  }
  return entries;
}

/** @param {Entry[]} entries */
export function writeGames(entries) {
  return entries
    .map((entry) => entry.lines.map((line) => `${line}\n`).join(""))
    .join("");
}

/**
 * Newest first, undated last, ties in their existing order.
 * @param {Entry[]} entries
 */
export function sortGames(entries) {
  const dated = (/** @type {Entry} */ entry) =>
    fieldsOf(entry).lastPlayed ?? "";
  return entries.toSorted((a, b) => dated(b).localeCompare(dated(a)));
}

/**
 * A play session: from a game's first tracked process to its last one ending.
 * `key` is the Steam app id, or `heroic/<app name>` for a Heroic shortcut.
 * @typedef {{ key: string, start: Date, end: Date, flags: string[] }} Session
 */
/**
 * What the gameprocess logs cover: `from` is the day the first event is on,
 * and a game's time is only placed from them when it starts on or after it.
 * @typedef {{ from?: string, sessions: Map<string, Session[]> }} GameLogs
 */

/** @type {GameLogs} */
const NO_LOGS = { from: undefined, sessions: new Map() };

/** @param {string} day a yaml date, "YYYY", "YYYY-MM" or "YYYY-MM-DD" */
export function dayStart(day) {
  const [year, month = "01", date = "01"] = day.split("-");
  return `${year}-${month}-${date}`;
}

const yearOf = (/** @type {string | undefined} */ day) => day?.slice(0, 4);

/** @param {string} stamp "YYYY-MM-DD HH:MM:SS", local time as Steam writes it */
const parseStamp = (stamp) => {
  const [y, mo, d, h, mi, s] = stamp.split(/[- :]/).map(Number);
  return new Date(y, mo - 1, d, h, mi, s);
};

/**
 * Reads one Steam gameprocess log (both of its files, oldest first) into play
 * sessions. A session runs from its first tracked process to the last one
 * ending and is capped at 12 hours; a Steam restart ends the ones still open.
 * A Heroic game's shortcut is keyed as `heroic/<app name>`.
 * @param {string} text
 * @returns {{ from?: string, sessions: Session[] }}
 */
export function parseGameLog(text) {
  /** @type {{ at: Date, kind: "add" | "end" | "client", appid?: string, pid?: string, exe?: string }[]} */
  const events = [];
  for (const line of text.split("\n")) {
    const match = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\] (.*)$/.exec(
      line.trimEnd(),
    );
    if (!match) continue;
    const at = parseStamp(match[1]);
    const body = match[2];
    const add =
      /^AppID (\d+) adding PID (\d+) as a tracked process(?: "(.*)")?$/.exec(
        body,
      );
    const end =
      /^(?:AppID|Game) (\d+) (?:going away; )?no longer tracking PID (\d+)/.exec(
        body,
      );
    if (add)
      events.push({ at, kind: "add", appid: add[1], pid: add[2], exe: add[3] });
    else if (end) events.push({ at, kind: "end", appid: end[1], pid: end[2] });
    else if (body.startsWith("Client version:"))
      events.push({ at, kind: "client" });
  }
  if (events.length === 0) return { sessions: [] };

  /** @type {Map<string, { start: Date, pids: Set<string>, last: Date }>} */
  const open = new Map();
  /** @type {Map<string, string>} */
  const exe = new Map();
  /** @type {{ appid: string, start: Date, end: Date, flags: string[] }[]} */
  const closed = [];
  const finish = (
    /** @type {string} */ appid,
    /** @type {Date} */ end,
    /** @type {string} */ flag,
  ) => {
    const session = open.get(appid);
    open.delete(appid);
    if (!session) return;
    const capped = end.getTime() - session.start.getTime() > SESSION_CAP;
    closed.push({
      appid,
      start: session.start,
      end: capped ? new Date(session.start.getTime() + SESSION_CAP) : end,
      flags: [...(capped ? ["capped-12h"] : []), flag],
    });
  };

  for (const event of events) {
    if (event.kind === "client") {
      for (const [appid, session] of [...open])
        finish(appid, session.last, "open-at-client-restart");
      continue;
    }
    const appid = /** @type {string} */ (event.appid);
    if (event.kind === "add") {
      if (event.exe !== undefined && !exe.has(appid)) exe.set(appid, event.exe);
      const session = open.get(appid) ?? {
        start: event.at,
        pids: new Set(),
        last: event.at,
      };
      session.pids.add(/** @type {string} */ (event.pid));
      session.last = event.at;
      open.set(appid, session);
      continue;
    }
    const session = open.get(appid);
    if (!session) continue;
    session.last = event.at;
    if (
      session.pids.delete(/** @type {string} */ (event.pid)) &&
      session.pids.size === 0
    )
      finish(appid, event.at, "ended");
  }
  const logEnd = events.at(-1)?.at ?? events[0]?.at;
  for (const [appid, session] of [...open]) {
    const end = new Date(
      Math.min(logEnd?.getTime() ?? 0, session.start.getTime() + SESSION_CAP),
    );
    finish(appid, end, "open-at-log-end");
  }

  return {
    from: dayOf(events[0]?.at ?? new Date()),
    sessions: closed.map(({ appid, start, end, flags }) => ({
      key: keyOfShortcut(appid, exe.get(appid)),
      start,
      end,
      flags,
    })),
  };
}

/**
 * The key a logged AppID is filed under: Steam's own id, or for a non-Steam
 * shortcut (an AppID above 2^32) the Heroic game its launch line starts.
 * @param {string} appid
 * @param {string | undefined} exe
 */
export function keyOfShortcut(appid, exe) {
  if (Number(appid) <= 2 ** 32) return appid;
  const heroic = HEROIC_LAUNCH.exec(exe ?? "");
  return heroic ? `heroic/${heroic[1]}` : `shortcut/${appid}`;
}

/**
 * Merges the logs of several machines, skipping any with no events. Every
 * machine must cover the time it is used for, so the coverage starts with the
 * latest first day among them.
 * @param {{ from?: string, sessions: Session[] }[]} logs
 * @returns {GameLogs}
 */
export function mergeLogs(logs) {
  const found = logs.filter((log) => log.from !== undefined);
  /** @type {Map<string, Session[]>} */
  const sessions = new Map();
  const seen = new Set();
  for (const log of found)
    for (const session of log.sessions) {
      const id = `${session.key}|${session.start.getTime()}|${session.end.getTime()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      sessions.set(session.key, [
        ...(sessions.get(session.key) ?? []),
        session,
      ]);
    }
  return {
    from: found
      .map((log) => log.from ?? "")
      .toSorted()
      .at(-1),
    sessions,
  };
}

/**
 * The minutes a game was played in each year, split at New Year, from its
 * sessions that start on or after `since` (a yaml date, or none for all).
 * @param {Session[]} sessions
 * @param {string} [since]
 * @returns {Map<string, { minutes: number, last: string }>}
 */
export function minutesByYear(sessions, since) {
  /** @type {Map<string, { minutes: number, last: string }>} */
  const years = new Map();
  for (const { start, end } of sessions) {
    if (since !== undefined && dayOf(start) < since) continue;
    for (let year = start.getFullYear(); year <= end.getFullYear(); year++) {
      const from = new Date(year, 0, 1).getTime();
      const to = new Date(year + 1, 0, 1).getTime();
      const minutes =
        (Math.min(end.getTime(), to) - Math.max(start.getTime(), from)) / 60000;
      if (minutes <= 0) continue;
      const last = dayOf(new Date(Math.min(end.getTime(), to - 1)));
      const prior = years.get(String(year));
      years.set(String(year), {
        minutes: (prior?.minutes ?? 0) + minutes,
        last: [prior?.last ?? last, last].toSorted().at(-1) ?? last,
      });
    }
  }
  return years;
}

/**
 * Splits `tenths` of an hour of new play between years. When the logs cover
 * it, it follows them (scaled down if they show more than the total), and what
 * they do not show is unplaced: the earlier hours, which is where time that
 * was played on another machine goes. Without logs, or with logs that come to
 * no whole tenth, all of it is in the year of `day`.
 * @param {{ tenths: number, day?: string, logged?: Map<string, { minutes: number, last: string }> }} play
 * @returns {{ years: Map<string, { tenths: number, last: string }>, earlier: number }}
 */
export function placeTenths({ tenths, day, logged }) {
  const minutes = [...(logged?.values() ?? [])].reduce(
    (sum, year) => sum + year.minutes,
    0,
  );
  const scale = minutes === 0 ? 0 : Math.min(1, (tenths * 6) / minutes);
  /** @type {Map<string, { tenths: number, last: string }>} */
  const years = new Map();
  for (const [year, { minutes: played, last }] of logged ?? []) {
    const share = Math.round((played * scale) / 6);
    if (share > 0)
      years.set(year, {
        tenths: share,
        last: day !== undefined && yearOf(day) === year ? day : last,
      });
  }
  if (years.size === 0)
    return {
      years: new Map([[yearOf(day) ?? "", { tenths, last: day ?? "" }]]),
      earlier: 0,
    };
  const placed = [...years.values()].reduce(
    (sum, year) => sum + year.tenths,
    0,
  );
  const rest = tenths - placed;
  if (rest < 0) {
    const [largest] = [...years.values()].toSorted(
      (a, b) => b.tenths - a.tenths,
    );
    if (largest) largest.tenths += rest;
    return { years, earlier: 0 };
  }
  return { years, earlier: rest };
}

/** @param {Map<string, { tenths?: number }>} years */
const sumTenths = (years) =>
  [...years.values()].reduce((sum, year) => sum + (year.tenths ?? 0), 0);

/**
 * Adds two years maps together, each year's last day the later of the two.
 * @param {Map<string, { tenths?: number, last: string }>} a
 * @param {Map<string, { tenths?: number, last: string }>} b
 */
export function mergeYears(a, b) {
  const merged = new Map(a);
  for (const [year, { tenths, last }] of b) {
    const prior = merged.get(year);
    merged.set(year, {
      tenths: (prior?.tenths ?? 0) + (tenths ?? 0),
      last:
        prior === undefined
          ? last
          : ([prior.last, last].toSorted().at(-1) ?? last),
    });
  }
  return merged;
}

/**
 * The minutes that can place new play, or undefined when the logs do not
 * cover the time since `basis` (the game's last played date, if it has one).
 * @param {GameLogs} logs
 * @param {string} key
 * @param {string | undefined} basis
 * @param {string | undefined} since
 */
function loggedSince(logs, key, basis, since) {
  if (logs.from === undefined || basis === undefined) return undefined;
  if (dayStart(basis) < logs.from) return undefined;
  return minutesByYear(
    logs.sessions.get(key) ?? [],
    since === undefined ? undefined : dayStart(since),
  );
}

/** The log key a yaml entry is played under. */
function logKeyOf(/** @type {Record<string, any>} */ fields) {
  const appid = steamAppId(fields.steam);
  if (appid !== undefined) return appid;
  return fields.heroic === undefined ? undefined : `heroic/${fields.heroic}`;
}

/** @param {Source} source */
const sourceKey = (source) =>
  source.platform === "Steam" ? source.ref : `heroic/${source.ref}`;

/**
 * Reads the local Steam logs and any extra directories of them.
 * @param {string[]} dirs
 * @returns {Promise<GameLogs>}
 */
export async function readLogs(dirs) {
  const logs = [];
  for (const dir of dirs) {
    const text = (
      await Promise.all(
        LOG_FILES.map((file) =>
          readFile(join(dir, file), "utf8").catch(() => ""),
        ),
      )
    ).join("\n");
    logs.push(parseGameLog(text));
  }
  return mergeLogs(logs);
}

/** @param {Source} source */
function skipReason(source) {
  if (!source.title)
    return source.platform === "Steam"
      ? "not on the Steam store"
      : "no title in Heroic's libraries";
  if (
    !source.game ||
    NOT_GAMES.some((pattern) => pattern.test(source.title ?? ""))
  )
    return "not a game";
  if (!source.lastPlayed) return "no date";
  return undefined;
}

/**
 * @param {string} base
 * @param {string} platform
 * @param {Set<string>} taken
 */
function uniqueId(base, platform, taken) {
  if (!taken.has(base)) return base;
  const withPlatform = `${base}-${slug(platform)}`;
  if (!taken.has(withPlatform)) return withPlatform;
  let n = 2;
  while (taken.has(`${withPlatform}-${n}`)) n++;
  return `${withPlatform}-${n}`;
}

/**
 * Works out what the sources change in the entries. Hidden entries are never
 * changed, and no source matching one is added.
 * @param {Entry[]} entries
 * @param {Source[]} sources
 * @param {{ threshold?: number, logs?: GameLogs }} [options]
 */
export function syncGames(
  entries,
  sources,
  { threshold = THRESHOLD, logs = NO_LOGS } = {},
) {
  const hidden = entries.filter((entry) => fieldsOf(entry).hidden === true);
  const live = entries.filter((entry) => fieldsOf(entry).hidden !== true);
  const taken = new Set(entries.map((entry) => fieldsOf(entry).id));
  /** @type {Entry[]} */
  const added = [];
  /** @type {{ id: string, title: string, from?: string, to: string, hours: [number, number] }[]} */
  const redated = [];
  /** @type {{ id: string, ref: string }[]} */
  const linked = [];
  /** @type {{ title: string, minutes: number, reason: string }[]} */
  const skipped = [];
  let ignored = 0;

  const linksTo = (
    /** @type {Entry} */ entry,
    /** @type {Source} */ source,
  ) => {
    const fields = fieldsOf(entry);
    return source.platform === "Steam"
      ? steamAppId(fields.steam) === source.ref
      : fields.heroic === source.ref;
  };
  const sameTitle = (
    /** @type {Entry} */ entry,
    /** @type {Source} */ source,
  ) => {
    const fields = fieldsOf(entry);
    return (
      fields.platform === source.platform &&
      normalTitle(fields.title) === normalTitle(source.title) &&
      normalTitle(source.title) !== ""
    );
  };

  for (const source of sources) {
    let entry = live.find((candidate) => linksTo(candidate, source));
    if (!entry && source.platform !== "Steam" && source.title) {
      entry = live.find(
        (candidate) =>
          !fieldsOf(candidate).heroic && sameTitle(candidate, source),
      );
      if (entry) {
        setField(entry, "heroic", source.ref);
        linked.push({ id: fieldsOf(entry).id, ref: source.ref });
      }
    }

    if (entry) {
      const fields = fieldsOf(entry);
      const recorded = Math.round((fields.hours ?? 0) * 60);
      const gained = source.minutes - recorded;
      if (gained >= threshold && source.lastPlayed) {
        const hours = Math.round(source.minutes / 6) / 10;
        const hoursTenths = Math.round((fields.hours ?? 0) * 10);
        const logged = loggedSince(
          logs,
          sourceKey(source),
          fields.lastPlayed ?? source.lastPlayed,
          fields.lastPlayed,
        );
        const placed = placeTenths({
          tenths: Math.round(hours * 10) - hoursTenths,
          day: source.lastPlayed,
          logged,
        });
        const before = playedOf(entry);
        const unplaced = hoursTenths - sumTenths(before.years) - before.earlier;
        setPlayed(entry, mergeYears(before.years, placed.years));
        setEarlier(entry, before.earlier + unplaced + placed.earlier);
        if (fields.lastPlayed !== source.lastPlayed)
          redated.push({
            id: fields.id,
            title: fields.title,
            from: fields.lastPlayed,
            to: source.lastPlayed,
            hours: [fields.hours ?? 0, hours],
          });
        setField(entry, "hours", hours);
        setField(entry, "lastPlayed", source.lastPlayed);
      } else if (gained > 0) {
        ignored++;
      }
      continue;
    }

    if (source.minutes < NEW_MINUTES) continue;
    if (
      hidden.some(
        (candidate) =>
          linksTo(candidate, source) || sameTitle(candidate, source),
      )
    )
      continue;
    const reason = skipReason(source);
    if (reason) {
      skipped.push({
        title: source.title ?? source.ref,
        minutes: source.minutes,
        reason,
      });
      continue;
    }
    const title = source.title ?? "";
    const platform = source.platform ?? "";
    const id = uniqueId(slug(title), platform, taken);
    taken.add(id);
    const link =
      platform === "Steam"
        ? { steam: steamLink(source.ref) }
        : { heroic: source.ref };
    const placed = placeTenths({
      tenths: Math.round(source.minutes / 6),
      day: source.lastPlayed,
      logged: loggedSince(
        logs,
        sourceKey(source),
        source.lastPlayed,
        undefined,
      ),
    });
    const fields = {
      id,
      title,
      hours: Math.round(source.minutes / 6) / 10,
      platform,
      lastPlayed: source.lastPlayed,
      earlier: placed.earlier > 0 ? placed.earlier / 10 : undefined,
      played: placed.years,
      ...link,
    };
    added.push({
      id,
      title,
      platform,
      cover: source.cover,
      entry: newEntry(fields),
    });
  }

  const all = sortGames([...entries, ...added.map(({ entry }) => entry)]);
  return { entries: all, added, redated, linked, ignored, skipped };
}

/**
 * The day a game's date should move to when its yaml date was a short launch:
 * the last day of real play (at least REAL_DAY minutes) in the logs. Undefined
 * when the date is fine, is later than any logged play (played on another
 * machine), or no day of the logs is real.
 * @param {Session[]} sessions
 * @param {string} day
 * @returns {string | undefined}
 */
function realDayFor(sessions, day) {
  /** @type {Map<string, number>} */
  const minutes = new Map();
  for (const { start, end } of sessions) {
    const endDay = dayOf(end);
    minutes.set(
      endDay,
      (minutes.get(endDay) ?? 0) + (end.getTime() - start.getTime()) / 60000,
    );
  }
  const latest = [...minutes.keys()].toSorted().at(-1);
  if (latest === undefined || dayStart(day) > latest) return undefined;
  if ((minutes.get(day) ?? 0) >= REAL_DAY) return undefined;
  return [...minutes]
    .filter(([, total]) => total >= REAL_DAY)
    .map(([real]) => real)
    .toSorted()
    .at(-1);
}

/**
 * The one-off backfill: places each dated game's hours in the years its logged
 * sessions fall in (the rest is earlier), and moves a last played date that a
 * short launch set onto the last real day in the logs.
 * @param {Entry[]} entries
 * @param {GameLogs} logs
 * @returns {{ entries: Entry[], redated: { id: string, from: string, to: string }[] }}
 */
export function backfillGames(entries, logs) {
  /** @type {{ id: string, from: string, to: string }[]} */
  const redated = [];
  for (const entry of entries) {
    const fields = fieldsOf(entry);
    if (fields.lastPlayed === undefined || fields.hours === undefined) continue;
    const sessions = logs.sessions.get(logKeyOf(fields) ?? "") ?? [];
    const covered =
      logs.from !== undefined && dayStart(fields.lastPlayed) >= logs.from;
    let day = fields.lastPlayed;
    const real =
      covered && sessions.length ? realDayFor(sessions, day) : undefined;
    if (real !== undefined && real !== day) {
      redated.push({ id: fields.id, from: day, to: real });
      day = real;
    }
    const placed = placeTenths({
      tenths: Math.round(fields.hours * 10),
      day,
      logged: covered ? minutesByYear(sessions) : undefined,
    });
    setPlayed(entry, placed.years);
    setEarlier(entry, placed.earlier);
    if (day !== fields.lastPlayed) setField(entry, "lastPlayed", day);
  }
  return { entries, redated };
}

/**
 * Steam's Year in Review, by year: each game's tenths of an hour in that year
 * and the day it was last played in it (`YYYY-MM` or `YYYY` when the review
 * has no months for it).
 * @typedef {Map<string, Map<string, { name: string, tenths: number, last: string }>>} ReviewYears
 */

/**
 * A game's seconds in its year: its own seconds when the review has them, else
 * its months' seconds, else its share of the year's total playtime.
 * @param {any} game
 * @param {number} totalSeconds
 */
export function yearSeconds(game, totalSeconds) {
  if (game.seconds != null) return game.seconds;
  if (game.months)
    return game.months.reduce((sum, month) => sum + month.seconds, 0);
  return (game.percent / 100) * totalSeconds;
}

/**
 * The last month a game had play in, or the year when the review has none.
 * @param {any} game
 * @param {string} year
 */
export function yearLast(game, year) {
  const months = (game.months ?? [])
    .filter((month) => month.seconds > 0)
    .map((month) => month.month)
    .toSorted();
  return months.at(-1) ?? year;
}

/**
 * Reads a parsed Year in Review export into its years.
 * @param {{ years?: Record<string, { totalSeconds: number, games: any[] }> }} data
 * @returns {ReviewYears}
 */
export function yearInReview(data) {
  /** @type {ReviewYears} */
  const years = new Map();
  for (const [year, review] of Object.entries(data.years ?? {})) {
    const games = new Map();
    for (const game of review.games)
      games.set(String(game.appid), {
        name: game.name,
        tenths: Math.round(yearSeconds(game, review.totalSeconds) / 360),
        last: yearLast(game, year),
      });
    years.set(year, games);
  }
  return years;
}

/**
 * One year of a replay page's `playtime_stats`, in the summary's shape. Each
 * game's percent and sessions come from `game_summary`, its seconds from the
 * top ones in `games`, and its monthly seconds from `months` (keyed by the
 * start of the month, in UTC).
 * @param {any} stats
 */
export function yearFromPlaytimeStats(stats) {
  /** @type {Map<string, any>} */
  const games = new Map();
  const game = (/** @type {number} */ appid) => {
    if (!games.has(String(appid)))
      games.set(String(appid), {
        appid,
        percent: null,
        sessions: null,
        seconds: null,
        months: null,
      });
    return games.get(String(appid));
  };
  for (const row of stats.game_summary ?? []) {
    const entry = game(row.appid);
    const percentx100 =
      row.total_playtime_percentagex100 ??
      row.stats?.total_playtime_percentagex100;
    if (percentx100 !== undefined) entry.percent = percentx100 / 100;
    entry.sessions = row.total_sessions ?? row.stats?.total_sessions ?? null;
  }
  for (const row of stats.games ?? []) {
    const entry = game(row.appid);
    const seconds = row.stats?.total_playtime_seconds;
    if (seconds !== undefined) entry.seconds = seconds;
    entry.sessions ??= row.stats?.total_sessions ?? null;
  }
  /** @type {Map<string, { month: string, seconds: number }[]>} */
  const monthly = new Map();
  for (const month of stats.months ?? []) {
    const label =
      month.month ??
      new Date(month.rtime_month * 1000).toISOString().slice(0, 7);
    for (const row of month.appid ?? []) {
      const seconds = row.stats?.total_playtime_seconds ?? 0;
      if (seconds <= 0) continue;
      const appid = String(row.appid);
      monthly.set(appid, [
        ...(monthly.get(appid) ?? []),
        { month: label, seconds },
      ]);
    }
  }
  for (const [appid, months] of monthly) {
    const entry = game(Number(appid));
    entry.months = months.toSorted((a, b) => a.month.localeCompare(b.month));
  }
  const total = stats.total_stats ?? stats;
  return {
    totalSeconds: total.total_playtime_seconds ?? 0,
    totalSessions: total.total_sessions ?? 0,
    games: [...games.values()],
  };
}

const REVIEW_KEY = /^yearinreview_\d+_(\d{4})$/;

/**
 * The Year in Review summary, by year, from any shape the export takes: the
 * summary itself; one year's playtime_stats, or the replay page's year object
 * around it (`{ year, playtime_stats }`); or the page's whole #application_config
 * dataset, with its yearinreview_<account>_<year> keys (each a JSON string or an
 * object). A bare playtime_stats takes its year from `year` or the file name.
 * @param {any} data
 * @param {{ year?: string, fileName?: string }} [options]
 * @returns {{ years: Record<string, { totalSeconds: number, totalSessions: number, games: any[] }> }}
 */
export function reviewSummary(data, { year, fileName } = {}) {
  if (data?.years && typeof data.years === "object") return data;
  const fromName = /-(\d{4})\.json$/.exec(fileName ?? "")?.[1];
  /** @type {{ year: string, stats: any }[]} */
  const pages = [];
  const keys = Object.keys(data ?? {}).filter((key) => REVIEW_KEY.test(key));
  if (keys.length) {
    for (const key of keys) {
      const value = data[key];
      const page = typeof value === "string" ? JSON.parse(value) : value;
      pages.push({
        year: /** @type {RegExpExecArray} */ (REVIEW_KEY.exec(key))[1],
        stats: page.playtime_stats ?? page,
      });
    }
  } else if (data?.playtime_stats) {
    pages.push({
      year: resolveYear(data.year, year, fromName),
      stats: data.playtime_stats,
    });
  } else if (
    data &&
    ["game_summary", "games", "months", "total_stats"].some(
      (key) => key in data,
    )
  ) {
    pages.push({ year: resolveYear(undefined, year, fromName), stats: data });
  } else {
    throw new Error(
      "not a Steam Year in Review: expected a summary, a playtime_stats, or an #application_config dataset",
    );
  }
  return {
    years: Object.fromEntries(
      pages.map(({ year, stats }) => [year, yearFromPlaytimeStats(stats)]),
    ),
  };
}

/**
 * @param {unknown} pageYear the year inside the page, if it has one
 * @param {string | undefined} flagYear --year
 * @param {string | undefined} fileYear the year in the file name
 */
function resolveYear(pageYear, flagYear, fileYear) {
  if (
    pageYear !== undefined &&
    flagYear !== undefined &&
    String(pageYear) !== flagYear
  )
    throw new Error(
      `--year=${flagYear} does not match the file's year ${pageYear}`,
    );
  const year = pageYear ?? flagYear ?? fileYear;
  if (year === undefined)
    throw new Error(
      "a playtime_stats needs --year=YYYY or a file name ending -YYYY.json",
    );
  return String(year);
}

/**
 * Places a game's played years from its Year in Review, which replace any it
 * had for those years, then the hours left over: into the year of its last
 * played date when that is before the review's years and has none, else into
 * earlier. Returns the tenths of a negative remainder (Steam's total lags the
 * review), else 0.
 * @param {Entry} entry
 * @param {ReviewYears} reviews
 * @param {string | undefined} appid
 * @returns {number}
 */
function placeReview(entry, reviews, appid) {
  const fields = fieldsOf(entry);
  const years = new Map(playedOf(entry).years);
  for (const year of reviews.keys()) {
    years.delete(year);
    const game =
      appid === undefined ? undefined : reviews.get(year)?.get(appid);
    if (game && game.tenths > 0)
      years.set(year, {
        tenths: game.tenths,
        last:
          yearOf(fields.lastPlayed) === year ? fields.lastPlayed : game.last,
      });
  }
  let rest =
    fields.hours === undefined
      ? 0
      : Math.round(fields.hours * 10) - sumTenths(years);
  const lastYear = yearOf(fields.lastPlayed);
  const earliest = [...reviews.keys()].toSorted().at(0);
  if (
    rest > 0 &&
    lastYear !== undefined &&
    earliest !== undefined &&
    lastYear < earliest &&
    !years.has(lastYear)
  ) {
    years.set(lastYear, { tenths: rest, last: fields.lastPlayed });
    rest = 0;
  }
  setPlayed(entry, years);
  setEarlier(entry, Math.max(rest, 0));
  return Math.min(rest, 0);
}

/**
 * The Steam apps a review has an hour or more of play in that no entry links.
 * @param {ReviewYears} reviews
 * @param {Set<string | undefined>} linked
 * @returns {string[]}
 */
export function newReviewGames(reviews, linked) {
  const appids = new Set();
  for (const games of reviews.values())
    for (const [appid, game] of games)
      if (game.tenths >= 10 && !linked.has(appid)) appids.add(appid);
  return [...appids];
}

/**
 * Applies Year in Review to the entries: the years it covers are replaced, the
 * games it lists get their remainder placed, and games it has an hour in that
 * the yaml lacks are added. Hidden entries are never changed, and no review
 * game matching one is added.
 * @param {Entry[]} entries
 * @param {ReviewYears} reviews
 * @param {{ details?: Map<string, Partial<Source>>, lifetime?: Map<string, { minutes: number, lastPlayed?: string }> }} [options]
 *   details: store details for the appids newReviewGames returned; lifetime:
 *   Steam's current totals, which a new game's hours come from
 */
export function applyYearInReview(
  entries,
  reviews,
  { details = new Map(), lifetime = new Map() } = {},
) {
  const reviewed = new Set(
    [...reviews.values()].flatMap((games) => [...games.keys()]),
  );
  const taken = new Set(entries.map((entry) => fieldsOf(entry).id));
  const linked = new Set(
    entries.map((entry) => steamAppId(fieldsOf(entry).steam)),
  );
  /** @type {string[]} */
  const updated = [];
  /** @type {{ id: string, title: string, hours: number }[]} */
  const negative = [];
  /** @type {{ id: string, title: string, platform: string, cover?: string, entry: Entry }[]} */
  const added = [];
  /** @type {{ title: string, reason: string }[]} */
  const skipped = [];

  for (const entry of entries) {
    const fields = fieldsOf(entry);
    if (fields.hidden === true) continue;
    const appid = steamAppId(fields.steam);
    if (appid === undefined) continue;
    const hadReviewYear = [...playedOf(entry).years.keys()].some((year) =>
      reviews.has(year),
    );
    if (!reviewed.has(appid) && !hadReviewYear) continue;
    const before = writeGames([entry]);
    const rest = placeReview(entry, reviews, appid);
    if (rest < 0)
      negative.push({ id: fields.id, title: fields.title, hours: rest / 10 });
    if (writeGames([entry]) !== before) updated.push(fields.id);
  }

  for (const appid of newReviewGames(reviews, linked)) {
    const info = details.get(appid);
    const title = info?.title ?? "";
    const reason = !title
      ? "not on the Steam store"
      : !info?.game || NOT_GAMES.some((pattern) => pattern.test(title))
        ? "not a game"
        : undefined;
    if (reason) {
      skipped.push({ title: title || appid, reason });
      continue;
    }
    const life = lifetime.get(appid);
    const yearTotal = [...reviews.values()].reduce(
      (sum, games) => sum + (games.get(appid)?.tenths ?? 0),
      0,
    );
    const id = uniqueId(slug(title), "Steam", taken);
    taken.add(id);
    const entry = newEntry({
      id,
      title,
      hours: life ? Math.round(life.minutes / 6) / 10 : yearTotal / 10,
      platform: "Steam",
      lastPlayed: life?.lastPlayed,
      steam: steamLink(appid),
    });
    placeReview(entry, reviews, appid);
    added.push({ id, title, platform: "Steam", cover: info?.cover, entry });
  }

  return {
    entries: sortGames([...entries, ...added.map(({ entry }) => entry)]),
    updated,
    negative,
    added,
    skipped,
  };
}

/**
 * Merges several Year in Review exports; a year in a later one replaces it.
 * @param {ReviewYears[]} exports
 * @returns {ReviewYears}
 */
export function mergeReviews(exports) {
  return new Map(exports.flatMap((years) => [...years]));
}

/**
 * Store details for Steam apps: the title, whether it is a game, and its cover.
 * @param {string[]} appids
 * @returns {Promise<Map<string, Partial<Source>>>}
 */
export async function steamStoreItems(appids) {
  if (appids.length === 0) return new Map();
  const input = {
    ids: appids.map((appid) => ({ appid: Number(appid) })),
    context: { language: "english", country_code: "US" },
    data_request: { include_assets: true },
  };
  const response = await fetch(
    `${STORE_ITEMS}?input_json=${encodeURIComponent(JSON.stringify(input))}`,
  );
  if (!response.ok)
    throw new Error(`Steam store API failed: ${response.status}`);
  const items = (await response.json()).response?.store_items ?? [];
  return new Map(
    items
      .filter((item) => item.success === 1)
      .map((item) => {
        const assets = item.assets ?? {};
        const cover =
          assets.asset_url_format && assets.library_capsule_2x
            ? `${STEAM_ASSETS}${assets.asset_url_format.replace("${FILENAME}", assets.library_capsule_2x)}`
            : undefined;
        return [
          String(item.appid),
          { title: item.name, game: item.type === STEAM_GAME, cover },
        ];
      }),
  );
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const STEAM_PROFILE_ENV = "STEAM_PROFILE_URL";
/** @type {Record<string, string>} */
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** @param {string} text */
const decodeEntities = (text) =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, name) => {
    if (name[0] !== "#") return ENTITIES[name] ?? match;
    const code =
      name[1].toLowerCase() === "x"
        ? parseInt(name.slice(2), 16)
        : Number(name.slice(1));
    return String.fromCodePoint(code);
  });

/**
 * The day a profile's "last played on" date means: its year, or with none the
 * current one, or last year when that would fall after `today`.
 * @param {string} month a three-letter English month
 * @param {string} date
 * @param {string | undefined} year
 * @param {string} today YYYY-MM-DD
 */
function profileDay(month, date, year, today) {
  const monthIndex = MONTHS.indexOf(month);
  const dayOfMonth = Number(date);
  const dated = (/** @type {number} */ y) => {
    const at = new Date(Date.UTC(y, monthIndex, dayOfMonth));
    if (at.getUTCMonth() !== monthIndex || at.getUTCDate() !== dayOfMonth)
      throw new Error(`not a day of the year: ${month} ${date}`);
    return at.toISOString().slice(0, 10);
  };
  if (year !== undefined) return dated(Number(year));
  const thisYear = Number(today.slice(0, 4));
  const day = dated(thisYear);
  return day > today ? dated(thisYear - 1) : day;
}

/**
 * The games in a public Steam profile page's recent games block (Steam shows
 * up to three), each with its app id, title, total minutes and last played
 * day. Hours on record are rounded to a tenth by Steam, so minutes are too.
 * @param {string} html
 * @param {string} today the UTC day, YYYY-MM-DD
 * @returns {{ appid: string, name: string, minutes: number, lastPlayed: string }[]}
 */
export function profileGames(html, today) {
  const start = html.indexOf('<div class="recent_games">');
  if (html.includes("profile_private_info"))
    throw new Error("the Steam profile is private, so it shows no games");
  // A public profile with nothing played lately simply leaves the block out.
  if (start < 0 && html.includes('class="profile_header')) return [];
  if (start < 0)
    throw new Error(
      "the Steam profile page has no profile header: its markup has changed",
    );
  return html
    .slice(start)
    .split('<div class="recent_game">')
    .slice(1)
    .filter((card) => card.includes('class="game_name"'))
    .map((card) => {
      const name =
        /<div class="game_name">\s*<a [^>]*href="https:\/\/steamcommunity\.com\/app\/(\d+)"[^>]*>([^<]*)<\/a>/.exec(
          card,
        );
      const hours = /([\d,]+(?:\.\d+)?) hrs? on record/.exec(card);
      const played =
        /last played on ([A-Za-z]{3}) (\d{1,2})(?:, (\d{4}))?/.exec(card);
      const inGame = /currently in-game/i.test(card);
      if (!name || !hours || (!played && !inGame))
        throw new Error(
          "a recent game on the Steam profile is not in the form this reads: its name, hours on record and last played date",
        );
      return {
        appid: name[1],
        name: decodeEntities(name[2]).trim(),
        minutes: Math.round(Number(hours[1].replace(/,/g, "")) * 60),
        lastPlayed: inGame
          ? today
          : profileDay(
              played?.[1] ?? "",
              played?.[2] ?? "",
              played?.[3],
              today,
            ),
      };
    });
}

/**
 * The profile URL a --steam-profile names: its own value, or STEAM_PROFILE_URL
 * for the bare flag.
 * @param {string} value
 * @param {Record<string, string | undefined>} [env]
 */
export function profileUrl(value, env = process.env) {
  const url = (value === "" ? env[STEAM_PROFILE_ENV] : value)?.trim();
  if (!url)
    throw new Error(
      `--steam-profile needs a URL, or ${STEAM_PROFILE_ENV} set in the environment`,
    );
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    parsed = undefined;
  }
  if (parsed?.protocol !== "https:" || parsed.hostname !== "steamcommunity.com")
    throw new Error(
      "--steam-profile must be an https://steamcommunity.com profile URL",
    );
  return parsed.href;
}

/** @param {string} url */
async function fetchProfile(url) {
  // Steam words the dates in the page's language, which the parser reads as English.
  const response = await fetch(url, {
    headers: { "accept-language": "en-US,en;q=0.9" },
  });
  if (!response.ok)
    throw new Error(`Steam profile page failed: ${response.status}`);
  return response.text();
}

/** @param {string} id */
const coverFile = (id) =>
  new URL(`../content/covers/games/${id}.avif`, import.meta.url);

/** @param {string} path */
async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT")
      return {};
    throw error;
  }
}

async function steamLocalConfig() {
  const accounts = (await readdir(STEAM_ACCOUNTS).catch(() => [])).filter(
    (dir) => /^\d+$/.test(dir),
  );
  for (const account of accounts) {
    const text = await readFile(
      join(STEAM_ACCOUNTS, account, "config/localconfig.vdf"),
      "utf8",
    ).catch(() => undefined);
    if (text !== undefined) return { account, text };
  }
  return undefined;
}

/** @param {string} path */
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

async function main() {
  const args = process.argv
    .slice(2)
    .map((arg) => (arg === "--steam-profile" ? "--steam-profile=" : arg));
  const { values } = parseArgs({
    args,
    options: {
      "dry-run": { type: "boolean", default: false },
      threshold: { type: "string" },
      logs: { type: "string", multiple: true },
      "year-in-review": { type: "string", multiple: true },
      year: { type: "string" },
      "steam-profile": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const threshold =
    values.threshold === undefined ? THRESHOLD : Number(values.threshold);
  if (!Number.isInteger(threshold) || threshold < 0)
    throw new Error("--threshold must be a whole number of minutes");
  if (values.year !== undefined && !/^\d{4}$/.test(values.year))
    throw new Error("--year must be a four-digit year");

  const original = await readFile(DATA, "utf8");
  const entries = parseGames(original);
  const linkedAppIds = new Set(
    entries.map((entry) => steamAppId(fieldsOf(entry).steam)),
  );

  const profile =
    values["steam-profile"] === undefined
      ? undefined
      : profileUrl(values["steam-profile"]);
  const local = profile ? undefined : await steamLocalConfig();
  const steam = profile
    ? profileGames(
        await fetchProfile(profile),
        new Date().toISOString().slice(0, 10),
      )
    : local
      ? steamPlaytime(local.text)
      : [];
  const details = await steamStoreItems(
    steam
      .filter(
        (app) => app.minutes >= NEW_MINUTES && !linkedAppIds.has(app.appid),
      )
      .map((app) => app.appid),
  );
  const heroicTime = profile
    ? []
    : heroicPlaytime(await readJson(join(HEROIC, "store/timestamp.json")));
  const catalog = profile
    ? new Map()
    : heroicCatalog(
        await readJson(join(HEROIC, "store_cache/gog_library.json")),
        await readJson(join(HEROIC, "store_cache/legendary_library.json")),
      );

  /** @type {Source[]} */
  const sources = [
    ...steam.map((app) => ({
      platform: "Steam",
      ref: app.appid,
      game: false,
      ...details.get(app.appid),
      minutes: app.minutes,
      lastPlayed: app.lastPlayed,
    })),
    ...heroicTime.map((time) => {
      const game = catalog.get(time.appName);
      return {
        platform: game?.platform,
        ref: time.appName,
        title: game?.title,
        cover: game?.cover,
        game: true,
        minutes: time.minutes,
        lastPlayed: time.lastPlayed,
      };
    }),
  ];

  const logs = await readLogs(
    profile ? (values.logs ?? []) : [LOCAL_LOGS, ...(values.logs ?? [])],
  );
  const plan = syncGames(entries, sources, { threshold, logs });
  if (values["year-in-review"]?.length) {
    const reviews = mergeReviews(
      await Promise.all(
        values["year-in-review"].map(async (file) =>
          yearInReview(
            reviewSummary(JSON.parse(await readFile(file, "utf8")), {
              year: values.year,
              fileName: file,
            }),
          ),
        ),
      ),
    );
    const linked = new Set(
      plan.entries.map((entry) => steamAppId(fieldsOf(entry).steam)),
    );
    const review = applyYearInReview(plan.entries, reviews, {
      details: await steamStoreItems(newReviewGames(reviews, linked)),
      lifetime: new Map(
        steam.map((app) => [
          app.appid,
          { minutes: app.minutes, lastPlayed: app.lastPlayed },
        ]),
      ),
    });
    plan.entries = review.entries;
    plan.added.push(...review.added);
    console.log(
      `\nYear in Review (${[...reviews.keys()].sort().join(", ")}): ${review.updated.length} games' played years set`,
    );
    for (const id of review.updated) console.log(`  ${id}`);
    if (review.negative.length) {
      console.log(
        `\nNegative remainder, clamped to 0 (${review.negative.length}):`,
      );
      for (const { id, hours } of review.negative)
        console.log(`  ${id}: ${hours.toFixed(1)} h`);
    }
    if (review.skipped.length) {
      console.log(`\nYear in Review games skipped (${review.skipped.length}):`);
      for (const { title, reason } of review.skipped)
        console.log(`  ${title}: ${reason}`);
    }
  }
  const changed = writeGames(plan.entries) !== original;

  console.log(
    profile
      ? `Steam profile: ${steam.length} recent games`
      : `Steam account ${local?.account ?? "(none)"}: ${steam.length} games played; Heroic: ${heroicTime.length} games played`,
  );
  if (plan.linked.length) {
    console.log(`\nLinked by title (${plan.linked.length}):`);
    for (const { id, ref } of plan.linked)
      console.log(`  ${id} → heroic ${ref}`);
  }
  if (plan.redated.length) {
    console.log(`\nRedated (${plan.redated.length}):`);
    for (const { id, from, to, hours } of plan.redated)
      console.log(
        `  ${id}: ${from ?? "undated"} → ${to}, ${hours[0].toFixed(1)} h → ${hours[1].toFixed(1)} h`,
      );
  }
  if (plan.added.length) {
    console.log(`\nAdded (${plan.added.length}):`);
    for (const { id, title, platform } of plan.added)
      console.log(`  ${id}: ${title} (${platform})`);
  }
  if (plan.skipped.length) {
    console.log(`\nSkipped (${plan.skipped.length}):`);
    for (const { title, minutes, reason } of plan.skipped)
      console.log(`  ${title}: ${minutes} min, ${reason}`);
  }
  console.log(
    `\nUnder ${threshold} minutes more, so left alone: ${plan.ignored} games`,
  );
  console.log(
    `Added ${plan.added.length}, redated ${plan.redated.length}, linked ${plan.linked.length}`,
  );
  if (!changed) {
    console.log("content/games.yaml is already up to date");
    return;
  }
  if (values["dry-run"]) {
    console.log("Dry run: nothing written");
    return;
  }
  await writeFile(DATA, writeGames(plan.entries));
  console.log("Wrote content/games.yaml");
  for (const { id, cover } of plan.added) {
    if (!cover) {
      console.log(`No cover for ${id}`);
      continue;
    }
    const file = coverFile(id);
    if (await exists(file.pathname)) continue;
    await saveCover(cover, file);
    console.log(`Saved content/covers/games/${id}.avif`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
