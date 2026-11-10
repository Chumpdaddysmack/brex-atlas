import type { Analysis } from "./schema";

export type DiscoverySource = {
  label: string;
  tab: "overview" | "strategy" | "frameworks";
  elementId: string;
  excerpt: string | null;
};

export type DiscoveryQuestion = {
  id: string;
  focus: string;
  question: string;
  why: string;
  basis: "saved-input" | "report-inference" | "information-gap";
  source: DiscoverySource;
};

export type DiscoveryGuide = {
  company: string;
  questions: DiscoveryQuestion[];
};

type Obj = Record<string, any>;
function object(value: unknown): Obj {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
function clean(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]*>/g, "")
      .replace(/[*`#]/g, "").replace(/\s+/g, " ").trim()
    : "";
}
function usable(value: unknown): string {
  const text = clean(value);
  return /^(?:n\/a|none|null|undefined|unknown|not (?:provided|available|known|confirmed))\.?$/i.test(text) ? "" : text;
}
function excerpt(value: unknown, max = 260): string {
  const text = usable(value);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max / 2 ? space : max).trimEnd()}…`;
}

// Deterministic, read-only call preparation. No model calls, persistence or changes
// to the source report. Quoted report findings remain hypotheses to validate.
export function buildDiscoveryGuide(analysis: Pick<Analysis,
  "clientName" | "status" | "goals" | "budgetBand" | "strategy" | "swot" |
  "competitors" | "sow" | "extraction"
>): DiscoveryGuide {
  const company = excerpt(analysis.clientName, 100) || "this company";
  if (analysis.status !== "done") return { company, questions: [] };
  const strategy = object(analysis.strategy);
  const swot = object(analysis.swot);
  const sow = object(analysis.sow);
  const extraction = object(analysis.extraction);
  const questions: DiscoveryQuestion[] = [];
  const goal = excerpt(analysis.goals, 170);

  questions.push({
    id: "growth-outcome", focus: "Define the growth outcome",
    question: goal
      ? `For your stated goal, “${goal.replace(/[.!?]+$/, "")}”, what baseline and measurable outcome would tell us the investment has succeeded?`
      : `What measurable business outcome should ${company}'s marketing deliver over the next 12 months, and what is the starting baseline?`,
    why: "Agree on the business outcome and baseline before choosing channels or committing budget.",
    basis: goal ? "saved-input" : "information-gap",
    source: { label: "Report inputs · Growth goal", tab: "overview", elementId: "report-inputs", excerpt: goal || null },
  });

  const plans = [...array(strategy.ninetyDayPlan), ...array(sow.phases)].map(object);
  const references = plans.flatMap(p => array(object(p.rationale).citations).map(clean));
  const candidates: { title: string; evidence: string; score: number; source: DiscoverySource }[] = [];
  for (const [index, raw] of array(swot.weaknesses).entries()) {
    const item = object(raw), title = usable(item.title);
    if (!title) continue;
    const id = clean(item.id);
    const cited = id ? references.filter(ref => ref === id).length : 0;
    candidates.push({
      title, evidence: usable(item.evidence),
      score: 20 + cited * 10 - index / 100,
      source: {label: `Frameworks · SWOT weaknesses${id ? ` · ${id}` : ""}`, tab: "frameworks",
        elementId: "report-frameworks", excerpt: null},
    });
  }
  for (const [index, raw] of array(strategy.positioningGaps).entries()) {
    const title = usable(raw);
    if (title) candidates.push({title, evidence: "", score: 18 - index / 100,
      source: {label: "Strategy · Positioning gaps", tab: "strategy", elementId: "report-strategy", excerpt: null}});
  }
  candidates.sort((a,b) => b.score - a.score);
  const gap = candidates[0];
  questions.push({
    id: "growth-constraint", focus: "Validate the growth constraint",
    question: gap
      ? `The report flags “${excerpt(gap.title, 150)}”; which recent customer or sales examples support or contradict that assessment?`
      : `Where does ${company}'s customer journey lose the most qualified opportunities, and what recent example illustrates it?`,
    why: "Validate the report's diagnosis before treating an inferred weakness as a confirmed business problem.",
    basis: gap ? "report-inference" : "information-gap",
    source: gap ? {...gap.source, excerpt: excerpt([gap.title, gap.evidence].filter(Boolean).join(": "))}
      : {label: "Report inputs · Diagnosis not established", tab: "overview", elementId: "report-inputs", excerpt: null},
  });

  let competitorList: unknown[] = [];
  try {
    const parsed = typeof analysis.competitors === "string" ? JSON.parse(analysis.competitors) : analysis.competitors;
    competitorList = array(parsed);
  } catch { /* A malformed old report must not crash the guide. */ }
  const strategicText = [...array(strategy.positioningGaps), ...array(strategy.quickWins),
    ...array(swot.threats).map(v => object(v).evidence)].map(clean).join(" ").toLocaleLowerCase();
  const competitors = competitorList.map(object).filter(c => usable(c.name) &&
    clean(c.name).toLocaleLowerCase() !== clean(analysis.clientName).toLocaleLowerCase())
    .map((c, i) => ({name: clean(c.name), positioning: clean(c.positioning),
      relevance: strategicText.includes(clean(c.name).toLocaleLowerCase()) ? 1 : 0, index:i}))
    .sort((a,b) => b.relevance - a.relevance || a.index - b.index);
  const competitor = competitors[0];
  questions.push({
    id: "competitive-choice", focus: "Test the competitive advantage",
    question: competitor
      ? `Does ${excerpt(competitor.name, 100)} actually appear in your sales conversations, and what reasons do buyers give for choosing you or them?`
      : `Which alternatives do ${company}'s buyers actually compare, and what evidence explains why they choose you or go elsewhere?`,
    why: "Confirm the real competitive set and distinguish a buyer-proven advantage from a marketing claim.",
    basis: competitor ? "report-inference" : "information-gap",
    source: {label: competitor ? "Overview · Competitive analysis" : "Report inputs · Competitive set not established",
      tab: "overview", elementId: competitor ? "report-competitors" : "report-inputs",
      excerpt: competitor ? excerpt([clean(competitor.name), clean(competitor.positioning)].filter(Boolean).join(": "))
        : null},
  });

  const channels = array(strategy.channelMix).map(object).filter(c => usable(c.channel));
  const priority = (v: unknown) => ({high:3, medium:2, low:1}[clean(v).toLowerCase()] ?? 0);
  channels.sort((a,b) => priority(b.priority) - priority(a.priority));
  const channel = channels[0];
  questions.push({
    id: "channel-evidence", focus: "Check the investment evidence",
    question: channel
      ? `What historical spend and qualified-pipeline results, if any, would help us decide whether to prioritize ${excerpt(channel.channel, 100)}?`
      : `Which channels have produced qualified opportunities and revenue for ${company}, and what reliable spend and attribution data can we review?`,
    why: "Check the evidence behind a channel recommendation; if there is no history, agree on a measurable test rather than assuming ROI.",
    basis: channel ? "report-inference" : "information-gap",
    source: {label: channel ? "Strategy · Channel mix" : "Report inputs · Channel evidence not established",
      tab: channel ? "strategy" : "overview", elementId: channel ? "report-channel-mix" : "report-inputs",
      excerpt: channel ? excerpt([clean(channel.channel), clean(channel.priority), clean(channel.role)].filter(Boolean).join(" · "))
        : null},
  });

  const phase = array(strategy.ninetyDayPlan).map(object).find(p => usable(p.focus));
  const phaseFocus = usable(phase?.focus);
  const phasePrompt = phaseFocus.length > 140 && usable(phase?.phase)
    ? `the proposed ${excerpt(phase?.phase, 70)} phase`
    : `the proposed first priority, “${excerpt(phaseFocus, 140)}”`;
  const budget = excerpt(analysis.budgetBand, 100);
  const positioning = excerpt(extraction.positioningStatement, 170);
  questions.push({
    id: "execution-readiness", focus: "Confirm execution readiness",
    question: phase
      ? `For ${phasePrompt}, who could own delivery and what capacity and budget could you realistically commit?`
      : `Who would own ${company}'s first 90 days of marketing execution, and what team capacity, budget, and approval constraints should shape the plan?`,
    why: "Establish ownership and practical constraints before recommending the scope or level of support.",
    basis: phase ? "report-inference" : "information-gap",
    source: phase ? {label: "Strategy · 90-day roadmap", tab: "strategy", elementId: "report-strategy",
      excerpt: excerpt([clean(phase.phase), clean(phase.weeks), clean(phase.focus)].filter(Boolean).join(" · "))}
      : {label: "Report inputs · Budget", tab: "overview", elementId: "report-inputs", excerpt: budget || null},
  });
  // A company description can contextualize a gap, but must never turn missing
  // internal operating data into a claimed fact.
  if (!gap && positioning) questions[1].source = {
    label: "Overview · Positioning (constraint not established)", tab:"overview",
    elementId:"report-positioning", excerpt:positioning,
  };
  return {company, questions};
}

export function discoveryGuideText(guide: DiscoveryGuide): string {
  return [
    `Discovery Call Preparation — ${guide.company}`,
    "Internal call guide. Report inferences require client confirmation.",
    ...guide.questions.map((q, i) => [
      `${i + 1}. ${q.focus}`, q.question, `Why ask: ${q.why}`,
      `Report basis: ${q.source.label}`,
      q.source.excerpt ? `Excerpt: ${q.source.excerpt}` : "Information gap: no usable finding was saved for this topic.",
    ].join("\n")),
  ].join("\n\n");
}
