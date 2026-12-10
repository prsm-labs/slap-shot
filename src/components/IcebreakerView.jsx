import { useMemo, useState } from "react";
import { inScope, matchupKey, playerMatchupKey, searchPlayers, teamsOf, useMatchup } from "../lib/matchupFilter.js";
import { useListFilters } from "../lib/listFilters.js";
import ViewPicker from "./ViewPicker.jsx";
import { actualIcebreaker, icebreakerBoard, startGroups } from "../lib/icebreaker.js";
import { useTeamRatings } from "../lib/gameModel.js";
import { filterPositions, positionLabel } from "../lib/positionFilter.js";
import { useSort } from "../lib/useSort.js";
import { openSkaterSlide } from "../slideouts.js";
import PlayerAvatar from "./PlayerAvatar.jsx";
import PickButton from "./PickButton.jsx";
import StarterTag from "./StarterTag.jsx";
import GamblyButton from "../components/GamblyButton.jsx";
import { betLine } from "../lib/gambly.js";
import IcebreakerPayoutChart from "./IcebreakerPayoutChart.jsx";
import { PAYOUT, promoGroup, promoRows, setPromoOverride, usePromo } from "../lib/iceBreakerPromo.js";
import { LIST_MAX } from "../lib/listMax.js";

// First Goal page -> 🧊 Icebreaker: who scores the fastest goal (game clock) among the games that start
// together — the night's earliest start by default (lib/icebreaker.js has the model + backtest).
const pct = (p, d = 1) => (p == null ? "—" : `${(p * 100).toFixed(d)}%`);
const timeEt = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
const muted = { color: "var(--muted)" };
const big = { fontFamily: "'Oswald',sans-serif", fontWeight: 800 };
function fairOdds(p) {
  if (!(p > 0 && p < 1)) return "—";
  const a = p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p);
  return a > 0 ? `+${a}` : String(a);
}
const COLS = [
  ["iceP", "Icebreaker %", "Chance he scores the fastest goal (game clock) among these games"],
  ["firstGoalP", "First goal %", "Chance he scores his own game's first goal (First Goal model)"],
  ["by10", "Goal by 10:00", "Chance he scores in the first 10 minutes of his game"],
  ["teamXg", "Team xG", "His team's expected goals tonight (game model)"],
  ["p1SogPg", "P1 SOG/GP", "1st-period shots on goal per game"],
];
const SHOW = 40;
// Extra columns on DraftKings Ice Breaker promo nights (lib/iceBreakerPromo.js)
const PROMO_COLS = [
  ["payout", "Proj. bonus bets", "Projected Ice Breaker payout (bonus bets) if he breaks the ice — pool ÷ people who picked him; hover for the 80% range"],
  ["promoEv", "Promo EV", "Expected bonus bets = our Icebreaker % × projected payout"],
  // 2026-11-29 (user): sportsbook prices / edges hidden app-wide: DraftKings market / first-goal price / $5 bet EV columns removed
  // ["marketP", "Market ice %", "DraftKings' view: first-goal price with the vig off × his game's share of the first goal"],
  // ["fgBest", "1st goal odds", "Best first goal scorer price (the $5 qualifying bet)"],
  // ["betEv", "$5 bet EV", "Expected profit of the $5 first goal bet itself at that price, with our First Goal %"],
];
const money = (v) => (v == null ? "—" : `$${Math.round(v).toLocaleString()}`);
const am = (a) => (a == null ? "—" : a > 0 ? `+${a}` : String(a));
const TEAM_COLS = [
  ["p", "Icebreaker %", "Chance one of this team's skaters scores the fastest goal among these games"],
  ["fgP", "First goal %", "Chance this team scores its own game's first goal"],
  ["by5", "Goal by 5:00", "Chance this team scores in the first 5 minutes of its game"],
  ["by10", "Goal by 10:00", "Chance this team scores in the first 10 minutes of its game"],
  ["xg", "Team xG", "Expected goals tonight (game model)"],
];

// soft: show only skaters (and teams) facing a defense in tonight's softest third (display only)
export default function IcebreakerView({ players, slate, goals, position, soft = false, date, liveGames }) {
  const ratings = useTeamRatings();
  const groups = useMemo(() => startGroups(slate), [slate]);
  const [startPick, setStartPick] = useState(null);
  const promo = usePromo(date);
  const pGroup = promoGroup(groups);
  // 2026-12-10 (user): header game / team / search narrow the tables; a picked game opens its own start time
  const selected = useMatchup();
  const { search } = useListFilters();
  const selGroup = selected ? groups.find((g) => g.games.some((x) => inScope(matchupKey(x.away, x.home), selected))) : null;
  const group = groups.find((g) => g.start === startPick) || selGroup || (promo.on ? pGroup : null) || groups[0];
  const promoHere = promo.on && group && group === pGroup;
  const [pool, setPool] = useState(null); // viewer edits; null = the promo's / model default
  const [entrants, setEntrants] = useState(PAYOUT.entrants);
  const [xMode, setXMode] = useState("model"); // 2026-11-29 (user): sportsbook prices / edges hidden app-wide
  // players picked on the graph / in the table (several at once); onlySel = table shows just them
  const [selectedIds, setSelectedIds] = useState([]);
  const [onlySel, setOnlySel] = useState(false);
  const selSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const toggleSel = (id) => setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  // from the graph / tracker: add (or remove) him and narrow the table to the picked players; null = clear
  const pickFromChart = (id) => {
    if (id == null) { setSelectedIds([]); setOnlySel(false); return; }
    toggleSel(id);
    setOnlySel(true);
  };
  const opts = useMemo(() => ({ pool: pool ?? promo.pool ?? PAYOUT.pool, entrants }), [pool, promo.pool, entrants]);
  const board = useMemo(() => icebreakerBoard(players, group?.games, ratings), [players, group, ratings]);
  const allRows = useMemo(() => {
    const base = (board?.rows || []).map((r) => ({ ...r, p1SogPg: r.games_played && r.P1SOG != null ? r.P1SOG / r.games_played : null }));
    return promoHere ? promoRows(base, opts) : base;
  }, [board, promoHere, opts]);
  const scoped = useMemo(() => searchPlayers(allRows.filter((r) => inScope(playerMatchupKey(r), selected))), [allRows, selected, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const narrowed = !!(selected || search);
  const scopedTeams = useMemo(() => new Set(selected && !search ? teamsOf(selected) : scoped.map((r) => r.team)), [scoped, selected, search]);
  const rows = useMemo(() => filterPositions(scoped, position)
    .filter((r) => !soft || (r.oppSoftPct ?? 0) >= 0.67)
    .filter((r) => !onlySel || !selSet.size || selSet.has(r.playerId)), [scoped, position, soft, onlySel, selSet]);
  const { sorted, sortKey, sortDir, toggleSort } = useSort(rows, "iceP", "desc");
  const [showAll, setShowAll] = useState(false);
  const [mode, setMode] = useState("players"); // "players" | "teams" | "graph" (promo nights)
  const softTeams = useMemo(() => new Set((players || []).filter((p) => (p.oppSoftPct ?? 0) >= 0.67).map((p) => p.team)), [players]);
  const teamSort = useSort((board?.teams || []).filter((t) => !soft || softTeams.has(t.team)).filter((t) => !narrowed || scopedTeams.has(t.team)), "p", "desc");
  const actual = actualIcebreaker(goals, group?.games);

  if (!ratings) return <div className="mono" style={{ ...muted, fontSize: 12 }}>Loading team ratings…</div>;
  if (!group) return <div className="note">No games on this slate.</div>;
  const fgTop = board ? [...board.rows].sort((a, b) => b.firstGoalP - a.firstGoalP)[0] : null;
  const top = board?.rows[0];

  return (
    <div>
      <div className="note">
        🧊 <b>Icebreaker</b> — the fastest goal by game clock among games that start together (tonight's earliest start by default).
        Every skater scores at his own rate (team expected goals × his share of the team's First Goal weight), so the favorite isn't
        always the top First Goal pick: a 10% shot in a low-scoring game can rank below an 8% shot in a shootout.
        Backtested over 528 nights: on nights with 2+ early games the top pick broke the ice 3.9% of the time (random skater ~0.5%),
        a top-10 pick 22%. Once the NHL posts the official starting lineups (shortly before puck drop), the skaters on the ice for the
        opening faceoff (▶ STARTING) get the first ~45 seconds — with real starters the top-10 hit rate rose to 28% in the backtest.
      </div>

      <PromoBar promo={promo} date={date} group={pGroup} />

      {groups.length > 1 && (
        <div className="vp-row">
          {/* 2026-11-05 (user: single-choice button rows -> dropdowns) */}
          <ViewPicker select compact label="Start" value={group.start} onChange={setStartPick}
            options={groups.map((g) => [g.start, `${timeEt(g.start)} · ${g.games.length} game${g.games.length > 1 ? "s" : ""}`])} />
        </div>
      )}

      <div className="signal-board" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div className="card" style={{ padding: 10, minWidth: 170 }}>
          <div className="mono" style={{ fontSize: 9, ...muted }}>GAMES IN THIS BUCKET</div>
          <div style={{ ...big, fontSize: 16 }}>{group.games.map((g) => `${g.away}@${g.home}`).join(" · ")}</div>
          <div className="mono" style={{ fontSize: 9, ...muted }}>
            {timeEt(group.start)} puck drop · ▶ starting lineups {board.startersPosted ? `posted for ${board.startersPosted} of ${group.games.length}` : "not posted yet"}
          </div>
        </div>
        <div className="card" style={{ padding: 10, minWidth: 150 }}>
          <div className="mono" style={{ fontSize: 9, ...muted }}>TYPICAL WAIT FOR 1ST GOAL</div>
          <div style={{ ...big, fontSize: 22 }}>{board.medianMin.toFixed(1)} min</div>
          <div className="mono" style={{ fontSize: 9, ...muted }}>game clock (median)</div>
        </div>
        <div className="card" style={{ padding: 10, minWidth: 190 }}>
          <div className="mono" style={{ fontSize: 9, ...muted }}>A GOAL IN ONE OF THESE GAMES BY</div>
          <div style={{ ...big, fontSize: 16 }}>2:00 {pct(board.by[2], 0)} · 5:00 {pct(board.by[5], 0)} · 10:00 {pct(board.by[10], 0)}</div>
        </div>
        <div className="card" style={{ padding: 10, minWidth: 170 }}>
          <div className="mono" style={{ fontSize: 9, ...muted }}>TEAM MOST LIKELY TO BREAK IT</div>
          <div style={{ ...big, fontSize: 20 }}>{board.teams[0]?.team} {pct(board.teams[0]?.p, 0)}</div>
          <div className="mono" style={{ fontSize: 9, ...muted }}>{board.teams.slice(1, 4).map((t) => `${t.team} ${pct(t.p, 0)}`).join(" · ")}</div>
        </div>
        {top && (
          <div className="card" style={{ padding: 10, minWidth: 190, borderColor: "var(--accent)" }}>
            <div className="mono" style={{ fontSize: 9, ...muted }}>🧊 ICEBREAKER PICK</div>
            <div style={{ ...big, fontSize: 18 }}>{top.name} {pct(top.iceP)}</div>
            <div className="mono" style={{ fontSize: 9, ...muted }}>
              {top.team} · fair {fairOdds(top.iceP)}{fgTop && fgTop.playerId !== top.playerId ? ` · top First Goal % is ${fgTop.name}` : ""}
            </div>
          </div>
        )}
      </div>

      <IcebreakerTracker games={group.games} liveGames={liveGames} goals={goals} actual={actual} rows={allRows}
        promoHere={promoHere} onPick={pickFromChart} />

      {narrowed && (
        <div className="mono" style={{ fontSize: 10, ...muted, marginBottom: 8 }}>
          Tables show only your picked games / search. Chances are still the race across every game starting at {timeEt(group.start)}.
        </div>
      )}
      <ViewPicker pillClass="pill-btn" rowClass="pill-row" label="Show" value={mode} onChange={setMode}
        options={[["players", "👤 Players"], ["teams", "🏒 Teams"], ...(promoHere ? [["graph", "📈 Payout graph"]] : [])]} />
      {promo.on && !promoHere && (
        <div className="mono" style={{ fontSize: 10, ...muted, marginBottom: 8 }}>
          The Ice Breaker covers the {pGroup ? timeEt(pGroup.start) : "7 PM ET"} games — pick that start time for payouts and the graph.
        </div>
      )}
      {promoHere && mode === "graph" && (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }} className="mono">
            <div className="pill-row" style={{ display: "none" }}>
              <button className={`pill-btn ${xMode === "market" ? "active" : ""}`} onClick={() => setXMode("market")}>Across: DK odds</button>
              <button className={`pill-btn ${xMode === "model" ? "active" : ""}`} onClick={() => setXMode("model")}>Across: our model</button>
            </div>
            <label style={{ fontSize: 11 }}>Pool $
              <input type="number" value={opts.pool} min={10000} step={10000} onChange={(e) => setPool(Number(e.target.value) || null)}
                style={{ width: 90, marginLeft: 4, background: "var(--surface2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 4, padding: "2px 4px" }} />
            </label>
            <label style={{ fontSize: 11 }} title="People who used an Ice Breaker token tonight (DK doesn't publish it; ~27,000 on last season's 5-game nights)">Entrants
              <input type="number" value={entrants} min={1000} step={1000} onChange={(e) => setEntrants(Number(e.target.value) || PAYOUT.entrants)}
                style={{ width: 80, marginLeft: 4, background: "var(--surface2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 4, padding: "2px 4px" }} />
            </label>
          </div>
          <IcebreakerPayoutChart rows={allRows} selectedIds={selectedIds} onSelect={pickFromChart} opts={opts} xMode={xMode} />
          <PromoHistory history={promo.history} />
        </>
      )}
      {selectedIds.length > 0 && (
        <div className="mono" style={{ fontSize: 11, marginBottom: 8, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span>{promoHere ? "On the graph:" : "Picked:"}</span>
          {selectedIds.map((id) => (
            <button key={id} className="pill-btn active" style={{ fontSize: 10 }} title="Remove" onClick={() => toggleSel(id)}>
              {allRows.find((r) => r.playerId === id)?.name || id} ✕
            </button>
          ))}
          <button className={`pill-btn ${onlySel ? "active" : ""}`} style={{ fontSize: 10 }} onClick={() => setOnlySel((v) => !v)}>
            {onlySel ? `Table: picked only (${selectedIds.length})` : "Table: everyone"}
          </button>
          <button className="pill-btn" style={{ fontSize: 10 }} onClick={() => { setSelectedIds([]); setOnlySel(false); }}>Clear all</button>
        </div>
      )}
      {soft && !rows.length && (
        <div className="mono" style={{ fontSize: 11, ...muted, marginBottom: 10 }}>
          No skater in this start-time group faces a soft defense tonight — pick another start time or turn off "Soft defense tonight".
        </div>
      )}

      {mode === "teams" ? (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th className={teamSort.sortKey === "team" ? "sorted" : ""} onClick={() => teamSort.toggleSort("team")}>Team</th>
                <th>Game</th>
                {TEAM_COLS.map(([k, label, title]) => (
                  <th key={k} title={title} className={teamSort.sortKey === k ? "sorted" : ""} onClick={() => teamSort.toggleSort(k)}>
                    {label}{teamSort.sortKey === k ? (teamSort.sortDir === "desc" ? " ↓" : " ↑") : ""}
                  </th>
                ))}
                <th>Fair odds</th>
                <th title="Most likely icebreaker on this team">Top skater</th>
                <th title="Official starting skaters (once posted)">▶ Starting</th>
              </tr>
            </thead>
            <tbody>
              {teamSort.sorted.map((t) => (
                <tr key={t.team}>
                  <td style={{ fontWeight: 700 }}>{actual?.scorerTeam === t.team ? "🧊 " : ""}{t.team}</td>
                  <td>{t.isHome ? `vs ${t.opp}` : `@ ${t.opp}`}</td>
                  <td style={{ fontWeight: 700 }}>{pct(t.p)}</td>
                  <td>{pct(t.fgP)}</td>
                  <td>{pct(t.by5, 0)}</td>
                  <td>{pct(t.by10, 0)}</td>
                  <td>{t.xg.toFixed(2)}</td>
                  <td>{fairOdds(t.p)}</td>
                  <td className="clickable" onClick={() => t.top && openSkaterSlide(t.top)}>
                    {t.top ? <span className="player-name-link">{t.top.name}</span> : "—"} {t.top ? <span className="mono" style={{ fontSize: 9, ...muted }}>{pct(t.top.iceP)}</span> : null}
                  </td>
                  <td className="mono" style={{ fontSize: 10, whiteSpace: "normal", minWidth: 160 }}>{t.starters ? t.starters.join(", ") : <span style={muted}>not posted</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (<>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th className={sortKey === "name" ? "sorted" : ""} onClick={() => toggleSort("name")}>Skater{sortKey === "name" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
              <th>Game</th>
              {COLS.map(([k, label, title]) => (
                <th key={k} title={title} className={sortKey === k ? "sorted" : ""} onClick={() => toggleSort(k)}>{label}{sortKey === k ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
              ))}
              <th>Fair odds</th>
              {promoHere && PROMO_COLS.map(([k, label, title]) => (
                <th key={k} title={title} className={sortKey === k ? "sorted" : ""} onClick={() => toggleSort(k)}>{label}{sortKey === k ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(showAll ? sorted : sorted.slice(0, SHOW)).map((p) => (
              <tr key={p.playerId} onClick={() => toggleSel(p.playerId)}
                style={{ cursor: "pointer", ...(selSet.has(p.playerId) ? { "--row-bg": "rgba(212,175,55,0.16)", background: "rgba(212,175,55,0.16)" } : {}) }}
                title={promoHere ? "Tap the row to show / hide him on the payout graph; tap the name for his profile" : "Tap the row to pick him; tap the name for his profile"}>
                <td className="clickable" onClick={(e) => { e.stopPropagation(); openSkaterSlide(p); }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button className="pill-btn" title={selSet.has(p.playerId) ? "Remove from the graph" : "Show on the graph"}
                      style={{ fontSize: 10, padding: "1px 5px", ...(selSet.has(p.playerId) ? { borderColor: "#d4af37", color: "var(--gold-text)" } : {}) }}
                      onClick={(e) => { e.stopPropagation(); toggleSel(p.playerId); }}>{selSet.has(p.playerId) ? "★" : "☆"}</button>
                    <span className="mono" style={{ fontSize: 10, ...muted, width: 22 }}>#{p.iceRank}</span>
                    <PlayerAvatar playerId={p.playerId} name={p.name} team={p.team} size={26} />
                    <span className="player-name-link">{p.name}</span>
                    <PickButton player={p} /> <GamblyButton text={betLine(p, "first")} />
                    {actual?.scorerId === p.playerId && <span>🧊</span>}
                    {p.startingLineup && <StarterTag />}
                    <span className="mono" style={{ fontSize: 9, ...muted }}>{p.team} · {positionLabel(p.position)}</span>
                  </div>
                </td>
                <td>{p.game.away} @ {p.game.home}</td>
                <td style={{ fontWeight: 700 }}>{pct(p.iceP)}</td>
                <td>{pct(p.firstGoalP)}</td>
                <td>{pct(p.by10)}</td>
                <td>{p.teamXg.toFixed(2)}</td>
                <td>{p.p1SogPg != null ? p.p1SogPg.toFixed(2) : "—"}</td>
                <td>{fairOdds(p.iceP)}</td>
                {promoHere && (
                  <>
                    <td style={{ fontWeight: 700 }} title={p.payout != null ? `80% range ${money(p.payLo)} – ${money(p.payHi)} · ~${(p.pickShare * 100).toFixed(2)}% of entrants on him` : ""}>{money(p.payout)}</td>
                    <td style={{ color: p.promoEv != null && p.promoEv >= 25 ? "var(--gold-text)" : undefined }}>{money(p.promoEv)}</td>
                      {false && <td title={p.fgBook || ""}>{am(p.fgBest)}{p.fgBook ? <span className="mono" style={{ fontSize: 9, ...muted }}> {p.fgBook}</span> : null}</td>}
                    {false && <td>{p.betEv != null ? `${p.betEv >= 0 ? "+" : "-"}$${Math.abs(p.betEv).toFixed(2)}` : "—"}</td>}
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > SHOW && (
        <button className="btn" style={{ marginTop: 8 }} onClick={() => setShowAll((v) => !v)}>
          {showAll ? `Show top ${SHOW}` : `Show all ${sorted.length}`}
        </button>
      )}
      </>)}
    </div>
  );
}

// Promo status line: confirmed by a DK Network post / likely (Thursday) / off, with a per-browser switch.
function PromoBar({ promo, date, group }) {
  if (!date) return null;
  const btn = (on, label) => (
    <button className="pill-btn" style={{ fontSize: 10, marginLeft: 6 }} onClick={() => setPromoOverride(date, on)}>{label}</button>
  );
  const pool = promo.pool ? `$${Math.round(promo.pool / 1000)}K` : "$250K";
  const games = group ? `${group.games.length} game${group.games.length > 1 ? "s" : ""} at ${timeEt(group.start)}` : "";
  if (promo.on) {
    const why = promo.override === true ? "switched on by you"
      : promo.status === "confirmed" ? <>confirmed by DraftKings (<a href={promo.source?.link} target="_blank" rel="noreferrer">DK Network</a>)</>
        : "likely — it's a Thursday, the promo's regular night; not confirmed by DraftKings yet";
    return (
      <div className="note" style={{ borderColor: "#d4af37" }}>
        🎟️ <b>DraftKings Ice Breaker tonight</b> — {pool} in bonus bets split by everyone who picked the quickest goal scorer ({games}).
        <span style={muted}> {why}.</span> Payout columns and the 📈 Payout graph are on.
        {btn(false, "Not running tonight")}
      </div>
    );
  }
  return (
    <div className="mono" style={{ fontSize: 10, ...muted, marginBottom: 8 }}>
      🎟️ No DraftKings Ice Breaker promo found for tonight{promo.override === false ? " (switched off by you)" : ""}.
      {btn(true, "It's on — show payouts")}
    </div>
  );
}

// Past payouts DraftKings quoted on DK Network (winners: bettors + bonus bets each; "could have": what a near miss would have paid).
function PromoHistory({ history }) {
  const [open, setOpen] = useState(false);
  if (!history?.length) return null;
  return (
    <div style={{ marginBottom: 12 }}>
      <button className="pill-btn" style={{ fontSize: 10 }} onClick={() => setOpen((v) => !v)}>
        {open ? "Hide" : "Show"} past Ice Breaker payouts ({history.length})
      </button>
      {open && (
        <div className="table-wrap" style={{ marginTop: 6 }}>
          <table className="data-table">
            <thead><tr><th>Player</th><th>Bettors</th><th>Paid each</th><th>Type</th><th title="Game clock of the winning goal, when the post gives it">Goal at</th><th>Posted</th></tr></thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={i}>
                  <td>{h.name}</td>
                  <td>{h.bettors ?? "—"}</td>
                  <td>{h.payout == null && h.kind === "winner" ? <span style={muted} title="DK Network named the winner; DraftKings hasn't published the payout in a post yet">not published yet</span> : money(h.payout)}</td>
                  <td>{h.kind === "winner" ? "Winner" : "Would have paid"}</td>
                  <td>{h.seconds != null ? mmss(h.seconds) : "—"}</td>
                  <td>{h.post}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// 🧊 Live Ice Breaker tracker: the current leader (fastest goal by game clock so far), each game's first goal or how
// far it has gone without one, which games can still beat the leader, and the best remaining candidates.
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
function elapsedOf(g) {
  if (!g?.period || !g.clock?.timeRemaining) return null;
  const [m, sec] = g.clock.timeRemaining.split(":").map(Number);
  return (g.period - 1) * 1200 + (1200 - (m * 60 + sec));
}
function IcebreakerTracker({ games, liveGames, goals, actual, rows, promoHere, onPick }) {
  const live = new Map((liveGames || []).map((g) => [g.gameId, g]));
  const started = games.some((g) => ["LIVE", "CRIT", "OFF", "FINAL"].includes(live.get(g.gameId)?.state || g.state));
  if (!started) return null;
  const first = new Map();
  for (const x of goals || []) {
    if (x.elapsedSeconds == null) continue;
    const cur = first.get(x.gameId);
    if (!cur || x.elapsedSeconds < cur.elapsedSeconds) first.set(x.gameId, x);
  }
  const lead = actual?.elapsedSeconds ?? null;
  const lines = games.map((g) => {
    const lg = live.get(g.gameId) || g;
    const state = lg.state || "FUT";
    const goal = first.get(g.gameId);
    const el = state === "FINAL" || state === "OFF" ? null : elapsedOf(lg);
    // can this game still produce a faster goal? only if it has no goal yet and its clock is still under the leader's
    const alive = !goal && state !== "FINAL" && state !== "OFF" && (lead == null || el == null || el < lead);
    return { g, state, goal, el, alive };
  });
  const aliveIds = new Set(lines.filter((l) => l.alive).map((l) => l.g.gameId));
  const leaderRow = actual ? rows.find((r) => r.playerId === actual.scorerId) : null;
  const contenders = rows.filter((r) => aliveIds.has(r.game.gameId)).sort((a, b) => b.iceP - a.iceP).slice(0, LIST_MAX);
  const decided = lead != null && aliveIds.size === 0;
  return (
    <div className="card" style={{ padding: 10, marginBottom: 12, borderColor: "#d4af37" }}>
      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
        🧊 Ice Breaker tracker {decided ? "— decided" : "— live"}
      </div>
      {actual ? (
        <div style={{ fontSize: 13, marginBottom: 6 }}>
          {decided ? "🏆 Ice Breaker: " : "Leader: "}
          <b className="clickable player-name-link" onClick={() => onPick(actual.scorerId)}>{actual.scorerName}</b> ({actual.scorerTeam}) at <b>{mmss(actual.elapsedSeconds)}</b> of game time
          {leaderRow ? <span style={muted}> · our #{leaderRow.iceRank} ({pct(leaderRow.iceP)})</span> : null}
          {promoHere && leaderRow?.payout != null ? <span> · projected <b>${Math.round(leaderRow.payout).toLocaleString()}</b> in bonus bets each</span> : null}
        </div>
      ) : (
        <div className="mono" style={{ fontSize: 11, ...muted, marginBottom: 6 }}>No goal yet in these games.</div>
      )}
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Game</th><th>Status</th><th>First goal</th><th title="No goal yet and its clock is still under the leader's time">Can still beat it?</th></tr></thead>
          <tbody>
            {lines.map(({ g, state, goal, el, alive }) => (
              <tr key={g.gameId}>
                <td>{g.away} @ {g.home}</td>
                <td className="mono" style={{ fontSize: 11 }}>
                  {state === "FUT" || state === "PRE" ? "Not started" : state === "FINAL" || state === "OFF" ? "Final"
                    : el != null ? `P${live.get(g.gameId)?.period} · ${mmss(el)} played${live.get(g.gameId)?.clock?.inIntermission ? " (int.)" : ""}` : "Live"}
                </td>
                <td>
                  {goal ? <span className="clickable" onClick={() => onPick(goal.scorerId)}>
                    {goal.scorerId === actual?.scorerId ? "🧊 " : ""}<span className="player-name-link">{goal.scorerName}</span> ({goal.scorerTeam}) {mmss(goal.elapsedSeconds)}
                  </span> : <span style={muted}>{state === "FUT" || state === "PRE" ? "—" : `none through ${el != null ? mmss(el) : "—"}`}</span>}
                </td>
                <td>{alive ? "✓ yes" : <span style={muted}>no</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!decided && contenders.length > 0 && (
        <div className="mono" style={{ fontSize: 11, marginTop: 6 }}>
          Most likely to {actual ? "beat it" : "break the ice"} (games still alive):{" "}
          {contenders.map((r, i) => (
            <span key={r.playerId}>
              {i ? " · " : ""}<span className="clickable player-name-link" onClick={() => onPick(r.playerId)}>{r.name}</span>
              <span style={muted}> {pct(r.iceP)}{promoHere && r.payout != null ? ` · $${Math.round(r.payout).toLocaleString()}` : ""}</span>
            </span>
          ))}
        </div>
      )}
      <div className="mono" style={{ fontSize: 9, ...muted, marginTop: 4 }}>
        Fastest goal by game clock across these games (not time of day). Refreshes with the live feed (~30s). Tap a name to add him to the graph and the table.
      </div>
    </div>
  );
}
