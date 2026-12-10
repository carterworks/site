import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const HELP = `Usage: pnpm media:sync [--dry-run] [--logs=DIR]...

Syncs everything this machine can reach into the media diet: Fable's shelves,
Steam's whole library with its session logs, Heroic, and Plex and Jellyfin's
finished movies and seasons. Run it through fnox's local profile, which holds
the URLs and tokens encrypted to the admin age key; pnpm media:sync does.

Then it runs pnpm verify and pnpm build and commits what changed. On main it
also pushes, which deploys; on any other branch the commit stays local.

  --dry-run   print each source's changes and write, verify and commit nothing
  --logs=DIR  a Steam Deck's gameprocess logs, passed to games.mjs; repeatable

The weekly GitHub Action (.github/workflows/media-sync.yml) does the part of
this that public pages allow: Fable, and the Steam profile's recent games.`;

const CA_BUNDLE = "/etc/ssl/certs/ca-certificates.crt";

function run(label, command, args, env = {}) {
  console.log(`\n== ${label}`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log(HELP);
    return;
  }
  const dryRun = args.includes("--dry-run") ? ["--dry-run"] : [];
  const logs = args.filter((arg) => arg.startsWith("--logs="));
  const missing = [
    "FABLE_LISTS_URL",
    "PLEX_URL",
    "PLEX_TOKEN",
    "JELLYFIN_URL",
    "JELLYFIN_TOKEN",
  ].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(", ")} not set: run this as pnpm media:sync, through fnox's local profile`,
    );
  }

  run("Books from Fable", "node", ["scripts/book.mjs", "--sync", ...dryRun]);
  run("Games from Steam and Heroic", "node", [
    "scripts/games.mjs",
    ...logs,
    ...dryRun,
  ]);
  run(
    "Movies and TV from Plex and Jellyfin",
    "node",
    ["scripts/watched.mjs", ...dryRun],
    // Jellyfin's certificate chains to the system store, which Node doesn't read by default.
    existsSync(CA_BUNDLE) ? { NODE_EXTRA_CA_CERTS: CA_BUNDLE } : {},
  );
  if (dryRun.length > 0) return;

  if (git("status", "--porcelain", "content") === "") {
    console.log("\nNothing new anywhere.");
    return;
  }
  run("Verify", "pnpm", ["verify"]);
  run("Build", "pnpm", ["build"]);
  git("add", "content");
  git(
    "commit",
    "-m",
    "Sync the media diet from Fable, Steam, Plex and Jellyfin",
  );
  if (git("branch", "--show-current") === "main") {
    run("Push", "git", ["push", "origin", "main"]);
  } else {
    console.log(
      "\nCommitted on this branch; it reaches the site once merged to main.",
    );
  }
}

main();
