import { LocaleLink } from "@/components/LocaleLink";
import { GuideSection, GuideTable, type GuideFaq } from "@/components/tools/ToolGuide";
import { ETF_EXAMPLES, ETF_HIGH_FEE, ETF_INVESTED, XRAY_EXAMPLES } from "@/lib/tool-examples";

// English copy for the two tools whose pages are otherwise built from the
// locale files (/portfolio-x-ray, /forecast). Only rendered on the English URLs.

const n = (v: number) => v.toLocaleString("en-US");
const link = "text-brand-700 underline";

export const XRAY_FAQS_EN: GuideFaq[] = [
  {
    q: "How many stocks do I need for a good grade?",
    a: "The breadth part of the score stops growing at 15 holdings, and the concentration part at 10 effective holdings. Beyond that, spreading across regions and sectors moves the grade more than adding names.",
  },
  {
    q: "Is an A better than a C?",
    a: "It means more diversified, not better. A concentrated portfolio can beat a spread one, and it can also fall much further. The grade tells you how much depends on a few positions, so that it is a choice and not an accident.",
  },
];

export function XrayGuideEn() {
  return (
    <>
      <GuideSection title="How the diversification grade works">
        <p>
          The X-ray turns your holdings into a score from 0 to 100 and a letter from F to A+. It adds
          up four parts:
        </p>
        <GuideTable
          head={["What it measures", "Weight", "Full marks at"]}
          rows={[
            ["Concentration: how evenly your money is split", "34%", "10 effective holdings"],
            ["Breadth: how many positions you own", "24%", "15 holdings"],
            ["Region: how it is spread by listing", "21%", "Never quite"],
            ["Sector: how it is spread by industry", "21%", "Never quite"],
          ]}
        />
        <p>
          When we lack sector data for most of your portfolio, that part is left out and its weight
          goes to the other three, so you are not marked down for a gap in our data.
        </p>
      </GuideSection>

      <GuideSection title="How ETFs are scored">
        <p>
          A stock ETF is measured by the companies inside it, not as one position. A single world ETF
          holds hundreds of companies across many sectors and countries, and the grade reflects that.
          If you also own Apple shares, they are added to the Apple inside the fund.
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Companies:</strong> we see each fund's ten largest holdings. None of the others can
            be bigger than the tenth, so we count the fewest companies that fit. The figures marked
            with a + are that minimum.
          </li>
          <li>
            <strong>Sectors:</strong> the fund's own split, from Yahoo Finance.
          </li>
          <li>
            <strong>Countries:</strong> from the reports US funds file with the SEC, a few months old.
            European ETFs do not file there, so we use the US fund that follows the same index or a
            very similar one and mark it as an estimate.
          </li>
          <li>
            <strong>No country data:</strong> the grade assumes the worst case, so it can only be too
            low.
          </li>
          <li>
            <strong>Bond, gold and mixed funds:</strong> they still count as a single holding.
          </li>
        </ul>
      </GuideSection>

      <GuideSection title="Effective holdings: the number to look at first">
        <p>
          Owning ten stocks does not mean being spread across ten stocks. If one of them is 55% of
          your money, the other nine barely matter. The effective number of holdings captures this:
          square each weight, add them up, and divide 1 by the result.
        </p>
        <GuideTable
          head={["Portfolio", "Effective holdings", "Score", "Grade"]}
          rows={XRAY_EXAMPLES.map((e) => [e.name, e.effectiveN, `${e.score} / 100`, e.grade])}
        />
        <p>
          The second and third portfolios both hold ten stocks. The second behaves like a portfolio
          of three.
        </p>
      </GuideSection>

      <GuideSection title="What the risk flags mean">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Too concentrated:</strong> one position is 30% or more of the portfolio.
          </li>
          <li>
            <strong>Few holdings:</strong> you own fewer than five positions.
          </li>
          <li>
            <strong>Geographic bias:</strong> 75% or more sits in one region.
          </li>
          <li>
            <strong>Sector concentration:</strong> 40% or more sits in one sector.
          </li>
          <li>
            <strong>Single currency:</strong> four or more positions, all trading in the same currency.
          </li>
          <li>
            <strong>Too many tiny positions:</strong> five or more positions under 1% each.
          </li>
        </ul>
        <p>
          For a share, region comes from where it is listed, not from where the company sells. Apple counts
          as US even though much of its revenue comes from elsewhere.
        </p>
      </GuideSection>

      <GuideSection title="What to do with the result">
        <p>
          Start with the largest position. Ask what a 50% fall in it would do to the whole portfolio,
          and whether you could live with that. Then check whether your next purchases go to a sector
          or region you already have plenty of. To look closer at a big position, run a{" "}
          <LocaleLink className={link} to="/reverse-dcf-calculator">
            reverse DCF
          </LocaleLink>{" "}
          and see what growth its price assumes. If you plan to trim it, the{" "}
          <LocaleLink className={link} to="/fifo-capital-gains-calculator">
            FIFO calculator
          </LocaleLink>{" "}
          shows the gain you would realize.
        </p>
      </GuideSection>
    </>
  );
}

export const FORECAST_FAQS_EN: GuideFaq[] = [
  {
    q: "Is this ETF simulator free?",
    a: "Yes. It runs in your browser, with no account and no limit on the number of simulations.",
  },
  {
    q: "Does it use the past prices of a specific ETF?",
    a: "No. You enter the return, volatility and fee you expect, and it simulates from those. It does not backtest a fund or look up its history.",
  },
  {
    q: "What return should I enter for a world stock ETF?",
    a: "Nobody knows the future figure. A cautious approach is to run several, such as 4%, 6.5% and 8.5%, and make a plan that still works with the lowest one.",
  },
  {
    q: "Are the results adjusted for inflation?",
    a: "Only if you enter a return after inflation. With a 6.5% return and 2.5% inflation, entering 4% gives you an answer in roughly today's money.",
  },
  {
    q: "Can I simulate a portfolio with several ETFs?",
    a: "Yes, as one portfolio: enter its overall expected return, volatility and average fee. The simulator does not model each ETF separately.",
  },
];

export function ForecastGuideEn() {
  const balanced = ETF_EXAMPLES[1];
  return (
    <>
      <GuideSection title="How the ETF simulator works">
        <p>
          A normal compound-interest calculator assumes the same return every year and gives you one
          number. Markets do not work like that. This simulator runs 1,500 possible futures, month by
          month, each with random returns around the average you choose. Then it shows the middle
          result and the range where 80% of them end up.
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Median (p50):</strong> half of the simulations end above it and half below.
          </li>
          <li>
            <strong>p10:</strong> only 1 in 10 ends lower. This is the one to plan around.
          </li>
          <li>
            <strong>p90:</strong> only 1 in 10 ends higher.
          </li>
          <li>
            <strong>Dashed line:</strong> the same plan with a steady return and no ups and downs.
          </li>
        </ul>
      </GuideSection>

      <GuideSection title="Example: 10,000 to start and 200 a month for 20 years">
        <p>
          You would put in {n(ETF_INVESTED)} in total. With a 0.2% yearly fee, the three presets give:
        </p>
        <GuideTable
          head={["Preset (return / volatility)", "p10", "Median", "p90"]}
          rows={ETF_EXAMPLES.map((e) => [
            `${e.name} (${e.ret}% / ${e.vol}%)`,
            n(e.p10),
            n(e.p50),
            n(e.p90),
          ])}
        />
        <p>
          The aggressive preset has a much higher median, but its bad case ends slightly below the
          balanced one. More risk widens the range in both directions.
        </p>
      </GuideSection>

      <GuideSection title="What a higher fee costs you">
        <p>
          Take the balanced example and change only the fee, from {balanced.ter}% to{" "}
          {ETF_HIGH_FEE.ter}% a year. The median drops from {n(balanced.p50)} to{" "}
          {n(ETF_HIGH_FEE.p50)}: {n(balanced.p50 - ETF_HIGH_FEE.p50)} less, for the same money
          invested and the same market.
        </p>
      </GuideSection>

      <GuideSection title="What it leaves out">
        <p>
          Returns are drawn from a normal distribution, and each month is independent of the last.
          Real markets have sharper crashes than that, so treat p10 as a bad outcome and not as the
          worst one. It also leaves out trading costs, and taxes unless you set a tax drag.
        </p>
        <p>
          For a quick answer with a single fixed return, use the{" "}
          <LocaleLink className={link} to="/etf-growth-calculator">
            ETF growth calculator
          </LocaleLink>
          . To check how spread out your stocks are, try the{" "}
          <LocaleLink className={link} to="/radiografia">
            portfolio X-ray
          </LocaleLink>
          .
        </p>
      </GuideSection>
    </>
  );
}
