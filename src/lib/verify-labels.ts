// Bridges i18n into the artefact builders, which are deliberately
// translation-free: the PDF and the card take plain strings, so the same layout
// code renders a Catalan report and an English one with no branching.

import type { TFunction } from "i18next";
import type { SnapshotBody } from "./verify";
import type { ReportFormat, ReportLabels } from "./verify-report";

const REGION_KEYS = ["US", "Europe", "UK", "Asia", "Crypto", "Other", "Unknown"] as const;

/** Broker ids as stored in the snapshot, mapped to how they are written. */
const BROKER_NAMES: Record<string, string> = {
  ibkr: "Interactive Brokers",
};

export function buildReportLabels(
  t: TFunction,
  opts: {
    code: string;
    origin: string;
    /** The card being labelled; null while there is none yet. */
    body: Pick<SnapshotBody, "tier" | "broker" | "funds"> | null;
    fmt: ReportFormat;
  },
): ReportLabels {
  const host = opts.origin.replace(/^https?:\/\//, "");
  const isBroker = opts.body?.tier === "broker";
  const broker = opts.body?.broker ?? "";
  const brokerName = BROKER_NAMES[broker] ?? broker;
  const f = opts.body?.funds;
  const note = (key: string, count: number, extra = {}) =>
    count > 0 ? [t(`verify.funds.${key}`, { count, ...extra })] : [];
  return {
    brand: "TrimmTrack",
    url: host,
    title: t("verify.docTitle"),
    tierLabel: isBroker
      ? t("verify.tierBrokerNamed", { broker: brokerName })
      : t("verify.tierSelf"),
    attestation: isBroker
      ? t("verify.attestationBroker", { broker: brokerName })
      : t("verify.attestation"),
    issuedOn: t("verify.issuedOn"),
    distribution: t("verify.distribution"),
    regions: t("verify.regions"),
    sectors: t("verify.sectors"),
    keyFigures: t("verify.keyFigures"),
    holdings: t("verify.holdings"),
    // Once funds are opened the largest weight is a company, not a position.
    topPosition: f?.open ? t("xray.metrics.topCompany") : t("verify.topPosition"),
    effectiveN: t("verify.effectiveN"),
    // A positions statement yields the unrealised return on cost, not the
    // money-weighted return the self tier computes from transactions. Two
    // different measures must never share one label.
    totalReturn: isBroker ? t("verify.unrealisedReturn") : t("verify.totalReturn"),
    irr: t("verify.irr"),
    totalValue: t("verify.totalValue"),
    totalCost: t("verify.totalCost"),
    realized: t("verify.realized"),
    dividends: t("verify.dividends"),
    other: t("verify.other"),
    grade: t("verify.grade"),
    verifyTitle: t("verify.howTitle"),
    verifyHint: t("verify.howBody", { host }),
    verifyShort: t("verify.cardFooter", { host, code: opts.code }),
    fundNotes: f
      ? [
          ...note("open", f.open, { companies: opts.fmt.number(f.companies) }),
          ...note("estimated", f.estimated),
          ...note("unplaced", f.unplaced),
          ...note("shut", f.shut),
        ]
      : [],
    fundCard: f
      ? [
          ...note("cardOpen", f.open, { companies: opts.fmt.number(f.companies) }),
          [
            ...note("cardEstimated", f.estimated),
            ...note("cardUnplaced", f.unplaced),
            ...note("cardShut", f.shut),
          ].join(" · "),
        ].filter(Boolean)
      : [],
    code: t("verify.code"),
    digest: t("verify.digest"),
    revoked: t("verify.revoked"),
    disclaimer: t("verify.disclaimer"),
    regionNames: Object.fromEntries(
      REGION_KEYS.map((k) => [k, t(`xray.regions.${k}`)]),
    ) as Record<string, string>,
  };
}

export function buildReportFormat(locale: string): ReportFormat {
  const nf = (dp: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: dp,
      maximumFractionDigits: dp,
    });
  return {
    pct: (v, signed) =>
      v == null ? "—" : `${signed && v >= 0 ? "+" : ""}${nf(1).format(v * 100)} %`,
    money: (v) => (v == null ? "—" : `${nf(0).format(v)} €`),
    number: (v, dp = 0) => nf(dp).format(v),
    date: (iso) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime())
        ? iso
        : d.toLocaleDateString(locale, { dateStyle: "long" });
    },
  };
}
