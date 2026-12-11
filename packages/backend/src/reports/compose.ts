// Daily, weekly and monthly reports. Windows are Beijing calendar based and written into the report;
// missed schedule points are caught up; regeneration creates a revision. What every issue carries is
// decided by rule: a daily from edition.ts without a model; a weekly or monthly is compiled from its
// dailies and a model only writes its overview and introductions, from the brief in the industry pack
// (industry/prompts/report-period*.md).
import { z } from "zod";
import { EDITION_TIMES, REPORTS, SITE } from "@aihot/site";
import { PLAIN_TERMS, RELEASE, RESULT_SECTION, TEAM_ALIASES } from "@aihot/industry/taxonomy";
import { promptText, promptVersion } from "../editorial/prompts.ts";
import { modelFor } from "../editorial/models.ts";
import { ENTITIES, entityNames, isRelease } from "../editorial/vocabulary.ts";
import type { ReportKind } from "@aihot/contracts/reports";
import { addDays, beijingAt, beijingDate, beijingTime, isoWeekLabel, isoWeekRange, monthRange } from "@aihot/contracts/time";
import { sql } from "../db.ts";
import { logError } from "../lib/log-error.ts";
import { chatJson } from "../providers/llm.ts";
import { completeReceipt } from "../providers/receipts.ts";
import { shutdownSignal } from "../lib/shutdown.ts";
import { emit, dailyResults, type ResultMatch } from "../modules.ts";
import { arrangeDaily, candidates, dailyEdition, dailyMemory, dailyPicks, matchReports, periodEntries, reportEntry, resultReports, sectionKeyOf, SECTIONS, type Candidate, type DailyEntry, type EditionEntry, type ReportRow } from "./edition.ts";

export const REPORT_VERSION = promptVersion("report-period", "report-period-sections", "report-period-no-sections");

/**
 * The masthead's figures, counted in events: sources over every report its entries cite; releases
 * (`modelsReleased`, its public name) are the entries of the pack's headline launch kind (RELEASE: its
 * category and its tag, so not a ranking or a test) that a maker announced itself, new that day. An
 * industry without such a kind has no release figure.
 */
export function dailyMetrics(main: EditionEntry[]) {
  return {
    totalEvents: main.length,
    sourcesCount: new Set(main.flatMap((e) => [e.entry.sourceId, ...(e.entry.related ?? []).map((r) => r.sourceId)])).size,
    ...(RELEASE ? { modelsReleased: main.filter((e) => isRelease(e.category, e.tags) && !e.previous && e.authority < 3).length } : {}),
    firstPartyEvents: main.filter((e) => e.entry.firstParty).length,
  };
}

/** How many events an issue already published carries; nothing when it does not exist yet. */
async function savedReport(kind: ReportKind, key: string) {
  const [row] = await sql<{ entries: number }[]>`
    SELECT coalesce(CASE WHEN kind = 'daily' THEN (content->'metrics'->>'totalEvents')::int ELSE jsonb_array_length(content->'storyOrder') END, 0) AS entries
    FROM reports WHERE kind = ${kind} AND key = ${key}`;
  return row;
}

/**
 * Without a reason (the scheduled run) only a missing issue is written: one already published stays as
 * it is. With a reason (an explicit regeneration) the issue is replaced and the edition it replaces is
 * kept as a revision. Says whether the issue was written.
 */
async function saveReport(kind: ReportKind, key: string, start: Date, end: Date, content: Record<string, unknown>, reason: string | undefined, receiptIds: number[]): Promise<boolean> {
  return sql.begin(async (tx) => {
    // Serialize issue_number allocation per report kind so concurrent compositions never collide.
    const insert = async () => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`report_issue_number:${kind}`}))`;
      const [next] = await tx<{ n: number }[]>`
        SELECT (greatest(coalesce(max(issue_number), 0), count(*)::int) + 1)::int AS n FROM reports WHERE kind = ${kind}`;
      return (await tx`INSERT INTO reports (kind, key, issue_number, window_start, window_end, content, generated_at)
        VALUES (${kind}, ${key}, ${next!.n}, ${start}, ${end}, ${tx.json(content as never)}, now()) ON CONFLICT (kind, key) DO NOTHING`).count > 0;
    };
    let written: boolean;
    if (reason === undefined) written = await insert();
    else {
      const [existing] = await tx<{ id: number; revision: number; content: unknown; generated_at: Date }[]>`
        SELECT id, revision, content, generated_at FROM reports WHERE kind = ${kind} AND key = ${key} FOR UPDATE`;
      if (existing) {
        await tx`INSERT INTO report_revisions (report_id, revision, content, generated_at, reason)
                 VALUES (${existing.id}, ${existing.revision}, ${tx.json(existing.content as never)}, ${existing.generated_at}, ${reason}) ON CONFLICT DO NOTHING`;
        await tx`UPDATE reports SET content = ${tx.json(content as never)}, window_start = ${start}, window_end = ${end}, generated_at = now(),
                   revision = revision + 1, updated_at = now() WHERE id = ${existing.id}`;
        written = true;
      } else written = await insert();
    }
    // A new issue changes the latest page, the archive, its neighbours' navigation and the report feeds.
    if (written) await emit("reportsChanged", { reason: `${kind} ${key} published` }, tx);
    for (const id of receiptIds) await completeReceipt(tx, id);
    return written;
  });
}

/** "10 月 4 日 08:00": one end of a quiet issue's window, as its lead paragraph names it. */
function windowPoint(at: Date): string {
  const day = beijingDate(at);
  return `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日 ${beijingTime(at)}`;
}

/** The highlights a daily's front page lists after its lead (今日看点). */
const DAILY_HIGHLIGHTS = 3;

/**
 * Daily report for Beijing date D covers the 24 hours up to the site's edition time on D (EDITION_TIMES).
 * Its most important entry leads, in its own words, and the next three are today's highlights; a thin issue
 * (a weekend's often carries a single entry) fills the rest with the window's best reports it left out
 * (`picks`, dailyPicks), which are neither entries nor counted in its metrics. A window the editors judged
 * with nothing new in it still has its issue: no entries, no highlights, and a lead that says so (REPORTS.quiet).
 */
/** A finished match's row in the results section: the scoreline, and under it the feeds' write-up
 * of the match when they wrote one — its best report, which the row then links to as its detail
 * page. Without one the row is the score alone, linked to the score board; it is not a report, so
 * it carries no item id (every reader of one treats a blank as "no detail page"). */
function matchEntry(m: ResultMatch, report: ReportRow | null): DailyEntry {
  const line = `${m.league}${m.round ? ` ${m.round}` : ""}：${m.home} ${m.homeScore}-${m.awayScore} ${m.away}`;
  // With a write-up the row's summary is the report's headline — that is where the scorers and the
  // cards are, the database summary is not.
  return report
    ? { ...reportEntry(report), title: line, summary: report.title, sources: 1 }
    : {
      itemId: ``,
      factId: null,
      storyPublicId: null,
      title: line,
      summary: ``,
      sourceName: "直播吧比分",
      sourceUrl: "https://www.188bifen.com/",
      sourceId: ``,
      firstParty: false,
      role: "比分",
      score: null,
      publishedAt: m.startAt.toISOString(),
      sources: 1,
    };
}

/** The feeds' best write-up of a match, if they wrote one: a result report, published since kickoff,
 * whose headline names both sides in any of their spellings (TEAM_ALIASES). */
function matchReport(m: ResultMatch, reports: readonly ReportRow[]): ReportRow | null {
  const names = (title: string, aliases: readonly string[]) => aliases.some((a) => title.includes(a));
  const home = TEAM_ALIASES[m.home] ?? [m.home];
  const away = TEAM_ALIASES[m.away] ?? [m.away];
  return reports.find((r) => r.timeline_at.getTime() >= m.startAt.getTime() && names(r.title, home) && names(r.title, away)) ?? null;
}

/**
 * The section's order over a score source's matches, each with the write-up it found: a watched
 * team's match first (either side, substring-wise), then the whitelisted leagues in their listed
 * order, latest kickoff first within a rank. A match of neither is not the reader's result section,
 * and neither is one the feeds wrote nothing about — the white-listed leagues carry small teams
 * whose scorelines say nothing worth a row (rank 0, a watched team, is exempt: it is read for its
 * own sake). Null write-up, watched or not, still shows the score alone.
 */
function rankResultMatches(matches: readonly ResultMatch[], reports: readonly ReportRow[], cfg: { teams: string[]; leagues: string[] }): Array<{ m: ResultMatch; r: ReportRow | null }> {
  // A watched team is named as one of its sides' spellings (TEAM_ALIASES): "曼城" is in 曼彻斯特城's
  // set, while no substring of "曼彻斯特城" ever spells "曼城".
  const aliasesOf = (team: string) => TEAM_ALIASES[team] ?? [team];
  const watched = (m: ResultMatch) => cfg.teams.some((t) => [...aliasesOf(m.home), ...aliasesOf(m.away)].includes(t));
  const rank = (m: ResultMatch): number => {
    if (watched(m)) return 0;
    const league = cfg.leagues.indexOf(m.league);
    return league === -1 ? Number.POSITIVE_INFINITY : league + 1;
  };
  return matches
    .map((m) => ({ m, r: matchReport(m, reports), rank: rank(m) }))
    .filter(({ rank }) => Number.isFinite(rank))
    .filter(({ m, r }) => !!r || watched(m))
    .sort((x, y) => x.rank - y.rank || y.m.startAt.getTime() - x.m.startAt.getTime());
}

/**
 * The industry's result section for a daily (RESULT_SECTION), or null when the industry has none or
 * nothing qualifies. With a score-source module installed (dailyResults) it is the window's finished
 * matches, one row each, ranked by the industry's watched teams and whitelisted leagues and carrying
 * the feeds' write-up of the match — match-day feeds flood a report-flow section with mid-match
 * flashes, so the section reads matches, not reports. Without one it falls back to the window's
 * unselected tagged results: one entry per fact, best first, minus what the issue already carries
 * (by report or by fact) and what recent issues cited; a report that never grouped answers to no
 * fact, so nothing vouches for it being a finished match. Built after the arrangement so its items
 * never compete for the main entries, and stored as its own section so they stay out of the
 * weekly/monthly candidates.
 */
async function resultSection(date: string, start: Date, end: Date, issue: { main: EditionEntry[]; flashes: EditionEntry[] }): Promise<{ key: string; label: string; items: DailyEntry[] } | null> {
  const cfg = RESULT_SECTION;
  if (!cfg) return null;
  const feeder = dailyResults();
  if (feeder) {
    const [matches, reports] = await Promise.all([feeder.matches({ start, end }), matchReports(start, end, cfg.category, cfg.tag, cfg.minScore)]);
    if (matches) {
      const items = rankResultMatches(matches, reports, cfg).slice(0, cfg.maxItems).map(({ m, r }) => matchEntry(m, r));
      return items.length ? { key: "results", label: cfg.label, items } : null;
    }
  }
  const [memory, rows] = await Promise.all([dailyMemory(date), resultReports(start, end, cfg.category, cfg.tag, cfg.minScore)]);
  const carriedIds = new Set([...issue.main, ...issue.flashes].map((e) => e.entry.itemId));
  const carriedFacts = new Set([...issue.main, ...issue.flashes].flatMap((e) => (e.entry.factId ? [e.entry.factId] : [])));
  const claimedFacts = new Set<string>();
  const items = rows
    .filter((r) => !carriedIds.has(r.id)
      && !(r.fact_public_id && (carriedFacts.has(r.fact_public_id) || memory.keys.has(r.fact_public_id)))
      && !memory.keys.has(`a:${r.id}`))
    .filter((r) => {
      if (!r.fact_public_id || claimedFacts.has(r.fact_public_id)) return false;
      claimedFacts.add(r.fact_public_id);
      return true;
    })
    .slice(0, cfg.maxItems)
    .map((r) => ({ ...reportEntry(r), sources: 1 }));
  return items.length ? { key: "results", label: cfg.label, items } : null;
}

export async function composeDaily(date: string, reason?: string): Promise<{ key: string; entries: number }> {
  const previous = await savedReport("daily", date);
  if (previous && reason === undefined) return { key: date, entries: previous.entries };
  const end = beijingAt(date, EDITION_TIMES.daily);
  const start = new Date(end.getTime() - 86400000);
  const edition = await dailyEdition(date, start, end);
  // Nothing judged in the window is a failure upstream, not a quiet day: the run fails and is caught up later.
  if (edition.entries.length === 0 && edition.stats.judgedReports === 0) throw new Error(`daily ${date}: nothing judged in its window`);
  const issue = arrangeDaily(edition.entries);
  const [lead, ...rest] = issue.main;
  const highlights = rest.slice(0, DAILY_HIGHLIGHTS).map((e) => e.entry.itemId);
  const picks = lead ? await dailyPicks(date, start, end, [...issue.main, ...issue.flashes], DAILY_HIGHLIGHTS - highlights.length) : [];
  const results = await resultSection(date, start, end, issue);
  const sections = SECTIONS
    .map((s) => ({ key: s.key, label: s.label, items: issue.main.filter((e) => sectionKeyOf(e.category) === s.key).map((e) => e.entry) }))
    .filter((s) => s.items.length > 0);
  if (results) sections.push(results);
  const content = {
    date,
    lead: lead
      ? { title: lead.entry.title, leadParagraph: lead.entry.summary }
      : { title: REPORTS.quiet.title, leadParagraph: REPORTS.quiet.paragraph.replace("{start}", windowPoint(start)).replace("{end}", windowPoint(end)) },
    leadItemId: lead?.entry.itemId ?? null,
    highlights: [...highlights, ...picks.map((p) => p.itemId)],
    ...(picks.length ? { picks } : {}),
    sections,
    flashes: issue.flashes.map((e) => e.entry),
    metrics: dailyMetrics(issue.main),
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    generator: { version: REPORT_VERSION, ...edition.stats, ...issue.stats },
  };
  await saveReport("daily", date, start, end, content, reason, []);
  return { key: date, entries: issue.main.length };
}

/**
 * A failing issue is retried with a growing pause and given up after this many tries
 * (composeDueReports keeps the counters in settings).
 */
const COMPOSE_MAX_ATTEMPTS = 6;
const COMPOSE_FAILURES_KEY = "reports.compose.failures";
const composeBackoffMs = (count: number) => 30 * 60_000 * 2 ** (count - 1); // 30m, 1h, 2h, 4h, 8h, …

/** A weekly's or monthly's size: the events it carries, chosen and ordered by rule. */
const PERIOD_EVENTS = { weekly: 20, monthly: 30 } as const;
/** A section is introduced once it carries this many events; one or two are read faster than introduced. */
const INTRO_EVENTS = 3;
/** The longest overview and introduction an issue prints; the brief asks for less, writers overshoot. */
const OVERVIEW_CHARS = { weekly: 240, monthly: 340 } as const;
const INTRO_CHARS = 90;
/** The brief's values for each kind: its name, its span and how long its overview should be. */
const BRIEF = {
  weekly: { kindName: "周报", span: "一周", sentences: "三句话", chars: "160" },
  monthly: { kindName: "月报", span: "个月", sentences: "三到四句话", chars: "240" },
} as const;

export const PeriodSchema = z.object({
  overview: z.string().max(1500).catch(""),
  sections: z.record(z.string(), z.string().max(600)).catch({}),
});

/**
 * The writer's brief for a week or month: its events as chosen, ordered and grouped by rule. It writes
 * the overview and the introductions of the sections large enough for one, and decides nothing about
 * what the issue carries.
 */
export function periodPrompt(kind: "weekly" | "monthly", startDate: string, endDateInclusive: string, groups: Array<{ label: string; items: Candidate[] }>) {
  const list = groups.map((g) => [`【${g.label}】`, ...g.items.map((e) => `- ${e.title}｜${e.summary.slice(0, 140)}`)].join("\n")).join("\n");
  const introduced = groups.filter((g) => g.items.length >= INTRO_EVENTS).map((g) => g.label);
  return {
    system: promptText("report-period", {
      ...BRIEF[kind],
      sections: introduced.length ? promptText("report-period-sections", { columns: introduced.map((l) => `「${l}」`).join("") }) : promptText("report-period-no-sections"),
      sectionsExample: introduced.length ? `{"${introduced[0]}": "..."}` : "{}",
    }),
    user: `本期：${startDate} 至 ${endDateInclusive}\n${list}`,
  };
}

const COMPANY_NAMES = Object.values(ENTITIES).map((e) => entityNames(e).map((n) => n.toLowerCase()));
/** Words a writer may use that name nothing in particular: the pack's plain terms and the site's name. */
const PLAIN = new Set([...PLAIN_TERMS, SITE.name.toLowerCase()]);

/**
 * Whether written text names only what the listed items name: every capitalised or numbered Latin token
 * (Acme, Nova-2.5, X1), every figure of three or more digits or with a decimal point or percent (845,
 * 129.3, 40%) and every company of the vocabulary appears in the items' own words; a company may be named
 * in either language (谷歌 for Google).
 */
export function grounded(text: string, corpus: string): boolean {
  const known = corpus.toLowerCase();
  const companies = COMPANY_NAMES.filter((names) => names.some((n) => known.includes(n)));
  const named = (word: string) => PLAIN.has(word) || known.includes(word) || companies.some((names) => names.includes(word));
  const words = (text.match(/[A-Za-z][A-Za-z0-9.+-]*/g) ?? []).map((w) => w.replace(/[.+-]+$/, "")).filter((w) => /[A-Z0-9]/.test(w));
  const figures = (text.match(/\d+(?:\.\d+)?%?/g) ?? []).filter((f) => f.length >= 3 || /[.%]/.test(f));
  const lower = text.toLowerCase();
  const mentioned = COMPANY_NAMES.filter((names) => names.some((n) => /\p{Script=Han}/u.test(n) && lower.includes(n)));
  return words.every((w) => named(w.toLowerCase())) && figures.every((f) => known.includes(f)) && mentioned.every((names) => companies.includes(names));
}

/** The leading whole sentences of a text that fit in `max` characters; null when not even the first does. */
export function fitted(text: string, max: number): string | null {
  let out = "";
  for (const sentence of text.trim().match(/[^。！？]+(?:[。！？]+[」”’）]*|$)/g) ?? []) {
    if ([...out + sentence].length > max) break;
    out += sentence;
  }
  return out.trim() || null;
}

/**
 * A weekly or monthly, compiled from the dailies dated in the period. Its events, their order and their
 * sections are decided by rule: the first event leads and the next three are the highlights. A model
 * only writes the overview and the introductions of sections with three or more events; text naming
 * anything the events do not name is not used, and overlong text keeps the leading sentences that fit.
 * Without a usable overview the issue is saved with none (see periodOverview).
 * An automatic run skips a complete period of quiet dailies without publishing an empty issue.
 */
async function composePeriod(kind: "weekly" | "monthly", key: string, startDate: string, endDateInclusive: string, reason: string | undefined) {
  const previous = await savedReport(kind, key);
  if (previous && reason === undefined) return { key, entries: previous.entries };
  // The dailies' windows run from the edition time the day before the first to that time on the last.
  const start = beijingAt(addDays(startDate, -1), EDITION_TIMES.daily);
  const end = beijingAt(endDateInclusive, EDITION_TIMES.daily);
  const { entries, issues, hasEntries } = await periodEntries(startDate, endDateInclusive);
  const top = entries.slice(0, PERIOD_EVENTS[kind]);
  if (!top.length) {
    if (reason === undefined && !hasEntries && issues > 0) {
      // Before the site's first daily there was nothing to publish; missing later dailies are still a failure.
      const [{ first }] = await sql<{ first: string | null }[]>`SELECT min(key) AS first FROM reports WHERE kind = 'daily'`;
      const firstDate = first && first > startDate ? first : startDate;
      const days = (Date.parse(endDateInclusive) - Date.parse(firstDate)) / 86400000 + 1;
      if (issues === days) return null;
    }
    throw new Error(`${kind} ${key}: no daily entries in the period`);
  }
  const selected = await candidates(start, end);
  const groups = SECTIONS
    .map((s) => ({ key: s.key, label: s.label, items: top.filter((e) => sectionKeyOf(e.category) === s.key) }))
    .filter((g) => g.items.length > 0);
  const corpus = [`${startDate} ${endDateInclusive}`, ...top.map((e) => `${e.title} ${e.summary}`)].join("\n");
  const model = await modelFor("report");
  let written: z.infer<typeof PeriodSchema> = { overview: "", sections: {} };
  let receiptId: number | null = null;
  try {
    const res = await chatJson({
      model, purpose: `report_${kind}`, subject: `report:${kind}:${key}`, promptVersion: REPORT_VERSION,
      ...periodPrompt(kind, startDate, endDateInclusive, groups), schema: PeriodSchema, temperature: 0.3, maxTokens: 2500,
    });
    written = res.data;
    receiptId = res.receiptId;
  } catch (error) {
    if (shutdownSignal.signal.aborted) throw error;
    console.error(JSON.stringify({ level: "warn", msg: "period writer failed; the issue goes out with its plain overview", report: `${kind}:${key}`, error: logError(error) }));
  }
  const usable = (text: string | undefined, max: number) => {
    const fit = fitted(text ?? "", max);
    return fit && grounded(fit, corpus) ? fit : null;
  };
  // Without a usable one the read layer says what the issue carries, naming only what is still public.
  const overview = usable(written.overview, OVERVIEW_CHARS[kind]);
  const intro = (g: { label: string; items: Candidate[] }) => g.items.length >= INTRO_EVENTS ? usable(written.sections[g.label], INTRO_CHARS) : null;
  const [lead] = top as [Candidate, ...Candidate[]];
  const content = {
    kind,
    title: kind === "weekly" ? `${SITE.name} 周报 · ${key}` : `${SITE.name} 月报 · ${key}`,
    ...(kind === "weekly" ? { isoLabel: key } : { monthLabel: key }),
    periodStart: startDate,
    periodEnd: endDateInclusive,
    headline: lead.title,
    leadItemId: lead.itemId,
    highlights: top.slice(1, 4).map((e) => e.itemId),
    overview,
    themes: groups.map((g) => ({ key: g.key, heading: g.label, summary: intro(g), storyRefs: g.items.map(({ category: _c, factKey: _f, ...e }) => e) })),
    storyOrder: top.map((e) => e.itemId),
    metrics: { totalStories: top.length, selectedCount: selected.length, reportsCovered: issues },
    generator: { version: REPORT_VERSION, model, written: overview !== null },
  };
  await saveReport(kind, key, start, end, content, reason, receiptId === null ? [] : [receiptId]);
  return { key, entries: top.length };
}

export async function composeWeekly(label: string, reason?: string) {
  const range = isoWeekRange(label);
  if (!range) throw new Error(`bad week label ${label}`);
  return composePeriod("weekly", label, range.start, range.end, reason);
}

export async function composeMonthly(label: string, reason?: string) {
  const range = monthRange(label);
  if (!range) throw new Error(`bad month label ${label}`);
  return composePeriod("monthly", label, range.start, range.end, reason);
}

/** The newest daily due by `now`: today's from its edition time (Beijing), yesterday's before. */
export function dueDaily(now = new Date()): string {
  const today = beijingDate(now);
  return beijingTime(now) >= EDITION_TIMES.daily ? today : addDays(today, -1);
}

/** The newest weekly due by `now`: the last complete ISO week from its edition time on Monday, the one before until then. */
export function dueWeekly(now = new Date()): string {
  const today = beijingDate(now);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const due = dow > 0 || beijingTime(now) >= EDITION_TIMES.weekly;
  return isoWeekLabel(addDays(today, -dow - (due ? 7 : 14)));
}

/** The newest monthly due by `now`: the last complete month from its edition time on the 1st, the one before until then. */
export function dueMonthly(now = new Date()): string {
  const [y, m, d] = beijingDate(now).split("-").map(Number) as [number, number, number];
  const due = d > 1 || beijingTime(now) >= EDITION_TIMES.monthly;
  const back = due ? 1 : 2;
  const month = (y * 12 + (m - 1) - back);
  return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
}

const nextWeek = (label: string) => isoWeekLabel(addDays(isoWeekRange(label)!.start, 7));
const nextMonth = (label: string) => {
  const [y, m] = label.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/**
 * The scheduled run (every half hour): every issue due by `now` that does not exist yet, oldest first.
 * The newest one appears at the first run after it falls due (above); a long stop or an older gap is
 * filled too. A kind with no issue yet only gets its latest due one. An issue that fails does not hold
 * up the others; at most `limit` issues are written per run, the next run continues.
 */
export async function composeDueReports(now = new Date(), limit = 8): Promise<{ generated: string[]; failed: string[] }> {
  const generated: string[] = [];
  const failed: string[] = [];
  // A failing issue is retried with a growing pause and given up after COMPOSE_MAX_ATTEMPTS tries:
  // the counters live in settings, the pause doubles per failure, and an issue that succeeded clears
  // its mark. Without this, an issue that keeps failing (a model outage, a malformed window) is
  // retried every half hour forever; re-running the compose once the cause is fixed revives it.
  const failures = await sql<{ value: Record<string, { count: number; lastAt: string }> }[]>`SELECT value FROM settings WHERE key = ${COMPOSE_FAILURES_KEY}`
    .then((rows) => rows[0]?.value ?? {} as Record<string, { count: number; lastAt: string }>);
  let failuresChanged = false;
  const kinds: Array<{ kind: ReportKind; due: string; next: (k: string) => string; end: (k: string) => string; compose: (k: string) => Promise<unknown> }> = [
    { kind: "daily", due: dueDaily(now), next: (k) => addDays(k, 1), end: (k) => k, compose: composeDaily },
    { kind: "weekly", due: dueWeekly(now), next: nextWeek, end: (k) => isoWeekRange(k)!.end, compose: composeWeekly },
    { kind: "monthly", due: dueMonthly(now), next: nextMonth, end: (k) => monthRange(k)!.end, compose: composeMonthly },
  ];
  // Weeklies and monthlies sum up dailies: a period that ended before the site's first daily has nothing to sum
  // up and is not due (a site started mid-month would otherwise fail that month's issue on every run).
  const [{ first: firstDaily }] = await sql<{ first: string | null }[]>`SELECT min(key) AS first FROM reports WHERE kind = 'daily'`;
  kinds: for (const k of kinds) {
    const have = new Set((await sql<{ key: string }[]>`SELECT key FROM reports WHERE kind = ${k.kind}`).map((r) => r.key));
    const first = [...have].sort()[0] ?? k.due;
    for (let key = first; key <= k.due; key = k.next(key)) {
      if (have.has(key)) continue;
      if (k.kind !== "daily" && (!firstDaily || k.end(key) < firstDaily)) continue;
      if (shutdownSignal.signal.aborted || generated.length >= limit) break kinds;
      const failKey = `${k.kind}:${key}`;
      const failure = failures[failKey];
      if (failure) {
        if (failure.count >= COMPOSE_MAX_ATTEMPTS) continue; // given up; stays visible in settings, and a fixed cause plus a cleared mark revives it
        if (now.getTime() - Date.parse(failure.lastAt) < composeBackoffMs(failure.count)) continue; // waiting out the pause
      }
      try {
        if (await k.compose(key) !== null) generated.push(`${k.kind}:${key}`);
        if (failure) delete failures[failKey];
        failuresChanged = failuresChanged || !!failure;
      } catch (error) {
        // An issue interrupted by the stop is not a failure: it is written after the restart.
        if (shutdownSignal.signal.aborted) break kinds;
        failed.push(`${k.kind}:${key}`);
        const count = (failure?.count ?? 0) + 1;
        failures[failKey] = { count, lastAt: new Date(now).toISOString() };
        failuresChanged = true;
        console.error(JSON.stringify({ level: "error", msg: count >= COMPOSE_MAX_ATTEMPTS ? "report given up" : "report failed", report: `${k.kind}:${key}`, attempts: count, error: logError(error) }));
      }
    }
  }
  if (failuresChanged || Object.keys(failures).length) {
    await sql`INSERT INTO settings (key, value, updated_by) VALUES (${COMPOSE_FAILURES_KEY}, ${sql.json(failures as never)}, 'worker')
              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  }
  if (failed.length) throw new Error(`reports: ${failed.join(", ")} failed${generated.length ? `; ${generated.join(", ")} written` : ""}`);
  return { generated, failed };
}
