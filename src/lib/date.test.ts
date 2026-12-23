import { afterEach, expect, test, vi } from "vitest";
import { formatDateLong } from "./date";

afterEach(() => vi.unstubAllEnvs());

test.each(["America/Denver", "UTC", "Pacific/Auckland"])(
  "a post keeps its own date when the site is built in %s",
  (zone) => {
    vi.stubEnv("TZ", zone);
    expect(formatDateLong(new Date("2026-09-13"))).toBe("September 13, 2026");
  },
);
