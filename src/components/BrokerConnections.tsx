import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { LocaleLink } from "@/components/LocaleLink";
import {
  brokersAvailable,
  connectIbkr,
  disconnectBroker,
  listBrokers,
  refreshHistoricalPrices,
  refreshPrices,
  syncBroker,
  type BrokerConnection,
} from "@/lib/api";
import { ROUTE_SLUGS } from "@/lib/locale";

const ERRORS = [
  "expired", "token", "query", "rate", "pending", "unavailable", "credentials",
  "unconfigured", "sections", "format", "limit",
];
/** "API 400: expired" → expired. */
const reasonOf = (e: unknown): string => {
  const code = /: (\w+)$/.exec((e as Error)?.message ?? "")?.[1] ?? "";
  return ERRORS.includes(code) ? code : "other";
};
/** Interactive Brokers allows ten requests a minute per token. */
const PAUSE_MS = 7000;
const MAX_STEPS = 25;

/**
 * Connect an Interactive Brokers account, sync it and disconnect it. Shows
 * nothing while the server can't keep credentials encrypted.
 */
export function BrokerConnections({ userId }: { userId: string | null }) {
  const { t, i18n } = useTranslation();
  const [server, setServer] = useState<{ available: boolean; daily: boolean } | null>(null);
  const [connections, setConnections] = useState<BrokerConnection[]>([]);
  const [token, setToken] = useState("");
  const [queryId, setQueryId] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // "connect" or a connection id
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let cancelled = false;
    brokersAvailable()
      .then((s) => !cancelled && setServer(s))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!userId || !server?.available) return;
    let cancelled = false;
    listBrokers(userId)
      .then((c) => !cancelled && setConnections(c))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId, server]);

  if (!server?.available) return null;

  const date = (iso: string, time = false) =>
    new Date(iso).toLocaleString(i18n.language, time ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium", timeZone: "UTC" });

  /** The rest of the history, a year per step, and then the prices. */
  async function finish(id: string, more: boolean) {
    if (!userId) return;
    setBusy(id);
    let waited = 0;
    for (let step = 0; more && step < MAX_STEPS; step++) {
      await new Promise((r) => setTimeout(r, PAUSE_MS));
      const r = await syncBroker(userId, id);
      setConnections(r.connections);
      // A report that isn't ready, or too many requests: wait and ask again.
      if ((r.error === "pending" || r.error === "rate") && waited++ < 3) continue;
      if (r.error) return;
      more = r.more ?? false;
    }
    await refreshPrices(userId).catch(() => {});
    void refreshHistoricalPrices(userId).catch(() => {});
  }

  async function run(what: string, action: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(reasonOf(e));
    } finally {
      setBusy(null);
    }
  }

  const connect = () =>
    run("connect", async () => {
      const r = await connectIbkr(userId!, token.trim(), queryId.trim());
      setToken("");
      setQueryId("");
      setAdding(false);
      setConnections(r.connections);
      await finish(r.id!, r.more ?? false);
    });
  const sync = (id: string) =>
    run(id, async () => {
      const r = await syncBroker(userId!, id);
      setConnections(r.connections);
      if (!r.error) await finish(id, r.more ?? false);
    });
  const disconnect = (id: string, rows: "keep" | "delete") =>
    run(id, async () => {
      setConnections((await disconnectBroker(userId!, id, rows)).connections);
      setLeaving(null);
    });

  const showForm = userId && (connections.length === 0 || adding);
  const notice = (n: { code: string; list?: string }) =>
    t(`brokers.notices.${n.code}`, { list: n.code === "historyFrom" && n.list ? date(n.list) : n.list });

  return (
    <section className="card mt-6" id="brokers">
      <h2 className="section-title">{t("brokers.title")}</h2>
      <p className="mt-2 max-w-2xl text-slate-600">{t(server.daily ? "brokers.lead" : "brokers.leadManual")}</p>

      {!userId && (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Link to="/auth/sign-in" className="btn-primary">{t("brokers.signInCta")}</Link>
          <p className="max-w-md text-sm text-slate-600">{t("brokers.signIn")}</p>
        </div>
      )}

      {connections.map((c) => (
        <div key={c.id} className="mt-5 rounded-lg border border-[#e0d2b8] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900">{t("brokers.account", { label: c.label ?? "" })}</h3>
              <p className="mt-1 text-sm text-slate-600">
                {[
                  t("brokers.trades", { n: c.trades }),
                  t("brokers.dividends", { n: c.dividends }),
                  c.historyFrom && t("brokers.from", { date: date(c.historyFrom) }),
                ].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-1 text-sm text-slate-600" role="status">
                {busy === c.id
                  ? t("brokers.syncing")
                  : c.lastSyncAt
                    ? t("brokers.lastSync", { date: date(c.lastSyncAt, true) })
                    : t("brokers.never")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {["expired", "token", "query", "credentials"].includes(c.lastError ?? "") ? (
                <button className="btn-primary" disabled={busy != null} onClick={() => setAdding(true)}>
                  {t("brokers.renew")}
                </button>
              ) : (
                <button className="btn-primary" disabled={busy != null} onClick={() => void sync(c.id)}>
                  {t("brokers.sync")}
                </button>
              )}
              <button className="btn-ghost" disabled={busy != null} onClick={() => setLeaving(c.id)}>
                {t("brokers.disconnect")}
              </button>
            </div>
          </div>
          {c.lastError && busy !== c.id && (
            <p className="mt-3 text-sm text-rose-700">
              {t(`brokers.errors.${ERRORS.includes(c.lastError) ? c.lastError : "other"}`)}
            </p>
          )}
          {c.notices.length > 0 && (
            <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-amber-800">
              {c.notices.map((n) => (
                <li key={n.code}>{notice(n)}</li>
              ))}
            </ul>
          )}
          {leaving === c.id && (
            <div className="mt-4 border-t border-[#e0d2b8] pt-4">
              <p className="max-w-2xl text-sm text-slate-700">{t("brokers.disconnectAsk")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn-primary" disabled={busy != null} onClick={() => void disconnect(c.id, "keep")}>
                  {t("brokers.keep")}
                </button>
                <button className="btn-ghost" disabled={busy != null} onClick={() => void disconnect(c.id, "delete")}>
                  {t("brokers.remove")}
                </button>
                <button className="btn-ghost" disabled={busy != null} onClick={() => setLeaving(null)}>
                  {t("brokers.cancel")}
                </button>
              </div>
            </div>
          )}
          {c.trades > 0 && busy == null && leaving !== c.id && (
            <Link to="/dashboard" className="mt-3 inline-block text-sm text-brand-700 hover:underline">
              {t("brokers.openDashboard")}
            </Link>
          )}
        </div>
      ))}

      {showForm && (
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <details className="group max-w-3xl">
            <summary className="cursor-pointer text-brand-700 hover:underline">{t("brokers.howTitle")}</summary>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-slate-700">
              {(t("brokers.how", { returnObjects: true }) as string[]).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
          <div className="mt-4 grid items-end gap-4 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto]">
            <label className="block text-sm text-slate-600">
              {t("brokers.token")}
              <input
                className="field mt-1.5 h-12 w-full"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            <label className="block text-sm text-slate-600">
              {t("brokers.queryId")}
              <input
                className="field mt-1.5 h-12 w-full"
                inputMode="numeric"
                autoComplete="off"
                value={queryId}
                onChange={(e) => setQueryId(e.target.value)}
              />
            </label>
            <button type="submit" className="btn-primary h-12 px-6" disabled={busy != null || !token.trim() || !queryId.trim()}>
              {t("brokers.connect")}
            </button>
          </div>
          {busy === "connect" && <p className="mt-3 text-sm text-slate-600" role="status">{t("brokers.connecting")}</p>}
        </form>
      )}
      {error && <p className="mt-3 text-sm text-rose-700" role="alert">{t(`brokers.errors.${error}`)}</p>}

      <p className="mt-5 max-w-3xl text-sm text-slate-600">
        {t("brokers.safety")}{" "}
        <LocaleLink to={ROUTE_SLUGS.security.ca} className="text-brand-700 hover:underline">
          {t("brokers.securityLink")}
        </LocaleLink>
      </p>
    </section>
  );
}
