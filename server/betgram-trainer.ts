import type { BetgramMatchSummary } from "./betgram-service.ts";

export interface HistoricalFootballMatch {
  season: string;
  div: string;
  leagueName: string;
  dateMs: number;
  homeTeam: string;
  awayTeam: string;
  ftHome: number;
  ftAway: number;
  htHome: number;
  htAway: number;
}

export interface BetgramModelEdge {
  market: string;
  label: string;
  odds: number;
  modelProbPct: number;
  lossPct: number;
  fairOdds: number;
  marketProbPct: number | null;
  edgePct: number | null;
  evPct: number;
}

export interface BetgramMatchModel {
  trained: boolean;
  leagueCode: string | null;
  matchedHomeName: string | null;
  matchedAwayName: string | null;
  homeMatches: number;
  awayMatches: number;
  h2hMatches: number;
  lambdaHome: number;
  lambdaAway: number;
  pHome: number;
  pDraw: number;
  pAway: number;
  p1X: number;
  p12: number;
  pX2: number;
  pOver25: number;
  pUnder25: number;
  pOver35: number;
  pUnder15: number;
  pGG: number;
  pNG: number;
  pHt1: number;
  pHtX: number;
  pHt2: number;
  pHtO05: number;
  pHtFt11: number;
  pHtFt22: number;
  pComeback: number;
  topScore: string;
  bestEdge: BetgramModelEdge | null;
  topSafePick: BetgramModelEdge | null;
}

export interface BetgramPatternSummary {
  id: string;
  label: string;
  baseRatePct: number;
  topBucketPct: number;
  liftPct: number;
  strength: "strong" | "moderate" | "weak";
  topTrait: string;
}

export interface BetgramTrainingReport {
  totalMatches: number;
  trainMatches: number;
  testMatches: number;
  leaguesLoaded: number;
  seasons: string[];
  trainedAt: string;
  combinedLogLoss: number;
  ll1x2: number;
  llO25: number;
  llO15: number;
  llGG: number;
  llHtFt: number;
  o25BasePct: number;
  o25Top10Pct: number;
  o25Top10LiftPct: number;
  htFt11BasePct: number;
  htFt11Top10Pct: number;
  comebackRatePct: number;
  avgGoalsPerGame: number;
  homeBoost: number;
  htGoalSharePct: number;
  patterns: BetgramPatternSummary[];
}

export interface BetgramComboLeg {
  matchId: string;
  eventUrl: string;
  country: string;
  league: string;
  dayLabel: string;
  kickoffTime: string;
  kickoffIso: string | null;
  homeTeam: string;
  awayTeam: string;
  market: string;
  selection: string;
  odds: number;
  modelProbPct: number;
  lossPct: number;
  edgePct: number | null;
  evPct: number;
  homeMatches: number;
  awayMatches: number;
}

export interface BetgramComboTicket {
  targetOdds: number;
  totalOdds: number;
  fairOdds: number;
  combinedWinPct: number;
  combinedLossPct: number;
  expectedValuePct: number;
  legCount: number;
  legs: BetgramComboLeg[];
  note: string;
}

// Same Empirical Bayes / Dixon-Coles constants verified in Virtual Lab walk-forward tests
const POISSON_PRIOR_STRENGTH = 18; // tuned for real ~38-game football seasons vs 100s of virtual rounds
const POISSON_VENUE_BLEND = 0.4;
const POISSON_LEAGUE_HA_BLEND = 0.55;
const POISSON_LEAGUE_HT_BLEND = 0.55;
const POISSON_H2H_WEIGHT = 0.28;
const POISSON_H2H_PRIOR = 6;
const DIXON_COLES_RHO = -0.04;

const TRAIN_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SEASONS = ["2425", "2526", "2627"];

const FD_LEAGUES: Array<{ code: string; name: string; betgramSlugs: string[] }> = [
  { code: "E0", name: "Premier League", betgramSlugs: ["premier-league"] },
  { code: "E1", name: "Championship", betgramSlugs: ["championship"] },
  { code: "E2", name: "League One", betgramSlugs: ["league-one"] },
  { code: "E3", name: "League Two", betgramSlugs: ["league-two"] },
  { code: "SP1", name: "La Liga", betgramSlugs: ["la-liga"] },
  { code: "SP2", name: "La Liga 2", betgramSlugs: ["la-liga-2"] },
  { code: "D1", name: "Bundesliga", betgramSlugs: ["bundesliga"] },
  { code: "I1", name: "Serie A", betgramSlugs: ["serie-a"] },
  { code: "I2", name: "Serie B", betgramSlugs: ["serie-b"] },
  { code: "F1", name: "Ligue 1", betgramSlugs: ["ligue-1"] },
  { code: "F2", name: "Ligue 2", betgramSlugs: ["ligue-2"] },
  { code: "N1", name: "Eredivisie", betgramSlugs: ["eredivisie"] },
  { code: "P1", name: "Primeira Liga", betgramSlugs: ["primeira-liga"] },
  { code: "SC0", name: "Scottish Premiership", betgramSlugs: ["scottish-premiership"] },
  { code: "B1", name: "Belgian Pro League", betgramSlugs: ["belgian-pro-league"] },
];

const LEAGUE_NAME_TO_CODE = new Map<string, string>([
  ["premier league", "E0"],
  ["championship", "E1"],
  ["league one", "E2"],
  ["league two", "E3"],
  ["la liga", "SP1"],
  ["laliga", "SP1"],
  ["la liga 2", "SP2"],
  ["laliga 2", "SP2"],
  ["bundesliga", "D1"],
  ["serie a", "I1"],
  ["serie b", "I2"],
  ["ligue 1", "F1"],
  ["ligue 2", "F2"],
  ["eredivisie", "N1"],
  ["primeira liga", "P1"],
  ["scottish premiership", "SC0"],
  ["belgian pro league", "B1"],
]);

// Known aliases between Betgram full club names and football-data.co.uk short names
const TEAM_ALIASES: Record<string, string> = {
  "manchester city": "man city",
  "manchester united": "man united",
  "nottingham forest": "nott'm forest",
  "tottenham hotspur": "tottenham",
  "wolverhampton wanderers": "wolves",
  "brighton and hove albion": "brighton",
  "brighton & hove albion": "brighton",
  "west ham united": "west ham",
  "newcastle united": "newcastle",
  "leeds united": "leeds",
  "ipswich town": "ipswich",
  "leicester city": "leicester",
  "hull city": "hull",
  "coventry city": "coventry",
  "sheffield united": "sheffield utd",
  "sheffield wednesday": "sheffield wed",
  "west bromwich albion": "west brom",
  "blackburn rovers": "blackburn",
  "norwich city": "norwich",
  "stoke city": "stoke",
  "swansea city": "swansea",
  "cardiff city": "cardiff",
  "birmingham city": "birmingham",
  "oxford united": "oxford",
  "queens park rangers": "qpr",
  "atletico madrid": "ath madrid",
  "athletic bilbao": "ath bilbao",
  "athletic club": "ath bilbao",
  "real betis": "betis",
  "real sociedad": "sociedad",
  "real valladolid": "valladolid",
  "celta vigo": "celta",
  "ca osasuna": "osasuna",
  "rayo vallecano": "vallecano",
  "alaves": "alaves",
  "deportivo alaves": "alaves",
  "deportivo la coruna": "la coruna",
  "espanyol": "espanol",
  "rcd espanyol": "espanol",
  "real racing club de santander": "santander",
  "elche cf": "elche",
  "malaga": "malaga",
  "borussia dortmund": "dortmund",
  "borussia monchengladbach": "m'gladbach",
  "eintracht frankfurt": "ein frankfurt",
  "fsv mainz 05": "mainz",
  "1. fc koln": "fc koln",
  "1 fc koln": "fc koln",
  "sc freiburg": "freiburg",
  "vfb stuttgart": "stuttgart",
  "tsg hoffenheim": "hoffenheim",
  "sc paderborn": "paderborn",
  "hamburger sv": "hamburg",
  "bayer leverkusen": "leverkusen",
  "bayer 04 leverkusen": "leverkusen",
  "vfl wolfsburg": "wolfsburg",
  "vfl bochum": "bochum",
  "fc augsburg": "augsburg",
  "fc st. pauli": "st pauli",
  "fc heidenheim": "heidenheim",
  "ac milan": "milan",
  "inter milan": "inter",
  "internazionale": "inter",
  "as roma": "roma",
  "atalanta bc": "atalanta",
  "hellas verona": "verona",
  "paris saint-germain": "paris sg",
  "paris saint germain": "paris sg",
  "as monaco": "monaco",
  "olympique marseille": "marseille",
  "olympique lyon": "lyon",
  "stade rennais": "rennes",
  "stade brestois": "brest",
  "rc lens": "lens",
  "losc lille": "lille",
  "le mans fc": "le mans",
  "sporting cp": "sp lisbon",
  "sporting lisbon": "sp lisbon",
  "fc porto": "porto",
  "sl benfica": "benfica",
  "vitoria guimaraes": "guimaraes",
  "psv eindhoven": "psv",
  "az alkmaar": "az",
  "ajax amsterdam": "ajax",
  "club brugge": "club brugge",
  "rsc anderlecht": "anderlecht",
};

interface PoissonTeamRating {
  n: number;
  atk: number;
  def: number;
}

interface PoissonLeagueMeta {
  factor: number;
  homeBase: number;
  awayBase: number;
  htShare: number;
}

interface PoissonRatings {
  homeAvg: number;
  awayAvg: number;
  htShare: number;
  leagueFactor: Map<string, number>;
  leagueMeta: Map<string, PoissonLeagueMeta>;
  teamOverall: Map<string, PoissonTeamRating>;
  teamByLeague: Map<string, PoissonTeamRating>;
  teamHome: Map<string, PoissonTeamRating>;
  teamAway: Map<string, PoissonTeamRating>;
  h2h: Map<string, { n: number; homeGoals: number; awayGoals: number }>;
  knownTeamsByLeague: Map<string, string[]>;
  allKnownTeams: string[];
}

interface TrainedEngineState {
  expiresAt: number;
  ratings: PoissonRatings;
  report: BetgramTrainingReport;
}

let cachedEngine: TrainedEngineState | null = null;
let trainingInFlight: Promise<TrainedEngineState> | null = null;

function normTeam(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/\b(fc|cf|sc|ac|as|afc|ssc|rc|rcd|cd|ud|sd|bc|sk|fk|kv|rsc|krc|vfb|vfl|tsg|fsv|rb|sv|1)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function rawLowerNoAccent(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function parseFdDate(dateStr: string): number {
  const m = dateStr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return 0;
  const day = Number(m[1]);
  const month = Number(m[2]) - 1;
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  const d = Date.UTC(year, month, day);
  return Number.isFinite(d) ? d : 0;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

async function fetchLeagueCsv(
  season: string,
  league: { code: string; name: string },
): Promise<HistoricalFootballMatch[]> {
  try {
    const res = await fetch(
      `https://www.football-data.co.uk/mmz4281/${season}/${league.code}.csv`,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; AceTrading/1.0)",
        },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return [];
    const text = await res.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];
    const cols = parseCsvLine(lines[0]);
    const idx = (name: string) => cols.indexOf(name);
    const iDate = idx("Date");
    const iHome = idx("HomeTeam");
    const iAway = idx("AwayTeam");
    const iFthg = idx("FTHG");
    const iFtag = idx("FTAG");
    const iHthg = idx("HTHG");
    const iHtag = idx("HTAG");
    if (iHome < 0 || iAway < 0 || iFthg < 0 || iFtag < 0) return [];

    const out: HistoricalFootballMatch[] = [];
    for (let i = 1; i < lines.length; i++) {
      const c = parseCsvLine(lines[i]);
      const home = (c[iHome] || "").trim();
      const away = (c[iAway] || "").trim();
      const fthg = Number(c[iFthg]);
      const ftag = Number(c[iFtag]);
      if (!home || !away || !Number.isFinite(fthg) || !Number.isFinite(ftag)) continue;
      if (fthg < 0 || ftag < 0 || fthg > 20 || ftag > 20) continue;
      const hthgRaw = iHthg >= 0 ? Number(c[iHthg]) : NaN;
      const htagRaw = iHtag >= 0 ? Number(c[iHtag]) : NaN;
      const hasHt = Number.isFinite(hthgRaw) && Number.isFinite(htagRaw) && hthgRaw >= 0 && htagRaw >= 0;
      out.push({
        season,
        div: league.code,
        leagueName: league.name,
        dateMs: iDate >= 0 ? parseFdDate(c[iDate] || "") : 0,
        homeTeam: home,
        awayTeam: away,
        ftHome: fthg,
        ftAway: ftag,
        htHome: hasHt ? hthgRaw : Math.round(fthg * 0.44),
        htAway: hasHt ? htagRaw : Math.round(ftag * 0.44),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function buildRatings(matches: HistoricalFootballMatch[]): PoissonRatings {
  const n = Math.max(1, matches.length);
  const homeAvg = matches.reduce((s, m) => s + m.ftHome, 0) / n || 1.48;
  const awayAvg = matches.reduce((s, m) => s + m.ftAway, 0) / n || 1.22;
  const totalFt = matches.reduce((s, m) => s + m.ftHome + m.ftAway, 0);
  const totalHt = matches.reduce((s, m) => s + m.htHome + m.htAway, 0);
  const htShare = Math.max(0.35, Math.min(0.55, totalFt > 0 ? totalHt / totalFt : 0.445));
  const totalAvg = (homeAvg + awayAvg) / 2 || 1.35;

  const lMap = new Map<string, { n: number; h: number; a: number; ht: number; ft: number }>();
  const tOverall = new Map<string, { n: number; gf: number; ga: number }>();
  const tLeague = new Map<string, { n: number; gf: number; ga: number }>();
  const tHome = new Map<string, { n: number; gf: number; ga: number }>();
  const tAway = new Map<string, { n: number; gf: number; ga: number }>();
  const h2h = new Map<string, { n: number; homeGoals: number; awayGoals: number }>();
  const knownByLg = new Map<string, Set<string>>();
  const allKnown = new Set<string>();

  for (const m of matches) {
    const l = lMap.get(m.div) ?? { n: 0, h: 0, a: 0, ht: 0, ft: 0 };
    l.n += 1; l.h += m.ftHome; l.a += m.ftAway; l.ht += m.htHome + m.htAway; l.ft += m.ftHome + m.ftAway;
    lMap.set(m.div, l);

    const hKey = m.homeTeam.toLowerCase();
    const aKey = m.awayTeam.toLowerCase();
    const hlKey = `${m.div}:${hKey}`;
    const alKey = `${m.div}:${aKey}`;

    allKnown.add(m.homeTeam);
    allKnown.add(m.awayTeam);
    let lgSet = knownByLg.get(m.div);
    if (!lgSet) { lgSet = new Set<string>(); knownByLg.set(m.div, lgSet); }
    lgSet.add(m.homeTeam);
    lgSet.add(m.awayTeam);

    const ho = tOverall.get(hKey) ?? { n: 0, gf: 0, ga: 0 };
    ho.n += 1; ho.gf += m.ftHome; ho.ga += m.ftAway; tOverall.set(hKey, ho);
    const ao = tOverall.get(aKey) ?? { n: 0, gf: 0, ga: 0 };
    ao.n += 1; ao.gf += m.ftAway; ao.ga += m.ftHome; tOverall.set(aKey, ao);

    const hl = tLeague.get(hlKey) ?? { n: 0, gf: 0, ga: 0 };
    hl.n += 1; hl.gf += m.ftHome; hl.ga += m.ftAway; tLeague.set(hlKey, hl);
    const al = tLeague.get(alKey) ?? { n: 0, gf: 0, ga: 0 };
    al.n += 1; al.gf += m.ftAway; al.ga += m.ftHome; tLeague.set(alKey, al);

    const hh = tHome.get(hlKey) ?? { n: 0, gf: 0, ga: 0 };
    hh.n += 1; hh.gf += m.ftHome; hh.ga += m.ftAway; tHome.set(hlKey, hh);
    const aa = tAway.get(alKey) ?? { n: 0, gf: 0, ga: 0 };
    aa.n += 1; aa.gf += m.ftAway; aa.ga += m.ftHome; tAway.set(alKey, aa);

    const pk = `${hKey}>${aKey}`;
    const pv = h2h.get(pk) ?? { n: 0, homeGoals: 0, awayGoals: 0 };
    pv.n += 1; pv.homeGoals += m.ftHome; pv.awayGoals += m.ftAway; h2h.set(pk, pv);
  }

  const leagueFactor = new Map<string, number>();
  const leagueMeta = new Map<string, PoissonLeagueMeta>();
  for (const [lid, v] of lMap.entries()) {
    const vn = Math.max(1, v.n);
    const lgAvg = v.ft / vn / 2;
    const factor = Math.max(0.78, Math.min(1.28, lgAvg / totalAvg));
    leagueFactor.set(lid, factor);
    const lgHome = v.h / vn;
    const lgAway = v.a / vn;
    const lgHt = v.ft > 0 ? v.ht / v.ft : htShare;
    leagueMeta.set(lid, {
      factor,
      homeBase: lgHome * POISSON_LEAGUE_HA_BLEND + homeAvg * factor * (1 - POISSON_LEAGUE_HA_BLEND),
      awayBase: lgAway * POISSON_LEAGUE_HA_BLEND + awayAvg * factor * (1 - POISSON_LEAGUE_HA_BLEND),
      htShare: Math.max(0.35, Math.min(0.55, lgHt * POISSON_LEAGUE_HT_BLEND + htShare * (1 - POISSON_LEAGUE_HT_BLEND))),
    });
  }

  const shrinkMap = (
    src: Map<string, { n: number; gf: number; ga: number }>,
    gfBase: (key: string) => number,
    gaBase: (key: string) => number,
    prior: number,
  ) => {
    const out = new Map<string, PoissonTeamRating>();
    for (const [k, v] of src.entries()) {
      const atkRaw = v.gf / Math.max(1, v.n) / Math.max(0.45, gfBase(k));
      const defRaw = v.ga / Math.max(1, v.n) / Math.max(0.45, gaBase(k));
      const w = v.n / (v.n + prior);
      out.set(k, {
        n: v.n,
        atk: Math.max(0.5, Math.min(1.8, atkRaw * w + (1 - w))),
        def: Math.max(0.5, Math.min(1.8, defRaw * w + (1 - w))),
      });
    }
    return out;
  };

  const lgTotalBase = (k: string) => {
    const lid = k.split(":")[0];
    const lv = lMap.get(lid);
    return lv && lv.n > 0 ? lv.ft / lv.n / 2 : totalAvg;
  };
  const lgHomeGfBase = (k: string) => {
    const lid = k.split(":")[0];
    const lv = lMap.get(lid);
    return lv && lv.n > 0 ? lv.h / lv.n : homeAvg;
  };
  const lgHomeGaBase = (k: string) => {
    const lid = k.split(":")[0];
    const lv = lMap.get(lid);
    return lv && lv.n > 0 ? lv.a / lv.n : awayAvg;
  };

  const knownTeamsByLeague = new Map<string, string[]>();
  for (const [lid, s] of knownByLg.entries()) knownTeamsByLeague.set(lid, [...s]);

  return {
    homeAvg,
    awayAvg,
    htShare,
    leagueFactor,
    leagueMeta,
    teamOverall: shrinkMap(tOverall, () => totalAvg, () => totalAvg, POISSON_PRIOR_STRENGTH),
    teamByLeague: shrinkMap(tLeague, lgTotalBase, lgTotalBase, POISSON_PRIOR_STRENGTH),
    teamHome: shrinkMap(tHome, lgHomeGfBase, lgHomeGaBase, POISSON_PRIOR_STRENGTH),
    teamAway: shrinkMap(tAway, lgHomeGaBase, lgHomeGfBase, POISSON_PRIOR_STRENGTH),
    h2h,
    knownTeamsByLeague,
    allKnownTeams: [...allKnown],
  };
}

function resolveTeamName(
  betgramName: string,
  leagueCode: string | null,
  ratings: PoissonRatings,
): string | null {
  const candidates =
    leagueCode && ratings.knownTeamsByLeague.get(leagueCode)
      ? ratings.knownTeamsByLeague.get(leagueCode)!
      : ratings.allKnownTeams;
  const rawLower = rawLowerNoAccent(betgramName);
  const alias = TEAM_ALIASES[rawLower];
  if (alias) {
    const exactAlias = candidates.find((c) => rawLowerNoAccent(c) === alias);
    if (exactAlias) return exactAlias;
    const globalAlias = ratings.allKnownTeams.find((c) => rawLowerNoAccent(c) === alias);
    if (globalAlias) return globalAlias;
  }

  const exact = candidates.find((c) => rawLowerNoAccent(c) === rawLower);
  if (exact) return exact;

  const targetNorm = normTeam(betgramName);
  if (!targetNorm) return null;
  const normExact = candidates.find((c) => normTeam(c) === targetNorm);
  if (normExact) return normExact;

  // Token overlap fallback within same league
  const targetTokens = new Set(targetNorm.split(" ").filter((t) => t.length >= 3));
  if (targetTokens.size === 0) return null;
  let bestName: string | null = null;
  let bestScore = 0;
  for (const cand of candidates) {
    const cn = normTeam(cand);
    if (cn.includes(targetNorm) || targetNorm.includes(cn)) {
      const score = Math.min(cn.length, targetNorm.length) / Math.max(cn.length, targetNorm.length, 1);
      if (score > bestScore && score >= 0.58) {
        bestScore = score;
        bestName = cand;
      }
      continue;
    }
    const cTokens = cn.split(" ").filter((t) => t.length >= 3);
    const hit = cTokens.filter((t) => targetTokens.has(t)).length;
    if (hit > 0) {
      const score = hit / Math.max(targetTokens.size, cTokens.length, 1);
      if (score > bestScore && score >= 0.6) {
        bestScore = score;
        bestName = cand;
      }
    }
  }
  return bestName;
}

function poissonPmfArray(lam: number, size = 10): number[] {
  const arr = new Array<number>(size);
  arr[0] = Math.exp(-lam);
  for (let k = 1; k < size; k++) arr[k] = (arr[k - 1] * lam) / k;
  const sum = arr.reduce((s, v) => s + v, 0) || 1;
  return arr.map((v) => v / sum);
}

function computePoissonCore(
  ratings: PoissonRatings,
  leagueCode: string | null,
  homeFdName: string,
  awayFdName: string,
) {
  const lf = leagueCode ? ratings.leagueFactor.get(leagueCode) ?? 1 : 1;
  const lm = leagueCode ? ratings.leagueMeta.get(leagueCode) : undefined;
  const baseHome = lm ? lm.homeBase : ratings.homeAvg * lf;
  const baseAway = lm ? lm.awayBase : ratings.awayAvg * lf;
  const htShare = lm ? lm.htShare : ratings.htShare;

  const hKey = homeFdName.toLowerCase();
  const aKey = awayFdName.toLowerCase();
  const hlKey = leagueCode ? `${leagueCode}:${hKey}` : hKey;
  const alKey = leagueCode ? `${leagueCode}:${aKey}` : aKey;

  const h = ratings.teamByLeague.get(hlKey) ?? ratings.teamOverall.get(hKey) ?? { n: 0, atk: 1, def: 1 };
  const a = ratings.teamByLeague.get(alKey) ?? ratings.teamOverall.get(aKey) ?? { n: 0, atk: 1, def: 1 };
  const hH = ratings.teamHome.get(hlKey) ?? h;
  const aA = ratings.teamAway.get(alKey) ?? a;

  const hAtk = h.atk * (1 - POISSON_VENUE_BLEND) + hH.atk * POISSON_VENUE_BLEND;
  const hDef = h.def * (1 - POISSON_VENUE_BLEND) + hH.def * POISSON_VENUE_BLEND;
  const aAtk = a.atk * (1 - POISSON_VENUE_BLEND) + aA.atk * POISSON_VENUE_BLEND;
  const aDef = a.def * (1 - POISSON_VENUE_BLEND) + aA.def * POISSON_VENUE_BLEND;

  let lamH = baseHome * hAtk * aDef;
  let lamA = baseAway * aAtk * hDef;

  const h2hRec = ratings.h2h.get(`${hKey}>${aKey}`);
  if (h2hRec && h2hRec.n > 0) {
    const hw = (h2hRec.n / (h2hRec.n + POISSON_H2H_PRIOR)) * POISSON_H2H_WEIGHT;
    lamH = lamH * (1 - hw) + (h2hRec.homeGoals / h2hRec.n) * hw;
    lamA = lamA * (1 - hw) + (h2hRec.awayGoals / h2hRec.n) * hw;
  }

  lamH = Math.max(0.3, Math.min(4.2, lamH));
  lamA = Math.max(0.25, Math.min(3.8, lamA));

  const MAX_G = 10;
  const ph = poissonPmfArray(lamH, MAX_G);
  const pa = poissonPmfArray(lamA, MAX_G);

  const mat: number[][] = [];
  let sum = 0;
  for (let i = 0; i < MAX_G; i++) {
    const row: number[] = [];
    for (let j = 0; j < MAX_G; j++) {
      let prob = ph[i] * pa[j];
      if (i === 0 && j === 0) prob *= 1 - lamH * lamA * DIXON_COLES_RHO;
      else if (i === 0 && j === 1) prob *= 1 + lamH * DIXON_COLES_RHO;
      else if (i === 1 && j === 0) prob *= 1 + lamA * DIXON_COLES_RHO;
      else if (i === 1 && j === 1) prob *= 1 - DIXON_COLES_RHO;
      prob = Math.max(0, prob);
      sum += prob;
      row.push(prob);
    }
    mat.push(row);
  }
  const inv = sum > 0 ? 1 / sum : 1;

  let p1 = 0, pX = 0, p2 = 0, pO15 = 0, pO25 = 0, pO35 = 0, pGG = 0;
  let topScore = "1-1";
  let topScoreProb = 0;
  for (let i = 0; i < MAX_G; i++) {
    for (let j = 0; j < MAX_G; j++) {
      const p = mat[i][j] * inv;
      if (p > topScoreProb) { topScoreProb = p; topScore = `${i}-${j}`; }
      if (i > j) p1 += p;
      else if (i === j) pX += p;
      else p2 += p;
      if (i + j >= 2) pO15 += p;
      if (i + j >= 3) pO25 += p;
      if (i + j >= 4) pO35 += p;
      if (i >= 1 && j >= 1) pGG += p;
    }
  }

  // First-half & second-half exact convolution for HT 1X2, HT O0.5, and HT/FT
  const ph1 = poissonPmfArray(lamH * htShare, 6);
  const pa1 = poissonPmfArray(lamA * htShare, 6);
  const ph2 = poissonPmfArray(lamH * (1 - htShare), 7);
  const pa2 = poissonPmfArray(lamA * (1 - htShare), 7);

  let pHt1 = 0, pHtX = 0, pHt2 = 0, pHtO05 = 0;
  let pHtFt11 = 0, pHtFt22 = 0, pHtFt12 = 0, pHtFt21 = 0;
  const htFtProbs = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let h1 = 0; h1 < 6; h1++) {
    for (let a1 = 0; a1 < 6; a1++) {
      const pFirst = ph1[h1] * pa1[a1];
      if (h1 > a1) pHt1 += pFirst;
      else if (h1 === a1) pHtX += pFirst;
      else pHt2 += pFirst;
      if (h1 + a1 >= 1) pHtO05 += pFirst;

      const htIdx = h1 > a1 ? 0 : h1 === a1 ? 1 : 2;
      for (let h2 = 0; h2 < 7; h2++) {
        for (let a2 = 0; a2 < 7; a2++) {
          const joint = pFirst * ph2[h2] * pa2[a2];
          const fh = h1 + h2;
          const fa = a1 + a2;
          const ftIdx = fh > fa ? 0 : fh === fa ? 1 : 2;
          htFtProbs[htIdx][ftIdx] += joint;
        }
      }
    }
  }
  pHtFt11 = htFtProbs[0][0];
  pHtFt12 = htFtProbs[0][2];
  pHtFt21 = htFtProbs[2][0];
  pHtFt22 = htFtProbs[2][2];

  return {
    homeMatches: h.n,
    awayMatches: a.n,
    h2hMatches: h2hRec?.n ?? 0,
    lamH,
    lamA,
    p1,
    pX,
    p2,
    pO15,
    pO25,
    pO35,
    pGG,
    pHt1,
    pHtX,
    pHt2,
    pHtO05,
    pHtFt11,
    pHtFt22,
    pComeback: pHtFt12 + pHtFt21,
    htFtProbs,
    topScore,
  };
}

function buildPatternReport(matches: HistoricalFootballMatch[]): BetgramPatternSummary[] {
  const ordered = [...matches].sort((a, b) => a.dateMs - b.dateMs);
  const teamStats = new Map<string, { n: number; gf: number; ga: number }>();

  interface Obs {
    avgTot: number;
    goalEdge: number;
    avgGa: number;
    over25: boolean;
    over35: boolean;
    under15: boolean;
    btts: boolean;
    draw: boolean;
    htft11: boolean;
    htft22: boolean;
    comeback: boolean;
  }
  const obs: Obs[] = [];

  for (const m of ordered) {
    const hs = teamStats.get(m.homeTeam);
    const as = teamStats.get(m.awayTeam);
    if (hs && as && hs.n >= 6 && as.n >= 6) {
      const hGf = hs.gf / hs.n, hGa = hs.ga / hs.n;
      const aGf = as.gf / as.n, aGa = as.ga / as.n;
      const tot = m.ftHome + m.ftAway;
      const htRes = m.htHome > m.htAway ? 1 : m.htHome === m.htAway ? 0 : 2;
      const ftRes = m.ftHome > m.ftAway ? 1 : m.ftHome === m.ftAway ? 0 : 2;
      obs.push({
        avgTot: (hGf + hGa + aGf + aGa) / 2,
        goalEdge: Math.abs((hGf - hGa) - (aGf - aGa)),
        avgGa: (hGa + aGa) / 2,
        over25: tot >= 3,
        over35: tot >= 4,
        under15: tot <= 1,
        btts: m.ftHome >= 1 && m.ftAway >= 1,
        draw: ftRes === 0,
        htft11: htRes === 1 && ftRes === 1,
        htft22: htRes === 2 && ftRes === 2,
        comeback: (htRes === 1 && ftRes === 2) || (htRes === 2 && ftRes === 1),
      });
    }
    const hUp = hs ?? { n: 0, gf: 0, ga: 0 };
    hUp.n += 1; hUp.gf += m.ftHome; hUp.ga += m.ftAway; teamStats.set(m.homeTeam, hUp);
    const aUp = as ?? { n: 0, gf: 0, ga: 0 };
    aUp.n += 1; aUp.gf += m.ftAway; aUp.ga += m.ftHome; teamStats.set(m.awayTeam, aUp);
  }

  if (obs.length < 100) return [];

  const evalPattern = (
    id: string,
    label: string,
    traitName: string,
    scoreFn: (o: Obs) => number,
    hitFn: (o: Obs) => boolean,
  ): BetgramPatternSummary => {
    const baseRate = (obs.filter(hitFn).length / obs.length) * 100;
    const sorted = [...obs].sort((a, b) => scoreFn(b) - scoreFn(a));
    const topN = Math.max(20, Math.floor(sorted.length * 0.2));
    const topHits = sorted.slice(0, topN).filter(hitFn).length;
    const topPct = (topHits / topN) * 100;
    const lift = topPct - baseRate;
    return {
      id,
      label,
      baseRatePct: Number(baseRate.toFixed(1)),
      topBucketPct: Number(topPct.toFixed(1)),
      liftPct: Number(lift.toFixed(1)),
      strength: lift >= 7 ? "strong" : lift >= 3.5 ? "moderate" : "weak",
      topTrait: traitName,
    };
  };

  return [
    evalPattern("htft11", "HT/FT 1/1", "Team goal edge", (o) => o.goalEdge, (o) => o.htft11),
    evalPattern("htft22", "HT/FT 2/2", "Team goal edge", (o) => o.goalEdge, (o) => o.htft22),
    evalPattern("over35", "Over 3.5", "Avg total goals / game", (o) => o.avgTot, (o) => o.over35),
    evalPattern("over25", "Over 2.5", "Avg total goals / game", (o) => o.avgTot, (o) => o.over25),
    evalPattern("under15", "Under 1.5", "Lowest avg goals / game", (o) => -o.avgTot, (o) => o.under15),
    evalPattern("btts", "GG (BTTS)", "Goals conceded / game", (o) => o.avgGa, (o) => o.btts),
    evalPattern("draw", "Draw (X)", "Lowest goal edge", (o) => -o.goalEdge, (o) => o.draw),
    evalPattern("comeback", "Comeback", "Goals conceded / game", (o) => o.avgGa, (o) => o.comeback),
  ].sort((a, b) => b.liftPct - a.liftPct);
}

async function runTraining(): Promise<TrainedEngineState> {
  const jobs: Array<Promise<HistoricalFootballMatch[]>> = [];
  for (const season of SEASONS) {
    for (const lg of FD_LEAGUES) {
      jobs.push(fetchLeagueCsv(season, lg));
    }
  }
  const chunks = await Promise.all(jobs);
  const allMatches = chunks
    .flat()
    .filter((m) => m.dateMs > 0)
    .sort((a, b) => a.dateMs - b.dateMs);

  if (allMatches.length < 500) {
    throw new Error("Historical match training feed returned insufficient records.");
  }

  // Walk-forward out-of-sample split: oldest 65% train -> newest 35% unseen test
  const splitIdx = Math.floor(allMatches.length * 0.65);
  const trainSlice = allMatches.slice(0, splitIdx);
  const testSlice = allMatches.slice(splitIdx);
  const trainRatings = buildRatings(trainSlice);

  const clampP = (p: number) => Math.max(0.001, Math.min(0.999, p));
  let ll1x2 = 0, llO25 = 0, llO15 = 0, llGG = 0, llHtFt = 0;
  const o25Preds: Array<{ p: number; hit: boolean }> = [];
  const htFt11Preds: Array<{ p: number; hit: boolean }> = [];
  let comebackCount = 0;

  for (const m of testSlice) {
    const pred = computePoissonCore(trainRatings, m.div, m.homeTeam, m.awayTeam);
    const tot = m.ftHome + m.ftAway;
    const ftIdx = m.ftHome > m.ftAway ? 0 : m.ftHome === m.ftAway ? 1 : 2;
    const htIdx = m.htHome > m.htAway ? 0 : m.htHome === m.htAway ? 1 : 2;

    const p1x2 = ftIdx === 0 ? pred.p1 : ftIdx === 1 ? pred.pX : pred.p2;
    ll1x2 -= Math.log(clampP(p1x2));
    const o25Hit = tot >= 3;
    llO25 -= Math.log(clampP(o25Hit ? pred.pO25 : 1 - pred.pO25));
    const o15Hit = tot >= 2;
    llO15 -= Math.log(clampP(o15Hit ? pred.pO15 : 1 - pred.pO15));
    const ggHit = m.ftHome >= 1 && m.ftAway >= 1;
    llGG -= Math.log(clampP(ggHit ? pred.pGG : 1 - pred.pGG));
    const pHtFt = pred.htFtProbs[htIdx][ftIdx];
    llHtFt -= Math.log(clampP(pHtFt));

    o25Preds.push({ p: pred.pO25, hit: o25Hit });
    htFt11Preds.push({ p: pred.pHtFt11, hit: htIdx === 0 && ftIdx === 0 });
    if ((htIdx === 0 && ftIdx === 2) || (htIdx === 2 && ftIdx === 0)) comebackCount += 1;
  }

  const tn = Math.max(1, testSlice.length);
  o25Preds.sort((a, b) => b.p - a.p);
  const o25TopN = Math.max(20, Math.floor(tn * 0.1));
  const o25BasePct = (o25Preds.filter((x) => x.hit).length / tn) * 100;
  const o25Top10Pct = (o25Preds.slice(0, o25TopN).filter((x) => x.hit).length / o25TopN) * 100;

  htFt11Preds.sort((a, b) => b.p - a.p);
  const htFt11BasePct = (htFt11Preds.filter((x) => x.hit).length / tn) * 100;
  const htFt11Top10Pct = (htFt11Preds.slice(0, o25TopN).filter((x) => x.hit).length / o25TopN) * 100;

  // Final production model trains on 100% of available real history equally
  const fullRatings = buildRatings(allMatches);
  const totalGoals = allMatches.reduce((s, m) => s + m.ftHome + m.ftAway, 0);
  const totalHome = allMatches.reduce((s, m) => s + m.ftHome, 0);
  const totalAway = allMatches.reduce((s, m) => s + m.ftAway, 0);
  const patterns = buildPatternReport(allMatches);

  const report: BetgramTrainingReport = {
    totalMatches: allMatches.length,
    trainMatches: trainSlice.length,
    testMatches: testSlice.length,
    leaguesLoaded: new Set(allMatches.map((m) => m.div)).size,
    seasons: SEASONS.map((s) => `${s.slice(0, 2)}/${s.slice(2)}`),
    trainedAt: new Date().toISOString(),
    combinedLogLoss: Number(((ll1x2 + llO25 + llGG) / tn).toFixed(4)),
    ll1x2: Number((ll1x2 / tn).toFixed(4)),
    llO25: Number((llO25 / tn).toFixed(4)),
    llO15: Number((llO15 / tn).toFixed(4)),
    llGG: Number((llGG / tn).toFixed(4)),
    llHtFt: Number((llHtFt / tn).toFixed(4)),
    o25BasePct: Number(o25BasePct.toFixed(1)),
    o25Top10Pct: Number(o25Top10Pct.toFixed(1)),
    o25Top10LiftPct: Number((o25Top10Pct - o25BasePct).toFixed(1)),
    htFt11BasePct: Number(htFt11BasePct.toFixed(1)),
    htFt11Top10Pct: Number(htFt11Top10Pct.toFixed(1)),
    comebackRatePct: Number(((comebackCount / tn) * 100).toFixed(1)),
    avgGoalsPerGame: Number((totalGoals / allMatches.length).toFixed(2)),
    homeBoost: Number((totalHome / Math.max(1, totalAway)).toFixed(2)),
    htGoalSharePct: Number((fullRatings.htShare * 100).toFixed(1)),
    patterns,
  };

  const state: TrainedEngineState = {
    expiresAt: Date.now() + TRAIN_CACHE_TTL_MS,
    ratings: fullRatings,
    report,
  };
  cachedEngine = state;
  return state;
}

export async function getBetgramTrainedEngine(forceRefresh = false): Promise<TrainedEngineState> {
  if (!forceRefresh && cachedEngine && cachedEngine.expiresAt > Date.now()) {
    return cachedEngine;
  }
  if (!trainingInFlight) {
    trainingInFlight = runTraining().finally(() => {
      trainingInFlight = null;
    });
  }
  return trainingInFlight;
}

function makeEdge(
  market: string,
  label: string,
  odds: number | null,
  prob: number,
  marketProbPct: number | null = null,
): BetgramModelEdge | null {
  if (!odds || odds <= 1.01) return null;
  const probPct = Number((prob * 100).toFixed(1));
  const evPct = Number(((prob * odds - 1) * 100).toFixed(1));
  return {
    market,
    label,
    odds,
    modelProbPct: probPct,
    lossPct: Number((100 - probPct).toFixed(1)),
    fairOdds: Number((1 / Math.max(0.01, prob)).toFixed(2)),
    marketProbPct,
    edgePct: marketProbPct !== null ? Number((probPct - marketProbPct).toFixed(1)) : null,
    evPct,
  };
}

export function scoreBetgramMatch(
  match: BetgramMatchSummary,
  ratings: PoissonRatings,
): BetgramMatchModel {
  const leagueCode = LEAGUE_NAME_TO_CODE.get(match.league.toLowerCase().trim()) ?? null;
  const homeFd = resolveTeamName(match.homeTeam, leagueCode, ratings);
  const awayFd = resolveTeamName(match.awayTeam, leagueCode, ratings);

  if (!homeFd || !awayFd) {
    return {
      trained: false,
      leagueCode,
      matchedHomeName: homeFd,
      matchedAwayName: awayFd,
      homeMatches: 0,
      awayMatches: 0,
      h2hMatches: 0,
      lambdaHome: 0,
      lambdaAway: 0,
      pHome: 0,
      pDraw: 0,
      pAway: 0,
      p1X: 0,
      p12: 0,
      pX2: 0,
      pOver25: 0,
      pUnder25: 0,
      pOver35: 0,
      pUnder15: 0,
      pGG: 0,
      pNG: 0,
      pHt1: 0,
      pHtX: 0,
      pHt2: 0,
      pHtO05: 0,
      pHtFt11: 0,
      pHtFt22: 0,
      pComeback: 0,
      topScore: "—",
      bestEdge: null,
      topSafePick: null,
    };
  }

  const c = computePoissonCore(ratings, leagueCode, homeFd, awayFd);
  const p1X = c.p1 + c.pX;
  const p12 = c.p1 + c.p2;
  const pX2 = c.pX + c.p2;
  const pUnder25 = 1 - c.pO25;
  const pUnder15 = 1 - c.pO15;
  const pNG = 1 - c.pGG;

  const edges = [
    makeEdge("1X2", "Home (1)", match.odds1x2.home, c.p1, match.fairProbs.homePct),
    makeEdge("1X2", "Draw (X)", match.odds1x2.draw, c.pX, match.fairProbs.drawPct),
    makeEdge("1X2", "Away (2)", match.odds1x2.away, c.p2, match.fairProbs.awayPct),
    makeEdge("Double Chance", "1X", match.oddsDc.dc1x, p1X),
    makeEdge("Double Chance", "12", match.oddsDc.dc12, p12),
    makeEdge("Double Chance", "X2", match.oddsDc.dcX2, pX2),
    makeEdge("O/U 2.5", "Over 2.5", match.oddsOu25.over, c.pO25, match.fairProbs.over25Pct),
    makeEdge("O/U 2.5", "Under 2.5", match.oddsOu25.under, pUnder25, match.fairProbs.under25Pct),
    makeEdge("GG/NG", "GG", match.oddsGg.gg, c.pGG, match.fairProbs.ggPct),
    makeEdge("GG/NG", "NG", match.oddsGg.ng, pNG, match.fairProbs.ngPct),
    makeEdge("1H O/U 0.5", "1H Over 0.5", match.oddsHtOu05.over, c.pHtO05),
  ].filter((e): e is BetgramModelEdge => Boolean(e));

  const bestEdge = [...edges].sort((a, b) => b.evPct - a.evPct)[0] ?? null;
  const topSafePick =
    [...edges]
      .filter((e) => e.odds >= 1.18)
      .sort((a, b) => b.modelProbPct - a.modelProbPct)[0] ?? null;

  return {
    trained: true,
    leagueCode,
    matchedHomeName: homeFd,
    matchedAwayName: awayFd,
    homeMatches: c.homeMatches,
    awayMatches: c.awayMatches,
    h2hMatches: c.h2hMatches,
    lambdaHome: Number(c.lamH.toFixed(2)),
    lambdaAway: Number(c.lamA.toFixed(2)),
    pHome: Number((c.p1 * 100).toFixed(1)),
    pDraw: Number((c.pX * 100).toFixed(1)),
    pAway: Number((c.p2 * 100).toFixed(1)),
    p1X: Number((p1X * 100).toFixed(1)),
    p12: Number((p12 * 100).toFixed(1)),
    pX2: Number((pX2 * 100).toFixed(1)),
    pOver25: Number((c.pO25 * 100).toFixed(1)),
    pUnder25: Number((pUnder25 * 100).toFixed(1)),
    pOver35: Number((c.pO35 * 100).toFixed(1)),
    pUnder15: Number((pUnder15 * 100).toFixed(1)),
    pGG: Number((c.pGG * 100).toFixed(1)),
    pNG: Number((pNG * 100).toFixed(1)),
    pHt1: Number((c.pHt1 * 100).toFixed(1)),
    pHtX: Number((c.pHtX * 100).toFixed(1)),
    pHt2: Number((c.pHt2 * 100).toFixed(1)),
    pHtO05: Number((c.pHtO05 * 100).toFixed(1)),
    pHtFt11: Number((c.pHtFt11 * 100).toFixed(1)),
    pHtFt22: Number((c.pHtFt22 * 100).toFixed(1)),
    pComeback: Number((c.pComeback * 100).toFixed(1)),
    topScore: c.topScore,
    bestEdge,
    topSafePick,
  };
}

export function buildSmart5OddsCombo(
  matches: Array<BetgramMatchSummary & { model?: BetgramMatchModel }>,
  targetOdds = 5.0,
): BetgramComboTicket | null {
  const safeTarget = Math.max(2.0, Math.min(20.0, targetOdds));
  const minOdds = safeTarget * 0.92;
  const maxOdds = safeTarget * 1.18;

  // Build one best candidate leg per unique upcoming match (prioritizing highest model probability * EV quality)
  const pool: BetgramComboLeg[] = [];
  for (const m of matches) {
    const md = m.model;
    if (!md || !md.trained || md.homeMatches < 10 || md.awayMatches < 10) continue;

    const options: Array<{ market: string; selection: string; odds: number | null; probPct: number }> = [
      { market: "1X2", selection: "1", odds: m.odds1x2.home, probPct: md.pHome },
      { market: "1X2", selection: "2", odds: m.odds1x2.away, probPct: md.pAway },
      { market: "Double Chance", selection: "1X", odds: m.oddsDc.dc1x, probPct: md.p1X },
      { market: "Double Chance", selection: "X2", odds: m.oddsDc.dcX2, probPct: md.pX2 },
      { market: "Double Chance", selection: "12", odds: m.oddsDc.dc12, probPct: md.p12 },
      { market: "O/U 2.5", selection: "Over 2.5", odds: m.oddsOu25.over, probPct: md.pOver25 },
      { market: "O/U 2.5", selection: "Under 2.5", odds: m.oddsOu25.under, probPct: md.pUnder25 },
      { market: "GG/NG", selection: "GG", odds: m.oddsGg.gg, probPct: md.pGG },
      { market: "GG/NG", selection: "NG", odds: m.oddsGg.ng, probPct: md.pNG },
      { market: "1H O/U 0.5", selection: "Over 0.5", odds: m.oddsHtOu05.over, probPct: md.pHtO05 },
    ];

    const valid = options
      .filter(
        (o): o is { market: string; selection: string; odds: number; probPct: number } =>
          typeof o.odds === "number" &&
          o.odds >= 1.2 &&
          o.odds <= 2.15 &&
          o.probPct >= 48,
      )
      .map((o) => {
        const p = o.probPct / 100;
        const ev = (p * o.odds - 1) * 100;
        // Blended score: strongly rewards true win probability while rewarding value over price
        const score = o.probPct + Math.max(-12, Math.min(18, ev)) * 0.65;
        return { ...o, evPct: Number(ev.toFixed(1)), score };
      })
      .sort((a, b) => b.score - a.score);

    const best = valid[0];
    if (!best) continue;

    pool.push({
      matchId: m.id,
      eventUrl: m.eventUrl,
      country: m.country,
      league: m.league,
      dayLabel: m.dayLabel,
      kickoffTime: m.kickoffTime,
      kickoffIso: m.kickoffIso,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      market: best.market,
      selection: best.selection,
      odds: best.odds,
      modelProbPct: best.probPct,
      lossPct: Number((100 - best.probPct).toFixed(1)),
      edgePct: md.bestEdge ? Number(((best.probPct / 100 - 1 / best.odds) * 100).toFixed(1)) : null,
      evPct: best.evPct,
      homeMatches: md.homeMatches,
      awayMatches: md.awayMatches,
    });
  }

  // Fallback: if fewer than 3 trained matches exist on a small filtered slate, include vig-removed fair favorites
  if (pool.length < 3) {
    for (const m of matches) {
      if (pool.some((p) => p.matchId === m.id)) continue;
      if (!m.topPick || m.topPick.odds < 1.2) continue;
      pool.push({
        matchId: m.id,
        eventUrl: m.eventUrl,
        country: m.country,
        league: m.league,
        dayLabel: m.dayLabel,
        kickoffTime: m.kickoffTime,
        kickoffIso: m.kickoffIso,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        market: m.topPick.market,
        selection: m.topPick.label.replace(/\s*\(.*\)$/, ""),
        odds: m.topPick.odds,
        modelProbPct: m.topPick.winPct,
        lossPct: m.topPick.lossPct,
        edgePct: 0,
        evPct: Number((((m.topPick.winPct / 100) * m.topPick.odds - 1) * 100).toFixed(1)),
        homeMatches: 0,
        awayMatches: 0,
      });
    }
  }

  if (pool.length < 2) return null;

  // Sort by highest probability + value balance and keep top 22 candidates
  const topCandidates = [...pool]
    .sort((a, b) => (b.modelProbPct + Math.max(-10, b.evPct) * 0.6) - (a.modelProbPct + Math.max(-10, a.evPct) * 0.6))
    .slice(0, 22);

  // Greedy smart assembly targeting ~5.00x with highest joint probability
  let bestLegs: BetgramComboLeg[] = [];
  let bestScore = -Infinity;

  const evaluateSet = (legs: BetgramComboLeg[]) => {
    if (legs.length < 2) return;
    const totalOdds = legs.reduce((acc, l) => acc * l.odds, 1);
    if (totalOdds < minOdds || totalOdds > maxOdds) return;
    const jointP = legs.reduce((acc, l) => acc * (l.modelProbPct / 100), 1);
    const closenessPenalty = Math.abs(totalOdds - safeTarget) * 0.015;
    const score = jointP - closenessPenalty;
    if (score > bestScore) {
      bestScore = score;
      bestLegs = legs;
    }
  };

  // Try all 3-leg and 4-leg combos across top candidates + greedy fallback for 5-leg
  const cap3 = Math.min(topCandidates.length, 16);
  for (let i = 0; i < cap3; i++) {
    for (let j = i + 1; j < cap3; j++) {
      const p2 = topCandidates[i].odds * topCandidates[j].odds;
      if (p2 >= minOdds && p2 <= maxOdds) {
        evaluateSet([topCandidates[i], topCandidates[j]]);
      }
      for (let k = j + 1; k < cap3; k++) {
        const p3 = p2 * topCandidates[k].odds;
        if (p3 >= minOdds && p3 <= maxOdds) {
          evaluateSet([topCandidates[i], topCandidates[j], topCandidates[k]]);
        } else if (p3 < minOdds) {
          for (let l = k + 1; l < cap3; l++) {
            const p4 = p3 * topCandidates[l].odds;
            if (p4 >= minOdds && p4 <= maxOdds) {
              evaluateSet([topCandidates[i], topCandidates[j], topCandidates[k], topCandidates[l]]);
            }
          }
        }
      }
    }
  }

  // Fallback greedy builder if exact window had no combo (e.g. small day slate)
  if (bestLegs.length === 0) {
    const picked: BetgramComboLeg[] = [];
    let runningOdds = 1;
    for (const leg of topCandidates) {
      if (picked.length >= 6) break;
      if (runningOdds >= safeTarget * 0.92) break;
      picked.push(leg);
      runningOdds *= leg.odds;
    }
    bestLegs = picked;
  }

  if (bestLegs.length === 0) return null;

  const totalOdds = Number(bestLegs.reduce((acc, l) => acc * l.odds, 1).toFixed(2));
  const jointProb = bestLegs.reduce((acc, l) => acc * (l.modelProbPct / 100), 1);
  const combinedWinPct = Number((jointProb * 100).toFixed(1));
  const combinedLossPct = Number((100 - combinedWinPct).toFixed(1));
  const fairOdds = Number((1 / Math.max(0.001, jointProb)).toFixed(2));
  const expectedValuePct = Number(((jointProb * totalOdds - 1) * 100).toFixed(1));

  return {
    targetOdds: safeTarget,
    totalOdds,
    fairOdds,
    combinedWinPct,
    combinedLossPct,
    expectedValuePct,
    legCount: bestLegs.length,
    legs: bestLegs,
    note: `No 5.00x combo is guaranteed. True joint estimate from the trained model is ${combinedWinPct}% win / ${combinedLossPct}% loss.`,
  };
}
