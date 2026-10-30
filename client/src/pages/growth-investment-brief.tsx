import { useRoute } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { AppShell } from "@/components/AppShell";
import { useDemoMode } from "@/components/DemoMode";
import { reportHref } from "@/lib/report-navigation";
import { buildGrowthInvestmentBrief } from "@shared/growth-investment-brief";
import type { Analysis, ContentPlan } from "@shared/schema";
import "./growth-investment-brief.css";

const money = (n: number | null) => n == null ? "Not provided" : new Intl.NumberFormat("en-US", {style:"currency", currency:"USD", maximumFractionDigits:0}).format(n);
export default function GrowthInvestmentBrief() {
  const [, params] = useRoute("/analysis/:id/brief");
  const id = params?.id ?? "";
  const { demo } = useDemoMode();
  const q = useQuery({
    queryKey: ["growth-investment-brief", id],
    enabled: !!id && !demo,
    staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
    refetchInterval: 60000, refetchIntervalInBackground: false, retry: false,
    queryFn: async () => {
      const analysis: Analysis = await (await apiRequest("GET", `/api/analyses/${id}`)).json();
      if (analysis.id !== id) throw new Error("Report identity mismatch.");
      let plan: ContentPlan | null = null;
      try { plan = await (await apiRequest("GET", `/api/analyses/${id}/content-plan`)).json(); }
      catch (error: any) { if (error.status !== 404) throw error; }
      return buildGrowthInvestmentBrief(analysis, plan);
    },
  });
  const d = q.data;
  const source = (label: string, section: string) => <a className="gib-source" data-testid={`brief-link-${section}`} href={reportHref(id, section)}>{label} ↗</a>;
  const max = Math.max(1, d?.grossProfit ?? 0, d?.programCost ?? 0);
  return <AppShell><main className="gib" data-testid="growth-investment-brief">
    <header className="gib-heading"><div><p className="gib-eyebrow">Growth Investment Brief</p><h1>{d?.company ?? "Saved report briefing"}</h1></div>
      <a className="gib-button gib-outline" href={reportHref(id)} data-testid="brief-back">Full report ↗</a></header>
    {demo ? <p role="alert">The full-data Brief is available only in Full Report mode.</p> : <>
    <div className={`gib-sync ${q.isError ? "gib-warning" : ""}`} role="status">
      <span>{q.isError ? `${d ? "Showing older figures; not confirmed current. " : ""}${q.error.message}` :
        q.isFetching ? "Reading the saved report…" : `Last checked ${new Date(q.dataUpdatedAt).toLocaleString()}`}</span>
      <button onClick={() => q.refetch()} disabled={q.isFetching} className="gib-source" data-testid="brief-refresh">{q.isError ? "Retry" : "Refresh report"} ↻</button>
    </div>
    {d && <><section className="gib-direction"><p className="gib-eyebrow">The report's recommended direction</p>
      <h2>{d.recommendation ?? "No recommendation supplied in the saved report."}</h2>{source("See recommendation in report", "recommendation")}</section>
    <section className="gib-metrics" aria-label="Report figures">
      <div><p className="gib-eyebrow">Growth target</p><strong data-testid="brief-goal">{d.goal ?? "Not provided"}</strong><p>Supplied goal, not a forecast.</p>{source("Report goal", "goal")}</div>
      <div><p className="gib-eyebrow">Monthly budget input</p><strong>{d.budget ?? "Not provided"}</strong><p>Intake envelope, not a final quote.</p>{source("Report budget", "budget")}</div>
      <div><p className="gib-eyebrow">Model's annual program cost</p><strong data-testid="brief-cost">{money(d.programCost)}</strong><p>Scoped program; additional costs excluded.</p>{source("Saved cost assumption", "financial")}</div>
    </section>
    <div className="gib-columns">
      <section className="gib-panel"><div className="gib-section-head"><h2>Where the report prioritizes effort</h2>{source("View channel mix", "channels")}</div>
        {["High","Medium","Low"].map(priority => <div className="gib-priority" key={priority}><b>{priority}</b><div>{d.channels.filter(c => c.priority?.toLowerCase() === priority.toLowerCase()).map((c,i) => <span key={i}>{c.name}</span>)}</div></div>)}
        {!d.channels.length && <p>No channel priorities supplied.</p>}
        {d.channels.some(c => !["high","medium","low"].includes(c.priority?.toLowerCase() ?? "")) && <p>Other priorities are available in the report's channel mix.</p>}
        <p className="gib-note">Priorities only. No new channel-level budget allocation.</p>
      </section>
      <section className="gib-panel"><div className="gib-section-head"><h2>What the saved model shows</h2>{source("View model", "financial")}</div>
        {d.modelNote && <p className="gib-warning">{d.modelNote}</p>}
        {[{label:"Modeled gross profit", n:d.grossProfit}, {label:"Scoped program cost", n:d.programCost}].map((b,i) => <div className="gib-bar" key={b.label}><div><span>{b.label}</span><b>{money(b.n)}</b></div><div className="gib-track" aria-hidden="true"><span style={{width:`${b.n == null ? 0 : Math.max(0,b.n/max*100)}%`, background:i ? "#8299b3" : "#007fb5"}} /></div></div>)}
        <div className="gib-multiple"><strong data-testid="brief-multiple">{d.multiple == null ? "Not provided" : `${d.multiple.toFixed(2)}×`}</strong><p>Gross-profit / program-cost multiple<br/>Not all-in net marketing ROI</p></div>
        <p className="gib-warning">Modeled, not validated outcomes. Confirm client economics, revenue timing and complete delivery cost before approving investment.</p>
        <details className="gib-notes"><summary>Saved model notes</summary><p>{d.costRationale ?? "Cost rationale not supplied."}</p><p>{d.clientValueRationale ?? "Client-value rationale not supplied."}</p></details>
      </section>
    </div>
    <section><div className="gib-section-head"><h2>The report's delivery sequence</h2>{source("View scope", "roadmap")}</div>
      <div className="gib-roadmap">{d.phases.map((p,i) => <div key={i}><h3>{p.name}</h3><p>{p.period}</p></div>)}</div>{!d.phases.length && <p>No saved delivery sequence.</p>}
    </section>
    <footer className="gib-decision"><div><p className="gib-eyebrow">Next decision</p><p>Confirm scope, final fees and model assumptions before approving investment.</p></div>{source("View approval conditions", "approval")}</footer>
    <div className="gib-footer"><p>Read-only view of this report · Refreshes every 60 seconds while visible · No separate calculations</p>{source("View comparison set", "competitors")}</div>
    </>}
    </>}
  </main></AppShell>;
}
