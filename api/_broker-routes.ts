// Broker connections, served by portfolio-import (a file in api/ costs one of
// the 12 functions).
//
//   GET                          the daily sync, for the scheduler only
//   GET  ?broker=available       whether connections can be offered (public)
//   GET  ?broker=list            the caller's connections
//   POST ?broker=connect         { broker: "ibkr", token, queryId }
//   POST ?broker=sync            { id }  one step; `more` asks for another
//   POST ?broker=disconnect      { id, rows: "keep" | "delete" }
//
// Credentials come in once, are stored encrypted, and no answer, log or error
// message carries them back.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { authenticateCronOrUser } from "./_auth.js";
import { accountRef, brokerKey, seal } from "./_broker-crypto.js";
import { flexReason, loadConnection, syncStep, type Connection } from "./_broker-sync.js";
import { fetchFlexStatement, validateCredentials } from "./_ibkr-fetch.js";
import { parseActivity } from "./_ibkr-activity.js";
import { ensureLedgerSchema, type Sql } from "./_ledger-schema.js";

const BUDGET_MS = 40_000; // of the function's 60 s: a slow report can take 20
const AT_ONCE = 4;
const MAX_CONNECTIONS = 5;

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";

async function database(): Promise<Sql | null> {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  return (await import("@neondatabase/serverless")).neon(url);
}

export async function handleBrokers(req: VercelRequest, res: VercelResponse): Promise<void> {
  const send = (status: number, body: unknown) => res.status(status).end(JSON.stringify(body));
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const action = first(req.query?.broker);
  const key = brokerKey();

  if (req.method === "GET" && action === "available") {
    send(200, { available: key != null, daily: Boolean(process.env.CRON_SECRET) });
    return;
  }

  const caller = await authenticateCronOrUser(req, res);
  if (!caller) return;
  if (!key) {
    send(503, { error: "unconfigured" });
    return;
  }
  const sql = await database();
  if (!sql) {
    send(500, { error: "DATABASE_URL not configured" });
    return;
  }
  await ensureLedgerSchema(sql);

  if (caller.cron) {
    send(200, await syncEveryone(sql, key));
    return;
  }
  const userId = caller.userId;

  if (req.method === "GET" && action === "list") {
    send(200, { connections: await list(sql, userId) });
    return;
  }
  if (req.method !== "POST") {
    send(405, { error: "Method not allowed" });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = (typeof req.body === "string" ? JSON.parse(req.body) : (req.body ?? {})) as Record<string, unknown>;
  } catch {
    send(400, { error: "Invalid body" });
    return;
  }

  if (action === "connect") {
    if (body.broker !== "ibkr") {
      send(400, { error: "broker" });
      return;
    }
    const given = validateCredentials(body.token, body.queryId);
    if (!given.ok) {
      send(400, { error: "format" });
      return;
    }
    const { token, queryId } = given;
    let statement;
    try {
      statement = await fetchFlexStatement(token, queryId, { days: 365 });
    } catch {
      send(502, { error: "unavailable" });
      return;
    }
    if (!statement.ok) {
      send(400, { error: flexReason(statement.code) });
      return;
    }
    const activity = parseActivity(statement.xml);
    if (activity.missing.includes("Trades") || !activity.account) {
      send(400, { error: "sections", list: activity.missing.join(", ") || "Account Information" });
      return;
    }
    const ref = accountRef(key, activity.account);
    const others = (await sql`
      SELECT COUNT(*)::int AS n FROM broker_connections
      WHERE user_id = ${userId} AND NOT (broker = 'ibkr' AND account_ref = ${ref})
    `) as Array<{ n: number }>;
    if ((others[0]?.n ?? 0) >= MAX_CONNECTIONS) {
      send(400, { error: "limit" });
      return;
    }
    // Connecting an account again only renews its credentials.
    const saved = (await sql`
      INSERT INTO broker_connections (user_id, broker, account_ref, label, credentials)
      VALUES (${userId}, 'ibkr', ${ref}, ${`…${activity.account.slice(-4)}`},
              ${seal(key, userId, "ibkr", { token, queryId })})
      ON CONFLICT (user_id, broker, account_ref)
        DO UPDATE SET credentials = EXCLUDED.credentials, last_error = NULL
      RETURNING id::text AS id
    `) as Array<{ id: string }>;
    const connection = await loadConnection(sql, userId, saved[0].id);
    const outcome = await syncStep(sql, connection!, key, activity);
    send(200, { id: saved[0].id, more: outcome.ok && outcome.more, connections: await list(sql, userId) });
    return;
  }

  const id = typeof body.id === "string" && /^\d{1,18}$/.test(body.id) ? body.id : null;
  const connection = id ? await loadConnection(sql, userId, id) : null;
  if (!connection) {
    send(404, { error: "Unknown connection" });
    return;
  }

  if (action === "sync") {
    const outcome = await syncStep(sql, connection, key);
    send(200, {
      more: outcome.ok && outcome.more,
      error: outcome.ok ? null : outcome.error,
      connections: await list(sql, userId),
    });
    return;
  }

  if (action === "disconnect") {
    if (body.rows !== "keep" && body.rows !== "delete") {
      send(400, { error: "rows" });
      return;
    }
    // Kept rows become ordinary ones, as if they had come in a file. They remember
    // the account, so connecting it again takes them back (saveActivity).
    const rows =
      body.rows === "delete"
        ? [
            sql`DELETE FROM transactions WHERE user_id = ${userId} AND broker_connection_id = ${connection.id}`,
            sql`DELETE FROM dividends WHERE user_id = ${userId} AND broker_connection_id = ${connection.id}`,
            sql`DELETE FROM interests WHERE user_id = ${userId} AND broker_connection_id = ${connection.id}`,
          ]
        : [
            sql`UPDATE transactions SET broker_connection_id = NULL, external_id = ${connection.account_ref} || '|' || external_id
                WHERE user_id = ${userId} AND broker_connection_id = ${connection.id}`,
            sql`UPDATE dividends SET broker_connection_id = NULL, external_id = ${connection.account_ref} || '|' || external_id
                WHERE user_id = ${userId} AND broker_connection_id = ${connection.id}`,
            sql`UPDATE interests SET broker_connection_id = NULL, external_id = ${connection.account_ref} || '|' || external_id
                WHERE user_id = ${userId} AND broker_connection_id = ${connection.id}`,
          ];
    await sql.transaction([
      ...rows,
      sql`DELETE FROM broker_connections WHERE user_id = ${userId} AND id = ${connection.id}`,
    ]);
    send(200, { connections: await list(sql, userId) });
    return;
  }

  send(400, { error: "Unknown action" });
}

async function list(sql: Sql, userId: string) {
  return await sql`
    SELECT c.id::text AS id, c.broker, c.label, c.last_error AS "lastError", c.notices,
           c.history_done AS "historyDone",
           to_char(c.history_from, 'YYYY-MM-DD') AS "historyFrom",
           to_char(c.last_sync_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "lastSyncAt",
           (SELECT COUNT(*)::int FROM transactions t WHERE t.broker_connection_id = c.id) AS trades,
           (SELECT COUNT(*)::int FROM dividends d WHERE d.broker_connection_id = c.id) AS dividends
    FROM broker_connections c WHERE c.user_id = ${userId} ORDER BY c.id
  `;
}

/** Oldest sync first, so whoever doesn't fit today is first tomorrow. */
async function syncEveryone(sql: Sql, key: Buffer) {
  const started = Date.now();
  const due = (await sql`
    SELECT id::text AS id, user_id FROM broker_connections
    WHERE attempted_at IS NULL OR attempted_at < NOW() - INTERVAL '12 hours'
    ORDER BY attempted_at ASC NULLS FIRST LIMIT 500
  `) as Array<Pick<Connection, "id" | "user_id">>;
  const total = due.length;
  let synced = 0;
  let failed = 0;
  const worker = async () => {
    for (let next = due.shift(); next; next = due.shift()) {
      if (Date.now() - started > BUDGET_MS) {
        due.unshift(next);
        return;
      }
      try {
        const connection = await loadConnection(sql, next.user_id, next.id);
        if (!connection) continue;
        const outcome = await syncStep(sql, connection, key);
        if (outcome.ok) synced++;
        else failed++;
      } catch (e) {
        failed++;
        console.warn("broker sync failed", next.id, (e as Error).name);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return { ok: true, total, synced, failed, left: due.length };
}
