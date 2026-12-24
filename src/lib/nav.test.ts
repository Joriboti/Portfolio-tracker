import { describe, expect, it } from "vitest";
import { currentNav } from "./nav";

const at = (path: string) => {
  const c = currentNav(path);
  return c && [c.section.key, c.item.to];
};

describe("currentNav", () => {
  it("places the app pages in the portfolio section", () => {
    expect(at("/dashboard")).toEqual(["portfolio", "/dashboard"]);
    expect(at("/ca/radiografia")).toEqual(["portfolio", "/radiografia"]);
  });

  it("recognises a translated slug in every language", () => {
    for (const p of ["/ca/dcf-invers", "/es/dcf-inverso", "/reverse-dcf-calculator"]) {
      expect(at(p)).toEqual(["models", "/dcf-invers"]);
    }
  });

  it("prefers the most specific page", () => {
    expect(at("/es/explore/AAPL")).toEqual(["stocks", "/explore"]);
    expect(at("/explore/compare/ko-vs-pep")).toEqual(["stocks", "/explore/compare"]);
  });

  it("is null outside every section", () => {
    for (const p of ["/", "/ca", "/es/", "/account", "/ca/privacitat", "/taxes-old"]) {
      expect(at(p)).toBeNull();
    }
  });
});
