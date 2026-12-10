import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { slug, today } from "./book.mjs";

const MOVIES = new URL("../content/movies.yaml", import.meta.url);
const TV = new URL("../content/tv.yaml", import.meta.url);
const COVER_WIDTH = 480;
/** Viewings this close to one already recorded are the same watch. */
export const WINDOW_DAYS = 7;
/** The date a bulk import stamped on Plex plays whose real date is lost. */
export const BULK_DATE = "2025-03-10";
/** A season with fewer episodes is a partial library, not a season. */
const MIN_EPISODES = 2;
const PAGE = 500;
const DAY = 86_400_000;

const MOVIE_FIELDS = ["id", "title", "year", "shelf", "watched", "tmdb"];
const TV_FIELDS = [
  "id",
  "series",
  "season",
  "episodes",
  "year",
  "shelf",
  "started",
  "finished",
  "tmdb",
];

const usage = `Usage: node scripts/watched.mjs [--dry-run]

Syncs content/movies.yaml and content/tv.yaml with what Plex and Jellyfin
record as watched by the user. Only completed plays count. A new movie or
season is added with its poster saved to content/covers/<movies|tv>/<id>.avif.
Entries with hidden: true are never changed. Either server may be left out.

  --dry-run  print the changes without writing them or saving posters

Environment (never written to the repo):
  PLEX_URL, PLEX_TOKEN            Plex server, e.g. http://host:32400, and token
  JELLYFIN_URL, JELLYFIN_TOKEN    Jellyfin server and API key
  JELLYFIN_USER                   Jellyfin user name (default "carter")`;

/** @typedef {{ server: "plex" | "jellyfin", path: string }} Poster */
/** @typedef {{ server: "plex" | "jellyfin", tmdb?: string, title: string, year?: number, date: string, poster?: Poster }} View */
/** @typedef {{ name: string, year?: number, tmdb?: string }} Show */
/** @typedef {{ show: Show, season: number, episode?: number, source: "plex" | "jellyfin", date?: string, poster?: Poster }} Ref */
/** @typedef {{ lines: string[] }} Entry */

/** @param {string | undefined} text */
const norm = (text) =>
  (text ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** @param {string} title */
export const seriesName = (title) => title.replace(/\s*\(\d{4}\)$/, "");

/** @param {string} date */
const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / DAY;

/** @param {number | string} seconds */
const dayOfUnix = (seconds) => today(new Date(Number(seconds) * 1000));

/** @param {{ id?: string }[] | undefined} guids */
const tmdbOf = (guids) =>
  (guids ?? [])
    .map((guid) => guid.id)
    .find((id) => id?.startsWith("tmdb://"))
    ?.slice("tmdb://".length);

/**
 * Adds each date not within WINDOW_DAYS of one already watched, earliest first,
 * so a film watched over several evenings is one watch.
 * @param {string[]} watched
 * @param {string[]} dates
 */
export function absorb(watched, dates) {
  const kept = [...watched];
  for (const date of [...new Set(dates)].sort()) {
    if (
      kept.every(
        (seen) => Math.abs(dayNumber(seen) - dayNumber(date)) > WINDOW_DAYS,
      )
    )
      kept.push(date);
  }
  return kept.sort();
}

/**
 * Splits a yaml file into entries, each kept as its own lines so that writing
 * them back changes nothing the sync does not touch.
 * @param {string} text
 * @returns {Entry[]}
 */
export function parseEntries(text) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  /** @type {Entry[]} */
  const entries = [];
  for (const line of lines) {
    if (line.startsWith("- id: ")) entries.push({ lines: [line] });
    else if (entries.at(-1)) entries.at(-1)?.lines.push(line);
    else throw new Error(`yaml must start with "- id:", not "${line}"`);
  }
  return entries;
}

/** @param {Entry[]} entries */
export function writeEntries(entries) {
  return entries
    .map((entry) => entry.lines.map((line) => `${line}\n`).join(""))
    .join("");
}

/** @param {string} raw */
function scalar(raw) {
  if (raw.startsWith('"') || raw.startsWith("[")) return JSON.parse(raw);
  if (raw === "true" || raw === "false") return raw === "true";
  if (/^-?\d+$/.test(raw)) return Number(raw);
  return raw;
}

/**
 * The entry's fields as values.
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

/** @param {unknown} value */
const render = (value) =>
  Array.isArray(value)
    ? `[${value.map((item) => JSON.stringify(item)).join(", ")}]`
    : typeof value === "string"
      ? JSON.stringify(value)
      : String(value);

/**
 * Sets one field in place, or inserts it after the fields before it in
 * `order`. Any other line is left as it was.
 * @param {Entry} entry
 * @param {string} key
 * @param {unknown} value
 * @param {string[]} order
 */
export function setField(entry, key, value, order) {
  const line = `  ${key}: ${render(value)}`;
  const at = entry.lines.findIndex((text) => text.startsWith(`  ${key}: `));
  if (at >= 0) {
    entry.lines[at] = line;
    return;
  }
  const before = order.slice(0, order.indexOf(key));
  let after = 0;
  entry.lines.forEach((text, index) => {
    const match = /^ {2}(\w+): /.exec(text);
    if (match && before.includes(match[1])) after = index;
  });
  entry.lines.splice(after + 1, 0, line);
}

/**
 * @param {Record<string, unknown>} fields
 * @param {string[]} order
 * @returns {Entry}
 */
export function newEntry(fields, order) {
  const lines = [`- id: ${fields.id}`];
  for (const key of order.slice(1))
    if (fields[key] !== undefined)
      lines.push(`  ${key}: ${render(fields[key])}`);
  return { lines };
}

/**
 * @param {string} id
 * @param {Set<string>} taken
 */
function uniqueId(id, taken) {
  if (!taken.has(id)) return id;
  let n = 2;
  while (taken.has(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}

/**
 * Whether the entries that were already in the file come out in another order.
 * @param {Entry[]} sorted
 * @param {Entry[]} existing
 */
const reorderedBy = (sorted, existing) =>
  sorted
    .filter((entry) => existing.includes(entry))
    .some((entry, at) => entry !== existing[at]);

/** Newest first; undated last; ties keep their existing order. */
/** @param {Entry[]} entries @param {(entry: Entry) => string} dateOf */
function newestFirst(entries, dateOf) {
  return entries.toSorted((a, b) => {
    const [x, y] = [dateOf(b), dateOf(a)];
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** @param {View} view */
const titleKey = (view) => `${norm(view.title)}|${view.year ?? ""}`;

/**
 * Plex's movie history: one entry per completed play. The history carries no
 * ids, so each play is matched to its movie in the library by the rating key
 * in its thumb path.
 * @param {any[]} history
 * @param {any[]} library the movie library, with GUIDs
 * @returns {View[]}
 */
export function plexMovieViews(history, library = []) {
  const byKey = new Map(
    library.map((movie) => [String(movie.ratingKey), movie]),
  );
  return history.map((item) => {
    const movie = byKey.get(
      /\/library\/metadata\/(\d+)\//.exec(item.thumb ?? "")?.[1] ?? "",
    );
    return {
      server: "plex",
      tmdb: tmdbOf(movie?.Guid),
      title: item.title ?? movie?.title ?? "",
      year: movie?.year,
      date: dayOfUnix(item.viewedAt),
      poster: item.thumb ? { server: "plex", path: item.thumb } : undefined,
    };
  });
}

/**
 * Jellyfin keeps only the last play of an item, and only while it is Played.
 * @param {any[]} items
 * @returns {View[]}
 */
export function jellyfinMovieViews(items) {
  return items
    .filter((item) => item.UserData?.Played && item.UserData.LastPlayedDate)
    .map((item) => ({
      server: "jellyfin",
      tmdb: item.ProviderIds?.Tmdb,
      title: item.Name,
      year: item.ProductionYear,
      date: today(new Date(item.UserData.LastPlayedDate)),
      poster: item.ImageTags?.Primary
        ? { server: "jellyfin", path: item.Id }
        : undefined,
    }));
}

/**
 * One movie per TMDB id, or per title and year where a view lacks an id.
 * @param {View[]} views
 */
export function movieGroups(views) {
  const tmdbByTitle = new Map();
  for (const view of views)
    if (view.tmdb) tmdbByTitle.set(titleKey(view), view.tmdb);
  /** @type {Map<string, { key: string, tmdb?: string, title: string, year?: number, dates: string[], poster?: Poster }>} */
  const groups = new Map();
  for (const view of views) {
    const tmdb = view.tmdb ?? tmdbByTitle.get(titleKey(view));
    const key = `movie:${tmdb ? `tmdb:${tmdb}` : titleKey(view)}`;
    const group = groups.get(key) ?? {
      key,
      tmdb,
      title: view.title,
      year: view.year,
      dates: [],
    };
    group.dates.push(view.date);
    group.poster ??= view.poster;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * @param {Entry} entry
 * @param {{ tmdb?: string, title: string, year?: number }} group
 */
function movieMatches(entry, group) {
  const fields = fieldsOf(entry);
  const id = /\/movie\/(\d+)/.exec(fields.tmdb ?? "")?.[1];
  if (group.tmdb && id) return id === group.tmdb;
  return (
    norm(fields.title) === norm(group.title) &&
    (group.year === undefined || fields.year === group.year)
  );
}

/**
 * Works out what the views change in movies.yaml.
 * @param {string} text
 * @param {View[]} views
 * @param {{ skip?: Set<string> }} [options] keys whose poster could not be saved
 */
export function syncMovies(text, views, { skip = new Set() } = {}) {
  const entries = parseEntries(text);
  const existing = [...entries];
  const taken = new Set(entries.map((entry) => fieldsOf(entry).id));
  /** @type {{ kind: "add" | "watch", id: string, title: string, dates: string[] }[]} */
  const changes = [];
  /** @type {{ key: string, id: string, title: string, year?: number, poster: Poster, folder: "movies" }[]} */
  const added = [];
  /** @type {string[]} */
  const skipped = [];

  for (const group of movieGroups(views)) {
    const matches = entries.filter((entry) => movieMatches(entry, group));
    if (matches.some((entry) => fieldsOf(entry).hidden === true)) continue;
    const [entry] = matches;
    if (entry) {
      const fields = fieldsOf(entry);
      const was = fields.watched ?? [];
      const watched = absorb(was, group.dates);
      const dates = watched.filter((date) => !was.includes(date));
      if (dates.length > 0) {
        setField(entry, "watched", watched, MOVIE_FIELDS);
        changes.push({
          kind: "watch",
          id: fields.id,
          title: fields.title,
          dates,
        });
      }
      continue;
    }
    if (!group.tmdb) {
      skipped.push(`${group.title}: no TMDB id`);
      continue;
    }
    if (!group.poster) {
      skipped.push(`${group.title}: no poster on the server`);
      continue;
    }
    if (skip.has(group.key)) continue;
    const id = uniqueId(
      slug(group.title) + (group.year ? `-${group.year}` : ""),
      taken,
    );
    taken.add(id);
    const dates = absorb([], group.dates);
    entries.push(
      newEntry(
        {
          id,
          title: group.title,
          year: group.year,
          shelf: "finished",
          watched: dates,
          tmdb: `https://www.themoviedb.org/movie/${group.tmdb}`,
        },
        MOVIE_FIELDS,
      ),
    );
    added.push({
      key: group.key,
      id,
      title: group.title,
      year: group.year,
      poster: group.poster,
      folder: "movies",
    });
    changes.push({ kind: "add", id, title: group.title, dates });
  }

  const sorted = newestFirst(entries, (entry) => {
    const watched = fieldsOf(entry).watched ?? [];
    return watched.at(-1) ?? "";
  });
  const reordered = reorderedBy(sorted, existing);
  return {
    text: writeEntries(sorted),
    changes,
    added,
    skipped,
    reordered,
  };
}

/**
 * Plex's library and history, reduced to what a season needs. Specials
 * (season 0) and anything not numbered are not part of a season.
 * @param {{ shows?: any[], seasons?: any[], episodes?: any[], plays?: any[] }} data
 * @returns {{ library: Ref[], plays: Ref[], posters: Ref[] }}
 */
export function plexTv({
  shows = [],
  seasons = [],
  episodes = [],
  plays = [],
}) {
  const known = new Map(
    shows.map((show) => [
      String(show.ratingKey),
      {
        name: seriesName(show.title),
        year: show.year,
        tmdb: tmdbOf(show.Guid),
      },
    ]),
  );
  /** @param {string | number | undefined} key @param {string | undefined} title */
  const showOf = (key, title) =>
    known.get(String(key)) ?? {
      name: seriesName(title ?? ""),
      year: undefined,
    };
  const numbered = (/** @type {any} */ item) =>
    Number.isInteger(item.parentIndex) &&
    item.parentIndex > 0 &&
    Number.isInteger(item.index);
  const of = (/** @type {any} */ item) => ({
    show: showOf(item.grandparentRatingKey, item.grandparentTitle),
    season: item.parentIndex,
    episode: item.index,
    source: /** @type {const} */ ("plex"),
  });
  return {
    library: episodes.filter(numbered).map(of),
    plays: plays
      .filter(numbered)
      .map((item) => ({ ...of(item), date: dayOfUnix(item.viewedAt) })),
    posters: seasons
      .filter((season) => season.thumb && season.index > 0)
      .map((season) => ({
        show: showOf(season.parentRatingKey, season.parentTitle),
        season: season.index,
        source: /** @type {const} */ ("plex"),
        poster: { server: /** @type {const} */ ("plex"), path: season.thumb },
      })),
  };
}

/**
 * Jellyfin's series, seasons and episodes, reduced as plexTv does. Missing and
 * virtual episodes are not in the library.
 * @param {{ series?: any[], seasons?: any[], episodes?: any[] }} data
 * @returns {{ library: Ref[], plays: Ref[], posters: Ref[] }}
 */
export function jellyfinTv({ series = [], seasons = [], episodes = [] }) {
  const known = new Map(
    series.map((show) => [
      show.Id,
      {
        name: seriesName(show.Name),
        year: show.ProductionYear,
        tmdb: show.ProviderIds?.Tmdb,
      },
    ]),
  );
  /** @param {{ SeriesId?: string, SeriesName?: string }} item */
  const showOf = (item) =>
    known.get(item.SeriesId) ?? { name: seriesName(item.SeriesName ?? "") };
  const numbered = (/** @type {any} */ item) =>
    Number.isInteger(item.ParentIndexNumber) && item.ParentIndexNumber > 0;
  const library = episodes.filter(
    (item) =>
      numbered(item) &&
      !item.IsMissing &&
      item.LocationType !== "Virtual" &&
      Number.isInteger(item.IndexNumber),
  );
  return {
    library: library.map((item) => ({
      show: showOf(item),
      season: item.ParentIndexNumber,
      episode: item.IndexNumber,
      source: "jellyfin",
    })),
    plays: library
      .filter((item) => item.UserData?.Played)
      .map((item) => ({
        show: showOf(item),
        season: item.ParentIndexNumber,
        episode: item.IndexNumber,
        source: "jellyfin",
        date: item.UserData.LastPlayedDate
          ? today(new Date(item.UserData.LastPlayedDate))
          : undefined,
      })),
    posters: seasons
      .filter(
        (season) =>
          Number.isInteger(season.IndexNumber) &&
          season.IndexNumber > 0 &&
          season.ImageTags?.Primary,
      )
      .map((season) => ({
        show: showOf(season),
        season: season.IndexNumber,
        source: "jellyfin",
        poster: { server: "jellyfin", path: season.Id },
      })),
  };
}

/**
 * Each season of the library, complete when every episode in the library is
 * played. Plays from either server count, and dates ignore the bulk import.
 * @param {{ library: Ref[], plays: Ref[], posters: Ref[] }} parts
 */
export function seasonsOf({ library, plays, posters }) {
  const tmdbByName = new Map();
  for (const record of [...library, ...plays, ...posters])
    if (record.show.tmdb)
      tmdbByName.set(norm(record.show.name), record.show.tmdb);

  /** @type {Map<string, { key: string, name: string, year?: number, tmdb?: string, season: number, libraryEpisodes: Set<number>, plays: Ref[], poster?: Poster }>} */
  const groups = new Map();
  /** @param {Ref} record */
  const groupOf = (record) => {
    const tmdb = record.show.tmdb ?? tmdbByName.get(norm(record.show.name));
    const key = `${tmdb ? `tmdb:${tmdb}` : `name:${norm(record.show.name)}`}#${record.season}`;
    if (!groups.has(key))
      groups.set(key, {
        key,
        name: record.show.name,
        year: record.show.year,
        tmdb,
        season: record.season,
        libraryEpisodes: new Set(),
        plays: [],
      });
    const group = groups.get(key);
    if (group) {
      group.year ??= record.show.year;
      group.tmdb ??= tmdb;
    }
    return group;
  };

  for (const record of library)
    groupOf(record)?.libraryEpisodes.add(record.episode ?? 0);
  for (const record of plays) groupOf(record)?.plays.push(record);
  const plexFirst = [...posters].sort(
    (a, b) => Number(b.source === "plex") - Number(a.source === "plex"),
  );
  for (const record of plexFirst) {
    const group = groupOf(record);
    if (group) group.poster ??= record.poster;
  }

  return [...groups.values()].map((group) => {
    const played = new Set(group.plays.map((play) => play.episode));
    const complete =
      group.libraryEpisodes.size > 0 &&
      [...group.libraryEpisodes].every((episode) => played.has(episode));
    const dates = group.plays
      .filter(
        (play) =>
          play.date && !(play.source === "plex" && play.date === BULK_DATE),
      )
      .map((play) => play.date ?? "")
      .sort();
    return {
      key: group.key,
      name: group.name,
      year: group.year,
      tmdb: group.tmdb,
      season: group.season,
      total: new Set([...group.libraryEpisodes, ...played]).size,
      complete,
      started: complete ? dates[0] : undefined,
      finished: complete ? dates.at(-1) : undefined,
      poster: group.poster,
    };
  });
}

/**
 * @param {Entry} entry
 * @param {{ tmdb?: string, name: string, season: number }} season
 */
function seasonMatches(entry, season) {
  const fields = fieldsOf(entry);
  const [, id, number] =
    /\/tv\/(\d+)\/season\/(\d+)/.exec(fields.tmdb ?? "") ?? [];
  if (season.tmdb && id)
    return id === season.tmdb && Number(number) === season.season;
  return (
    fields.season === season.season &&
    norm(seriesName(fields.series ?? "")) === norm(season.name)
  );
}

/**
 * Works out what the seasons change in tv.yaml. A complete season that the
 * file lacks is added; a watching one is finished; an undated one takes its
 * dates. Nothing else in an existing entry changes.
 * @param {string} text
 * @param {ReturnType<typeof seasonsOf>} seasons
 * @param {{ skip?: Set<string> }} [options] keys whose poster could not be saved
 */
export function syncSeasons(text, seasons, { skip = new Set() } = {}) {
  const entries = parseEntries(text);
  const existing = [...entries];
  const taken = new Set(entries.map((entry) => fieldsOf(entry).id));
  /** @type {{ kind: "finish" | "date" | "add", id: string, label: string, dates?: [string, string] }[]} */
  const changes = [];
  /** @type {{ key: string, id: string, poster: Poster, folder: "tv" }[]} */
  const added = [];
  /** @type {string[]} */
  const skipped = [];

  for (const season of seasons) {
    if (season.total < MIN_EPISODES) continue;
    const label = `${season.name} season ${season.season}`;
    const matches = entries.filter((entry) => seasonMatches(entry, season));
    if (matches.some((entry) => fieldsOf(entry).hidden === true)) continue;
    const [entry] = matches;
    if (entry) {
      if (!season.complete) continue;
      const fields = fieldsOf(entry);
      const was = entry.lines.join("\n");
      if (fields.shelf === "watching")
        setField(entry, "shelf", "finished", TV_FIELDS);
      if (!fields.started && !fields.finished && season.started) {
        setField(entry, "started", season.started, TV_FIELDS);
        setField(entry, "finished", season.finished, TV_FIELDS);
      }
      if (entry.lines.join("\n") !== was) {
        changes.push({
          kind: fields.shelf === "watching" ? "finish" : "date",
          id: fields.id,
          label,
          dates: season.started
            ? [season.started, season.finished ?? season.started]
            : undefined,
        });
      }
      continue;
    }
    if (!season.complete) continue;
    if (!season.tmdb) {
      skipped.push(`${label}: no TMDB id`);
      continue;
    }
    if (season.year === undefined) {
      skipped.push(`${label}: no series year`);
      continue;
    }
    if (!season.poster) {
      skipped.push(`${label}: no poster on the server`);
      continue;
    }
    if (skip.has(season.key)) continue;
    const id = uniqueId(`${slug(season.name)}-season-${season.season}`, taken);
    taken.add(id);
    entries.push(
      newEntry(
        {
          id,
          series: season.name,
          season: season.season,
          episodes: season.total,
          year: season.year,
          shelf: "finished",
          started: season.started,
          finished: season.finished,
          tmdb: `https://www.themoviedb.org/tv/${season.tmdb}/season/${season.season}`,
        },
        TV_FIELDS,
      ),
    );
    added.push({ key: season.key, id, poster: season.poster, folder: "tv" });
    changes.push({
      kind: "add",
      id,
      label,
      dates: season.started
        ? [season.started, season.finished ?? season.started]
        : undefined,
    });
  }

  const sorted = newestFirst(
    entries,
    (entry) => fieldsOf(entry).finished ?? "",
  );
  const reordered = reorderedBy(sorted, existing);
  return { text: writeEntries(sorted), changes, added, skipped, reordered };
}

/**
 * @param {string} base
 * @param {string} path
 */
const at = (base, path) =>
  new URL(path.replace(/^\//, ""), base.endsWith("/") ? base : `${base}/`);

/**
 * @param {{ server: "plex" | "jellyfin", path: string }} poster
 * @param {{ plex?: PlexConfig, jellyfin?: JellyfinConfig }} config
 */
export function posterUrl(poster, config) {
  if (poster.server === "plex") {
    const url = at(config.plex?.url ?? "", "photo/:/transcode");
    url.searchParams.set("width", "600");
    url.searchParams.set("height", "900");
    url.searchParams.set("minSize", "1");
    url.searchParams.set("url", poster.path);
    return url;
  }
  const url = at(
    config.jellyfin?.url ?? "",
    `Items/${poster.path}/Images/Primary`,
  );
  url.searchParams.set("maxWidth", "600");
  url.searchParams.set("format", "jpg");
  return url;
}

/** @typedef {{ url: string, token: string }} PlexConfig */
/** @typedef {{ url: string, token: string, user: string }} JellyfinConfig */

/** @param {{ plex?: PlexConfig, jellyfin?: JellyfinConfig }} config */
export function configFrom(env = process.env) {
  return {
    plex:
      env.PLEX_URL && env.PLEX_TOKEN
        ? { url: env.PLEX_URL, token: env.PLEX_TOKEN }
        : undefined,
    jellyfin:
      env.JELLYFIN_URL && env.JELLYFIN_TOKEN
        ? {
            url: env.JELLYFIN_URL,
            token: env.JELLYFIN_TOKEN,
            user: env.JELLYFIN_USER || "carter",
          }
        : undefined,
  };
}

/**
 * @param {string} base
 * @param {string} path
 * @param {Record<string, string | number>} params
 * @param {Record<string, string>} headers
 */
async function getJson(base, path, params, headers) {
  const url = at(base, path);
  for (const [key, value] of Object.entries(params))
    url.searchParams.set(key, String(value));
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
  });
  if (!response.ok)
    throw new Error(`${response.status} from ${url.origin}${url.pathname}`);
  return response.json();
}

/**
 * Every item of a Plex container, a page at a time.
 * @param {PlexConfig} plex
 * @param {string} path
 * @param {Record<string, string | number>} params
 */
async function plexAll(plex, path, params) {
  /** @type {any[]} */
  const items = [];
  for (let start = 0; ;) {
    const json = await getJson(
      plex.url,
      path,
      {
        ...params,
        "X-Plex-Container-Start": start,
        "X-Plex-Container-Size": PAGE,
      },
      { "X-Plex-Token": plex.token },
    );
    const container = json.MediaContainer ?? {};
    const page = container.Metadata ?? container.Directory ?? [];
    items.push(...page);
    start += page.length;
    const total = container.totalSize ?? container.size;
    if (
      page.length === 0 ||
      (total === undefined ? page.length < PAGE : start >= total)
    )
      return items;
  }
}

/** @param {PlexConfig} plex */
export async function readPlex(plex) {
  const sections = await plexAll(plex, "/library/sections", {});
  const movies = [];
  const shows = [];
  const seasons = [];
  const episodes = [];
  for (const section of sections) {
    const path = `/library/sections/${section.key}/all`;
    if (section.type === "movie")
      movies.push(...(await plexAll(plex, path, { type: 1, includeGuids: 1 })));
    if (section.type !== "show") continue;
    shows.push(...(await plexAll(plex, path, { type: 2, includeGuids: 1 })));
    seasons.push(...(await plexAll(plex, path, { type: 3 })));
    episodes.push(...(await plexAll(plex, path, { type: 4 })));
  }
  // The history's type parameter does not filter, so split it by each entry.
  const history = await plexAll(plex, "/status/sessions/history/all", {
    accountID: 1,
  });
  return {
    movies,
    movieHistory: history.filter((item) => item.type === "movie"),
    plays: history.filter((item) => item.type === "episode"),
    shows,
    seasons,
    episodes,
  };
}

/**
 * @param {JellyfinConfig} jellyfin
 * @param {string} path
 * @param {Record<string, string | number | boolean>} params
 */
async function jellyfinAll(jellyfin, path, params) {
  const headers = { Authorization: `MediaBrowser Token="${jellyfin.token}"` };
  /** @type {any[]} */
  const items = [];
  for (let start = 0; ;) {
    const json = await getJson(
      jellyfin.url,
      path,
      { ...params, StartIndex: start, Limit: PAGE },
      headers,
    );
    const page = json.Items ?? [];
    items.push(...page);
    start += page.length;
    if (page.length === 0 || start >= (json.TotalRecordCount ?? 0))
      return items;
  }
}

/** @param {JellyfinConfig} jellyfin */
export async function readJellyfin(jellyfin) {
  const headers = { Authorization: `MediaBrowser Token="${jellyfin.token}"` };
  const users = await getJson(jellyfin.url, "/Users", {}, headers);
  const me = users.find(
    (/** @type {{ Name: string }} */ user) =>
      user.Name.toLowerCase() === jellyfin.user.toLowerCase(),
  );
  if (!me) throw new Error(`No Jellyfin user named ${jellyfin.user}`);
  const items = (/** @type {string} */ type) =>
    jellyfinAll(jellyfin, `/Users/${me.Id}/Items`, {
      IncludeItemTypes: type,
      Recursive: true,
      Fields: "ProviderIds,ProductionYear",
    });
  return {
    movies: await items("Movie"),
    series: await items("Series"),
    seasons: await items("Season"),
    episodes: await items("Episode"),
  };
}

/**
 * @param {Poster} poster
 * @param {{ plex?: PlexConfig, jellyfin?: JellyfinConfig }} config
 */
async function downloadPoster(poster, config) {
  const headers =
    poster.server === "plex"
      ? { "X-Plex-Token": config.plex?.token ?? "" }
      : {
          Authorization: `MediaBrowser Token="${config.jellyfin?.token ?? ""}"`,
        };
  const response = await fetch(posterUrl(poster, config), { headers });
  if (!response.ok) throw new Error(`poster ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Converts a poster the way book covers are converted, and stores it.
 * @param {Buffer} buffer
 * @param {URL} file
 */
export async function saveCoverBuffer(buffer, file) {
  await mkdir(new URL(".", file), { recursive: true });
  await sharp(buffer)
    .resize({ width: COVER_WIDTH, withoutEnlargement: true })
    .avif({ quality: 60 })
    .toFile(file.pathname);
}

/**
 * @param {string} folder
 * @param {string} id
 */
const coverFile = (folder, id) =>
  new URL(`../content/covers/${folder}/${id}.avif`, import.meta.url);

/** @param {unknown} error */
const message = (error) =>
  error instanceof Error ? error.message : String(error);

/** @param {{ kind: string, id?: string, title?: string, label?: string, dates?: string[] }} change */
function describe(change) {
  const name = change.label ?? change.title ?? change.id ?? "";
  if (change.kind === "add")
    return `+ ${name}${change.dates?.length ? ` (${change.dates.join(", ")})` : ""}`;
  if (change.kind === "watch")
    return `~ ${name}: watched ${change.dates?.join(", ")}`;
  if (change.kind === "finish")
    return `~ ${name}: finished${change.dates ? ` (${change.dates.join(" to ")})` : ""}`;
  return `~ ${name}: dated ${change.dates?.join(" to ")}`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const dryRun = values["dry-run"];
  const config = configFrom();
  if (!config.plex)
    console.log("Plex: skipped, PLEX_URL and PLEX_TOKEN are not both set");
  if (!config.jellyfin)
    console.log(
      "Jellyfin: skipped, JELLYFIN_URL and JELLYFIN_TOKEN are not both set",
    );
  if (!config.plex && !config.jellyfin)
    throw new Error("Neither server is configured; see --help");

  const plex = config.plex && (await readPlex(config.plex));
  const jellyfin = config.jellyfin && (await readJellyfin(config.jellyfin));
  if (plex)
    console.log(
      `Plex: ${plex.movieHistory.length} movie plays, ${plex.plays.length} episode plays, ${plex.episodes.length} episodes`,
    );
  if (jellyfin)
    console.log(
      `Jellyfin: ${jellyfin.movies.length} movies, ${jellyfin.episodes.length} episodes`,
    );

  const views = [
    ...(plex ? plexMovieViews(plex.movieHistory, plex.movies) : []),
    ...(jellyfin ? jellyfinMovieViews(jellyfin.movies) : []),
  ];
  const parts = [
    plex &&
      plexTv({
        shows: plex.shows,
        seasons: plex.seasons,
        episodes: plex.episodes,
        plays: plex.plays,
      }),
    jellyfin &&
      jellyfinTv({
        series: jellyfin.series,
        seasons: jellyfin.seasons,
        episodes: jellyfin.episodes,
      }),
  ].filter(Boolean);
  const tvInput = {
    library: parts.flatMap((part) => part.library),
    plays: parts.flatMap((part) => part.plays),
    posters: parts.flatMap((part) => part.posters),
  };
  const seasons = seasonsOf(tvInput);

  const movieText = await readFile(MOVIES, "utf8");
  const tvText = await readFile(TV, "utf8");
  let movies = syncMovies(movieText, views);
  let tv = syncSeasons(tvText, seasons);

  /** @type {Map<string, Buffer>} */
  const covers = new Map();
  if (!dryRun) {
    const failed = new Set();
    for (const { key, id, poster } of [...movies.added, ...tv.added]) {
      try {
        covers.set(key, await downloadPoster(poster, config));
      } catch (error) {
        failed.add(key);
        console.log(`Skipped ${id}: its poster failed (${message(error)})`);
      }
    }
    if (failed.size > 0) {
      movies = syncMovies(movieText, views, { skip: failed });
      tv = syncSeasons(tvText, seasons, { skip: failed });
    }
  }

  for (const [file, result] of [
    ["movies.yaml", movies],
    ["tv.yaml", tv],
  ]) {
    for (const change of result.changes) console.log(describe(change));
    for (const reason of result.skipped) console.log(`Skipped ${reason}`);
    if (result.reordered) console.log(`Reorders ${file}`);
  }

  const written = [];
  if (!dryRun) {
    if (movies.text !== movieText) {
      await writeFile(MOVIES, movies.text);
      written.push("content/movies.yaml");
    }
    if (tv.text !== tvText) {
      await writeFile(TV, tv.text);
      written.push("content/tv.yaml");
    }
    for (const { key, id, folder } of [...movies.added, ...tv.added]) {
      const buffer = covers.get(key);
      if (!buffer) continue;
      await saveCoverBuffer(buffer, coverFile(folder, id));
      written.push(`content/covers/${folder}/${id}.avif`);
    }
  }
  for (const path of written) console.log(`Wrote ${path}`);

  const viewings = movies.changes.reduce(
    (total, change) => total + ("dates" in change ? change.dates.length : 0),
    0,
  );
  const finished = tv.changes.filter(
    (change) => change.kind === "finish",
  ).length;
  const dated = tv.changes.filter((change) => change.kind === "date").length;
  const summary = `${movies.added.length} movies added, ${viewings} viewings added, ${tv.added.length} seasons added, ${finished} seasons finished, ${dated} seasons dated`;
  console.log(`${dryRun ? "Dry run" : "Done"}: ${summary}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(message(error));
    process.exit(1);
  });
}
