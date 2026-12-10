import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { slug, today } from "./book.mjs";
import { steamStoreItems } from "./games.mjs";
import { absorb, WINDOW_DAYS } from "./watched.mjs";

const COVER_WIDTH = 480;
const USER_AGENT = "media-diet-add/1.0";
const ITUNES = "https://itunes.apple.com/search";
const TVMAZE = "https://api.tvmaze.com";
const WIKIDATA = "https://www.wikidata.org/w/api.php";
const STEAM_SEARCH = "https://store.steampowered.com/api/storesearch/";
const STEAM_APP = "https://store.steampowered.com/app/";
const COMMONS = "https://commons.wikimedia.org/wiki/Special:FilePath/";
const TMDB_MOVIE = "https://www.themoviedb.org/movie/";
const TMDB_TV = "https://www.themoviedb.org/tv/";

/** @typedef {"movie" | "tv" | "game"} Kind */
const KINDS = /** @type {Kind[]} */ (["movie", "tv", "game"]);
/** Each kind's list file, and the folder its covers go in under content/covers. */
const PLACES = {
  movie: { file: "movies.yaml", folder: "movies" },
  tv: { file: "tv.yaml", folder: "tv" },
  game: { file: "games.yaml", folder: "games" },
};
/** The order each file writes an entry's fields in. */
const ORDER = {
  movie: ["id", "title", "year", "shelf", "watched", "tmdb"],
  tv: [
    "id",
    "series",
    "season",
    "episodes",
    "year",
    "shelf",
    "started",
    "finished",
    "tmdb",
  ],
  game: [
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
  ],
};
/** The options each kind takes; `pick` and `dry-run` are for all. */
const ALLOWED = {
  movie: ["year", "date", "watching", "cover"],
  tv: ["season", "date", "started", "watching", "cover"],
  game: ["platform", "hours", "date", "finished", "playing", "steam", "cover"],
};
const OPTION_NAMES = [
  "year",
  "season",
  "date",
  "started",
  "watching",
  "platform",
  "hours",
  "finished",
  "playing",
  "steam",
  "cover",
];

const usage = `Usage:
  node scripts/add.mjs movie "<title>" [--year=YYYY] [--date=YYYY-MM-DD] [--watching] [--cover=URL|path] [--pick=N] [--dry-run]
  node scripts/add.mjs tv "<series>" --season=N [--date=YYYY-MM-DD] [--started=YYYY-MM-DD] [--watching] [--cover=URL|path] [--pick=N] [--dry-run]
  node scripts/add.mjs game "<title>" [--platform=NAME] [--hours=N] [--date=YYYY-MM-DD] [--finished] [--playing] [--steam=APPID] [--cover=URL|path] [--pick=N] [--dry-run]

Adds a movie, TV season or game to the media diet, from keyless public
catalogues (iTunes, TVmaze, the Steam store, Wikidata). Its entry goes in
content/movies.yaml, content/tv.yaml or content/games.yaml, and its cover in
content/covers/<movies|tv|games>/<id>.avif. Something already there is updated
instead: a movie gets the date as a viewing, a season moves to finished, and a
game gets the hours added to the date's year.

  --year      the release year, when the lookup has more than one title
  --date      when it was watched, finished or played; today by default
  --watching  a movie or season in progress, not yet finished; with a season,
              --date then means when it started
  --started   when a season started
  --season    the season number (tv only)
  --platform  where a game was played; Steam is looked up first when this is
              left out or is Steam, and any other platform is required
  --hours     hours played that day, added to the year's total
  --finished  a game beaten or played through
  --playing   a game in progress, which also shows it under Currently consuming
  --steam     the Steam app id, which skips the search
  --cover     the cover to save, as a URL or a local file, in place of the
              catalogue's
  --pick      take the Nth result rather than the first
  --dry-run   print the entry and cover without writing either`;

/** @typedef {{ id: string, lines: string[] }} Entry */
/** @typedef {{ title: string, year?: number, cover?: string, platform?: string, steam?: string }} Candidate */
/** @typedef {{ id: string, title: string, year: number, tmdb?: string }} Movie */
/** @typedef {{ id: string, series: string, season: number, episodes?: number, year?: number, tmdb?: string }} Season */
/** @typedef {{ id: string, title: string, platform: string, steam?: string }} Game */
/** @typedef {{ yaml: string, entry: string, id: string, added: boolean, was?: string, note?: string }} Plan */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** @param {string} date */
export const isDay = (date) =>
  DATE.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));

/** @param {string | undefined} date */
const yearNumber = (date) => (date ? Number(date.slice(0, 4)) : undefined);

/** The later of two yaml dates, which order as text. */
const later = (/** @type {string | undefined} */ a, /** @type {string} */ b) =>
  a === undefined || a < b ? b : a;

/** @param {number} hours */
const tenths = (hours) => Math.round(hours * 10) / 10;

/** @param {string} text */
const quote = (text) => JSON.stringify(text);

/** @param {string} key @param {unknown} value */
export function render(key, value) {
  if (Array.isArray(value)) return `[${value.map(quote).join(", ")}]`;
  if (key === "hours" || key === "earlier") return Number(value).toFixed(1);
  if (typeof value === "string")
    return key === "id" || key === "shelf" ? value : quote(value);
  return String(value);
}

/**
 * Splits a yaml file into its entries, each kept as its own lines so that
 * writing them back changes nothing this script does not touch.
 * @param {string} yaml
 * @returns {Entry[]}
 */
export function splitEntries(yaml) {
  const lines = yaml.split("\n");
  if (lines.at(-1) === "") lines.pop();
  /** @type {Entry[]} */
  const entries = [];
  for (const line of lines) {
    if (line.startsWith("- id: "))
      entries.push({ id: line.slice("- id: ".length), lines: [line] });
    else if (entries.at(-1)) entries.at(-1)?.lines.push(line);
    else throw new Error(`yaml must start with "- id:", not "${line}"`);
  }
  return entries;
}

/** @param {Entry[]} entries */
const joinEntries = (entries) =>
  entries.map((entry) => renderLines(entry.lines)).join("");

/** @param {string[]} lines */
const renderLines = (lines) => lines.map((line) => `${line}\n`).join("");

/** @param {string} raw */
const valueOf = (raw) => {
  if (raw.startsWith('"') || raw.startsWith("[")) return JSON.parse(raw);
  if (raw === "true" || raw === "false") return raw === "true";
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
};

/**
 * An entry's scalar fields, by name, with the played years left out.
 * @param {string[]} lines
 * @returns {Record<string, any>}
 */
export function fieldsOf(lines) {
  /** @type {Record<string, any>} */
  const fields = {};
  for (const line of lines) {
    const match = /^(?:- | {2})(\w+): (.*)$/.exec(line);
    if (match) fields[match[1]] = valueOf(match[2] ?? "");
  }
  return fields;
}

/**
 * A game's played years, by year: the hours (absent for a year entered
 * without them) and the last date played.
 * @param {string[]} lines
 * @returns {Map<string, { hours?: number, last: string }>}
 */
export function playedOf(lines) {
  /** @type {Map<string, { hours?: number, last: string }>} */
  const played = new Map();
  for (const line of lines) {
    if (!line.startsWith("    ")) continue;
    const match =
      /^ {4}"(\d{4})": \{ (?:hours: ([\d.]+), )?last: ("[^"]*") \}$/.exec(line);
    if (!match)
      throw new Error(
        `games.yaml has a played line this script does not read: ${line}`,
      );
    played.set(match[1] ?? "", {
      hours: match[2] === undefined ? undefined : Number(match[2]),
      last: JSON.parse(match[3] ?? '""'),
    });
  }
  return played;
}

/**
 * The played block as games.yaml writes it: one flow-style line per year,
 * oldest first, with hours only where they are known.
 * @param {Map<string, { hours?: number, last: string }>} played
 */
export function playedBlock(played) {
  if (played.size === 0) return [];
  return [
    "  played:",
    ...[...played]
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(
        ([year, { hours, last }]) =>
          `    ${quote(year)}: { ${hours === undefined ? "" : `hours: ${hours.toFixed(1)}, `}last: ${quote(last)} }`,
      ),
  ];
}

/**
 * Sets a field where it is, or beside the fields before it in `order` when it
 * is new. A played block is its key line and the lines indented under it.
 * @param {string[]} lines
 * @param {string} key
 * @param {string[]} block
 * @param {string[]} order
 */
function place(lines, key, block, order) {
  const at = lines.findIndex((line) => line.startsWith(`  ${key}:`));
  if (at >= 0) {
    let end = at + 1;
    while (lines[end]?.startsWith("    ")) end++;
    lines.splice(at, end - at, ...block);
    return;
  }
  const before = order.slice(0, order.indexOf(key));
  let after = 0;
  lines.forEach((line, index) => {
    const match = /^ {2}(\w+):/.exec(line);
    if (match && before.includes(match[1] ?? "")) after = index;
  });
  while (lines[after + 1]?.startsWith("    ")) after++;
  lines.splice(after + 1, 0, ...block);
}

/**
 * @param {string[]} lines
 * @param {string} key
 * @param {unknown} value
 * @param {string[]} order
 */
const setField = (lines, key, value, order) =>
  place(lines, key, [`  ${key}: ${render(key, value)}`], order);

/**
 * A new entry: its id, then its set fields in the file's order.
 * @param {string[]} order
 * @param {Record<string, any>} fields
 */
function newLines(order, fields) {
  const lines = [`- id: ${fields.id}`];
  for (const key of order.slice(1)) {
    if (key === "played")
      lines.push(...playedBlock(fields.played ?? new Map()));
    else if (fields[key] !== undefined)
      lines.push(`  ${key}: ${render(key, fields[key])}`);
  }
  return lines;
}

/**
 * Puts a movie on the shelf: a new entry at the top, or the existing one moved
 * to finished (or watching) with the date added as a viewing unless it is
 * within 7 days of one already there.
 * @param {string} yaml
 * @param {Movie} movie
 * @param {{ date?: string, watching: boolean }} placement
 * @returns {Plan}
 */
export function upsertMovie(yaml, movie, { date, watching }) {
  const entries = splitEntries(yaml);
  const shelf = watching ? "watching" : "finished";
  const at = entries.findIndex((entry) => entry.id === movie.id);
  if (at < 0) {
    const lines = newLines(ORDER.movie, {
      id: movie.id,
      title: movie.title,
      year: movie.year,
      shelf,
      watched: watching || date === undefined ? [] : [date],
      tmdb: movie.tmdb,
    });
    return {
      yaml: renderLines(lines) + yaml,
      entry: renderLines(lines),
      id: movie.id,
      added: true,
    };
  }
  const entry = entries[at];
  if (!entry) throw new Error("unreachable");
  const was = renderLines(entry.lines);
  const fields = fieldsOf(entry.lines);
  const seen = fields.watched ?? [];
  const watched = watching || date === undefined ? seen : absorb(seen, [date]);
  setField(entry.lines, "shelf", shelf, ORDER.movie);
  setField(entry.lines, "watched", watched, ORDER.movie);
  if (fields.tmdb === undefined && movie.tmdb)
    setField(entry.lines, "tmdb", movie.tmdb, ORDER.movie);
  return {
    yaml: joinEntries(entries),
    entry: renderLines(entry.lines),
    was,
    id: movie.id,
    added: false,
    note:
      !watching && date !== undefined && watched.length === seen.length
        ? `${date} is within ${WINDOW_DAYS} days of a viewing already recorded, so no viewing was added`
        : undefined,
  };
}

/**
 * Puts a season on the shelf. A new entry goes at the top; an existing one
 * moves to finished on `date` (keeping its finished date unless one is given),
 * and a missing episode count, year or link is filled in.
 * @param {string} yaml
 * @param {Season} season
 * @param {{ watching: boolean, started?: string, date: string, dated: boolean }} placement
 * @returns {Plan}
 */
export function upsertSeason(yaml, season, { watching, started, date, dated }) {
  const entries = splitEntries(yaml);
  const shelf = watching ? "watching" : "finished";
  const finished = watching ? undefined : date;
  const startedDate = started ?? (watching && dated ? date : undefined);
  const at = entries.findIndex((entry) => entry.id === season.id);
  if (at < 0) {
    const lines = newLines(ORDER.tv, {
      ...season,
      shelf,
      started: startedDate,
      finished,
    });
    return {
      yaml: renderLines(lines) + yaml,
      entry: renderLines(lines),
      id: season.id,
      added: true,
    };
  }
  const entry = entries[at];
  if (!entry) throw new Error("unreachable");
  const was = renderLines(entry.lines);
  const fields = fieldsOf(entry.lines);
  setField(entry.lines, "shelf", shelf, ORDER.tv);
  if (startedDate !== undefined)
    setField(entry.lines, "started", startedDate, ORDER.tv);
  if (finished !== undefined && (dated || fields.finished === undefined))
    setField(entry.lines, "finished", finished, ORDER.tv);
  for (const key of /** @type {const} */ (["episodes", "year", "tmdb"]))
    if (fields[key] === undefined && season[key] !== undefined)
      setField(entry.lines, key, season[key], ORDER.tv);
  return {
    yaml: joinEntries(entries),
    entry: renderLines(entry.lines),
    was,
    id: season.id,
    added: false,
  };
}

/**
 * Whether an entry is this game: the same Steam app, or the same title on the
 * same platform.
 * @param {Record<string, any>} fields
 * @param {Game} game
 */
export function sameGame(fields, game) {
  const appid = steamAppId(game.steam);
  return (
    (appid !== undefined && steamAppId(fields.steam) === appid) ||
    (normal(fields.title) === normal(game.title) &&
      fields.platform === game.platform)
  );
}

/** @param {string | undefined} url */
export const steamAppId = (url) => /\/app\/(\d+)\//.exec(url ?? "")?.[1];

/** @param {string | undefined} text */
const normal = (text) => (text ?? "").toLowerCase().replace(/\W+/g, "");

/**
 * Plays a game on a date: its year's hours and last date played, the total
 * hours and last played date, and the playing and finished flags when given.
 * A new game takes an id from its title, with its platform added if taken.
 * @param {string} yaml
 * @param {Game} game
 * @param {{ date: string, hours?: number, playing: boolean, finished: boolean }} play
 * @returns {Plan}
 */
export function upsertGame(yaml, game, { date, hours, playing, finished }) {
  const entries = splitEntries(yaml);
  const year = date.slice(0, 4);
  const at = entries.findIndex((entry) =>
    sameGame(fieldsOf(entry.lines), game),
  );
  if (at < 0) {
    const taken = entries.some((entry) => entry.id === slug(game.title));
    const id = taken
      ? `${slug(game.title)}-${slug(game.platform)}`
      : slug(game.title);
    const lines = newLines(ORDER.game, {
      id,
      title: game.title,
      hours,
      platform: game.platform,
      playing: playing || undefined,
      finished: finished || undefined,
      lastPlayed: date,
      played: new Map([[year, { hours, last: date }]]),
      steam: game.steam,
    });
    return {
      yaml: renderLines(lines) + yaml,
      entry: renderLines(lines),
      id,
      added: true,
    };
  }
  const entry = entries[at];
  if (!entry) throw new Error("unreachable");
  const was = renderLines(entry.lines);
  const fields = fieldsOf(entry.lines);
  const played = playedOf(entry.lines);
  const prior = played.get(year);
  played.set(year, {
    hours:
      hours === undefined ? prior?.hours : tenths((prior?.hours ?? 0) + hours),
    last: later(prior?.last, date),
  });
  place(entry.lines, "played", playedBlock(played), ORDER.game);
  if (hours !== undefined)
    setField(
      entry.lines,
      "hours",
      tenths((fields.hours ?? 0) + hours),
      ORDER.game,
    );
  setField(
    entry.lines,
    "lastPlayed",
    later(fields.lastPlayed, date),
    ORDER.game,
  );
  if (playing) setField(entry.lines, "playing", true, ORDER.game);
  if (finished) setField(entry.lines, "finished", true, ORDER.game);
  if (fields.steam === undefined && game.steam)
    setField(entry.lines, "steam", game.steam, ORDER.game);
  return {
    yaml: joinEntries(entries),
    entry: renderLines(entry.lines),
    was,
    id: entry.id,
    added: false,
  };
}

/** @param {string} url @param {typeof fetch} fetchImpl */
async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
  });
  if (!response.ok)
    throw new Error(`${response.status} from ${new URL(url).hostname}`);
  return response.json();
}

/** @param {any} json @returns {Candidate[]} */
export function movieCandidates(json) {
  return (json.results ?? [])
    .filter(
      (/** @type {any} */ r) =>
        r.trackName && r.releaseDate && r.kind === "feature-movie",
    )
    .map((/** @type {any} */ r) => ({
      title: r.trackName,
      year: Number(r.releaseDate.slice(0, 4)),
      cover: r.artworkUrl100?.replace("100x100bb", "600x900bb"),
    }));
}

/**
 * @param {string} query
 * @param {{ year?: number, fetchImpl?: typeof fetch }} [options]
 */
export async function findMovie(query, { year, fetchImpl = fetch } = {}) {
  const url = `${ITUNES}?term=${encodeURIComponent(query)}&country=US&limit=25`;
  return exactFirst(
    movieCandidates(await getJson(url, fetchImpl))
      .filter((candidate) => year === undefined || candidate.year === year)
      .slice(0, 5),
    query,
    (candidate) => candidate.title,
  );
}

/** @param {string} title @param {number} year */
export const movieId = (title, year) => `${slug(title)}-${year}`;

/** @param {any} json */
export function showCandidates(json) {
  return json
    .filter((/** @type {any} */ r) => r.show?.name)
    .map((/** @type {any} */ { show }) => ({
      id: show.id,
      name: show.name,
      year: yearNumber(show.premiered),
      image: show.image?.original,
    }));
}

/**
 * @param {string} query
 * @param {typeof fetch} [fetchImpl]
 */
export async function findShow(query, fetchImpl = fetch) {
  return exactFirst(
    showCandidates(
      await getJson(
        `${TVMAZE}/search/shows?q=${encodeURIComponent(query)}`,
        fetchImpl,
      ),
    ),
    query,
    (show) => show.name,
  );
}

/**
 * The candidates whose name is the query, ahead of the rest in their order.
 * @template T
 * @param {T[]} candidates
 * @param {string} query
 * @param {(candidate: T) => string} nameOf
 */
export function exactFirst(candidates, query, nameOf) {
  const rank = (/** @type {T} */ candidate) =>
    normal(nameOf(candidate)) === normal(query) ? 0 : 1;
  return candidates.toSorted((a, b) => rank(a) - rank(b));
}

/**
 * A season's episode count, year (its premiere, else the show's) and cover
 * (its own image, else the show's), or undefined if the show has no such season.
 * @param {any[]} seasons
 * @param {number} number
 * @param {{ year?: number, image?: string }} show
 */
export function seasonInfo(seasons, number, show) {
  const season = seasons.find((s) => s.number === number);
  if (!season) return undefined;
  return {
    episodes: season.episodeOrder ?? undefined,
    year: yearNumber(season.premiereDate) ?? show.year,
    image: season.image?.original ?? show.image,
  };
}

/** @param {string} id */
export const seasonId = (series, season) => `${slug(series)}-season-${season}`;

/** @param {any} json */
export function steamAppIds(json) {
  return (json.items ?? [])
    .filter((/** @type {any} */ item) => item.type === "app")
    .map((/** @type {any} */ item) => String(item.id));
}

/**
 * The Steam apps that are games, in search order, with their store details.
 * @param {string[]} appids
 * @param {Map<string, { title?: string, game: boolean, cover?: string }>} store
 * @returns {Candidate[]}
 */
export function steamCandidates(appids, store) {
  return appids.flatMap((appid) => {
    const item = store.get(appid);
    return item?.game
      ? [
          {
            title: item.title ?? appid,
            cover: item.cover,
            platform: "Steam",
            steam: `${STEAM_APP}${appid}/`,
          },
        ]
      : [];
  });
}

/** @typedef {{ id: string, label?: string, description?: string, entity?: any }} WikidataHit */

const claim = (/** @type {any} */ entity, /** @type {string} */ property) =>
  entity?.claims?.[property]?.[0]?.mainsnak?.datavalue?.value;

/** @param {any} entity @param {string} property */
const claimYear = (entity, property) => {
  const time = claim(entity, property)?.time;
  return time === undefined ? undefined : Number(time.slice(1, 5));
};

/**
 * @param {string} text
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<WikidataHit[]>}
 */
export async function wikidataCandidates(text, fetchImpl = fetch) {
  const search = await getJson(
    `${WIKIDATA}?action=wbsearchentities&search=${encodeURIComponent(text)}&language=en&type=item&format=json&limit=5`,
    fetchImpl,
  );
  const hits = /** @type {any[]} */ (search.search ?? []);
  if (hits.length === 0) return [];
  const { entities = {} } = await getJson(
    `${WIKIDATA}?action=wbgetentities&ids=${hits.map((hit) => hit.id).join("|")}&props=claims&format=json`,
    fetchImpl,
  );
  return hits.map((hit) => ({
    id: hit.id,
    label: hit.label,
    description: hit.description ?? "",
    entity: entities[hit.id],
  }));
}

/**
 * The first item that has the property (an external id), whose year, when it
 * has one, is `year`.
 * @param {WikidataHit[]} hits
 * @param {string} property
 * @param {{ year?: number, yearProperty: string }} match
 */
export function wikidataPick(hits, property, { year, yearProperty }) {
  return hits.find((hit) => {
    if (claim(hit.entity, property) === undefined) return false;
    const found = claimYear(hit.entity, yearProperty);
    // Sources date a release a year apart (Paddington 2: 2017 on Wikidata, 2018 on iTunes).
    return (
      year === undefined || found === undefined || Math.abs(found - year) <= 1
    );
  });
}

/** @param {string | undefined} name */
export const commonsUrl = (name) =>
  name === undefined
    ? undefined
    : `${COMMONS}${encodeURIComponent(name.replaceAll(" ", "_"))}?width=${COVER_WIDTH}`;

/**
 * Video games among Wikidata's hits, with their release year and image.
 * @param {WikidataHit[]} hits
 * @returns {Candidate[]}
 */
export function gameCandidates(hits) {
  return hits
    .filter((hit) => /video game/i.test(hit.description ?? ""))
    .map((hit) => ({
      title: hit.label ?? hit.id,
      year: claimYear(hit.entity, "P577"),
      cover: commonsUrl(claim(hit.entity, "P18")),
    }));
}

/**
 * Saves a cover, from a URL or a local file, as AVIF at the cover width.
 * @param {string} source
 * @param {URL} file
 * @param {typeof fetch} [fetchImpl]
 */
export async function saveCoverFrom(source, file, fetchImpl = fetch) {
  let input;
  if (/^https?:\/\//.test(source)) {
    const response = await fetchImpl(source, {
      headers: { "User-Agent": USER_AGENT },
    });
    if (!response.ok) throw new Error(`${response.status} fetching ${source}`);
    input = Buffer.from(await response.arrayBuffer());
  } else {
    input = await readFile(resolve(source));
  }
  await mkdir(new URL(".", file), { recursive: true });
  await sharp(input)
    .resize({ width: COVER_WIDTH, withoutEnlargement: true })
    .avif({ quality: 60 })
    .toFile(fileURLToPath(file));
}

/** @param {Kind} kind */
const listFile = (kind) =>
  new URL(`../content/${PLACES[kind].file}`, import.meta.url);

/** @param {Kind} kind @param {string} id */
export const coverFile = (kind, id) =>
  new URL(
    `../content/covers/${PLACES[kind].folder}/${id}.avif`,
    import.meta.url,
  );

/** @param {URL} file */
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

/** @param {string} raw */
export function day(raw) {
  if (!isDay(raw)) throw new Error(`"${raw}" is not a YYYY-MM-DD date`);
  return raw;
}

/**
 * Refuses an option that does not apply to the kind being added.
 * @param {string} kind
 * @param {Record<string, any>} values
 */
export function checkOptions(kind, values) {
  const allowed = ALLOWED[/** @type {Kind} */ (kind)] ?? [];
  for (const name of OPTION_NAMES) {
    const given = values[name] !== undefined && values[name] !== false;
    if (given && !allowed.includes(name))
      throw new Error(`--${name} does not apply to ${kind}`);
  }
}

/**
 * @template T
 * @param {T[]} candidates
 * @param {number} pick
 * @param {string} missing
 */
export function choose(candidates, pick, missing) {
  if (candidates.length === 0) throw new Error(missing);
  const chosen = candidates[pick - 1];
  if (!chosen)
    throw new Error(`--pick must be between 1 and ${candidates.length}`);
  return chosen;
}

/**
 * @template T
 * @param {T[]} candidates
 * @param {number} pick
 * @param {(candidate: T) => string} describe
 */
function show(candidates, pick, describe) {
  candidates.forEach((candidate, at) =>
    console.log(
      `${at + 1 === pick ? "→" : " "} ${at + 1}. ${describe(candidate)}`,
    ),
  );
}

/** @param {Candidate} candidate */
const describeWork = (candidate) =>
  [
    candidate.year === undefined
      ? candidate.title
      : `${candidate.title} (${candidate.year})`,
    candidate.platform,
    candidate.cover === undefined && "no cover",
  ]
    .filter(Boolean)
    .join(", ");

/**
 * A lookup that only adds an optional link: a failure leaves the link out.
 * @template T
 * @param {() => Promise<T>} lookup
 * @returns {Promise<T | undefined>}
 */
async function optional(lookup) {
  try {
    return await lookup();
  } catch (error) {
    console.log(`No link: ${error instanceof Error ? error.message : error}`);
    return undefined;
  }
}

/**
 * @param {Record<string, any>} values
 * @param {number} pick
 * @param {string} query
 */
async function planMovie(values, pick, query) {
  const candidates = await findMovie(query, {
    year: values.year === undefined ? undefined : Number(values.year),
  });
  show(candidates, pick, describeWork);
  const chosen = choose(
    candidates,
    pick,
    `iTunes has no movie matching "${query}"`,
  );
  const id = movieId(chosen.title, chosen.year);
  const yaml = await readFile(listFile("movie"), "utf8");
  const current = splitEntries(yaml).find((entry) => entry.id === id);
  const tmdb = !(current && fieldsOf(current.lines).tmdb !== undefined)
    ? await optional(() =>
        wikidataCandidates(chosen.title).then((hits) => {
          const hit = wikidataPick(hits, "P4947", {
            year: chosen.year,
            yearProperty: "P577",
          });
          return hit && `${TMDB_MOVIE}${claim(hit.entity, "P4947")}`;
        }),
      )
    : undefined;
  const date = values.watching ? undefined : (values.date ?? today());
  const plan = upsertMovie(
    yaml,
    { id, title: chosen.title, year: chosen.year, tmdb: tmdb ?? undefined },
    { date, watching: values.watching === true },
  );
  return { kind: "movie", plan, cover: chosen.cover, yaml };
}

/**
 * @param {Record<string, any>} values
 * @param {number} pick
 * @param {string} query
 */
async function planTv(values, pick, query) {
  const candidates = await findShow(query);
  show(candidates, pick, (candidate) =>
    candidate.year === undefined
      ? candidate.name
      : `${candidate.name} (${candidate.year})`,
  );
  const chosen = choose(
    candidates,
    pick,
    `TVmaze has no show matching "${query}"`,
  );
  const number = Number(values.season);
  const season = seasonInfo(
    await getJson(`${TVMAZE}/shows/${chosen.id}/seasons`, fetch),
    number,
    chosen,
  );
  if (!season)
    throw new Error(`${chosen.name} has no season ${number} on TVmaze`);
  const id = seasonId(chosen.name, number);
  const yaml = await readFile(listFile("tv"), "utf8");
  const current = splitEntries(yaml).find((entry) => entry.id === id);
  const tmdb = !(current && fieldsOf(current.lines).tmdb !== undefined)
    ? await optional(() =>
        wikidataCandidates(chosen.name).then((hits) => {
          const hit = wikidataPick(hits, "P4983", {
            year: chosen.year,
            yearProperty: "P580",
          });
          return (
            hit && `${TMDB_TV}${claim(hit.entity, "P4983")}/season/${number}`
          );
        }),
      )
    : undefined;
  const plan = upsertSeason(
    yaml,
    {
      id,
      series: chosen.name,
      season: number,
      episodes: season.episodes,
      year: season.year,
      tmdb: tmdb ?? undefined,
    },
    {
      watching: values.watching === true,
      started: values.started,
      date: values.date ?? today(),
      dated: values.date !== undefined,
    },
  );
  console.log(
    `Season ${number} of ${chosen.name}: ${season.episodes ?? "unknown"} episodes, ${season.year ?? "unknown"}`,
  );
  return { kind: "tv", plan, cover: season.image, yaml };
}

/**
 * @param {Record<string, any>} values
 * @param {number} pick
 * @param {string} query
 */
async function planGame(values, pick, query) {
  /** @type {Candidate[]} */
  let candidates;
  if (values.steam !== undefined) {
    const item = (await steamStoreItems([values.steam])).get(values.steam);
    if (!item) throw new Error(`Steam has no app ${values.steam}`);
    candidates = [
      {
        title: item.title ?? query,
        cover: item.cover,
        platform: "Steam",
        steam: `${STEAM_APP}${values.steam}/`,
      },
    ];
  } else {
    candidates = [];
    if (values.platform === undefined || values.platform === "Steam") {
      const appids = steamAppIds(
        await getJson(
          `${STEAM_SEARCH}?term=${encodeURIComponent(query)}&l=english&cc=US`,
          fetch,
        ),
      ).slice(0, 5);
      candidates = steamCandidates(
        appids,
        appids.length > 0 ? await steamStoreItems(appids) : new Map(),
      );
    }
    if (candidates.length === 0)
      candidates = gameCandidates(await wikidataCandidates(query));
  }
  candidates = exactFirst(candidates, query, (candidate) => candidate.title);
  show(candidates, pick, describeWork);
  const chosen = choose(
    candidates,
    pick,
    `No game matches "${query}" on Steam or Wikidata`,
  );
  const platform = values.platform ?? chosen.platform;
  if (platform === undefined)
    throw new Error(
      `"${chosen.title}" is not a Steam app, so pass its platform with --platform=NAME`,
    );
  const yaml = await readFile(listFile("game"), "utf8");
  const plan = upsertGame(
    yaml,
    { title: chosen.title, platform, steam: chosen.steam },
    {
      date: values.date ?? today(),
      hours:
        values.hours === undefined ? undefined : tenths(Number(values.hours)),
      playing: values.playing === true,
      finished: values.finished === true,
    },
  );
  return { kind: "game", plan, cover: chosen.cover, yaml };
}

/**
 * Writes the entry (unless a dry run) and its cover, after printing both.
 * @param {{ kind: string, plan: Plan, cover?: string }} work
 * @param {Record<string, any>} values
 */
async function finish({ kind, plan, cover }, values) {
  const place = PLACES[kind];
  const file = coverFile(kind, plan.id);
  if (plan.was) console.log(`\nAlready in the media diet as:\n${plan.was}`);
  console.log(`\n${plan.added ? "Adding" : "Changing it to"}:\n${plan.entry}`);
  if (plan.note) console.log(plan.note);
  const hasCover = await exists(file);
  const source = values.cover ?? (hasCover ? undefined : cover);
  if (source) console.log(`Cover: ${source}`);
  else if (!hasCover) console.log("No cover: pass --cover=URL");
  if (values["dry-run"]) {
    console.log("Dry run: nothing written");
    return;
  }
  await writeFile(listFile(kind), plan.yaml);
  console.log(`Wrote content/${place.file}`);
  if (source) {
    await saveCoverFrom(source, file);
    console.log(`Saved content/covers/${place.folder}/${plan.id}.avif`);
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      year: { type: "string" },
      season: { type: "string" },
      date: { type: "string" },
      started: { type: "string" },
      watching: { type: "boolean", default: false },
      platform: { type: "string" },
      hours: { type: "string" },
      finished: { type: "boolean", default: false },
      playing: { type: "boolean", default: false },
      steam: { type: "string" },
      cover: { type: "string" },
      pick: { type: "string", default: "1" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
  });
  const [kind, ...words] = positionals;
  const query = words.join(" ").trim();
  if (values.help || !kind) {
    console.log(usage);
    process.exit(values.help ? 0 : 1);
  }
  if (!KINDS.includes(kind))
    throw new Error("The first argument must be movie, tv or game");
  if (!query)
    throw new Error(
      `Give the ${kind}'s title, e.g. node scripts/add.mjs ${kind} "..."`,
    );
  checkOptions(kind, values);
  const pick = Number(values.pick);
  if (!Number.isInteger(pick) || pick < 1)
    throw new Error("--pick must be 1 or more");
  if (values.date !== undefined) day(values.date);
  if (values.started !== undefined) day(values.started);
  if (values.year !== undefined && !/^\d{4}$/.test(values.year))
    throw new Error("--year must be YYYY");
  if (kind === "movie" && values.watching && values.date !== undefined)
    throw new Error(
      "--watching takes no --date: a movie's date is when it was finished",
    );
  if (kind === "tv") {
    if (!/^[1-9]\d*$/.test(values.season ?? ""))
      throw new Error("tv needs --season=N, a season number");
  }
  if (values.hours !== undefined && !(Number(values.hours) >= 0))
    throw new Error("--hours must be a number of hours");

  const work =
    kind === "movie"
      ? await planMovie(values, pick, query)
      : kind === "tv"
        ? await planTv(values, pick, query)
        : await planGame(values, pick, query);
  await finish(work, values);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
