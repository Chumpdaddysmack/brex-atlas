import type { Analysis, ContentPlan } from "./schema";

function parsed(value: unknown): any {
  if (value == null) return null;
  return typeof value === "string" ? JSON.parse(value) : value;
}
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

// Pure projection of existing saved values. Never calls a model or computes ROI.
export function buildGrowthInvestmentBrief(analysis: Analysis, plan: ContentPlan | null) {
  if (analysis.status !== "done") throw new Error("The full report is not complete. Finish it before opening the Brief.");
  if (plan && plan.analysisId !== analysis.id) throw new Error("The financial model belongs to another report.");
  const strategy = parsed(analysis.strategy);
  const sow = parsed(analysis.sow);
  const roi = plan?.status === "ready" ? parsed(plan.planJson)?.roiProjections : null;
  const a = roi?.assumptions, o = roi?.outcomes;
  return {
    id: analysis.id, company: analysis.clientName,
    goal: text(analysis.goals), budget: text(analysis.budgetBand),
    recommendation: text(sow?.phases?.[0]?.deliverables?.[0]),
    channels: list(strategy?.channelMix).map(c => ({name: text(c.channel), priority: text(c.priority)})).filter(c => c.name),
    phases: list(sow?.phases).map(p => ({name: text(p.name), period: text(p.weeks)})),
    competitors: list(parsed(analysis.competitors)).map(c => text(c.name)).filter(Boolean),
    programCost: number(a?.programCost12Mo), grossProfit: number(o?.totalGrossProfit),
    revenue: number(o?.totalRevenue), multiple: number(o?.roiMultiple),
    modelNote: !plan ? "No saved content plan. Financial figures are not provided."
      : plan.status !== "ready" ? "The latest content plan is not ready. Financial figures are withheld."
      : !roi ? "The latest plan has no saved financial model." : null,
    costRationale: text(a?.rationale?.programCost), clientValueRationale: text(a?.rationale?.dealSize),
  };
}
