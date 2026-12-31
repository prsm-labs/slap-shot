// Letter-grade helpers — NOT a DAX port (unlike scoring.js), an original formula built this
// session in response to direct user feedback ("treat goalies like pitchers... provide true
// breakdowns, grades and scores per matchup, not per season"). Mirrors the SHAPE of Going Yard's
// real pattern (mlb_project/going-yard/src/App.jsx:5716-5733 computeEffectiveGrade(batterGrade,
// pitcherLabel)) — a standalone skill grade combined with opponent context into one effective
// badge — without pretending to be a verified port of specific Going Yard math, since MLB
// batter-grade inputs don't map 1:1 onto hockey stats.
import gradeModel from "./gradeModel.json" with { type: "json" };

const LEVELS = ["F", "D", "C", "B", "A", "A+"];

function levelFromScore(score) {
  if (score >= 80) return 5; // A+
  if (score >= 65) return 4; // A
  if (score >= 50) return 3; // B
  if (score >= 35) return 2; // C
  if (score >= 20) return 1; // D
  return 0; // F
}

export function letterFromScore(score) {
  return LEVELS[levelFromScore(score)];
}

export const GRADE_COLOR = {
  "A+": "#4a9fd4", A: "#4a9fd4", B: "#2f7dae", C: "#5a7080", D: "#5a7080", F: "#3a4d5c",
};
// light mode (2026-10-24): same order, dark enough to read on white
export const GRADE_COLOR_LIGHT = {
  "A+": "#1f6694", A: "#1f6694", B: "#2f7dae", C: "#5b6b79", D: "#5b6b79", F: "#8a98a5",
};

// Skater's own form/skill grade — Ice Sig (usage/recent form) + Snipe Score (shot quality),
// deliberately NOT including Breakaway Score, which is already opponent-adjusted. This is the
// "batter grade" side of the equation: how good is this player on a neutral matchup.
export function computeBaseGrade(p) {
  const score = (p.iceSig ?? 0) * 0.5 + (p.snipeScore ?? 0) * 0.5;
  return { score: Math.round(score), letter: letterFromScore(score) };
}

// Goalie quality grade — population-relative across the real goalie pool (min-max normalized,
// same convention scoring.js uses throughout), NOT a fixed cutoff on raw save%. Higher = tougher
// goalie = worse matchup for the shooter looking at them.
export function computeGoalieGrades(goalies) {
  const withStats = goalies.filter((g) => g.savePct != null && g.GA60_proxy != null && g.xGA60_proxy != null);
  const saves = withStats.map((g) => g.savePct);
  const gas = withStats.map((g) => g.GA60_proxy);
  const xgas = withStats.map((g) => g.xGA60_proxy);
  const norm = (v, all) => {
    const min = Math.min(...all), max = Math.max(...all);
    return max === min ? 0.5 : (v - min) / (max - min);
  };

  const grades = {};
  for (const g of withStats) {
    const saveN = norm(g.savePct, saves);
    const gaInvN = 1 - norm(g.GA60_proxy, gas);
    const xgaInvN = 1 - norm(g.xGA60_proxy, xgas);
    const score = Math.round((saveN * 0.5 + gaInvN * 0.3 + xgaInvN * 0.2) * 100);
    grades[g.playerId] = { score, letter: letterFromScore(score), name: g.name, team: g.team };
  }
  return grades;
}

// "Effective Grade" — the skater's own base grade adjusted by how tough their opponent goalie
// is. Facing an elite (A+/A) goalie pulls the effective grade down; facing a weak (D/F) goalie
// pulls it up. Own formula (see file header), not a literal DAX or Going Yard port.
export function computeEffectiveGrade(baseGrade, goalieGrade) {
  if (!goalieGrade) return baseGrade;
  const baseLevel = levelFromScore(baseGrade.score);
  const goalieLevel = levelFromScore(goalieGrade.score);
  const shift = (2.5 - goalieLevel) * 0.6; // tougher goalie (higher level) => negative shift
  const effLevel = Math.max(0, Math.min(5, Math.round(baseLevel + shift)));
  return {
    score: baseGrade.score,
    letter: LEVELS[effLevel],
    tooltip: `Effective Grade: ${LEVELS[effLevel]} (own form: ${baseGrade.letter} vs goalie: ${goalieGrade.letter})`,
  };
}

// ── Skater grade (since 2026-10-02) ───────────────────────────────────────────────────────────
// Replaces computeBaseGrade/computeEffectiveGrade above (kept for reference, no longer used).
// Four logistic models trained on 2025-26 (nhl_project/build_grade_model.py → gradeModel.json)
// estimate tonight's chance of a goal, an assist, a point and 3+ shots on goal from per-game
// rates: goals, points, assists, shots, attempts, ice time and power-play ice time (each shrunk
// toward the league average with a 10-game prior), last-5-game shots and points, and forward vs
// defense. The grade is the skater's average percentile across those four within tonight's slate:
// A+ top 5%, A next 10%, B next 20%, C next 30%, D next 20%, F bottom 15%. Out-of-sample on
// Feb-Apr 2026: goal rate A+ 35% / A 30% / B 22% / C 14% / D 8% / F 5%. The opponent goalie isn't
// in it — it showed no signal; tonight's goalie status is shown next to it instead.
//
// Matchup (since 2026-10-13): each chance is adjusted for the opponent's expected goals allowed per
// game — logit + coef x z, z = where that defense sits among tonight's slate (standard deviations).
// Refit on 69,577 Feb-Apr skater-games 2022-23 .. 2025-26 (grade model fit Nov-Jan each season; scratch
// matchup_refit.py), coefficients steady leave-one-season-out (goal .104-.120, point .126-.150). Before
// it, skaters vs the stingiest fifth of defenses scored 0.86x what the model said and vs the softest
// fifth 1.11x; after, both ~1.00. (The old +0.041 goal / +0.055 point came from a single-season fit and
// left ~2/3 of the effect out.) Opponent shots allowed fit 3+ SOG a bit better (.140) but isn't in the
// pool per skater, so xGA is used for all four. Defense vs position (allowed to C / W / D) was tested
// too: once overall defense is removed it adds nothing and doesn't repeat half to half.
export const MATCHUP_COEF = { goal: 0.114, assist: 0.117, point: 0.138, sog3: 0.126 };
// 2026-11-02 opposing starter (weekend review: goal % barely moved with the goalie -- said ~15.5% vs every quintile, scored 16.8%
// vs the weakest fifth, 14.5% vs the best). Logit term per SD of the starter's GSAx per shot (team_ratings.json goalies, 600 shots
// of zero), on top of the full stack: held out by season on 68,809 Feb-Apr skater-games 2022-26 (actual starter), point
// -74 / -1 / -50 / -23e-5 log loss (4 of 4), goal -27 / -1 / -15 / +1e-5; 3+ SOG ~0 (not used); assist not tested.
export const GOALIE_COEF = { goal: -0.045, point: -0.065 };
export const GOALIE_GSAX = { mean: 0.00292, sd: 0.00618 };
// 2026-12-03 team win chance (user: best skaters for points / assists). Logit term per logit of his team's win chance from the game model
// (lib/gameModel.js, same number as the Win model page), applied last to the shown point / assist chance. Live 2026-27 frozen nights vs the
// chance the app showed (13,593 skater-games): fit on Oct, tested on Nov and back -- point -19 / -34e-5, assist -13 / -31e-5 log loss, coef
// .12 / .12 both halves (favorites 60%+ got 41.3% points vs 39.2 shown, underdogs 30.3 vs 32.0). History 2022-26 (team offense, held out):
// points 3 of 4, assists 3 of 4 (game environment 4 of 4). Goals +0.05 too small to use; 3+ SOG unstable.
export const TEAM_WIN_COEF = { point: 0.12, assist: 0.12 };
// 2026-12-31 season review (REPORT_SlapShot_SeasonReview_2026-12-31.md):
// B2B_COEF = his team played yesterday (second night of a back-to-back). Live 10/02-12/29 points ran 3.3 pts under the shown chance
// (z -4.0, every month), assists -1.9, goals -1.2; leave-one-month-out better every month; 2022-26 held out by season the same sign all 5
// seasons -> the smaller history-fitted logit sizes. PP_COEF = season power-play minutes a game, z across tonight's slate, points only:
// leave-one-month-out -47 / -54 / -50e-5 log loss with the same +0.07 each month (live only; history can't replay the app's chance).
export const B2B_COEF = { goal: -0.08, point: -0.10, assist: -0.09, sog3: -0.07 };
export const PP_COEF = { point: 0.07 };
// rest days by team for this slate (build_player_pool.py _meta.b2b.rest), or null when the meta is for another day
export function restMap(meta) { return meta?.b2b?.rest && meta.b2b.date === meta.slateDate ? meta.b2b.rest : null; }
// team -> win chance for tonight's slate (meta.slate games; ratings = the whole team_ratings.json)
export function teamWinMap(ratings, slate) {
  const out = {};
  if (!ratings?._meta?.model) return out;
  let games = slate;
  if (typeof games === "string") { try { games = JSON.parse(games.replace(/'/g, '"').replace(/None/g, "null")); } catch { games = []; } }
  for (const g of games || []) {
    try { const pg = projectGame(ratings, g); out[g.home] = pg.winHome; out[g.away] = pg.winAway; } catch { /* team missing from ratings */ }
  }
  return out;
}
// Since 2026-10-14 goal and point are then calibrated (top end was over-confident, middle under) and the point
// chance uses last-120-minutes form — lib/calibration.js. uncal = with matchup, before calibration.
// 3+ SOG calibrated too since 2026-10-14 (same top-end over-confidence; calibration.js header).
import { projectGame } from "./gameModel.js";
import { applyRole, assistShare, assistSpec, calibrateGoal, goalTop, calibratePoint, calibrateSog3, formRatios, roleTrend, slateRates } from "./calibration.js";

const GRADE_BANDS = [[0.95, "A+"], [0.85, "A"], [0.65, "B"], [0.35, "C"], [0.15, "D"], [0, "F"]];

function modelFeatures(p) {
  const { league } = gradeModel;
  const P = gradeModel._meta.priorGames;
  const gp = p.games_played || 0;
  const shrink = (total, key) => ((total || 0) + P * league[key]) / (gp + P);
  const recent = (p.last7 || []).slice(-5);
  const n5 = Math.min(gp, 5);
  return {
    g_pg: shrink(p.TotalGoals, "g"),
    p_pg: shrink(p.I_F_points, "p"),
    a_pg: shrink((p.I_F_primaryAssists || 0) + (p.I_F_secondaryAssists || 0), "a"),
    sog_pg: shrink((p.ShotsOnGoalPerGame || 0) * gp, "sog"),
    att_pg: shrink(p.ICF, "att"),
    toi_pg: shrink(p.icetime, "toi"),
    ppt_pg: shrink(p.ppIcetime, "ppt"),
    fwd: p.position === "D" ? 0 : 1,
    sog_l5: recent.length ? recent.reduce((s, g) => s + (g.sog || 0), 0) / recent.length : null,
    p_l5: n5 ? (p.Points_Last5 || 0) / n5 : null,
  };
}

// Model chances for one skater: { goal, assist, point, sog3 } as 0-1 probabilities.
export function skaterModelProbs(p) {
  const x = modelFeatures(p);
  const out = {};
  for (const [name, m] of Object.entries(gradeModel.models)) {
    let z = m.intercept;
    for (const f of gradeModel.features) {
      const v = x[f] ?? gradeModel.fill[f];
      z += m.coef[f] * ((v - gradeModel.mean[f]) / gradeModel.sd[f]);
    }
    out[name] = 1 / (1 + Math.exp(-z));
  }
  return out;
}

// Tonight's defensive matchup per skater: opponent's rank among the slate's defenses by expected goals
// allowed per game (1 = softest), and soft / tough = opponent in the softest / stingiest third of skaters'
// opponents — the same cut as oppSoftPct (lib/slapScore.js) and the "Soft defense tonight" filter.
function slateMatchups(players) {
  const rows = players.filter((p) => p.opponentTeamxGA60 != null);
  const xga = new Map(rows.map((p) => [p.opponentTeam, p.opponentTeamxGA60]));
  const teams = [...xga.keys()].sort((a, b) => xga.get(b) - xga.get(a));
  const rank = new Map(teams.map((t, i) => [t, i + 1]));
  const sorted = [...rows].sort((a, b) => a.opponentTeamxGA60 - b.opponentTeamxGA60);
  const out = new Map();
  sorted.forEach((p, i) => {
    const pct = sorted.length > 1 ? i / (sorted.length - 1) : 0.5;
    out.set(p.playerId, {
      opp: p.opponentTeam, rank: rank.get(p.opponentTeam), of: teams.length, xga: p.opponentTeamxGA60,
      tier: pct >= 0.67 ? "soft" : pct <= 0.33 ? "tough" : null,
    });
  });
  return out;
}

// Why the matchup is overall team defense, not defense-vs-position (2026-10-13 backtest, 4 seasons).
export const DVP_NOTE = "This is the matchup factor that predicts: over 4 seasons, what a team allows to a position (C / W / D) "
  + "only hit because it carries this overall defense — the position split itself added nothing and didn't repeat, so it's shown "
  + "as context only (D vs Pos). Goalie weak spots (position, handedness, shot type) tested as noise too.";

export function matchupText(m) {
  if (!m) return "";
  const label = m.tier === "soft" ? "▲ Soft matchup" : m.tier === "tough" ? "▼ Tough matchup" : "Matchup";
  const r = (v) => `${Math.round(v * 1000) / 10}%`;
  return `${label}: ${m.opp} defense #${m.rank} softest of ${m.of} tonight (${m.xga.toFixed(2)} xGA/gm) — goal ${r(m.goalBase)} → ${r(m.goal)}`;
}

// Grade every skater in a slate. Returns Map playerId -> { letter, score (0-100 slate
// percentile), probs, tooltip }.
export function gradeSlate(players, goalies = null, teamWin = null, rest = null) {
  const ppOf = (p) => (p.games_played >= 5 && p.ppIcetime != null ? p.ppIcetime / p.games_played / 60 : null);
  const pps = players.map(ppOf).filter((v) => v != null);
  const ppMean = pps.reduce((a, b) => a + b, 0) / Math.max(pps.length, 1);
  const ppSd = Math.sqrt(pps.reduce((a, b) => a + (b - ppMean) ** 2, 0) / Math.max(pps.length, 1)) || 1;
  const xs = players.map((p) => p.opponentTeamxGA60).filter((v) => v != null);
  const mean = xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(xs.length, 1)) || 1;
  const lg = slateRates(players);
  const rows = players.map((p) => {
    const base = skaterModelProbs(p);
    const z = p.opponentTeamxGA60 != null ? (p.opponentTeamxGA60 - mean) / sd : 0;
    const probs = {};
    for (const [k, v] of Object.entries(base)) probs[k] = 1 / (1 + Math.exp(-(Math.log(v / (1 - v)) + (MATCHUP_COEF[k] || 0) * z)));
    // base = before the matchup, oppZ = tonight's opponent defense in slate SDs (+ = softer)
    probs.base = base;
    probs.oppZ = z;
    probs.uncal = { goal: probs.goal, point: probs.point, sog3: probs.sog3 };
    probs.form = formRatios(p, lg);
    probs.goal = calibrateGoal(probs.goal);
    probs.point = calibratePoint(probs.point, probs.form);
    if (probs.sog3 != null) probs.sog3 = calibrateSog3(probs.sog3, probs.form);
    // 2026-10-21 role / ice-time trend (calibration.js ROLE): last 3 games' ice time vs his usual, after calibration
    probs.role = roleTrend(p);
    for (const k of ["goal", "point", "assist", "sog3"]) probs[k] = applyRole(probs[k], k, probs.role);
    // opposing starter (GOALIE_COEF above); unknown goalie -> no change. goalieZ + = better goalie.
    const g = goalies && p.opponentGoalieId != null ? goalies[String(p.opponentGoalieId)] : null;
    probs.goalieZ = g?.gsax != null ? (g.gsax - GOALIE_GSAX.mean) / GOALIE_GSAX.sd : 0;
    for (const [k, c] of Object.entries(GOALIE_COEF)) {
      if (probs[k] != null && probs.goalieZ) probs[k] = 1 / (1 + Math.exp(-(Math.log(probs[k] / (1 - probs[k])) + c * probs.goalieZ)));
    }
    // 2026-12-31 own back-to-back + power-play time (B2B_COEF / PP_COEF above)
    const nudge = (k, d) => { if (probs[k] != null && d) probs[k] = 1 / (1 + Math.exp(-(Math.log(probs[k] / (1 - probs[k])) + d))); };
    probs.b2b = rest?.[p.team] === 1;
    if (probs.b2b) for (const [k, c] of Object.entries(B2B_COEF)) nudge(k, c);
    const pp = ppOf(p); probs.ppZ = pp != null ? Math.max(-3, Math.min(3, (pp - ppMean) / ppSd)) : 0;
    for (const [k, c] of Object.entries(PP_COEF)) nudge(k, c * probs.ppZ);
    // 2026-11-08 top-end goal fix (calibration.js GOAL_TOP); goalPre = the chance before it, for the line ladders
    probs.goalPre = probs.goal;
    probs.goal = goalTop(probs.goal);
    // 2026-11-17 assist specialty (calibration.js ASSIST_SPEC): playmakers up / pure shooters down above a 30% assist chance
    probs.aSpec = assistShare(p);
    probs.assist = assistSpec(probs.assist, probs.aSpec?.z);
    // 2026-12-03 team win chance (TEAM_WIN_COEF above), last
    const w = teamWin?.[p.team];
    if (w != null && w > 0 && w < 1) {
      probs.teamWin = w;
      const lw = Math.log(w / (1 - w));
      for (const [k, c] of Object.entries(TEAM_WIN_COEF)) if (probs[k] != null) probs[k] = 1 / (1 + Math.exp(-(Math.log(probs[k] / (1 - probs[k])) + c * lw)));
    }
    return { id: p.playerId, probs };
  });
  const n = rows.length;
  const matchup = slateMatchups(players);
  const pctRank = (key) => {
    const sorted = [...rows].sort((a, b) => a.probs[key] - b.probs[key]);
    const rank = new Map();
    sorted.forEach((r, i) => rank.set(r.id, n > 1 ? i / (n - 1) : 0.5));
    return rank;
  };
  const ranks = Object.keys(gradeModel.models).map(pctRank);
  const scored = rows.map((r) => ({ ...r, score: ranks.reduce((s, m) => s + m.get(r.id), 0) / ranks.length }));
  const order = [...scored].sort((a, b) => a.score - b.score);
  const out = new Map();
  order.forEach((r, i) => {
    const pct = n > 1 ? i / (n - 1) : 0.5;
    const letter = GRADE_BANDS.find(([cut]) => pct >= cut)[1];
    const pr = (k) => `${Math.round(r.probs[k] * 100)}%`;
    out.set(r.id, {
      letter,
      score: Math.round(pct * 100),
      probs: r.probs,
      matchup: matchup.get(r.id) ? { ...matchup.get(r.id), goalBase: r.probs.base.goal, goal: r.probs.uncal.goal } : null,
      tooltip: `Grade ${letter} — top ${Math.max(1, 100 - Math.round(pct * 100))}% of tonight's slate. Chances with tonight's matchup: goal ${pr("goal")}, assist ${pr("assist")}, point ${pr("point")}, 3+ SOG ${pr("sog3")}`
        + (Math.abs(r.probs.role || 0) >= 0.1 ? `
Ice time last 3 games: ${r.probs.role > 0 ? "+" : ""}${Math.round((Math.exp(r.probs.role) - 1) * 100)}% vs his usual — a ${r.probs.role > 0 ? "bigger" : "smaller"} role lately carries into tonight (built into these chances)` : "")
        + (matchup.get(r.id) ? `
${matchupText({ ...matchup.get(r.id), goalBase: r.probs.base.goal, goal: r.probs.uncal.goal })}
${DVP_NOTE}` : ""),
    });
  });
  return out;
}
