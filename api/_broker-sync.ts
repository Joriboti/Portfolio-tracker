// Broker connections: brings the trades, dividends and interest of a connected
// account into the user's own tables, so every page counts them like any other
// row. Rows from a broker carry their connection and the broker's own id, which
// makes a second sync of the same days change nothing.

import { fetchFlexStatement } from "./_ibkr-fetch.js";
import { parseActivity, type Activity } from "./_ibkr-activity.js";
import { open } from "./_broker-crypto.js";
import { inTodaysShares } from "./_splits-core.js";
import { resolveTickers, storageKey } from "./_ticker-resolve.js";
import type { Sql } from "./_ledger-schema.js";

const DAY_MS = 86_400_000;
const YEAR_DAYS = 365; // the longest range one Flex report covers
const MAX_YEARS = 15;

export type IbkrCredentials = { token: string; queryId: string };
export type BrokerNotice = {
  code: Activity["notices"][number]["code"] | "mismatch" | "repeated" | "historyFrom" | "sections";
  list?: string;
};

export type Connection = {
  id: string;
  user_id: string;
  broker: string;
  account_ref: string;
  credentials: string;
  days_since: number | null;
  /** The last sync was minutes ago, so this one is the next step of the history. */
  just_synced: boolean;
  history_from: string | null;
  history_done: boolean;
  empty_years: number;
  notices: BrokerNotice[];
};

export type SyncOutcome = { ok: true; more: boolean } | { ok: false; error: string };

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => iso(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/** Flex error codes, as the reasons the page knows how to explain. */
export function flexReason(code: number | null): string {
  switch (code) {
    case 1012:
      return "expired";
    case 1010:
    case 1011:
    case 1013:
    case 1015:
      return "token";
    case 1014:
    case 1016:
    case 1017:
    case 1020:
      return "query";
    case 1018:
      return "rate";
    case 1001:
    case 1004:
    case 1005:
    case 1006:
    case 1007:
    case 1008:
    case 1009:
    case 1019:
    case 1021:
      return "pending";
    default:
      return "unavailable";
  }
}

export async function loadConnection(sql: Sql, userId: string, id: string): Promise<Connection | null> {
  const rows = (await sql`
    SELECT id::text AS id, user_id, broker, account_ref, credentials,
           CEIL(EXTRACT(EPOCH FROM NOW() - last_sync_at) / 86400)::int AS days_since,
           COALESCE(last_sync_at > NOW() - INTERVAL '30 minutes', FALSE) AS just_synced,
           to_char(history_from, 'YYYY-MM-DD') AS history_from,
           history_done, empty_years, notices
    FROM broker_connections WHERE id = ${id} AND user_id = ${userId}
  `) as Connection[];
  return rows[0] ?? null;
}

/** One ticker per security: the one already in the portfolio when there is one. */
async function tickersFor(
  sql: Sql,
  connection: Pick<Connection, "id" | "user_id">,
  activity: Activity,
): Promise<Map<string, string>> {
  const incoming = new Map<string, string>();
  for (const r of [...activity.trades, ...activity.dividends]) incoming.set(r.instrument, r.ticker);
  if (incoming.size === 0) return incoming;
  const [known, own] = (await Promise.all([
    // The user may have renamed it on the dashboard.
    sql`SELECT DISTINCT ON (instrument_id) instrument_id AS instrument, ticker FROM transactions
        WHERE broker_connection_id = ${connection.id} ORDER BY instrument_id, id DESC`,
    sql`SELECT DISTINCT ticker FROM transactions
        WHERE user_id = ${connection.user_id} AND broker_connection_id IS DISTINCT FROM ${connection.id}`,
  ])) as [Array<{ instrument: string; ticker: string }>, Array<{ ticker: string }>];
  const symbols = await resolveTickers(sql, null, [...incoming.values(), ...own.map((o) => o.ticker)]);
  const symbolOf = (t: string) => symbols.get(t.toUpperCase())?.symbol ?? t;
  // "ITX" typed in the Excel and "ITX.MC" from the broker are one holding.
  const bySymbol = new Map(own.map((o) => [symbolOf(o.ticker), o.ticker]));
  const renamed = new Map(known.map((k) => [k.instrument, k.ticker]));
  for (const [instrument, ticker] of incoming) {
    incoming.set(instrument, renamed.get(instrument) ?? bySymbol.get(ticker) ?? ticker);
  }
  return incoming;
}

export async function saveActivity(
  sql: Sql,
  connection: Pick<Connection, "id" | "user_id" | "account_ref" | "broker">,
  activity: Activity,
): Promise<void> {
  // Rows kept from an earlier connection of this account are the same rows.
  const ref = `${connection.account_ref}|`;
  await sql.transaction([
    sql`UPDATE transactions SET broker_connection_id = ${connection.id}::bigint, external_id = substr(external_id, ${ref.length + 1}::int)
        WHERE user_id = ${connection.user_id} AND broker_connection_id IS NULL AND starts_with(external_id, ${ref})`,
    sql`UPDATE dividends SET broker_connection_id = ${connection.id}::bigint, external_id = substr(external_id, ${ref.length + 1}::int)
        WHERE user_id = ${connection.user_id} AND broker_connection_id IS NULL AND starts_with(external_id, ${ref})`,
    sql`UPDATE interests SET broker_connection_id = ${connection.id}::bigint, external_id = substr(external_id, ${ref.length + 1}::int)
        WHERE user_id = ${connection.user_id} AND broker_connection_id IS NULL AND starts_with(external_id, ${ref})`,
  ]);

  const tickers = await tickersFor(sql, connection, activity);
  const { trades, dividends, interests } = activity;
  const buy = <T>(t: (typeof trades)[number], v: T) => (t.side === "buy" ? v : null);
  const sell = <T>(t: (typeof trades)[number], v: T) => (t.side === "sell" ? v : null);
  const queries = [];
  if (trades.length > 0) {
    queries.push(sql`
      INSERT INTO transactions
        (user_id, portfolio, broker_connection_id, external_id, instrument_id, ticker, shares,
         buy_price, buy_value, buy_date, sell_shares, sell_price, sell_value, sell_date,
         result, buy_fees, sell_fees, source_currency)
      SELECT ${connection.user_id}, ${connection.broker}, ${connection.id}::bigint, u.*
      FROM unnest(
        ${trades.map((t) => t.externalId)}::text[],
        ${trades.map((t) => t.instrument)}::text[],
        ${trades.map((t) => tickers.get(t.instrument) ?? t.ticker)}::text[],
        ${trades.map((t) => buy(t, t.shares) ?? 0)}::numeric[],
        ${trades.map((t) => buy(t, t.value / t.shares))}::numeric[],
        ${trades.map((t) => buy(t, t.value))}::numeric[],
        ${trades.map((t) => buy(t, t.date))}::date[],
        ${trades.map((t) => sell(t, t.shares))}::numeric[],
        ${trades.map((t) => sell(t, t.value / t.shares))}::numeric[],
        ${trades.map((t) => sell(t, t.value))}::numeric[],
        ${trades.map((t) => sell(t, t.date))}::date[],
        ${trades.map((t) => t.result)}::numeric[],
        ${trades.map((t) => buy(t, t.fees))}::numeric[],
        ${trades.map((t) => sell(t, t.fees))}::numeric[],
        ${trades.map((t) => t.currency)}::text[]
      ) AS u
      ON CONFLICT (broker_connection_id, external_id) DO UPDATE SET
        shares = EXCLUDED.shares, buy_price = EXCLUDED.buy_price, buy_value = EXCLUDED.buy_value,
        buy_date = EXCLUDED.buy_date, sell_shares = EXCLUDED.sell_shares, sell_price = EXCLUDED.sell_price,
        sell_value = EXCLUDED.sell_value, sell_date = EXCLUDED.sell_date, result = EXCLUDED.result,
        buy_fees = EXCLUDED.buy_fees, sell_fees = EXCLUDED.sell_fees, source_currency = EXCLUDED.source_currency
    `);
  }
  if (dividends.length > 0) {
    // Tax is sometimes corrected months later, on the line of the first payment.
    queries.push(sql`
      INSERT INTO dividends
        (user_id, broker_connection_id, external_id, instrument_id, ticker,
         amount, gross_amount, withholding_tax, paid_at, currency)
      SELECT ${connection.user_id}, ${connection.id}::bigint, u.*
      FROM unnest(
        ${dividends.map((d) => d.externalId)}::text[],
        ${dividends.map((d) => d.instrument)}::text[],
        ${dividends.map((d) => tickers.get(d.instrument) ?? d.ticker)}::text[],
        ${dividends.map((d) => d.amount)}::numeric[],
        ${dividends.map((d) => d.gross)}::numeric[],
        ${dividends.map((d) => d.withholding)}::numeric[],
        ${dividends.map((d) => d.date)}::date[],
        ${dividends.map((d) => d.currency)}::text[]
      ) AS u
      ON CONFLICT (broker_connection_id, external_id) DO UPDATE SET
        amount = EXCLUDED.amount, gross_amount = EXCLUDED.gross_amount,
        withholding_tax = EXCLUDED.withholding_tax
    `);
  }
  if (interests.length > 0) {
    queries.push(sql`
      INSERT INTO interests (user_id, broker_connection_id, external_id, amount, paid_at, currency)
      SELECT ${connection.user_id}, ${connection.id}::bigint, u.*
      FROM unnest(
        ${interests.map((i) => i.externalId)}::text[],
        ${interests.map((i) => i.amount)}::numeric[],
        ${interests.map((i) => i.date)}::date[],
        ${interests.map((i) => i.currency)}::text[]
      ) AS u
      ON CONFLICT (broker_connection_id, external_id) DO UPDATE SET amount = EXCLUDED.amount
    `);
  }
  if (queries.length > 0) await sql.transaction(queries);
}

type StoredTrade = {
  id: string; ticker: string; connection: string | null;
  shares: string; bought: string | null; sold_shares: string | null; sold: string | null;
};
type StoredInterest = { id: string; connection: string | null; amount: string; paid: string | null };
type StoredDividend = { id: string; ticker: string; connection: string | null; amount: string; gross: string | null; paid: string | null };

/**
 * Leaves out broker rows the user had already written in the Excel or by hand:
 * the same security, day and side with the same number of shares in total, or a
 * dividend or interest within five days and 3% of the net or the gross. Returns
 * how many.
 */
export async function dropRepeated(sql: Sql, userId: string): Promise<number> {
  const [trades, dividends, interests] = (await Promise.all([
    sql`SELECT id::text AS id, ticker, broker_connection_id::text AS connection, shares::text AS shares,
               to_char(buy_date, 'YYYY-MM-DD') AS bought, sell_shares::text AS sold_shares,
               to_char(sell_date, 'YYYY-MM-DD') AS sold
        FROM transactions WHERE user_id = ${userId}`,
    sql`SELECT id::text AS id, ticker, broker_connection_id::text AS connection, amount::text AS amount,
               gross_amount::text AS gross, to_char(paid_at, 'YYYY-MM-DD') AS paid
        FROM dividends WHERE user_id = ${userId}`,
    sql`SELECT id::text AS id, broker_connection_id::text AS connection, amount::text AS amount,
               to_char(paid_at, 'YYYY-MM-DD') AS paid
        FROM interests WHERE user_id = ${userId}`,
  ])) as [StoredTrade[], StoredDividend[], StoredInterest[]];
  if (![...trades, ...dividends, ...interests].some((r) => !r.connection)) return 0;

  const symbols = await resolveTickers(sql, null, [...trades, ...dividends].map((r) => r.ticker));
  const symbolOf = (t: string) => symbols.get(t.toUpperCase())?.symbol ?? storageKey(t);

  type Group = { own: number; broker: number; ids: string[] };
  const days = new Map<string, Group>();
  const count = (t: StoredTrade, side: string, date: string | null, shares: number) => {
    if (!date || !(shares > 0)) return;
    const key = `${symbolOf(t.ticker)}|${side}|${date}`;
    const g = days.get(key) ?? { own: 0, broker: 0, ids: [] };
    if (t.connection) {
      g.broker += shares;
      g.ids.push(t.id);
    } else g.own += shares;
    days.set(key, g);
  };
  for (const t of trades) {
    count(t, "buy", t.bought, Number(t.shares));
    count(t, "sell", t.sold, Number(t.sold_shares ?? 0));
  }
  const repeatedTrades = [...days.values()]
    .filter((g) => g.broker > 0 && Math.abs(g.own - g.broker) <= 1e-4 * g.broker)
    .flatMap((g) => g.ids);

  const near = (a: number, b: number) => Math.abs(a - b) <= 0.03 * Math.abs(b) + 0.005;
  const soon = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 5 * DAY_MS;
  /** Broker rows with a row of the user's to match, each used once. */
  const repeats = <R extends { id: string; connection: string | null; amount: string; paid: string | null }>(
    all: R[],
    same: (own: R, broker: R) => boolean,
  ): string[] => {
    const own = all.filter((r) => !r.connection && r.paid);
    return all.flatMap((r) => {
      if (!r.connection || !r.paid) return [];
      const at = own.findIndex((o) => soon(o.paid!, r.paid!) && same(o, r));
      if (at < 0) return [];
      own.splice(at, 1);
      return [r.id];
    });
  };
  const repeatedDividends = repeats(
    dividends,
    (o, d) =>
      symbolOf(o.ticker) === symbolOf(d.ticker) &&
      (near(Number(o.amount), Number(d.amount)) || (d.gross != null && near(Number(o.amount), Number(d.gross)))),
  );
  const repeatedInterests = repeats(interests, (o, i) => near(Number(o.amount), Number(i.amount)));

  const total = repeatedTrades.length + repeatedDividends.length + repeatedInterests.length;
  if (total > 0) {
    await sql.transaction([
      sql`DELETE FROM transactions WHERE user_id = ${userId} AND broker_connection_id IS NOT NULL
            AND id = ANY(${repeatedTrades}::bigint[])`,
      sql`DELETE FROM dividends WHERE user_id = ${userId} AND broker_connection_id IS NOT NULL
            AND id = ANY(${repeatedDividends}::bigint[])`,
      sql`DELETE FROM interests WHERE user_id = ${userId} AND broker_connection_id IS NOT NULL
            AND id = ANY(${repeatedInterests}::bigint[])`,
    ]);
  }
  return total;
}

/** Holdings whose shares don't add up to what the broker says is held today. */
async function mismatches(sql: Sql, connection: Connection, activity: Activity): Promise<string[]> {
  if (!activity.positions) return [];
  const stored = (await sql`
    SELECT ticker, instrument_id AS instrument, shares, buy_price AS "buyPrice", buy_value AS "buyValue",
           to_char(buy_date, 'YYYY-MM-DD') AS "buyDate", sell_shares AS "sellShares",
           sell_price AS "sellPrice", sell_value AS "sellValue",
           to_char(sell_date, 'YYYY-MM-DD') AS "sellDate", source_currency AS currency
    FROM transactions WHERE broker_connection_id = ${connection.id}
  `) as Array<Record<string, unknown> & { ticker: string; instrument: string }>;
  // Where the user wrote some of the trades, the broker's rows alone fall short.
  const own = new Set(
    ((await sql`
      SELECT DISTINCT ticker FROM transactions
      WHERE user_id = ${connection.user_id} AND broker_connection_id IS DISTINCT FROM ${connection.id}
    `) as Array<{ ticker: string }>).map((o) => o.ticker),
  );
  const { rows, splits } = await inTodaysShares(sql, stored);
  const unsure = new Set([...own, ...splits.pending]); // splits not looked up yet
  const held = new Map<string, number>();
  const names = new Map<string, string>();
  for (const r of rows) {
    held.set(r.instrument, (held.get(r.instrument) ?? 0) + Number(r.shares ?? 0) - Number(r.sellShares ?? 0));
    names.set(r.instrument, r.ticker);
  }
  const actual = new Map<string, number>();
  for (const p of activity.positions) actual.set(p.instrument, (actual.get(p.instrument) ?? 0) + p.shares);
  return [...new Set([...held.keys(), ...actual.keys()])]
    .filter((i) => {
      const want = actual.get(i) ?? 0;
      return Math.abs((held.get(i) ?? 0) - want) > Math.max(1e-6, Math.abs(want) * 1e-4);
    })
    .map((i) => names.get(i) ?? activity.positions?.find((p) => p.instrument === i)?.ticker ?? i)
    .filter((ticker) => !unsure.has(ticker));
}

function mergeNotices(previous: BrokerNotice[], next: BrokerNotice[]): BrokerNotice[] {
  const lists = new Map<BrokerNotice["code"], Set<string>>();
  for (const n of [...previous, ...next]) {
    if (!n.list) continue;
    const set = lists.get(n.code) ?? new Set();
    n.list.split(", ").forEach((x) => set.add(x));
    lists.set(n.code, set);
  }
  return [...lists].map(([code, set]) => ({ code, list: [...set].slice(0, 30).join(", ") }));
}

/** What the report says went wrong or is incomplete, whatever else happens. */
const LASTING = new Set<BrokerNotice["code"]>(["unsupported", "corporateActions", "unreadable", "currency", "historyFrom"]);

/**
 * One step: first the days since the last sync, then one more year of history
 * per call until the account's beginning. `first` is a report already in hand,
 * from the check made when connecting.
 */
export async function syncStep(
  sql: Sql,
  connection: Connection,
  key: Buffer,
  first?: Activity,
): Promise<SyncOutcome> {
  const fail = async (error: string): Promise<SyncOutcome> => {
    await sql`UPDATE broker_connections SET last_error = ${error}, attempted_at = NOW() WHERE id = ${connection.id}`;
    return { ok: false, error };
  };

  let credentials: IbkrCredentials;
  try {
    credentials = open<IbkrCredentials>(key, connection.user_id, connection.broker, connection.credentials);
  } catch {
    return fail("credentials");
  }

  const today = iso(Date.now());
  const historyStep = !first && connection.just_synced && !connection.history_done;
  const to = addDays(connection.history_from ?? today, -1);
  const from = addDays(to, -(YEAR_DAYS - 1));
  // A month over the gap, for tax lines corrected afterwards.
  const days = connection.days_since == null ? YEAR_DAYS : Math.min(YEAR_DAYS, connection.days_since + 30);

  let activity = first;
  if (!activity) {
    let fetched;
    try {
      fetched = await fetchFlexStatement(credentials.token, credentials.queryId, historyStep ? { from, to } : { days });
    } catch {
      return fail("unavailable");
    }
    if (!fetched.ok) {
      const reason = flexReason(fetched.code);
      // Before the account existed there is no report to make.
      if (historyStep && !["rate", "pending", "expired", "token"].includes(reason)) {
        const notices = mergeNotices(connection.notices, [{ code: "historyFrom", list: connection.history_from ?? today }]);
        await sql`UPDATE broker_connections
          SET history_done = TRUE, attempted_at = NOW(), notices = ${JSON.stringify(notices)}::jsonb
          WHERE id = ${connection.id}`;
        return { ok: true, more: true };
      }
      return fail(reason);
    }
    activity = parseActivity(fetched.xml);
  }

  await saveActivity(sql, connection, activity);
  const repeated = await dropRepeated(sql, connection.user_id);

  const empty = activity.trades.length + activity.dividends.length + activity.interests.length === 0;
  const emptyYears = historyStep ? (empty ? connection.empty_years + 1 : 0) : connection.empty_years;
  const startOfYear = historyStep ? from : (connection.history_from ?? addDays(today, -YEAR_DAYS));
  const done =
    connection.history_done ||
    emptyYears >= 2 ||
    Date.parse(startOfYear) < Date.now() - MAX_YEARS * YEAR_DAYS * DAY_MS;

  const notices: BrokerNotice[] = mergeNotices(connection.notices.filter((n) => LASTING.has(n.code)), activity.notices);
  if (repeated > 0 || connection.notices.some((n) => n.code === "repeated")) notices.push({ code: "repeated" });
  if (activity.missing.length > 0) notices.push({ code: "sections", list: activity.missing.join(", ") });
  // Holdings are compared with today's report, once the whole history is in.
  if (!historyStep && done) {
    const off = await mismatches(sql, connection, activity);
    if (off.length > 0) notices.push({ code: "mismatch", list: off.slice(0, 30).join(", ") });
  }

  await sql`
    UPDATE broker_connections SET
      last_sync_at = NOW(), attempted_at = NOW(), last_error = NULL,
      history_from = ${startOfYear}::date, history_done = ${done}, empty_years = ${emptyYears},
      notices = ${JSON.stringify(notices)}::jsonb
    WHERE id = ${connection.id}
  `;
  // After the last year, one more step with today's report to compare holdings.
  return { ok: true, more: !done || historyStep };
}

/** After the portfolio is replaced by a file, everything is read again. */
export async function afterImport(sql: Sql, userId: string): Promise<void> {
  const mine = (await sql`SELECT 1 FROM broker_connections WHERE user_id = ${userId} LIMIT 1`) as unknown[];
  if (mine.length === 0) return;
  await dropRepeated(sql, userId);
  await sql`
    UPDATE broker_connections
    SET last_sync_at = NULL, history_from = NULL, history_done = FALSE, empty_years = 0
    WHERE user_id = ${userId}
  `;
}
