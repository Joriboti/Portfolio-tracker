import { describe, expect, it } from "vitest";
import { chartsOf, splitRows } from "./_research-core";

const row = (slug: string, ticker: string) => ({
  properties: {
    Slug: { rich_text: slug ? [{ plain_text: slug }] : [] },
    Ticker: { rich_text: [{ plain_text: ticker }] },
  },
});

describe("research listing", () => {
  it("lists rows with a slug as articles and the rest as company notes", () => {
    const { articles, companies } = splitRows([row("exor", "EXOR"), row("", "AMD"), row("", "amd"), row("", "")]);
    expect(articles).toHaveLength(1);
    expect(companies).toEqual(["AMD"]);
  });

  it("takes an article's first two pictures, uploaded or linked", () => {
    const file = (url: string) => ({ type: "image", image: { file: { url } } });
    const blocks = [{ type: "paragraph" }, file("a"), { type: "image", image: { external: { url: "b" } } }, { type: "image", image: {} }, file("c")];
    expect(chartsOf(blocks)).toEqual(["a", "b"]);
  });
});
