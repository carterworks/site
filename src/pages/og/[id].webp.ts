import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { getCollection } from "astro:content";
import sharp from "sharp";
import { render, type Node } from "takumi-js";
import {
  DISPLAYS,
  displaysFor,
} from "../../components/pixel-backdrop/backdrop-displays";
import { getPostTitle, getPublishedPosts } from "../../lib/blog";
import { mediaDietSections, tallyItems } from "../../lib/media-diet";
import { formatDateLong } from "../../lib/date";
import {
  cardLandscape,
  HORIZON,
  litText,
  OG_HEIGHT,
  OG_WIDTH,
  paint,
  PEAKS,
  seedOf,
  type Look,
} from "../../lib/og-pixels";
import { pages } from "../../lib/pages";

type Scene = "horizon" | "peaks" | "display";

type Card = {
  /** Cover files, newest first, stood in a row at the bottom right of the card. */
  covers?: string[];
  id: string;
  label: string;
  line?: string;
  scene: Scene;
  title?: string;
};

const SIZE = 48;
const COVER_HEIGHT = 200;
const COVERS = 4;
const [SITE] = displaysFor("light");
const PAGE = SITE.page.bg;
const TEXT = SITE.page.text;
const SITE_LOOK: Look = { ink: SITE.ink, gap: 2, levels: 5 };
const POCKET = DISPLAYS.find(({ id }) => id === "pocket-lcd")!;
const POCKET_LOOK: Look = {
  ...POCKET.look!,
  ink: POCKET.ink,
  levels: POCKET.look!.levels!,
};
/** Finer than the backdrop's grid, so a title lit into it stays legible. */
const DISPLAY_COLUMNS = 120;

const fonts = [
  {
    name: "InterVariable",
    data: await readFile("public/InterVariable.woff2"),
    weight: 400,
    style: "normal" as const,
  },
];
const avatar = await sharp("public/assets/avatar-460.avif")
  .resize(96, 96)
  .png()
  .toBuffer();

const pathLabel = (path: string) => (path === "/" ? "" : path.slice(0, -1));

export async function getStaticPaths() {
  const posts = await getPublishedPosts();
  const books = (await getCollection("books")).map(({ data, id }) => ({
    ...data,
    id,
  }));
  const movies = (await getCollection("movies")).map(({ data, id }) => ({
    ...data,
    id,
  }));
  const shows = (await getCollection("shows")).map(({ data, id }) => ({
    ...data,
    id,
  }));
  const games = (await getCollection("games")).map(({ data, id }) => ({
    ...data,
    id,
  }));
  const sections = mediaDietSections({ books, movies, shows, games });
  const recentCovers = sections
    .flatMap((section) => section.items)
    .flatMap(({ cover }) => {
      const file = cover && `content/covers/${cover}.avif`;
      return file && existsSync(file) ? [file] : [];
    })
    .slice(0, COVERS);
  // A title shelved in several years counts once.
  const everything = new Map(
    sections
      .filter((section) => section.id !== "now")
      .flatMap((section) => [...section.items, ...section.briefly])
      .map((item) => [item.id, item]),
  );
  const pageCards: Record<string, Partial<Card>> = {
    index: { title: undefined, scene: "peaks" },
    blog: { line: `${posts.length} posts` },
    "media-diet": {
      line: tallyItems([...everything.values()]),
      covers: recentCovers,
    },
    play: { scene: "display" },
  };
  const cards: Card[] = [
    ...Object.entries(pages).map(([path, metadata]) => ({
      id: metadata.id,
      label: pathLabel(path),
      scene: "horizon" as const,
      title: metadata.ogTitle,
      ...pageCards[metadata.id],
    })),
    ...posts.map((post) => ({
      id: post.id,
      label: "/blog",
      line: formatDateLong(post.data.pubDate),
      scene: "horizon" as const,
      title: getPostTitle(post),
    })),
  ];

  return cards.map((card) => ({ params: { id: card.id }, props: { card } }));
}

const text = (content: string, style = {}): Node => ({
  type: "text",
  text: content,
  style,
});

/** The site's header: everything is one size, and only names are bold. */
function header({ label }: Card, plate?: string): Node {
  const plated = plate ? { backgroundColor: plate, padding: "0 12px" } : {};
  return {
    type: "container",
    style: {
      alignItems: "center",
      display: "flex",
      justifyContent: "space-between",
    },
    children: [
      {
        type: "container",
        style: { alignItems: "center", display: "flex", ...plated },
        children: [
          {
            type: "image",
            src: avatar,
            style: {
              borderRadius: 999,
              height: SIZE,
              marginRight: 16,
              width: SIZE,
            },
          },
          text("Carter McBride", { fontWeight: 700 }),
        ],
      },
      ...(label ? [text(label, plated)] : []),
    ],
  };
}

async function backdrop(card: Card) {
  const seed = seedOf(card.id);
  if (card.scene !== "display") {
    const terrain = card.scene === "peaks" ? PEAKS : HORIZON;
    return paint(cardLandscape(seed, terrain), SITE_LOOK);
  }
  const mask = await render(
    {
      type: "container",
      style: {
        alignItems: "flex-end",
        backgroundColor: "#000",
        color: "#fff",
        display: "flex",
        fontFamily: "InterVariable",
        fontSize: 150,
        fontWeight: 800,
        height: "100%",
        padding: "0 80px 110px",
        width: "100%",
      },
      children: [text(card.title ?? "")],
    },
    { width: OG_WIDTH, height: OG_HEIGHT, format: "raw", fonts },
  );
  return paint(litText(mask, seed, DISPLAY_COLUMNS), POCKET_LOOK);
}

async function covers(files: string[]): Promise<Node> {
  const images = await Promise.all(
    files.map(async (file): Promise<Node> => {
      const { data, info } = await sharp(file)
        .resize({ height: COVER_HEIGHT })
        .png()
        .toBuffer({ resolveWithObject: true });
      return {
        type: "image",
        src: data,
        style: {
          boxShadow: "0 12px 40px rgba(0, 0, 0, 0.35)",
          height: info.height,
          width: info.width,
        },
      };
    }),
  );
  return {
    type: "container",
    style: {
      bottom: 64,
      display: "flex",
      gap: 24,
      position: "absolute",
      right: 64,
    },
    children: images,
  };
}

async function cardNode(card: Card): Promise<Node> {
  const display = card.scene === "display";
  return {
    type: "container",
    style: {
      backgroundColor: display ? POCKET.base : PAGE,
      color: display ? POCKET.ink : TEXT,
      display: "flex",
      flexDirection: "column",
      fontFamily: "InterVariable",
      fontSize: SIZE,
      height: "100%",
      lineHeight: 1.3,
      padding: "56px 64px",
      width: "100%",
    },
    children: [
      {
        type: "image",
        src: await backdrop(card),
        style: {
          height: OG_HEIGHT,
          inset: 0,
          position: "absolute",
          width: OG_WIDTH,
        },
      },
      header(card, display ? POCKET.base : undefined),
      ...(card.covers?.length ? [await covers(card.covers)] : []),
      ...(display
        ? []
        : [
            {
              type: "container" as const,
              style: {
                display: "flex",
                flexDirection: "column" as const,
                marginTop: SIZE * 1.3,
                maxWidth: 960,
              },
              children: [
                ...(card.title ? [text(card.title, { fontWeight: 700 })] : []),
                ...(card.line ? [text(card.line)] : []),
              ],
            },
          ]),
    ],
  };
}

export async function GET({ props }: { props: { card: Card } }) {
  const image = await render(await cardNode(props.card), {
    width: OG_WIDTH,
    height: OG_HEIGHT,
    format: "webp",
    quality: 85,
    fonts,
    emoji: "from-font",
  });

  const body = new ArrayBuffer(image.byteLength);
  new Uint8Array(body).set(image);

  return new Response(body, {
    headers: {
      "Content-Type": "image/webp",
    },
  });
}
