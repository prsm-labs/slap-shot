// Saves the day's pre-game projections — the grades, scores and sim odds the app shows for that
// slate — to public/data/projections/<slateDate>.json, so the Track Record can grade them against
// what actually happened. Runs in the pipeline right after build_player_pool.py.
//
//   node scripts/snapshot_projections.mjs                       # public/data/todays_pool.json
//   node scripts/snapshot_projections.mjs path/to/pool.json     # a backfilled pool
//   ... --force                                                  # overwrite after puck drop
//   ... --goalies-only   # add/replace only the Crease Lab goalie section of an existing snapshot
//                          (used to backfill days snapshotted before goalies were tracked)
//
// Each game is locked once it has started: later runs keep its saved rows and refresh only the games
// still to come, so the record always reflects what was shown before each game, never a re-run after
// the fact. (Until 2026-11-07 the whole slate locked at the first puck drop, so on weekend matinee days
// every evening game froze at noon.) Once every game has started the file is left alone.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scorePlayerPool } from "../src/scoring.js";
import { computeGoalieGrades, gradeSlate, restMap, teamWinMap } from "../src/lib/grades.js";
import { isGoalSignal, isPointSignal } from "../src/lib/signals.js";
import { simOdds, firstGoalProbs } from "../src/lib/projections.js";
import { applySlateScores } from "../src/lib/slapScore.js";
import { projectGoalie } from "../src/lib/crease.js";
import { lineupMaps, startingGoalie } from "../src/lib/lineups.js";
import { buildLineups } from "../api/lineups.js";
import { projectGame } from "../src/lib/gameModel.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const force = args.includes("--force");
const goaliesOnly = args.includes("--goalies-only");
const poolPath = args.find((a) => !a.startsWith("--")) || path.join(root, "public/data/todays_pool.json");
const outDir = path.join(root, "public/data/projections");

const pool = JSON.parse(fs.readFileSync(poolPath, "utf8"));
const meta = pool._meta;
const outPath = path.join(outDir, `${meta.slateDate}.json`);
// Sportsbook anytime-goal prices (build_odds.py), if tonight's games have been priced yet.
const oddsPath = path.join(root, "public/data/odds", `${meta.slateDate}.json`);
const bookOdds = fs.existsSync(oddsPath) ? JSON.parse(fs.readFileSync(oddsPath, "utf8")).players || {} : {};

// Crease Lab projections for every team's starter, exactly as the Crease Lab tab computes them:
// starter = RotoWire / DailyFaceoff confirmed first, then expected (lib/lineups.js startingGoalie).
// RotoWire only covers the upcoming slate, so a backfilled past day uses the pool's own starter.
async function goalieSection() {
  const lineups = await buildLineups(meta.slateDate).catch(() => null);
  const maps = lineupMaps(lineups);
  const byId = new Map(pool.goalies.map((g) => [g.playerId, g]));
  return meta.slate.flatMap((game) => [game.away, game.home].map((team) => {
    const opp = team === game.away ? game.home : game.away;
    const s = startingGoalie(team, game, maps);
    const stats = s ? byId.get(s.playerId) : null;
    const proj = projectGoalie(stats, team, opp, meta);
    return {
      gameId: game.gameId, matchup: `${game.away}@${game.home}`, team, opp, isHome: team === game.home,
      goalieId: s?.playerId ?? null, goalie: stats?.name || s?.name || null,
      confirmed: Boolean(s?.confirmed), status: s?.status || null, source: s?.source || null,
      shots: proj.shots, saves: proj.saves, goalsAllowed: proj.goalsAllowed,
      savePct: Math.round(proj.savePct * 10000) / 10000, lines: proj.lines,
      teamsDataPresent: Boolean(meta.teams),
    };
  }));
}

const firstPuck = Math.min(...meta.slate.map((g) => Date.parse(g.startTimeUTC)));
if (goaliesOnly) {
  if (!fs.existsSync(outPath)) {
    console.log(`No ${meta.slateDate} snapshot to add goalies to.`);
    process.exit(1);
  }
  const existing = JSON.parse(fs.readFileSync(outPath, "utf8"));
  if (existing.goalies && Date.now() >= firstPuck && !force) {
    console.log(`Locked: ${meta.slateDate} already has goalie projections and the first game has started.`);
    process.exit(0);
  }
  existing.goalies = await goalieSection();
  existing._meta.goaliesAddedAt = new Date().toISOString();
  existing._meta.goaliesBackfilled = Date.now() >= firstPuck;
  fs.writeFileSync(outPath, JSON.stringify(existing, null, 1));
  console.log(`Added ${existing.goalies.length} goalie projections to ${outPath}${existing._meta.goaliesBackfilled ? " (backfilled after puck drop)" : ""}`);
  process.exit(0);
}
// 2026-11-07 (user: weekend goal projections froze at noon): lock per game, not per slate.
const prior = fs.existsSync(outPath) && !force ? JSON.parse(fs.readFileSync(outPath, "utf8")) : null;
const started = new Set(meta.slate.filter((g) => Date.now() >= Date.parse(g.startTimeUTC)).map((g) => g.gameId));
// games to keep as saved: started, and the earlier snapshot has them
const keepIds = new Set((prior?.players || []).map((p) => p.gameId).filter((id) => started.has(id)));
if (prior && started.size === meta.slate.length) {
  console.log(`Locked: ${meta.slateDate} snapshot already exists and every game has started — left unchanged.`);
  process.exit(0);
}

const gameOf = new Map();
for (const g of meta.slate) {
  gameOf.set(g.away, { ...g, key: `${g.away}@${g.home}` });
  gameOf.set(g.home, { ...g, key: `${g.away}@${g.home}` });
}

const goalieGrades = computeGoalieGrades(pool.goalies);
const scoredRaw = scorePlayerPool(pool.players);
// 2026-11-02 opposing-starter term in gradeSlate (lib/grades.js GOALIE_COEF) -- same goalie ratings the app reads
const ratingsFile = path.join(root, "public/data/team_ratings.json");
const ratingsAll = fs.existsSync(ratingsFile) ? JSON.parse(fs.readFileSync(ratingsFile, "utf8")) : null;
const goalieRatings = ratingsAll?.goalies || null;
const grades = gradeSlate(scoredRaw, goalieRatings, teamWinMap(ratingsAll, pool._meta.slate), restMap(pool._meta));
// Slap Score v2 (lib/slapScore.js): Slap Score, tier, gGOAL and goal / point % from the grade model,
// exactly as the app shows them. The 3+ SOG % still comes from the shot sim (lib/projections.js).
const scored = applySlateScores(scoredRaw.map((p) => {
  const grade = grades.get(p.playerId);
  const goalieGrade = p.opponentGoalieId != null ? goalieGrades[p.opponentGoalieId] : null;
  return { ...p, plus3SogPct: simOdds(p).plus3SogPct, grade, goalieGrade, modelProbs: grade?.probs ?? null };
}));
const firstGoal = firstGoalProbs(scored, (p) => gameOf.get(p.team)?.key);
const bySlap = [...scored].sort((a, b) => b.slapScore - a.slapScore);
const slapRank = new Map(bySlap.map((p, i) => [p.playerId, i + 1]));

const players = scored.map((p) => {
  const g = gameOf.get(p.team);
  return {
    playerId: p.playerId,
    name: p.name,
    team: p.team,
    opp: p.opponentTeam,
    position: p.position,
    isHome: p.isHome,
    gameId: g?.gameId ?? null,
    matchup: g?.key ?? null,
    opponentGoalie: p.opponentGoalie,
    opponentGoalieId: p.opponentGoalieId,
    goalieGrade: p.goalieGrade?.letter ?? null,
    baseGrade: p.grade.letter,
    effectiveGrade: p.grade.letter,
    gradeScore: p.grade.score,
    modelGoalPct: Math.round(p.grade.probs.goal * 1000) / 10,
    modelAssistPct: Math.round(p.grade.probs.assist * 1000) / 10,
    modelPointPct: Math.round(p.grade.probs.point * 1000) / 10,
    modelGoalUncalPct: p.grade.probs.uncal ? Math.round(p.grade.probs.uncal.goal * 1000) / 10 : null,
    modelPointUncalPct: p.grade.probs.uncal ? Math.round(p.grade.probs.uncal.point * 1000) / 10 : null,
    modelSog3Pct: Math.round(p.grade.probs.sog3 * 1000) / 10,
    modelGoalBasePct: Math.round(p.grade.probs.base.goal * 1000) / 10, // before the matchup
    slapScore: p.slapScore,
    slapRank: slapRank.get(p.playerId),
    gGoal: p.gGoal,
    tier: p.tier,
    iceSig: p.iceSig,
    snipeScore: p.snipeScore,
    breakawayScore: p.breakawayScore,
    anytimeGoalPct: p.anytimeGoalPct,
    goalLadderPct: p.goalLadderPct ?? null, // 2026-11-08: before the top-end goal fix (line ladders)
    anytimePointPct: p.anytimePointPct,
    multiGoalPct: p.multiGoalPct,
    dueHeat: p.dueHeat ? { drought: p.dueHeat.drought, mult: p.dueHeat.mult } : null,
    multiPoint2Pct: p.multiPoint2Pct,
    multiPoint3Pct: p.multiPoint3Pct,
    pointHeat: p.pointHeat ? { drought: p.pointHeat.drought, trend: Math.round(p.pointHeat.trend * 100) / 100, mult: p.pointHeat.mult } : null,
    plus3SogPct: p.plus3SogPct,
    sogPg: p.ShotsOnGoalPerGame ?? null, // Cheat Sheets' Shots Candidates rank (Track Record > Cheat Sheets)
    bookBest: bookOdds[p.playerId]?.best ?? null,
    bookBestBook: bookOdds[p.playerId]?.bestBook ?? null,
    bookImplied: bookOdds[p.playerId]?.bestImplied ?? null,
    bookMedianImplied: bookOdds[p.playerId]?.medianImplied ?? null,
    firstGoalPct: Math.round((firstGoal.get(p.playerId) || 0) * 1000) / 10,
    goalSignal: isGoalSignal(p),
    pointSignal: isPointSignal(p),
  };
});

// Game projections (Projections tab, lib/gameModel.js) with the same starters as the goalie section.
const ratingsPath = path.join(root, "public/data/team_ratings.json");
const ratings = fs.existsSync(ratingsPath) ? JSON.parse(fs.readFileSync(ratingsPath, "utf8")) : null;
const goalieRows = await goalieSection();
const starterOf = new Map(goalieRows.map((g) => [g.team, g.goalieId]));
const gameRows = ratings ? meta.slate.map((g) => {
  const pr = projectGame(ratings, { away: g.away, home: g.home, awayGoalieId: starterOf.get(g.away), homeGoalieId: starterOf.get(g.home) });
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return {
    gameId: g.gameId, matchup: `${g.away}@${g.home}`, away: g.away, home: g.home,
    awayGoalieId: starterOf.get(g.away) ?? null, homeGoalieId: starterOf.get(g.home) ?? null,
    xgAway: r3(pr.xgAway), xgHome: r3(pr.xgHome), winAway: r3(pr.winAway), winHome: r3(pr.winHome), ot: r3(pr.ot),
    likely: `${pr.scores[0].away}-${pr.scores[0].home}`, over55: r3(pr.overs[5.5]),
  };
}) : [];

const nowIso = new Date().toISOString();
const priorGame = new Map((prior?._meta?.games || []).map((g) => [g.gameId, g]));
const kept = (rows) => (prior ? (rows || []).filter((r) => keepIds.has(r.gameId)) : []);
const fresh = (rows) => rows.filter((r) => !keepIds.has(r.gameId));
const snapshot = {
  _meta: {
    slateDate: meta.slateDate,
    snapshotAt: nowIso, // last write; each game's own lock time is games[].frozenAt
    firstSnapshotAt: prior?._meta?.firstSnapshotAt || prior?._meta?.snapshotAt || nowIso,
    poolGenerated: meta.generated,
    games: meta.slate.map((g) => {
      const old = keepIds.has(g.gameId) ? priorGame.get(g.gameId) : null;
      if (old) return { ...old, frozenAt: old.frozenAt || prior._meta.snapshotAt, poolGenerated: old.poolGenerated || prior._meta.poolGenerated };
      return {
        gameId: g.gameId, away: g.away, home: g.home, startTimeUTC: g.startTimeUTC,
        awayGoalie: g.awayGoalie, awayGoalieStatus: g.awayGoalieStatus,
        homeGoalie: g.homeGoalie, homeGoalieStatus: g.homeGoalieStatus,
        frozenAt: nowIso, poolGenerated: meta.generated,
      };
    }),
    scoreVersion: 5, // 4 = goal / point calibrated + 120-minute form on points (lib/calibration.js), 2026-10-14
    // 5 = modelSog3Pct calibrated too (top end ran high), 2026-10-14 12:20
    note: "Pre-game projections as shown in the app. Slap Score v3 (2026-10-13): grade-model chances (goal / assist / point / 3+ SOG, and the grade letter) adjusted for the opponent's xGA allowed, refit on 4 seasons (lib/grades.js); plus3SogPct still from the shot sim.",
  },
  players: [...kept(prior?.players), ...fresh(players)],
  goalies: [...kept(prior?.goalies), ...fresh(goalieRows)],
  games: [...kept(prior?.games), ...fresh(gameRows)],
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 1));

// Index of available snapshot dates, for the Track Record page.
const dates = fs.readdirSync(outDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify({ dates }, null, 1));

if (keepIds.size) console.log(`Kept ${keepIds.size} started game(s) as saved; refreshed ${meta.slate.length - keepIds.size}.`);
console.log(`Wrote ${outPath}: ${snapshot.players.length} skaters, ${snapshot.goalies.length} goalies, ${meta.slate.length} games (${gameRows.length} game projections) (${dates.length} snapshot dates total)`);
