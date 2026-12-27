// Columns and table behind broker connections, fees and withheld tax. Nobody runs
// SQL by hand on the production database, so they are created on first use, like
// the other late tables. db/schema.sql has the same definitions.

import type { NeonQueryFunction } from "@neondatabase/serverless";

export type Sql = NeonQueryFunction<false, false>;

let ready = false;

export async function ensureLedgerSchema(sql: Sql): Promise<void> {
  if (ready) return;
  // ALTER TABLE locks the table even when there is nothing to add: look first.
  const found = (await sql`
    SELECT to_regclass('broker_connections') IS NOT NULL
       AND to_regclass('idx_interests_broker') IS NOT NULL AS done
  `) as Array<{ done: boolean }>;
  if (!found[0]?.done) {
    await sql.transaction([
      sql`ALTER TABLE transactions
            ADD COLUMN IF NOT EXISTS source_currency TEXT NOT NULL DEFAULT 'EUR',
            ADD COLUMN IF NOT EXISTS buy_fees NUMERIC(20, 8),
            ADD COLUMN IF NOT EXISTS sell_fees NUMERIC(20, 8),
            ADD COLUMN IF NOT EXISTS broker_connection_id BIGINT,
            ADD COLUMN IF NOT EXISTS external_id TEXT,
            ADD COLUMN IF NOT EXISTS instrument_id TEXT`,
      sql`ALTER TABLE dividends
            ADD COLUMN IF NOT EXISTS gross_amount NUMERIC(20, 8),
            ADD COLUMN IF NOT EXISTS withholding_tax NUMERIC(20, 8),
            ADD COLUMN IF NOT EXISTS broker_connection_id BIGINT,
            ADD COLUMN IF NOT EXISTS external_id TEXT,
            ADD COLUMN IF NOT EXISTS instrument_id TEXT`,
      sql`ALTER TABLE interests
            ADD COLUMN IF NOT EXISTS broker_connection_id BIGINT,
            ADD COLUMN IF NOT EXISTS external_id TEXT`,
      sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_broker ON transactions (broker_connection_id, external_id)`,
      sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_dividends_broker ON dividends (broker_connection_id, external_id)`,
      sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_interests_broker ON interests (broker_connection_id, external_id)`,
      sql`CREATE TABLE IF NOT EXISTS broker_connections (
            id            BIGSERIAL PRIMARY KEY,
            user_id       TEXT NOT NULL,
            broker        TEXT NOT NULL,
            account_ref   TEXT NOT NULL,
            label         TEXT,
            credentials   TEXT NOT NULL,
            last_sync_at  TIMESTAMPTZ,
            attempted_at  TIMESTAMPTZ,
            last_error    TEXT,
            history_from  DATE,
            history_done  BOOLEAN NOT NULL DEFAULT FALSE,
            empty_years   INTEGER NOT NULL DEFAULT 0,
            notices       JSONB NOT NULL DEFAULT '[]',
            created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (user_id, broker, account_ref)
          )`,
    ]);
  }
  ready = true;
}
