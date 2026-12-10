import { expect, test } from "vitest";
import { fnoxCiphertexts } from "./secrets.mjs";

test("fnoxCiphertexts reads each default-profile secret's ciphertext by name, leaving other profiles' out", () => {
  const toml = `default_provider = "sync"

[providers.sync]
type = "age"
recipients = ["age1pq1abc"]

[secrets]
FABLE_LISTS_URL= { provider = "sync", value = "${Buffer.from("one").toString("base64")}" }
STEAM_PROFILE_URL = { provider = "sync", value = "${Buffer.from("two").toString("base64")}" }

[profiles.local.providers.local]
type = "age"
recipients = ["age1abc"]

[profiles.local.secrets]
FABLE_LISTS_URL = { provider = "local", value = "${Buffer.from("local").toString("base64")}" }
PLEX_TOKEN = { provider = "local", value = "${Buffer.from("plex").toString("base64")}" }
`;
  const found = fnoxCiphertexts(toml);
  expect([...found.keys()]).toEqual(["FABLE_LISTS_URL", "STEAM_PROFILE_URL"]);
  expect(found.get("STEAM_PROFILE_URL")?.toString()).toBe("two");
  expect(found.get("FABLE_LISTS_URL")?.toString()).toBe("one");
});
