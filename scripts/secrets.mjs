import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CONFIG = new URL("../fnox.toml", import.meta.url);

const HELP = `Usage: node scripts/secrets.mjs NAME... [--identity=FILE]

Decrypts each NAME from fnox.toml with the age identity in FILE (default
$AGE_IDENTITY_FILE). In GitHub Actions each value is masked in the log and
added to $GITHUB_ENV for later steps; elsewhere it prints NAME=value lines.

fnox writes ciphertext for a post-quantum (age1pq) recipient but cannot yet
read a post-quantum identity, so this reads its config and runs age itself.
Set a value with: fnox -c fnox.toml set NAME -p sync`;

/** Each secret's age ciphertext in a fnox config's default profile, by name; other profiles are left out. */
export function fnoxCiphertexts(toml) {
  const found = new Map();
  let table = "";
  for (const line of toml.split("\n")) {
    const header = line.match(/^\s*\[([^\]]+)\]/);
    if (header) table = header[1].trim();
    if (table !== "secrets") continue;
    const match = line.match(/^([A-Z0-9_]+)\s*=\s*\{.*\bvalue\s*=\s*"([^"]+)"/);
    if (match) found.set(match[1], Buffer.from(match[2], "base64"));
  }
  return found;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help")) {
    console.log(HELP);
    return;
  }
  const identity =
    args.find((arg) => arg.startsWith("--identity="))?.slice(11) ??
    process.env.AGE_IDENTITY_FILE;
  if (!identity)
    throw new Error(
      "No age identity: pass --identity=FILE or set AGE_IDENTITY_FILE",
    );
  const ciphertexts = fnoxCiphertexts(readFileSync(CONFIG, "utf8"));
  const github = process.env.GITHUB_ENV;
  for (const name of args.filter((arg) => !arg.startsWith("--"))) {
    const ciphertext = ciphertexts.get(name);
    if (!ciphertext) throw new Error(`${name} is not in fnox.toml`);
    const value = execFileSync("age", ["--decrypt", "--identity", identity], {
      input: ciphertext,
      encoding: "utf8",
    });
    if (/[\r\n]/.test(value)) throw new Error(`${name} spans lines`);
    if (github) {
      console.log(`::add-mask::${value}`);
      appendFileSync(github, `${name}=${value}\n`);
    } else console.log(`${name}=${value}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
