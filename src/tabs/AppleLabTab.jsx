import { useEffect, useMemo, useRef, useState } from "react";
import { useScoredPool } from "../lib/data.js";
import { useSort } from "../lib/useSort.js";
import { openSkaterSlide } from "../slideouts.js";
import PickButton from "../components/PickButton.jsx";
import H2HCell, { H2HStatCell } from "../components/H2HCell.jsx";
import { SKATER_H2H_COLS, useH2HGrades, withH2H } from "../lib/h2h.js";
import PlayerAvatar from "../components/PlayerAvatar.jsx";
import OpponentGoalieCell from "../components/OpponentGoalieCell.jsx";
import { OppDefCell, OPP_DEF_NOTE, oppDefSort } from "../lib/oppDef.jsx";
import MatchupFilter from "../components/MatchupFilter.jsx";
import ListFilters from "../components/ListFilters.jsx";
import { applyListFilters, useListFilters, usePickSets } from "../lib/listFilters.js";
import PositionFilter from "../components/PositionFilter.jsx";
import { filterPositions, positionLabel, usePosition } from "../lib/positionFilter.js";
import { fmtToi } from "../lib/toi.js";
import { filterPlayers, useMatchup } from "../lib/matchupFilter.js";
import { isPointSignal } from "../lib/signals.js";
import PointDueTag from "../components/PointDueTag.jsx";
import { LineTag } from "../components/LineupBadge.jsx";
import { StyleTag } from "../components/DueTag.jsx";
import L120Cell from "../components/L120Cell.jsx";
import { L120_COLS } from "../lib/last120.js";
// 2026-11-12 (user): A/60 + P/60 L120 show on the phone cards (not folded under More)
const SHOWN = new Set(["a120", "p120"]);
import GamblyButton from "../components/GamblyButton.jsx";
import { betLine } from "../lib/gambly.js";
import { HitStrip } from "../components/RiskBoard.jsx";
import { useLabBand } from "../lib/labBand.jsx";
import { LIST_MAX } from "../lib/listMax.js";

// Structural port of Going Yard's real OnBaseTab (mlb_project/going-yard/src/App.jsx:
// 33607-34567) — parallel structure to Barrel Lab/Lamp Lab with its own score field and its own
// signal threshold (their real On Base swaps SimHR%>=12 for SimTB2%>=30, same shape); see
// LampLabTab.jsx for the shared reasoning on what's intentionally not ported (weather, live
// lineup confirmation, arsenal-fit columns — no data source for any of that yet).
function isRoleEligible(p) {
  return p.isEligible !== false && (p.games_played || 0) >= 10;
}

function exportCsv(rows, filename) {
  const header = ["name", "team", "opponentGoalie", "goalieGrade", "anytimePointPct", "multiPoint2Pct", "multiPoint3Pct", "pointsDue", "plus3SogPct", "slapScore", "signal"];
  const lines = [header.join(",")];
  for (const p of rows) {
    lines.push([
      p.name, p.team, p.opponentGoalie || "", p.goalieGrade?.letter || "", p.anytimePointPct, p.multiPoint2Pct, p.multiPoint3Pct, p.pointHeat ? "Y" : "N", p.plus3SogPct, p.slapScore, isPointSignal(p) ? "Y" : "N",
    ].map((v) => `"${v}"`).join(","));
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AppleLabTab() {
  // Live slate pool (lib/data.js) — re-simulated whenever lineup news changes it.
  const live = useScoredPool();
  const pool = useMemo(() => (live ? live.players.filter(isRoleEligible) : null), [live]);
  const [results, setResults] = useState(null);
  const [resultsFor, setResultsFor] = useState(null); // the pool the shown results were simulated from
  const sentRef = useRef(null);
  const team = null; // 2026-10-23: the team comes from the header (MasterFilter, applied in filterPlayers); this page's team pills were retired
  const selected = useMatchup();
  const position = usePosition();
  const listFilters = useListFilters();
  const h2hGrades = useH2HGrades();
  const pickSets = usePickSets(live);
  // 2026-11-03 📱 prop band on the phone cards (lib/labBand.jsx): one PTS line per card, − / + for the whole lab
  const band = useLabBand("PTS", live);
  const workerRef = useRef(null);

  useEffect(() => {
    workerRef.current = new Worker("/appleWorker.js");
    workerRef.current.onmessage = (e) => {
      setResults(e.data.results);
      setResultsFor(sentRef.current);
    };
    return () => workerRef.current?.terminate();
  }, []);

  const running = Boolean(pool) && resultsFor !== pool;
  function runSim() {
    if (!pool || running) return;
    setResults(null);
    setResultsFor(null);
    sentRef.current = pool;
    workerRef.current.postMessage({ players: pool });
  }

  useEffect(() => {
    if (!pool || !workerRef.current) return;
    sentRef.current = pool;
    workerRef.current.postMessage({ players: pool });
  }, [pool]);

  const merged = useMemo(() => {
    if (!results || !pool) return null;
    // Results from the previous run can include skaters since scratched — keep only the current slate.
    const byId = new Map(pool.map((p) => [p.playerId, p]));
    // +3 SOG % = the calibrated grade-model chance (2026-10-26); the raw sim ran high at the top (sim 50-65% -> 41%
    // got 3+ SOG live 10/2-10/24), so it is kept only as simSog3Pct.
    return results.filter((r) => byId.has(r.playerId)).map((r) => {
      const p = byId.get(r.playerId);
      const cal = p.modelProbs?.sog3 ?? (p.modelSog3Pct != null ? p.modelSog3Pct / 100 : null); // 2026-11-02: past nights too
      return { ...r, ...p, simSog3Pct: r.plus3SogPct, plus3SogPct: cal != null ? Math.round(cal * 1000) / 10 : r.plus3SogPct };
    });
  }, [results, pool]);

  const teams = useMemo(() => (merged ? [...new Set(merged.map((p) => p.team))].sort() : []), [merged]);
  const filtered = useMemo(() => {
    const inGame = applyListFilters(filterPositions(filterPlayers(merged, selected), position), listFilters, { slate: live?.players, signal: "point", h2h: h2hGrades.skaters, picks: pickSets, meta: live?.meta });
    // 2026-10-28 Opp D column (league defense rank, lib/oppDef.jsx)
    return withH2H((inGame && team ? inGame.filter((p) => p.team === team) : inGame) || [], h2hGrades).map((p) => ({ ...p, oppD: oppDefSort(p, live?.meta) }));
  }, [merged, team, selected, position, listFilters, live, h2hGrades, pickSets]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const banded = useMemo(() => filtered.map((p) => ({ ...p, _band: band.chance(p) })), [filtered, band.labLine, band.ready]);
  const { sorted, sortKey, sortDir, toggleSort } = useSort(banded, "anytimePointPct", "desc");
  // 2026-10-27 L7 strip (user): his last 7 games against the line the table is sorted by (else 1+ point)
  const strip = { multiPoint2Pct: { stat: "PTS", line: 2, label: "2+ pts" }, multiPoint3Pct: { stat: "PTS", line: 3, label: "3+ pts" }, plus3SogPct: { stat: "SOG", line: 3, label: "3+ SOG" } }[sortKey] || { stat: "PTS", line: 1, label: "1+ pt" };
  const recentOf = (p) => (p.last7 || []).map((g) => ({ d: g.date, o: g.opp, v: { G: g.goals, PTS: g.points, SOG: g.sog } }));
  const sortedWithSignalFirst = useMemo(
    () => [...sorted].sort((a, b) => (isPointSignal(b) ? 1 : 0) - (isPointSignal(a) ? 1 : 0)),
    [sorted]
  );

  const board = useMemo(() => {
    if (!filtered.length) return null;
    const signals = filtered.filter(isPointSignal);
    const expected = filtered.reduce((s, p) => s + (p.anytimePointPct || 0) / 100, 0);
    const topSlap = Math.max(...filtered.map((p) => p.slapScore));
    const topSim = Math.max(...filtered.map((p) => p.anytimePointPct || 0));
    const topSog = Math.max(...filtered.map((p) => p.plus3SogPct || 0));
    return { signals: signals.length, expected, topSlap, topSim, topSog };
  }, [filtered]);

  const topReads = useMemo(
    () => [...filtered].sort((a, b) => b.anytimePointPct - a.anytimePointPct).slice(0, LIST_MAX),
    [filtered]
  );

  return (
    <div>
      <div className="section-header">
        <div className="section-title">🍎 Apple Lab</div>
        <div className="section-sub">Anytime-point and 3+ shots-on-goal chances from the calibrated grade model</div>
      </div>

      <div className="note">
        ℹ️ "An apple" = an assist. Point % = the grade model's chance of a goal or assist (first week: 35.5% said vs 33.9% happened),
        nudged for tonight's opponent. +3 SOG % is the calibrated grade model's chance (10/2-10/24: 22.3% said vs 21.2% happened;
        said 50-65% → 53%). Until 10/26 it came from a 10,000-run shot simulation that ran high at the top (said 50-65%, 41% happened).
        ★ Point Signal = tonight's top 3 point chances (3 at most since 11/12; the top 8 before that got a point 71.3% of the
        time live, said 71.6%, base 35%). A shortcut to the best chances, not an extra edge.
        2+ / 3+ Pts % are fit on 4 seasons (plain Poisson over-states multi-point nights by ~15-40%). 🍎 PTS RISING = no point in 2+ games
        while the team's expected goals with them on the ice ran 1.2x+ their season rate, outside the top 25% — 12-14% more points than
        expected over 4 seasons; after calibration their point % is raised x1.04 (x1.05 at 3+ games). Point % also reads the last ~120 minutes
        on ice: own expected goals and the team's expected goals with them on the ice vs their season rate (both tested to add points).
      </div>

      <PositionFilter />
      <ListFilters shown={filtered.length} total={merged?.length ?? 0} base={filterPositions(filterPlayers(merged, selected), position)}
        ctx={{ slate: live?.players, prop: "point", signal: "point", h2h: h2hGrades.skaters, picks: pickSets, meta: live?.meta }} />
      <MatchupFilter />
      <div className="card" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={runSim} disabled={!pool || running}>
          {running ? "Simulating…" : "⟳ Refresh"}
        </button>
        <button className="btn" onClick={() => exportCsv(sortedWithSignalFirst, "apple-lab.csv")} disabled={!sorted.length}>⬇ CSV</button>
      </div>

      {running && (
        <div className="note" style={{ textAlign: "center" }}>
          Running 10,000 Monte Carlo simulations… · {pool?.length ?? 0} skaters
        </div>
      )}

      {board && (
        <div className="signal-board">
          <div className="signal-tile"><div className="lbl">Top Slap Score</div><div className="val">{board.topSlap}</div></div>
          <div className="signal-tile"><div className="lbl">Point Signals</div><div className="val">{board.signals}</div></div>
          <div className="signal-tile"><div className="lbl">Top Point %</div><div className="val">{board.topSim}%</div></div>
          <div className="signal-tile"><div className="lbl">Pre-Game Exp. Points</div><div className="val">{board.expected.toFixed(1)}</div></div>
          <div className="signal-tile"><div className="lbl">Top +3 SOG %</div><div className="val">{board.topSog}%</div></div>
        </div>
      )}

      {topReads.length > 0 && (
        <div className="top-reads">
          {topReads.map((p) => (
            <div key={p.playerId} className={`read-card ${isPointSignal(p) ? "signal" : ""}`} onClick={() => openSkaterSlide(p)}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <PlayerAvatar playerId={p.playerId} name={p.name} team={p.team} size={36} />
                <div>
                  <div className="mono" style={{ fontSize: 12, fontWeight: 700 }}>{p.name}</div>
                  <div className="mono" style={{ fontSize: 9, color: "var(--muted)" }}>{p.team} vs {p.opponentGoalie || "—"}</div>
                </div>
              </div>
              {isPointSignal(p) && <div className="mono" style={{ fontSize: 10, marginBottom: 6 }}><span className="signal-star">★</span> Point Signal</div>}
              <div style={{ fontFamily: "'Oswald',sans-serif", fontWeight: 800, fontSize: 24 }}>{p.anytimePointPct}%</div>
              <div className="mono" style={{ fontSize: 9, color: "var(--muted)" }}>2+ pts {p.multiPoint2Pct}% · 3+ {p.multiPoint3Pct}% · +3 SOG {p.plus3SogPct}%</div>
              {p.pointHeat && <div style={{ marginTop: 4 }}><PointDueTag heat={p.pointHeat} /></div>}
            </div>
          ))}
        </div>
      )}

      {sortedWithSignalFirst.length > 0 && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th className={sortKey === "name" ? "sorted" : ""} onClick={() => toggleSort("name")}>Skater{sortKey === "name" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th className={`tc-band ${sortKey === "_band" ? "sorted" : ""}`} onClick={() => toggleSort("_band")}>Chance at line{sortKey === "_band" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th>Opp Goalie</th>
                <th title={OPP_DEF_NOTE} className={sortKey === "oppD" ? "sorted" : ""} onClick={() => toggleSort("oppD")}>Opp D{sortKey === "oppD" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th className={`tc-prim ${sortKey === "anytimePointPct" ? "sorted" : ""}`} onClick={() => toggleSort("anytimePointPct")}>Anytime Point %{sortKey === "anytimePointPct" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th className="tc-more" title="His last 7 games against this line (green = hit it), oldest to newest. Sort by 2+ / 3+ Pts % or +3 SOG % to switch.">L7 · {strip.label}</th>
                <th title="Chance of 2+ points tonight" className={`tc-more ${sortKey === "multiPoint2Pct" ? "sorted" : ""}`} onClick={() => toggleSort("multiPoint2Pct")}>2+ Pts %{sortKey === "multiPoint2Pct" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th title="Chance of 3+ points tonight" className={`tc-more ${sortKey === "multiPoint3Pct" ? "sorted" : ""}`} onClick={() => toggleSort("multiPoint3Pct")}>3+ Pts %{sortKey === "multiPoint3Pct" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th className={`tc-more ${sortKey === "plus3SogPct" ? "sorted" : ""}`} onClick={() => toggleSort("plus3SogPct")}>+3 SOG %{sortKey === "plus3SogPct" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th className={`tc-more ${sortKey === "slapScore" ? "sorted" : ""}`} onClick={() => toggleSort("slapScore")}>Slap Score{sortKey === "slapScore" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th className={sortKey === "estToi" ? "sorted" : ""} onClick={() => toggleSort("estToi")}>Est. TOI{sortKey === "estToi" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th title="Shots on goal per game, last season + this season" className={sortKey === "sogPg" ? "sorted" : ""} onClick={() => toggleSort("sogPg")}>SOG/GP{sortKey === "sogPg" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                <th title="Shots on goal per 60 minutes of ice time" className={`tc-more ${sortKey === "sog60" ? "sorted" : ""}`} onClick={() => toggleSort("sog60")}>SOG/60{sortKey === "sog60" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                {L120_COLS.map(([k, label, title]) => (
                  <th key={k} title={title} className={`${SHOWN.has(k) ? "" : "tc-more"} ${sortKey === k ? "sorted" : ""}`} onClick={() => toggleSort(k)}>{label}{sortKey === k ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                ))}
                <th title="H2H grade vs tonight's opponent — hover a grade for the history (context, not a prediction)" className={`tc-more ${sortKey === "h2hScore" ? "sorted" : ""}`} onClick={() => toggleSort("h2hScore")}>H2H{sortKey === "h2hScore" ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                {SKATER_H2H_COLS.map(([k, , label, title]) => (
                  <th key={k} title={title} className={`tc-more ${sortKey === k ? "sorted" : ""}`} onClick={() => toggleSort(k)}>{label}{sortKey === k ? (sortDir === "desc" ? " ↓" : " ↑") : ""}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedWithSignalFirst.slice(0, 50).map((p) => (
                <tr key={p.playerId} className={isPointSignal(p) ? "signal-row" : ""}>
                  <td className="clickable" onClick={() => openSkaterSlide(p)}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <PlayerAvatar playerId={p.playerId} name={p.name} team={p.team} size={28} />
                      <div>
                        {isPointSignal(p) && <span className="signal-star">★ </span>}
                        <span className="player-name-link">{p.name}</span><StyleTag p={p} /> <PickButton player={p} /> <GamblyButton text={betLine(p, "point")} /><LineTag line={p.line} starting={p.startingLineup} /><PointDueTag heat={p.pointHeat} />
                        <div className="mono" style={{ fontSize: 9, color: "var(--muted)" }}>{p.team} · {positionLabel(p.position)} · {fmtToi(p.estToi)} TOI</div>
                      </div>
                    </div>
                  </td>
                  <td className="tc-band">{band.render(p)}</td>
                  <td><OpponentGoalieCell player={p} /></td>
                  <OppDefCell p={p} meta={live?.meta} />
                  <td>{p.anytimePointPct}%</td>
                  <td className="tc-more"><HitStrip recent={recentOf(p)} stat={strip.stat} line={strip.line} /></td>
                  <td className="tc-more">{p.multiPoint2Pct != null ? `${p.multiPoint2Pct}%` : "—"}</td>
                  <td className="tc-more">{p.multiPoint3Pct != null ? `${p.multiPoint3Pct}%` : "—"}</td>
                  <td className="tc-more">{p.plus3SogPct}%</td>
                  <td className="tc-more">{p.slapScore}</td>
                  <td className="mono">{fmtToi(p.estToi)}</td>
                  <td className="mono">{p.sogPg != null ? p.sogPg.toFixed(2) : "—"}</td>
                  <td className="mono tc-more">{p.sog60 != null ? p.sog60.toFixed(2) : "—"}</td>
                  {L120_COLS.map(([k, , , kind]) => <L120Cell key={k} p={p} kind={kind} className={SHOWN.has(k) ? "" : "tc-more"} />)}
                  <td className="tc-more"><H2HCell playerId={p.playerId} /></td>
                  {SKATER_H2H_COLS.map(([k, stat]) => <td key={k} className="tc-more"><H2HStatCell playerId={p.playerId} stat={stat} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
