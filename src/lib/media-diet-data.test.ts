// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const ids = (file: string) =>
  [...readFileSync(file, "utf8").matchAll(/^- id: (.*)$/gm)].map(
    ([, id]) => id,
  );

test.each([
  ["content/movies.yaml", "movies"],
  ["content/tv.yaml", "tv"],
  ["content/games.yaml", "games"],
])("everything in %s has a cover", (file, folder) => {
  const listed = ids(file);
  expect(listed.length).toBeGreaterThan(0);
  expect(
    listed.filter((id) => !existsSync(`content/covers/${folder}/${id}.avif`)),
  ).toEqual([]);
  expect(new Set(listed).size).toBe(listed.length);
});
