import { fmtToi } from "../lib/toi.js";
import ProfileLinks from "./ProfileLinks.jsx";
import { positionLabel } from "../lib/positionFilter.js";
import { useEffect, useMemo, useState } from "react";
import { registerSlide, closeAllSlides, openGoalieSlide } from "../slideouts.js";
import SkaterCharts from "./SkaterCharts.jsx";
import PlayerAvatar from "./PlayerAvatar.jsx";
import GradeBadge from "./GradeBadge.jsx";
import { DVP_NOTE, matchupText } from "../lib/grades.js";
import { dvpFor } from "../lib/dvp.js";
import { useScoredPool } from "../lib/data.js";
import GoalieProfile from "./GoalieProfile.jsx";
import { booksText, fmtAmerican, fmtEdge, MARKET_NOTE } from "../lib/bookOdds.js";
import { AllBookLinks, StatePicker } from "./BetLink.jsx";
import { pointHeatText } from "../lib/pointHeat.js";
import GamblyButton from "../components/GamblyButton.jsx";
import { betLine } from "../lib/gambly.js";
import { useTonightLine } from "../lib/tonightLine.js";
import TonightCard from "./TonightCard.jsx";
import MatchupChip from "./MatchupChip.jsx";
import HitRateCard from "./HitRateCard.jsx";
import Fold from "./Fold.jsx";
import CoinLadder from "./CoinLadder.jsx"; // 2026-11-09 🪙 Degen Picks from the slideout
import { useHitGames } from "../lib/hitGames.js";
import LinedUp from "./LinedUp.jsx";
import QuickRead from "./QuickRead.jsx"; // 2026-11-11 short "why" box (lib/quickRead.js)
import { quickReadSkater } from "../lib/quickRead.js";

// 2026-10-28 hit-rate card: goals / assists / points at 1+, shots on goal at his per-game average (where a book line sits)
const HR_STATS = (p) => [
  { k: "G", label: "Goals", unit: "goals", step: 1, min: 1, def: 1 },
  { k: "A", label: "Assists", unit: "assists", step: 1, min: 1, def: 1 },
  { k: "PTS", label: "Points", unit: "points", step: 1, min: 1, def: 1 },
  { k: "SOG", label: "SOG", unit: "SOG", step: 1, min: 1, def: Math.max(1, Math.round(p.ShotsOnGoalPerGame ?? 2)) },
];
// 2026-11-13 (user): Hit rates stat -> chart view
const HR_VIEW = { G: "goal", A: "assist", PTS: "point", SOG: "sog3" };
const HR_REST = [{ label: "Back-to-back", test: (r) => r === 0 }, { label: "1 day off", test: (r) => r === 1 }, { label: "2+ days off", test: (r) => r >= 2 }];
const seasonOf = (d) => { const [y, m] = String(d).split("-").map(Number); return m >= 8 ? `${y}-${String(y + 1).slice(2)}` : `${y - 1}-${String(y).slice(2)}`; };

const TIER_CLASS = {
  "Elite Add-On": "tier-elite",
  "Core Target": "tier-core",
  "Value Upside": "tier-value",
  Ignore: "tier-ignore",
};

function StatRow({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
      <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>{label}</span>
      <span className="mono" style={{ fontSize: 12, color: "var(--text)", fontWeight: 600 }}>{value}</span>
    </div>
  );
}

// The matchup card — skater vs the specific goalie they're facing, per direct user feedback
// ("every page missing the actual opposing goalie and the goalie's grade"). Modeled on Going
// Yard's real MatchupCard placement (mlb_project/going-yard/src/App.jsx:1901+) inside the
// player slideout, adapted to actually pair the two photos side by side.
function MatchupCard({ p }) {
  if (!p.opponentGoalie) return null;
  return (
    <div className="card">
      <div className="mono" style={{ fontSize: 10, color: "var(--muted)", marginBottom: 8, textTransform: "uppercase", letterSpacing: 1 }}>
        Today's Matchup
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <PlayerAvatar playerId={p.playerId} name={p.name} team={p.team} size={44} />
        <div style={{ flex: 1, textAlign: "center" }}>
          <div className="mono" style={{ fontSize: 10, color: "var(--muted)" }}>vs</div>
          <GradeBadge grade={p.effectiveGrade} />
        </div>
        <div
          className="clickable"
          style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, cursor: "pointer" }}
          onClick={() => openGoalieSlide({ playerId: p.opponentGoalieId, name: p.opponentGoalie, team: p.opponentTeam })}
        >
          <PlayerAvatar playerId={p.opponentGoalieId} name={p.opponentGoalie} team={p.opponentTeam} size={44} />
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}>
        <span className="mono" style={{ fontSize: 11 }}>{p.name}</span>
        <span className="mono" style={{ fontSize: 11 }}>{p.opponentGoalie} <GradeBadge grade={p.goalieGrade} /></span>
      </div>
    </div>
  );
}

// Season stat line branches by role — skater vs goalie — per slap-shot-build.md §6, the hockey
// equivalent of Six Points' QB/RB/WR branching (a goalie's stat line shares nothing with a
// skater's).
// 2026-11-11 (user: the matchup write-up read like a run-on sentence): Quick read from the pool's own row (tested factors only)
function SkaterQuickRead({ p: p1 }) {
  const pool = useScoredPool({ includeStarted: true });
  const p = pool?.players?.find((x) => x.playerId === p1.playerId) || p1;
  const q = quickReadSkater(p, pool?.meta);
  return q ? <QuickRead {...q} /> : null;
}

function SkaterStats({ p }) {
  const meta = useScoredPool({ includeStarted: true })?.meta;
  const dvp = dvpFor(meta, p);
  return (
    <div className="card">
      <StatRow label="Team" value={p.team} />
      <StatRow label="Position" value={positionLabel(p.position)} />
      <StatRow label="Est. TOI tonight" value={fmtToi(p.estToi)} />
      {p.modelProbs && (
        <StatRow
          label="Grade model: goal / assist / point / 3+ SOG"
          value={["goal", "assist", "point", "sog3"].map((k) => `${Math.round(p.modelProbs[k] * 100)}%`).join(" / ")}
        />
      )}
      {p.anytimePointPct != null && (
        <StatRow
          label="Tonight: point / 2+ points / 3+ points"
          value={`${p.anytimePointPct}% / ${p.multiPoint2Pct ?? "—"}% / ${p.multiPoint3Pct ?? "—"}%`}
        />
      )}
      {p.modelProbs?.form?.minutes >= 90 && (
        <StatRow
          label={`Last ${Math.round(p.modelProbs.form.minutes)} min on ice vs season: own xG / team xG on ice`}
          value={`x${Math.exp(p.modelProbs.form.xg).toFixed(2)} / x${Math.exp(p.modelProbs.form.oxg).toFixed(2)}`}
        />
      )}
      {p.pointHeat && (
        <div className="mono" style={{ fontSize: 10, color: "var(--accent2)", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          {pointHeatText(p.pointHeat)}
        </div>
      )}
      {false && p.book && ( /* 2026-11-29 (user): sportsbook prices / edges hidden app-wide */
        <StatRow
          label="Sportsbook anytime goal (best price)"
          value={<span title={`${booksText(p.book)}
${MARKET_NOTE}`}>{fmtAmerican(p.book.best)} {p.book.bestBook} · {p.book.bestImplied}% vs ours {p.anytimeGoalPct}% ({fmtEdge(p.edge)}) · market check <b>{p.market}%</b></span>}
        />
      )}
      <StatRow
        label="Send to Gambly"
        value={
          <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
            <GamblyButton compact={false} label="Goal" text={betLine(p, "goal")} />
            <GamblyButton compact={false} label="Point" text={betLine(p, "point")} />
            <GamblyButton compact={false} label="3+ SOG" text={betLine(p, "sog3")} />
            <GamblyButton compact={false} label="1st goal" text={betLine(p, "first")} />
          </span>
        }
      />
      {false && p.book?.links && (
        <StatRow
          label={<>Bet anytime goal <StatePicker /></>}
          value={<span className="mono" style={{ fontSize: 11 }}><AllBookLinks book={p.book} /></span>}
        />
      )}
      {p.effectiveGrade?.matchup && (
        <div className="mono" style={{ fontSize: 10, color: "var(--muted)", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <Fold summary={<span style={{ color: p.effectiveGrade.matchup.tier === "soft" ? "var(--accent2)" : "var(--text)", fontWeight: 600 }}>
            {matchupText(p.effectiveGrade.matchup)}
          </span>}>
          <div style={{ marginTop: 3 }}>{DVP_NOTE}</div>
          {dvp && (
            <div style={{ marginTop: 3 }}>
              D vs Pos (context): {dvp.opp} allows {dvp.g.toFixed(2)} G / {dvp.p.toFixed(2)} P / {dvp.sog.toFixed(1)} SOG per game to {dvp.label}s — #{dvp.rank} most of {dvp.of}.
            </div>
          )}
          </Fold>
        </div>
      )}
      <div style={{ padding: "6px 0" }}>
      <Fold summary={<span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>Season (last + this): {p.games_played ?? "—"} GP · {p.TotalGoals ?? "—"} G · {p.ShotsOnGoalPerGame ?? "—"} SOG/gm · {fmtToi(p.ppToi)} PP TOI</span>}>
      <StatRow label="PP TOI / game" value={fmtToi(p.ppToi)} />
      <StatRow label="Games Played" value={p.games_played} />
      <StatRow label="Goals" value={p.TotalGoals} />
      <StatRow label="Shots on Goal" value={p.ShotsOnGoalPerGame != null ? `${p.ShotsOnGoalPerGame}/gm` : "—"} />
      <StatRow label="ICF (Individual Corsi For)" value={p.ICF} />
      <StatRow label="HDCF (High-Danger)" value={p.HDCF} />
      <StatRow label="Avg Shot Distance" value={p.AvgShotDistance != null ? `${p.AvgShotDistance} ft` : "—"} />
      <StatRow label="Goals, Last 5 GP" value={p.Goals_Last5} />
      </Fold>
      </div>
    </div>
  );
}

function SkaterHitRates({ p, hit, onPick }) {
  return (
    <div className="card">
      <div className="mono" style={{ fontSize: 10, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase", letterSpacing: 1 }}>Hit rates</div>
      <HitRateCard games={hit.games} ready={hit.ready} stats={HR_STATS(p)} opp={p.opponentTeam} rest={HR_REST}
        played={{ label: "Ice time", unit: "min", round: (m) => Math.round(m) }} tierLabels={["🟢 Soft (10 softest)", "Average", "🔴 Stingy (10 stingiest)"]} onPick={onPick} />
    </div>
  );
}

export default function PlayerSlideout() {
  const [skater, setSkater] = useState(null);
  const [goalie, setGoalie] = useState(null);
  const [hrPick, setHrPick] = useState(null);

  useEffect(() => registerSlide("skater", setSkater), []);
  useEffect(() => registerSlide("goalie", setGoalie), []);

  const player = skater || goalie;
  const isOpen = !!player;
  const role = goalie ? "goalie" : "skater";
  // 2026-10-20 live slideout: tonight's line while the game is on and after it ends
  const tonight = useTonightLine(player);
  // 2026-10-28 (CourtIQ fix, same gap here): a past night's frozen snapshot has no last7, so the Last 7 chart comes from the season
  // game logs (the hit-rate card's), games before that night only -- the hit rates use that cutoff too
  const pool = useScoredPool({ includeStarted: true });
  const cutoff = pool?.meta?.past ? pool.meta.slateDate : null;
  const hitRaw = useHitGames(skater?.playerId, seasonOf(cutoff || new Date().toISOString().slice(0, 10)));
  const hit = useMemo(() => ({ ...hitRaw, games: hitRaw.games && cutoff ? hitRaw.games.filter((g) => g.date < cutoff) : hitRaw.games }), [hitRaw, cutoff]);
  // 2026-11-13 (user: last 10 in the charts, like CourtIQ): last10 = season logs + the pool's last7 (pool rows win on a date),
  // before tonight's slate; the pool's last7 itself stays 7 (model features read it)
  const slateDay = cutoff || pool?.meta?.slateDate || null;
  const skaterView = useMemo(() => {
    if (!skater || !hit.games?.length) return skater;
    const rows = [...hit.games].sort((a, b) => (a.date < b.date ? -1 : 1)).map((g) => ({
      gameId: g.date, date: g.date, opp: g.opp, home: g.home, goals: g.v.G, assists: g.v.A, points: g.v.PTS, sog: g.v.SOG,
      shotAttempts: g.att, xg: g.xg, icetime: Math.round(g.played * 60) }));
    const byDate = new Map(rows.map((g) => [g.date, g]));
    for (const g of skater.last7 || []) byDate.set(g.date, g);
    const all = [...byDate.values()].filter((g) => !slateDay || g.date < slateDay).sort((a, b) => (a.date < b.date ? -1 : 1));
    return { ...skater, last7: skater.last7?.length ? skater.last7 : all.slice(-7), last10: all.slice(-10) };
  }, [skater, hit.games, slateDay]);

  return (
    <>
      <div className={`slide-backdrop ${isOpen ? "open" : ""}`} onClick={closeAllSlides} />
      <div className={`slide-panel ${isOpen ? "open" : ""}`}>
        {/* 2026-11-13 (user: CourtIQ's slideout flow): the header stays put while the body scrolls */}
        {player && (
          <div className="slide-head">
            <PlayerAvatar playerId={player.playerId} name={player.name} team={player.team} size={56} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="section-title" style={{ fontSize: 20 }}>{player.name}<ProfileLinks p={player} /></div>
              <div className="section-sub">
                {player.team} · {role === "goalie" ? "Goaltender" : (player.position || "Skater")}
              </div>
              <MatchupChip player={player} t={tonight} />
            </div>
            <button className="slide-close" onClick={closeAllSlides} aria-label="Close">✕</button>
          </div>
        )}
        {player && (
          <div className="slide-scroll">
            {/* 2026-10-22 early-season role check (build_player_pool.role_check) */}
            {player.roleFlag === "noPP" && <div className="section-sub" style={{ color: "var(--gold)" }} title="Kept out of Top 3 and PRISM Picks">🪑? Not on {player.team}'s power-play units tonight (RotoWire), with {player.teamGp ?? 0} game{player.teamGp === 1 ? "" : "s"} for them — his PP-driven chances lean on last season's role.</div>}
            {!player.roleFlag && player.teamGp === 0 && <div className="section-sub" title="Stats blend last season + this">📅 No games with {player.team} yet{player.lastTeam && player.lastTeam !== player.team ? ` (last season: ${player.lastTeam})` : ""} — his numbers lean on last season until he plays.</div>}

            {role === "skater" && player.tier && (
              <div style={{ display: "flex", gap: 10, margin: "12px 0", flexWrap: "wrap" }}>
                <span className={`tier-pill ${TIER_CLASS[player.tier] || "tier-ignore"}`}>{player.tier}</span>
                <div className="score-box"><span className="num mono">{player.slapScore}</span><span className="lbl">Slap Score</span></div>
                <div className="score-box"><span className="num mono">{player.gGoal != null ? `${player.gGoal}%` : "—"}</span><span className="lbl">Goal chance</span></div>
              </div>
            )}

            <TonightCard t={tonight} p={player} role={role} />

            {role === "skater" && <SkaterQuickRead p={player} />}
            {role === "skater" && <MatchupCard p={player} />}
            {role === "skater" && <LinedUp p={player} />}

            {role === "goalie" ? (
              // Season lines, recent games chart and tonight's projection — for any goalie, however it was opened.
              <GoalieProfile goalie={player} />
            ) : (
              <>
                <SkaterStats p={player} />
                <SkaterHitRates p={player} hit={hit} onPick={setHrPick} />
                <CoinLadder p={player} />
                <SkaterCharts player={skaterView || player} tonight={tonight} pick={hrPick && HR_VIEW[hrPick.k] ? { view: HR_VIEW[hrPick.k], line: hrPick.line } : null} />
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}
