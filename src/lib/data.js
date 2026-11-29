// Thin fetch wrappers for the real static data files under public/data/ (see
// slap-shot-build.md §4/§5/§13 — no live pipeline/API is wired up yet, this reads the
// real historical/aggregated JSON+CSV produced by the one-off scripts documented there).
import { streakCheck } from "./edges.js";
import { useSyncExternalStore } from "react";
import { scorePlayerPool } from "../scoring.js";
import { computeGoalieGrades, gradeSlate } from "./grades.js";
import { applySlateScores } from "./slapScore.js";
import { estimatedToi, ppToiPerGame } from "./toi.js";
import { last120 } from "./last120.js";
import { fetchLineups, lineupPollMs } from "./lineups.js";
import { applyLineups, DONE } from "./slateOverlay.js";
import { marketPct } from "./market.js";
import { fetchTeamRatings, projectGame } from "./gameModel.js";

// ── Live slate pool ──────────────────────────────────────────────────────────
// todays_pool.json is written by the pipeline (9 AM / 12 PM / 5:30 PM ET) with each skater's
// opposing goalie as known at that moment. Lineup news keeps coming after that, so the pool is
// re-applied in the browser whenever /api/lineups changes (checked every 3 minutes), and the
// file itself is re-checked every 10 minutes (a newer pipeline run replaces it):
//   - every skater faces the best-known opposing starter (lib/lineups.js startingGoalie: the
//     goalie actually in net once the game starts, then confirmed reports, then expected), with
//     that goalie's own stats swapped into the matchup inputs;
//   - skaters ruled out (RotoWire injury list, other than day-to-day) or missing from their
//     team's official dressed lineup once it's posted are taken out of the slate;
//   - the remaining slate is re-scored and re-graded, so the population-relative scores and the
//     slate-percentile grades reflect who is actually playing.
// Every skater also carries its game's state (gameState / gameStarted).
const POOL_CHECK_MS = 10 * 60_000;
const LINEUP_CHECK_MS = 3 * 60_000;

let raw = null;
let lineups = null;
let lineupsAt = null;
let odds = null; // public/data/odds/<slateDate>.json (build_odds.py) — sportsbook anytime-goal prices
let goalieRatings = null; // team_ratings.json goalies (GSAx per shot) — 2026-11-02 opposing-starter term in gradeSlate
let teamRatings = null; // the whole team_ratings.json -- 2026-11-02 each skater's team win chance (p.teamWin, lib/edges.js)
let current = null;
let currentSig = null;
let firstBuild = null;
let polling = false;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

function build() {
  if (!raw) return;
  const { meta, players: active, live } = applyLineups(raw, lineups, lineupsAt);
  // Re-score only when something that changes the numbers or labels changed.
  const sig = JSON.stringify([
    raw._meta.generated, odds?._meta?.updated ?? null, live.removed.map((r) => r.playerId), live.swaps,
    meta.slate.map((g) => [g.state, g.awayGoalieId, g.awayGoalieStatus, g.homeGoalieId, g.homeGoalieStatus]),
    active.map((p) => p.lineupStatus),
  ]);
  if (sig === currentSig) {
    current = { ...current, live: { ...current.live, lineupsAt } };
    notify();
    return;
  }

  const scored = scorePlayerPool(active);
  const goalieGrades = computeGoalieGrades(raw.goalies);
  const grades = gradeSlate(scored, goalieRatings);
  const graded = scored.map((p) => {
    const goalieGrade = p.opponentGoalieId != null ? goalieGrades[p.opponentGoalieId] : null;
    // One grade per skater (lib/grades.js gradeSlate); baseGrade kept as an alias for older views.
    const grade = grades.get(p.playerId);
    return {
      ...p, goalieGrade, effectiveGrade: grade, baseGrade: grade, gradeScore: grade?.score ?? null,
      modelProbs: grade?.probs ?? null, estToi: estimatedToi(p), ppToi: ppToiPerGame(p),
      // shots on goal per game and per 60 minutes of ice time (icetime = total seconds), last season + this season
      sogPg: p.ShotsOnGoalPerGame ?? null,
      saPg: p.ShotAttemptsPerGame ?? null, // 2026-11-17 SA/GP + ICF columns (unblocked attempts, last season + this season)
      sog60: p.icetime > 0 && p.ShotsOnGoalPerGame != null ? Math.round(((p.ShotsOnGoalPerGame * p.games_played * 3600) / p.icetime) * 100) / 100 : null,
      ...last120(p),
    };
  });
  // Slap Score / tiers / goal % / point % from the grade model (lib/slapScore.js).
  // 2026-11-02 team win chance from the game model (same number as the Projections tab) for the 🏠 / 🧳 edge filters
  const win = {};
  if (teamRatings?._meta?.model) {
    for (const g of meta.slate || []) {
      try { const pg = projectGame(teamRatings, g); win[g.home] = pg.winHome; win[g.away] = pg.winAway; } catch { /* team missing from ratings */ }
    }
  }
  // 2026-11-03 🧊 Streak check (lib/edges.js): hot run into a defense that isn't soft -- a caution badge, nothing re-scored
  const players = withBookOdds(applySlateScores(graded)).map((p) => ({ ...p, ...(win[p.team] != null ? { teamWin: win[p.team] } : {}), streakCheck: streakCheck(p, meta) }));
  const goalies = raw.goalies.map((g) => ({ ...g, grade: goalieGrades[g.playerId] || null }));

  currentSig = sig;
  current = { meta, players, goalies, live };
  notify();
}

// Sportsbook price per skater: best anytime-goal price across US books (what you'd actually bet), its
// implied chance (vig included — books' anytime prices are one-sided), and edge = our goal % minus it, plus the
// context-only market check (lib/market.js: half ours, half the book, vig out).
function withBookOdds(players) {
  const book = odds?.players;
  const first = odds?.firstGoal; // first goal scorer prices — Ice Breaker promo nights only (build_odds.py)
  if (!book && !first) return players;
  return players.map((p) => {
    const f = first?.[p.playerId];
    if (f) p = { ...p, firstGoalBook: f };
    const o = book?.[p.playerId];
    if (!o) return p;
    const edge = p.anytimeGoalPct != null ? Math.round((p.anytimeGoalPct - o.bestImplied) * 10) / 10 : null;
    return { ...p, book: o, bookBest: o.best, bookImplied: o.bestImplied, edge, market: marketPct(p.anytimeGoalPct, o) };
  });
}

async function fetchOdds(date) {
  try {
    const res = await fetch(`/data/odds/${date}.json`, { cache: "no-cache" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function checkPool() {
  const res = await fetch("/data/todays_pool.json", { cache: "no-cache" });
  const data = await res.json();
  if (raw && data._meta.generated === raw._meta.generated) return;
  const newSlate = !raw || data._meta.slateDate !== raw._meta.slateDate;
  raw = data;
  odds = null; // 2026-11-29 (user): sportsbook prices / edges hidden app-wide; build_odds.py still pulls anytime-goal prices for internal tracking
  teamRatings = (await fetchTeamRatings()) || null;
  goalieRatings = teamRatings?.goalies || null;
  if (newSlate) {
    lineups = null;
    lineupsAt = null;
  }
  build();
  if (newSlate && polling) checkLineups();
}

async function checkLineups() {
  if (!raw) return;
  const date = raw._meta.slateDate;
  try {
    const lu = await fetchLineups(date);
    if (raw._meta.slateDate !== date) return;
    lineups = lu;
    lineupsAt = new Date().toISOString();
    build();
  } catch {
    // keep the last good lineup data
  }
}

function startPolling() {
  if (polling) return;
  polling = true;
  setInterval(() => checkPool().catch(() => {}), POOL_CHECK_MS);
  // Lineups: every 3 min, every 30 s around puck drop (lib/lineups.js lineupPollMs) so the official
  // starting lineups land before the opening faceoff.
  const tick = async () => {
    // Nothing left to update once every game is final.
    if (!(lineups && current?.live.games && current.live.final === current.live.games)) await checkLineups();
    setTimeout(tick, lineups ? lineupPollMs(lineups) : LINEUP_CHECK_MS);
  };
  tick();
  // 2026-11-08 (user: finished games' players still on Scouting): phones pause timers while the app is in the background, so
  // coming back showed the game states from when it was left. Re-check right away when the page is shown again.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") refreshPool();
    });
  }
}

// Re-check the pool file and lineup news now (the Top 3 page's refresh button). /api/lineups is
// cached for 3 minutes at the edge, so this never adds load on the sources behind it.
export async function refreshPool() {
  await checkPool().catch(() => {});
  await checkLineups();
}

// Latest scored pool. Resolves once the pool file is loaded; lineups are applied as they arrive.
export async function fetchScoredPool() {
  if (!firstBuild) firstBuild = checkPool().then(startPolling);
  await firstBuild;
  return current;
}

function subscribe(fn) {
  listeners.add(fn);
  fetchScoredPool().catch(() => {});
  return () => listeners.delete(fn);
}

// "Upcoming games only" (app-wide, on by default): pre-game projections for games already under
// way are hidden — unless every game has started, then everything stays visible, marked LIVE/FINAL.
// 2026-11-05 (user: across the apps, hide only COMPLETED games -- live games stay; a finished game's pre-game numbers are
// already frozen for the Track Record): now 🏁 Hide completed games -- FINAL / OFF games' skaters are hidden, live ones stay,
// unless every game is final; a game picked in the strip (or the header team) stays even when it's final. Names kept.
let upcomingOnly = true;
const upcomingViews = new WeakMap();
export function setUpcomingOnly(v) {
  upcomingOnly = v;
  notify();
}
export function upcomingFilterActive(pool) {
  return Boolean(upcomingOnly && pool && pool.live.final > 0 && pool.live.final < pool.live.games);
}

// Teams of the picked game(s), registered by lib/matchupFilter.js. (2026-11-08: importing it here pulled FilterPanel.jsx into
// scripts/lock_pairs.mjs via lib/h2h.js, and node can't load .jsx -- every Pairs lock failed from 11/06.)
let keptTeams = () => [];
export function setKeptTeams(fn) {
  keptTeams = fn;
}

// The pool with finished games taken out — one cached copy per pool + picked games, so components get a stable object.
function upcomingView(pool) {
  const keep = keptTeams();
  const k = keep.join(",");
  if (!upcomingViews.has(pool)) upcomingViews.set(pool, {});
  const byKey = upcomingViews.get(pool);
  if (!byKey[k]) {
    const done = (s) => DONE.has(s);
    byKey[k] = {
      ...pool,
      players: pool.players.filter((p) => !done(p.gameState) || keep.includes(p.team)),
      meta: { ...pool.meta, slate: pool.meta.slate.filter((g) => !done(g.state) || keep.includes(g.away) || keep.includes(g.home)) },
    };
  }
  return byKey[k];
}

// ── Past nights (2026-10-23, user: one date picker that shows what any past night looked like and how it played out) ──
// A picked date swaps every useScoredPool() reader to that night's pre-game snapshot (public/data/projections/<date>.json,
// frozen before puck drop -- the same file Track Record grades) with each skater's real box line from results/<date>.json
// on p.actual ({ played, g, a, p, sog, toi } or { played: false }). Every game is final (gameState OFF), so nothing is
// hidden by "upcoming only". The snapshot keeps the numbers the app showed (grades, chances, Slap Score); season inputs it
// doesn't keep come from tonight's pool when the skater is on it, else stay empty.
let viewDate = null;
const pastPools = {};
const getJson = (url) => fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
// That night's own book price from the snapshot (2026-10-26): before this, a skater also on tonight's slate showed
// tonight's price / edge on a past night (tonight's row is spread in first).
function pastBook(p) {
  if (p.bookBest == null || true) return { book: null, edge: null, market: null }; // 2026-11-29 (user): sportsbook prices / edges hidden app-wide (frozen nights too)
  const book = { best: p.bookBest, bestBook: p.bookBestBook ?? null, bestImplied: p.bookImplied, medianImplied: p.bookMedianImplied ?? null, books: {} };
  const edge = p.anytimeGoalPct != null && p.bookImplied != null ? Math.round((p.anytimeGoalPct - p.bookImplied) * 10) / 10 : null;
  return { book, edge, market: marketPct(p.anytimeGoalPct, book) };
}
async function loadPastNight(date) {
  pastPools[date] = "loading";
  const [snap, res] = await Promise.all([getJson(`/data/projections/${date}.json`), getJson(`/data/results/${date}.json`)]);
  if (!snap?.players) { pastPools[date] = { missing: true, meta: { slateDate: date, slate: [], past: true }, players: [], goalies: [], live: { games: 0, started: 0, final: 0, removed: [], swaps: [] }, past: true }; notify(); return; }
  const box = new Map();
  const gameRes = new Map();
  for (const g of res?.games || []) {
    gameRes.set(g.gameId, g);
    for (const [id, line] of Object.entries(g.players || {})) box.set(Number(id), line);
  }
  const tonight = new Map((current?.players || []).map((p) => [p.playerId, p]));
  const players = snap.players.map((p) => {
    const line = box.get(p.playerId);
    return {
      ...(tonight.get(p.playerId) || {}), ...p, ...pastBook(p),
      opponentTeam: p.opponentTeam || p.opp, ShotsOnGoalPerGame: p.sogPg ?? tonight.get(p.playerId)?.ShotsOnGoalPerGame ?? null,
      gameState: "OFF", gameStarted: true, lineupStatus: null,
      actual: res ? (line ? { ...line } : { played: false }) : null,
    };
  });
  // the oldest snapshots (before 10/2) don't keep a games list -> rebuild it from the skaters' matchups
  const games = snap.games?.length ? snap.games : [...new Map(snap.players.filter((p) => p.gameId && p.matchup).map((p) => {
    const [away, home] = p.matchup.split("@");
    return [p.gameId, { gameId: p.gameId, away, home, startTimeUTC: null }];
  })).values()];
  const slate = games.map((g) => {
    const r = gameRes.get(g.gameId);
    return { ...g, gameState: "OFF", state: "OFF", awayScore: r?.awayScore ?? null, homeScore: r?.homeScore ?? null, firstGoal: r?.firstGoal || null };
  });
  pastPools[date] = {
    meta: { ...(raw?._meta || {}), slateDate: date, generated: snap._meta?.poolGenerated, snapshotAt: snap._meta?.snapshotAt, slate, past: true, graded: Boolean(res) },
    players, goalies: (snap.goalies || []).map((g) => ({ ...g, playerId: g.playerId ?? g.goalieId, name: g.name ?? g.goalie })),
    live: { lineupsAt: null, lineupsLoaded: false, games: slate.length, started: slate.length, final: slate.length, officialTeams: 0, goaliesConfirmed: 0, goaliesTotal: 0, swaps: [], removed: [], poolGenerated: snap._meta?.poolGenerated },
    past: true,
  };
  notify();
}
export function setViewDate(date) {
  viewDate = date || null;
  if (viewDate && !pastPools[viewDate]) loadPastNight(viewDate);
  notify();
}
export function useViewDate() {
  return useSyncExternalStore(subscribe, () => viewDate);
}

function snapshot(includeStarted) {
  if (viewDate) { const p = pastPools[viewDate]; return p && p !== "loading" ? p : null; }
  if (!current || includeStarted || !upcomingFilterActive(current)) return current;
  return upcomingView(current);
}

// The live pool for React components; re-renders when lineups or the pool file change.
// { includeStarted: true } skips the 🏁 hide completed games filter (named before 2026-11-05, when it hid started games).
export function useScoredPool({ includeStarted = false } = {}) {
  return useSyncExternalStore(subscribe, () => snapshot(includeStarted));
}

export function useUpcomingOnly() {
  return useSyncExternalStore(subscribe, () => upcomingOnly);
}

function parseCsv(text) {
  // Split on \r\n or \n and trim each cell — a bare split("\n") leaves a trailing "\r" on
  // the last column of every row when the file has Windows line endings, which silently broke
  // the "hit" column (always "1\r"/"0\r" !== "1", so every tier showed 0% — caught via a real
  // browser screenshot before shipping, see slap-shot-build.md task log).
  const lines = text.trim().split(/\r\n|\n/);
  const header = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(",").map((c) => c.trim());
    const row = {};
    header.forEach((h, i) => { row[h] = cells[i]; });
    return row;
  });
}

let goalsLogCache = null;
export async function fetchGoalsLog() {
  if (goalsLogCache) return goalsLogCache;
  const res = await fetch("/data/goals_log.json");
  const data = await res.json();
  goalsLogCache = { meta: data._meta, goals: data.goals };
  return goalsLogCache;
}

let trackRecordCache = null;
export async function fetchTrackRecord() {
  if (trackRecordCache) return trackRecordCache;
  const res = await fetch("/data/track_record.csv");
  const text = await res.text();
  const rows = parseCsv(text).map((r) => ({
    date: r.date,
    player: r.player,
    team: r.team,
    label: r.label,
    primedScore: parseFloat(r.primed_score),
    scoreV3: parseFloat(r.score_v3),
    actualGoals: parseInt(r.actual_goals, 10),
    hit: r.hit === "1",
  }));
  trackRecordCache = rows;
  return rows;
}
