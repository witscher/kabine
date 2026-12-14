// Every push url the server sends opens a page of the app, not "page not found": the url literals in worker/ and
// modules/*/worker/ are matched against the <Route path> list of src/app.tsx and the module routes.
import { describe, expect, it } from "vitest";
import appSource from "../src/app.tsx?raw";

const workers = import.meta.glob<string>(["../worker/**/*.ts", "../modules/*/worker/**/*.ts"], { eager: true, query: "?raw", import: "default" });
const moduleApps = import.meta.glob<string>("../modules/*/app/index.tsx", { eager: true, query: "?raw", import: "default" });

const routes = [
  ...[...appSource.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]),
  ...Object.values(moduleApps).flatMap((src) => [...src.matchAll(/\{ path: "([^"]+)"/g)].map((m) => m[1])),
];

/** Push urls: `url: "/…"` or `url: \`/…\`` (absolute urls with an origin, such as the calendar feed, are not pushes). */
const urls = Object.entries(workers).flatMap(([file, src]) =>
  [...src.matchAll(/\burl: (?:"(\/[^"]*)"|`(\/[^`]*)`)/g)].map((m) => ({ file, url: m[1] ?? m[2] })),
);

function matches(route: string, url: string): boolean {
  const path = url.split(/[?#]/)[0];
  const a = route.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return false;
  // A ${…} placeholder stands for one path segment, like :id in a route
  return a.every((seg, i) => seg === b[i] || (seg.startsWith(":") && b[i] !== "") || (b[i].includes("${") && seg.startsWith(":")));
}

describe("Push urls", () => {
  it("finds the routes and the urls", () => {
    expect(routes).toContain("/termine/:id");
    expect(routes).toContain("/helfer");
    expect(urls.length).toBeGreaterThan(20);
  });

  it("every push url opens a page of the app", () => {
    const broken = urls.filter(({ url }) => !routes.some((r) => matches(r, url)));
    expect(broken).toEqual([]);
  });
});
