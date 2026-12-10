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
  }),
});

export const collections = { blog, books };
