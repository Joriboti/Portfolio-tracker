import { useTranslation } from "react-i18next";
import { distance, ratingVerdict, trendVerdict, type HoldingSignals } from "@/lib/signals";
import { useFigures } from "@/hooks/useFigures";

/** The small notices beside a ticker. Neither is good or bad news, so no green or red.
 *  On a phone there is no room beside the ticker; the reading below lists them. */
export function SignalBadges({ signals }: { signals: HoldingSignals | null | undefined }) {
  const { t } = useTranslation();
  const { times, signed, price } = useFigures();
  const rating = signals?.rating;
  const trend = signals?.trend;
  const badges: { key: string; label: string; title: string }[] = [];
  if (rating && ratingVerdict(rating) === "below") {
    badges.push({
      key: "rating",
      label: t("reading.badgeRating"),
      title: t("reading.badgeRatingTitle", {
        now: times(rating.now),
        average: times(rating.average),
        diff: signed(distance(rating.now, rating.average)),
      }),
    });
  }
  if (trend && trendVerdict(trend) === "below") {
    badges.push({
      key: "trend",
      label: t("reading.badgeTrend"),
      title: t("reading.badgeTrendTitle", {
        now: price(trend.price),
        average: price(trend.average),
        diff: signed(distance(trend.price, trend.average)),
      }),
    });
  }
  if (badges.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1 max-sm:hidden">
      {badges.map((b) => (
        <span
          key={b.key}
          title={b.title}
          className="whitespace-nowrap rounded-full border border-[#e0d2b8] bg-[#faf3e6] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[#6b5636]"
        >
          {b.label}
        </span>
      ))}
    </span>
  );
}
