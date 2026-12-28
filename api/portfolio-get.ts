import type { VercelRequest, VercelResponse } from "@vercel/node";
import { authenticate } from "./_auth.js";
import { inTodaysShares } from "./_splits-core.js";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  try {
    res.setHeader("Content-Type", "application/json");

    if (req.method !== "GET") {
      res.status(405).end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      res
        .status(500)
        .end(JSON.stringify({ error: "DATABASE_URL not configured" }));
      return;
    }

    const userId = await authenticate(req, res);
    if (!userId) return;

    const mod = await import("@neondatabase/serverless");
    const sql = mod.neon(dbUrl);

    const [stored, dividends, interests, wealth, last, dividendEvents] =
      await Promise.all([
        sql`
          SELECT
            ticker, shares,
            buy_price AS "buyPrice",
            buy_value AS "buyValue",
            to_char(buy_date, 'YYYY-MM-DD') AS "buyDate",
            sell_shares AS "sellShares",
            sell_price AS "sellPrice",
            sell_value AS "sellValue",
            to_char(sell_date, 'YYYY-MM-DD') AS "sellDate",
            result, portfolio,
            -- Read through the row's JSON so a database whose table predates
            -- the column still answers (null = EUR) instead of failing.
            to_jsonb(tx) ->> 'source_currency' AS currency,
            to_jsonb(tx) ->> 'buy_fees' AS "buyFees",
            to_jsonb(tx) ->> 'sell_fees' AS "sellFees"
          FROM transactions tx
          WHERE user_id = ${userId}
          ORDER BY id ASC
        `,
        sql`
          SELECT ticker, amount, to_char(paid_at, 'YYYY-MM-DD') AS date, currency,
                 to_jsonb(d) ->> 'gross_amount' AS gross,
                 to_jsonb(d) ->> 'withholding_tax' AS withholding
          FROM dividends d
          WHERE user_id = ${userId}
          ORDER BY paid_at NULLS LAST
        `,
        sql`
          SELECT amount, to_char(paid_at, 'YYYY-MM-DD') AS date, currency
          FROM interests
          WHERE user_id = ${userId}
          ORDER BY paid_at NULLS LAST
        `,
        sql`
          SELECT category, label, value
          FROM wealth_entries
          WHERE user_id = ${userId}
          ORDER BY id ASC
        `,
        sql`SELECT MAX(as_of) AS "lastPriceUpdate" FROM prices`,
        sql`
          SELECT ticker, to_char(ex_date, 'YYYY-MM-DD') AS "exDate",
                 amount, currency
          FROM dividend_events
          ORDER BY ticker, ex_date DESC
        `,
      ]);

    const { rows: transactions, splits } = await inTodaysShares(
      sql,
      stored as Array<Record<string, unknown> & { ticker: string }>,
    );

    res.status(200).end(
      JSON.stringify({
        transactions,
        splits,
        dividends,
        interests,
        wealth,
        dividendEvents,
        lastPriceUpdate:
          (last as Array<{ lastPriceUpdate: string | null }>)[0]
            ?.lastPriceUpdate ?? null,
      }),
    );
  } catch (e) {
    const err = e as Error;
    res
      .status(500)
      .end(JSON.stringify({ error: err?.message ?? "Portfolio query failed" }));
  }
}
