export type PageMetadata = {
  description?: string;
  id: string;
  /** For a card whose text is not the og:title; defaults to it. */
  ogImageAlt?: string;
  ogType?: "article" | "website";
  ogTitle: string;
  title: string;
};

export const pages: Record<string, PageMetadata> = {
  "/": {
    description: "A developer from Utah.",
    id: "index",
    ogImageAlt: "Carter McBride, over a range of pixel peaks",
    ogTitle: "carter.works",
    ogType: "website",
    title: "Carter McBride | carter.works",
  },
  "/blog/": {
    description: "A software engineer's blog? How original.",
    id: "blog",
    ogTitle: "Blog",
    ogType: "website",
    title: "Blog | carter.works",
  },
  "/resume/": {
    description: "Carter McBride's resume.",
    id: "resume",
    ogTitle: "Resume",
    title: "Carter McBride — Resume",
  },
  "/media-diet/": {
    description:
      "Every book, film, show and game Carter has been through, by year.",
    id: "media-diet",
    ogImageAlt: "Media diet, with the cover of the book Carter read last",
    ogTitle: "Media diet",
    title: "Media diet | carter.works",
  },
  "/play/": {
    description: "The pixel backdrop, full-screen.",
    id: "play",
    ogTitle: "Playground",
    title: "Playground | carter.works",
  },
  "/404/": {
    id: "404",
    ogTitle: "Page not found",
    title: "Page not found | carter.works",
  },
};

export function getPageMetadata(path: string): PageMetadata | undefined {
  return pages[path] ?? pages[path.endsWith("/") ? path : `${path}/`];
}
