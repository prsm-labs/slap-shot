import FilterPanel, { withCounts } from "./FilterPanel.jsx";
import { buildGroups, clearListFilters, setListFilter, useListFilters } from "../lib/listFilters.js";
import { saveFilter } from "../lib/savedFilters.js";
import { usePosition } from "../lib/positionFilter.js";

// 2026-11-06 🔒 Locked in (user): effective grade A+ to C + one of the 10 softest defenses (xGA), one tap. Tested first (2023-26 held
// out, 16.6k skater-nights): 17.9% hit vs 16.6% said on rows scored WITHOUT the opponent; the soft-D lift (~+1.2 pts) is about what the
// live matchup factor (0.114 / SD of opp xGA) already adds, so on the app's own % they hit about what it says. H2H added nothing, left out.
// 2026-12-31 (user: Locked in should land on the buckets that actually deliver + the soft spot, and filter out the rest): Locked in =
// this page's sweet-spot bucket (goal 30%+ / point 60%+ / assist 50%+; All Matchups + Risk Slider: any of them) AND 🥅 Soft spot (soft D +
// weak starter). 10/02-12/29 (84 nights): point 60%+ 76% hit vs 68% said (6 a night), assist 50%+ 63% vs 59 (4), goal 30%+ 37% vs 35 (7);
// old version (grade A+..C + 10 softest D) hit 42% = what it said. 2022-26 the soft-spot lift for top skaters was mixed (3 of 5 seasons up).
const LOCK_TEXT = { goal: "Goal 30%+ facing a soft defense AND a weak starting goalie. This season: 37% scored (said 35%), about 7 a night.",
  point: "Point 60%+ facing a soft defense AND a weak starting goalie. This season: 76% got a point (we said 68%), about 6 a night.",
  assist: "Assist 50%+ facing a soft defense AND a weak starting goalie. This season: 63% got an assist (we said 59%), about 4 a night." };
const lockedFor = (prop) => ({ key: "locked", label: "🔒 Locked in", set: { spot: prop ? [prop] : ["goal", "point", "assist"], find: ["softspot"], grades: [], oppd: [] },
  title: `${prop ? LOCK_TEXT[prop] : "The sweet spots (goal 30%+, point 60%+ or assist 50%+) facing a soft defense AND a weak starting goalie. This season: points 76%, assists 63%, goals 37%."} Ran above our % all season; mixed in 2022-26, so it is tracked, not added to the %.` });
const LOCKED_IN = [
  // (2026-11-06 original 🔒 Locked in = grade A+ to C + 10 softest D; replaced 2026-12-31 above)
  // 2026-11-12 (user: one-tap buttons that show those players in the table, not another card): the tested lists, one each
  { key: "radar", label: "🔦 Under the radar", set: { find: ["radar"] }, title: "Lines he rarely clears that the model likes tonight — beats the players' own rates (graded nightly; Cheat Sheets has the record)." },
  { key: "multi", label: "🎯 Multi-point", set: { find: ["multi"] }, title: "2+ points beyond what he usually does (graded nightly)." },
  // 2026-12-03 (user review): 📈 Moving up and 🧤 Soft goalie buttons retired (live this season they hit what the % says and their top 3 trailed
  // the plain top 3; both stay as Tested lists in the panel); new buttons for points / assists:
  { key: "softspot", label: "🥅 Soft spot", set: { find: ["softspot"] }, title: "Soft defense AND a weak starting goalie tonight. Best for assists / points: the top 3 a night by assist chance got an assist 68.6% this season vs 63.9% for the plain top 3. A shortcut: it ran above our % this season but not in 2022-26." },
  // 2026-12-31 trim: ⭐ Favorites / 🅰️ Playmakers / 🎯 Shooters buttons hidden (on the % this season); 🍎 Rising + 📈 Moving up added
  { key: "rising", label: "🍎 Rising", set: { tags: ["pointDue"] }, title: "Point chances rising: no point in 2+ games while his on-ice chances ran hot. This season it beat our % (assists +3.6, points +2.3 pts)." },
  { key: "moving", label: "📈 Moving up", set: { find: ["moving"] }, title: "Ice time up 10%+ over his last 3 games. Assists beat our % every month this season (+1.6 pts)." }];
const HIDDEN_PRESETS = [
  { key: "fav", label: "⭐ Favorites", set: { find: ["fav"] }, title: "His team is 60%+ to win tonight. Since 12/3 the team win chance is part of every point / assist % (tested: favorites were getting more points and assists than we said). Top 3 a night this season: 81.8% got a point, 68.9% an assist." },
  // 2026-11-17 (user): style buttons -- assist share of his points vs his position
  { key: "playmaker", label: "🅰️ Playmakers", set: { style: ["playmaker"] }, title: "Assists are a big share of his points (top third of his position). Above a 30% assist chance his assist % is nudged up (tested every season)." },
  { key: "shooter", label: "🎯 Shooters", set: { style: ["shooter"] }, title: "Goals are a big share of his points (top third of his position). A label: his goal % is unchanged." }];

// Collapsible filter panel for the long skater lists (lib/listFilters.js holds the shared state and the groups).
// 2026-10-25: the shared FilterPanel (tags, Top 3 / PRISM Picks, grade + H2H letter scales); base = the list before these
// filters (matchup / position / header team applied) so each pill shows how many skaters it would leave.
export default function ListFilters({ shown, total, base, ctx }) {
  const f = useListFilters();
  const pos = usePosition();
  // 2026-10-28 🔔 Alert me: saves this filter (+ position) as an alert, checked by components/SavedFilterAlerts.jsx
  return (
    <FilterPanel groups={withCounts(buildGroups(ctx), base)} value={f} shown={shown} total={total} noun="skaters" presets={[lockedFor(ctx?.prop), ...LOCKED_IN]}
      onChange={setListFilter} onClear={clearListFilters}
      onSave={(name) => saveFilter(`${name}${pos ? ` · ${pos}` : ""}`, { ...f, search: "" }, { pos, signal: ctx?.signal || "goal" })} />
  );
}
