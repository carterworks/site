// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

type Entry = {
  title: string;
  series?: string;
  number?: number;
  started?: string;
  finished?: string;
  stopped?: string;
};

const value = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const shelf = readFileSync("content/bookshelf.yaml", "utf8")
  .split(/^(?=- id: )/m)
  .map(
    (entry) =>
      Object.fromEntries(
        [...entry.matchAll(/^[- ] (\w+): (.*)$/gm)].map(([, key, text]) => [
          key,
          value(text),
        ]),
      ) as Entry,
  );

/** Compares to the coarser date's precision, so "2024-03" is not before "2024-03-01". */
const before = (a: string, b: string) => {
  const length = Math.min(a.length, b.length);
  return a.slice(0, length) < b.slice(0, length);
};

test("every series on the bookshelf was read in order", () => {
  const numbered = shelf.filter((book) => book.number !== undefined);
  const outOfOrder = [
    ...Map.groupBy(numbered, (book) => book.series).values(),
  ].flatMap((books) =>
    books
      .toSorted((a, b) => a.number! - b.number!)
      .flatMap((book, index, series) => {
        const previous = series[index - 1];
        const ended = previous?.finished ?? previous?.stopped;
        const began = book.started ?? book.finished ?? book.stopped;
        return ended && began && before(began, ended)
          ? [
              `${book.title} began ${began}, before ${previous.title} ended ${ended}`,
            ]
          : [];
      }),
  );
  expect(outOfOrder).toEqual([]);
});

test("every numbered book on the bookshelf names its series", () => {
  expect(
    shelf.filter((book) => book.number !== undefined && !book.series),
  ).toEqual([]);
});
