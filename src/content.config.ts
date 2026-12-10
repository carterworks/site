import { defineCollection } from "astro:content";
import { file, glob } from "astro/loaders";
import { z } from "astro/zod";

const blog = defineCollection({
  loader: glob({ pattern: "**/[^_]*.md", base: "./content/blog" }),
  schema: z.object({
    title: z.string().nullable().optional(),
    description: z.string().optional(),
    draft: z.boolean().default(false),
    pubDate: z.coerce.date(),
  }),
});

const readingDate = z
  .string()
  .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "use YYYY, YYYY-MM or YYYY-MM-DD");

const books = defineCollection({
  loader: file("./content/bookshelf.yaml"),
  schema: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    authors: z.array(z.string()).min(1),
    series: z.string().optional(),
    number: z.number().positive().optional(),
    shelf: z.enum(["reading", "finished", "did-not-finish"]),
    started: readingDate.optional(),
    finished: readingDate.optional(),
    stopped: readingDate.optional(),
    pages: z.number().int().positive().optional(),
    isbn: z.string().optional(),
    fable: z.url().optional(),
    hidden: z.boolean().optional(),
  }),
});

const movies = defineCollection({
  loader: file("./content/movies.yaml"),
  schema: z.object({
    title: z.string(),
    year: z.number().int(),
    shelf: z.enum(["watching", "finished"]),
    watched: z.array(readingDate).default([]),
    hidden: z.boolean().optional(),
    tmdb: z.url().optional(),
  }),
});

const shows = defineCollection({
  loader: file("./content/tv.yaml"),
  schema: z.object({
    series: z.string(),
    season: z.number().int().positive(),
    episodes: z.number().int().positive().optional(),
    year: z.number().int().optional(),
    shelf: z.enum(["watching", "finished"]),
    started: readingDate.optional(),
    finished: readingDate.optional(),
    hidden: z.boolean().optional(),
    tmdb: z.url().optional(),
  }),
});

const games = defineCollection({
  loader: file("./content/games.yaml"),
  schema: z.object({
    title: z.string(),
    hours: z.number().nonnegative().optional(),
    platform: z.string().default("Steam"),
    playing: z.boolean().optional(),
    finished: z.boolean().optional(),
    lastPlayed: readingDate.optional(),
    earlier: z.number().nonnegative().optional(),
    played: z
      .record(
        z.string().regex(/^\d{4}$/, "use the year, YYYY"),
        z.object({
          hours: z.number().nonnegative().optional(),
          last: readingDate,
        }),
      )
      .optional(),
    steam: z.url().optional(),
    heroic: z.string().optional(),
    hidden: z.boolean().optional(),
  }),
});

export const collections = { blog, books, movies, shows, games };
