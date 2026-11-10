import { Component, ReactNode, useEffect, useMemo, useState } from "react";
import { useRoute, Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AppShell } from "@/components/AppShell";
import { DiscoveryQuestions } from "@/components/DiscoveryQuestions";
import type { DiscoverySource } from "@shared/discovery-questions";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Copy,
  Loader2,
  ScanSearch,
  Target,
  Lightbulb,
  FileText,
  AlertTriangle,
  Sparkles,
  Sliders,
  RotateCw,
} from "lucide-react";
import {
  BREX_LINE_ITEMS,
  BREX_TIERS,
  BREX_BLENDED_HOURLY,
  formatBrexPrice,
  computeSavings,
  positioningColor,
} from "@shared/brex-pricing";
import type {
  Analysis,
  Extraction,
  Competitor,
  Strategy,
  SOW,
  SwotAnalysis,
  PestelAnalysis,
  PortersFiveForces,
  StrategicRationale,
  PestelFinding,
  PortersForce,
  CustomerInsights,
} from "@shared/schema";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode, DemoModeSwitch } from "@/components/DemoMode";
import { DemoReport } from "@/components/DemoReport";
import { ReportVisual, ReportDetails } from "@/components/ReportVisuals";
import { buildReportVisuals } from "@shared/report-visuals";
import { CompanyIntroduction } from "@/components/CompanyIntroduction";
import { EngagementTerms } from "@/components/EngagementTerms";
import { ENGAGEMENT, ENGAGEMENT_TERMS, currentOfferSow } from "@shared/engagement-terms";
import { PACKAGE_SCOPE_NOTE, packageMonthlyLabel, packageRange, packageSavingsRange } from "@shared/service-packages";
import { TierAssessmentPanel } from "@/components/TierAssessment";
import { ReportSharing } from "@/components/ReportSharing";
import { ExecutiveSummary } from "@/components/ExecutiveSummary";
import { useReportSection, revealReportSection } from "@/lib/report-navigation";

const STEPS = [
  { key: "extracting", label: "Website teardown", icon: ScanSearch, min: 0 },
  { key: "competitors", label: "Competitor set", icon: Target, min: 35 },
  { key: "strategy", label: "Strategy & on-ramp quarter", icon: Lightbulb, min: 60 },
  { key: "sow", label: "Scope of work", icon: FileText, min: 85 },
  { key: "frameworks", label: "Strategic frameworks", icon: Sparkles, min: 90 },
];

function statusIndex(status: string) {
  const order = ["queued", "extracting", "competitors", "strategy", "sow", "frameworks", "done", "error"];
  return order.indexOf(status);
}

// Safe JSON.parse — returns null on any failure instead of throwing.
// Also recursively normalizes any string-that-should-be-array fields: if a
// known list key comes back as a string (e.g. LLM leaked XML into offerings),
// we split-and-clean instead of letting .map() blow up the render.
const ARRAY_KEYS = new Set([
  "offerings", "valueProps", "evidenceElements", "strengths", "weaknesses",
  "opportunities", "threats", "quickWins", "positioningGaps",
  "messagingRecommendations", "aeoRecommendations", "contentPillars",
  "sampleTitles", "channelMix", "ninetyDayPlan", "outcomes",
  "citations", "priceTiers", "hookIdeas", "items", "findings", "forces",
  "pillars", "deliverables", "weeks", "posts", "tags", "sources",
]);

function stripToolLeakage(s: string): string {
  if (!s || typeof s !== "string") return s;
  const cutMatch = s.match(/(&lt;|<)\s*\/?(parameter|positioning|valueProps|offerings|evidenceElements|strengths|weaknesses|opportunities|threats|item|quickWins|invoke|function|tool_use|antml:)/i);
  const cut = cutMatch ? s.slice(0, cutMatch.index).trim() : s;
  return cut.replace(/[\s,;<>"]+$/, "").trim();
}

// Reclaim orphan `item1, item2, ...` keys that the LLM occasionally leaks at
// the top level of the extraction object (empty arrays + itemN keys with the
// real content). Rebind them into the first empty target array so the UI
// actually renders instead of collapsing silently. Mirrors the server-side
// reclaimOrphanItemKeys in server/llm.ts so already-stored malformed rows
// still render correctly without a DB migration.
function reclaimOrphanItemKeys(obj: any): any {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const orphanKeys = Object.keys(obj).filter((k) => /^item\d+$/i.test(k));
  if (orphanKeys.length === 0) return obj;
  orphanKeys.sort((a, b) => parseInt(a.replace(/^item/i, ""), 10) - parseInt(b.replace(/^item/i, ""), 10));
  const orphanValues = orphanKeys
    .map((k) => obj[k])
    .filter((v) => typeof v === "string" && v.trim().length > 0);

  const cleaned: any = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!orphanKeys.includes(k)) cleaned[k] = v;
  }
  if (orphanValues.length === 0) return cleaned;

  const targets = ["evidenceElements", "valueProps", "offerings"] as const;
  for (const t of targets) {
    const v = (obj as any)[t];
    if (Array.isArray(v) && v.length === 0) {
      cleaned[t] = orphanValues;
      console.warn(`[analysis] reclaimed ${orphanValues.length} orphan itemN keys into '${t}'`);
      return cleaned;
    }
    if (v === undefined) {
      cleaned[t] = orphanValues;
      console.warn(`[analysis] reclaimed ${orphanValues.length} orphan itemN keys into missing '${t}'`);
      return cleaned;
    }
  }
  return cleaned;
}

function normalizeArrays(node: any): any {
  if (typeof node === "string") return stripToolLeakage(node);
  if (Array.isArray(node)) return node.map(normalizeArrays);
  if (node && typeof node === "object") {
    const withReclaimed = reclaimOrphanItemKeys(node);
    const out: any = {};
    for (const [k, v] of Object.entries(withReclaimed)) {
      if (ARRAY_KEYS.has(k) && !Array.isArray(v)) {
        console.warn(`[analysis] coercing non-array field '${k}' to []`, v);
        out[k] = [];
      } else {
        out[k] = normalizeArrays(v);
      }
    }
    return out;
  }
  return node;
}

function safeParse<T = any>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return normalizeArrays(JSON.parse(raw)) as T;
  } catch (err) {
    console.error("[analysis] JSON.parse failed", err, raw?.slice(0, 200));
    return null;
  }
}

// React error boundary — catches render-time errors and shows a readable
// message instead of blanking the whole app to white.
class SectionErrorBoundary extends Component<
  { label: string; children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(err: Error) { console.error("[analysis] render error", err); }
  render() {
    if (this.state.error) {
      return (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <div className="font-semibold text-destructive mb-1">
            Couldn't render the {this.props.label} section
          </div>
          <div className="text-muted-foreground text-xs font-mono">
            {this.state.error.message}
          </div>
          <div className="text-muted-foreground text-xs mt-2">
            The analysis data returned by the LLM was malformed for this section.
            Try Edit assumptions → Save & regenerate to re-run.
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function AnalysisPage() {
  const [, params] = useRoute("/analysis/:id");
  const id = params?.id;
  const { demo } = useDemoMode();
  const { toast } = useToast();
  const section = useReportSection();
  const targetTab = section === "channels" ? "strategy" : ["recommendation","roadmap","approval"].includes(section) ? "sow" : "overview";
  const [reportTab, setReportTab] = useState(targetTab);
  const [discoverySource, setDiscoverySource] = useState<DiscoverySource | null>(null);

  const q = useQuery<Analysis>({
    queryKey: ["/api/analyses", id],
    queryFn: async () => {
      const r = await apiRequest("GET", `/api/analyses/${id}`);
      return r.json();
    },
    enabled: !!id && !demo,
    refetchOnMount: "always",
    refetchInterval: (query) => {
      const data = query.state.data as Analysis | undefined;
      if (!data) return 2000;
      return data.status === "done" || data.status === "error" ? false : 2500;
    },
  });

  const analysis = q.data;
  useEffect(() => {
    if (!discoverySource || reportTab !== discoverySource.tab) return;
    const frame = requestAnimationFrame(() => {
      revealReportSection(discoverySource.elementId);
      setDiscoverySource(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [discoverySource, reportTab]);
  useEffect(() => { setReportTab(targetTab); }, [section, id, targetTab]);
  useEffect(() => {
    if (!analysis || !section || reportTab !== targetTab) return;
    const targets: Record<string,string> = {goal:"report-inputs",budget:"report-inputs",channels:"report-channel-mix",recommendation:"report-phases",roadmap:"report-phases",approval:"report-terms",competitors:"report-competitors"};
    const frame = requestAnimationFrame(() => { if (targets[section]) revealReportSection(targets[section]); });
    return () => cancelAnimationFrame(frame);
  }, [analysis, section, reportTab, targetTab]);

  if (!id) return null;
  if (demo) return <DemoReport analysisId={id} />;

  if (q.isLoading && !analysis) {
    return (
      <AppShell>
        <div className="mx-auto max-w-4xl px-6 py-16 text-center text-muted-foreground">
          Loading analysis…
        </div>
      </AppShell>
    );
  }

  if (!analysis) {
    return (
      <AppShell>
        <div className="mx-auto max-w-4xl px-6 py-16">
          <Card className="p-8 text-center">
            <AlertTriangle className="h-8 w-8 mx-auto text-destructive mb-3" />
            <h2 className="text-lg font-semibold">Analysis not found</h2>
            <p className="text-muted-foreground text-sm mt-1">
              This analysis doesn't exist or was cleared.
            </p>
            <Link href="/">
              <a>
                <Button className="mt-4">
                  <ArrowLeft className="h-4 w-4 mr-2" /> Start a new analysis
                </Button>
              </a>
            </Link>
          </Card>
        </div>
      </AppShell>
    );
  }

  const isDone = analysis.status === "done";
  const isErr = analysis.status === "error";
  const visuals = buildReportVisuals({
    clientName: analysis.clientName, extraction: analysis.extraction,
    strategy: analysis.strategy, competitors: analysis.competitors,
    swot: analysis.swot, customerInsights: analysis.customerInsights,
  });

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl px-6 py-10 space-y-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
              <Link href="/">
                <a data-testid="link-back" className="hover:text-foreground inline-flex items-center gap-1">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </a>
              </Link>
              <span>·</span>
              <span className="font-mono">{analysis.id.slice(0, 8)}</span>
            </div>
            <h1 className="font-serif text-3xl tracking-tight" data-testid="text-client-name">
              {analysis.clientName}
            </h1>
            <a
              href={analysis.clientUrl}
              target="_blank"
              rel="noreferrer"
              className="text-sm text-muted-foreground hover:text-accent inline-flex items-center gap-1"
              data-testid="link-client-url"
            >
              {analysis.clientUrl.replace(/^https?:\/\//, "")}
              <ArrowUpRight className="h-3 w-3" />
            </a>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <DemoModeSwitch />
            {analysis.industry && <Badge variant="secondary">{analysis.industry}</Badge>}
            {analysis.revenueBand && <Badge variant="secondary">{analysis.revenueBand}</Badge>}
            {analysis.budgetBand && <Badge variant="secondary">{analysis.budgetBand}</Badge>}
            {isDone && <AssumptionsDialog analysis={analysis} />}
            {isDone && <ReportSharing analysisId={analysis.id}/>}
            {isDone && <Link href={`/analysis/${analysis.id}/brief`}><Button data-testid="button-growth-brief"><FileText className="h-4 w-4 mr-2" />Generate Growth Investment Brief</Button></Link>}
          </div>
        </div>

        {/* Progress card */}
        {!isDone && (
          <ProgressCard analysis={analysis} error={isErr} />
        )}

        {/* Error state */}
        {isErr && (
          <Card className="p-6 border-destructive/40 bg-destructive/5">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-destructive mt-0.5 flex-shrink-0" />
              <div>
                <div className="font-semibold">Analysis failed</div>
                <p className="text-sm text-muted-foreground mt-1">
                  {analysis.errorMessage ?? "Unknown error"}
                </p>
                <Link href="/">
                  <a><Button variant="outline" className="mt-3">Try again</Button></a>
                </Link>
              </div>
            </div>
          </Card>
        )}

        {/* Results — tabbed */}
        {isDone && <Card id="report-inputs" className="p-5 space-y-2 scroll-mt-24" data-testid="report-inputs">
          <h2 className="font-semibold">Report inputs</h2>
          <p className="text-sm"><strong>Growth goal:</strong> {analysis.goals || "Not provided"}</p>
          <p className="text-sm"><strong>Monthly budget:</strong> {analysis.budgetBand || "Not provided"}</p>
          <p className="text-xs text-muted-foreground">Supplied intake values, not a forecast or final quote.</p>
        </Card>}
        {(analysis.extraction || analysis.competitors || analysis.strategy || analysis.sow) && (
          <Tabs value={reportTab} onValueChange={setReportTab} className="w-full">
            <TabsList className="flex flex-wrap justify-start h-auto gap-1 w-full sm:grid sm:grid-cols-5 max-w-3xl">
              <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
              <TabsTrigger value="strategy" data-testid="tab-strategy">Strategy</TabsTrigger>
              <TabsTrigger value="sow" data-testid="tab-sow">SOW</TabsTrigger>
              <TabsTrigger value="frameworks" data-testid="tab-frameworks">Frameworks</TabsTrigger>
              <TabsTrigger value="buyer" data-testid="tab-buyer">Buyer</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-8 pt-6">
              <CompanyIntroduction profile={safeParse<Extraction>(analysis.extraction)?.companyProfile}
                analysisId={analysis.id} canResearch={isDone} />
              <ExecutiveSummary input={{clientName:analysis.clientName,extraction:analysis.extraction,
                strategy:analysis.strategy,swot:analysis.swot,porters:analysis.porters,customerInsights:analysis.customerInsights}}/>
              <ReportVisual kind="positioning" data={visuals} />
              <ReportDetails id="positioning" label="Read the full website and positioning analysis">
              <SectionErrorBoundary label="Website extraction">
                {analysis.extraction && (
                  <ExtractionSection extraction={safeParse(analysis.extraction)!} />
                )}
              </SectionErrorBoundary>
              </ReportDetails>
              <ReportVisual kind="competitors" data={visuals} />
              <ReportDetails id="competitors" label="Read the full competitive analysis and campaign angles">
              <SectionErrorBoundary label="Competitors">
                {analysis.competitors && (
                  <CompetitorsSection competitors={safeParse(analysis.competitors)!} />
                )}
              </SectionErrorBoundary>
              </ReportDetails>
            </TabsContent>

            <TabsContent value="strategy" className="space-y-8 pt-6">
              <ReportVisual kind="roadmap" data={visuals} />
              <ReportDetails id="strategy" label="Read the complete strategy, roadmap, outcomes, and rationale">
              <SectionErrorBoundary label="Strategy">
                {analysis.strategy ? (
                  <StrategySection strategy={safeParse(analysis.strategy)!} />
                ) : (
                  <Card className="p-6 text-sm text-muted-foreground">Strategy still generating…</Card>
                )}
              </SectionErrorBoundary>
              </ReportDetails>
            </TabsContent>

            <TabsContent value="sow" className="space-y-8 pt-6">
              <TierAssessmentPanel analysisId={analysis.id}/>
              <SectionErrorBoundary label="Scope of Work">
                {analysis.sow ? (
                  <SOWSection sow={safeParse(analysis.sow)!} clientName={analysis.clientName} />
                ) : (
                  <Card className="p-6 text-sm text-muted-foreground">SOW still generating…</Card>
                )}
              </SectionErrorBoundary>
            </TabsContent>

            <TabsContent value="frameworks" className="space-y-8 pt-6">
              <ReportVisual kind="swot" data={visuals} />
              <ReportDetails id="frameworks" label="Read full SWOT evidence, PESTEL, and Five Forces">
              <SectionErrorBoundary label="Strategic Frameworks">
                <FrameworksSection
                  swot={safeParse<SwotAnalysis>(analysis.swot)}
                  pestel={safeParse<PestelAnalysis>(analysis.pestel)}
                  porters={safeParse<PortersFiveForces>(analysis.porters)}
                  status={analysis.status}
                  analysisId={analysis.id}
                  wantsPestel={!!(analysis as any).includePestel}
                  wantsPorters={!!(analysis as any).includePorters}
                  errorMessage={(analysis as any).errorMessage}
                />
              </SectionErrorBoundary>
              </ReportDetails>
            </TabsContent>

            <TabsContent value="buyer" className="space-y-8 pt-6">
              <ReportVisual kind="journey" data={visuals} />
              <ReportDetails id="buyer" label="Read the complete buyer intelligence and supporting analysis">
              <SectionErrorBoundary label="Customer Insights">
                <CustomerInsightsSection
                  ci={safeParse<CustomerInsights>(analysis.customerInsights)}
                  status={analysis.status}
                  analysisId={analysis.id}
                  wantsCI={!!(analysis as any).includeCustomerInsights}
                  errorMessage={(analysis as any).errorMessage}
                />
              </SectionErrorBoundary>
              </ReportDetails>
            </TabsContent>
          </Tabs>
        )}

        {isDone && <DiscoveryQuestions analysis={analysis} onOpenSource={source => {
          setReportTab(source.tab);
          setDiscoverySource(source);
        }}/>}

        {isDone && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border">
            <div className="text-sm text-muted-foreground">
              Analysis complete. Build the 12-week content plan, or copy the brief as Markdown.
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/analysis/${analysis.id}/content`}>
                <Button data-testid="button-open-content-studio">
                  <ArrowUpRight className="h-4 w-4 mr-2" /> Open Content Studio
                </Button>
              </Link>
              <Button
                variant="outline"
                data-testid="button-copy-markdown"
                onClick={() => {
                  const md = renderMarkdown(analysis);
                  navigator.clipboard.writeText(md).then(() =>
                    toast({ title: "Copied", description: "Full brief copied as Markdown." }),
                  );
                }}
              >
                <Copy className="h-4 w-4 mr-2" /> Copy full brief as Markdown
              </Button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}

// -------- Progress --------

function ProgressCard({ analysis, error }: { analysis: Analysis; error: boolean }) {
  const idx = statusIndex(analysis.status);
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-3">
        <div className="text-sm font-semibold">
          {error ? "Failed" : analysis.status === "done" ? "Complete" : "Running analysis"}
        </div>
        <div className="text-xs text-muted-foreground font-mono">
          {analysis.progress}%
        </div>
      </div>
      <Progress value={analysis.progress} className="h-1.5 mb-5" />
      <ol className="space-y-2.5">
        {STEPS.map((s) => {
          const done = analysis.progress > s.min + 15 || analysis.status === "done";
          const active =
            !done && analysis.status === s.key && !error;
          const Icon = s.icon;
          return (
            <li key={s.key} className="flex items-center gap-3 text-sm">
              {done ? (
                <CheckCircle2 className="h-4 w-4 text-accent flex-shrink-0" />
              ) : active ? (
                <Loader2 className="h-4 w-4 animate-spin text-accent flex-shrink-0" />
              ) : (
                <Circle className="h-4 w-4 text-muted-foreground/40 flex-shrink-0" />
              )}
              <Icon className={`h-4 w-4 ${done || active ? "text-foreground" : "text-muted-foreground/60"}`} />
              <span className={done || active ? "text-foreground" : "text-muted-foreground"}>
                {s.label}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

// -------- Extraction --------

function SectionHeader({
  index,
  eyebrow,
  title,
  description,
}: {
  index: string;
  eyebrow: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="mb-5">
      <div className="text-xs font-mono text-accent mb-1">
        {index} · {eyebrow}
      </div>
      <h2 className="font-serif text-2xl tracking-tight">{title}</h2>
      {description && (
        <p className="text-sm text-muted-foreground mt-1 max-w-2xl">{description}</p>
      )}
    </div>
  );
}

export function ExtractionSection({ extraction }: { extraction: Extraction }) {
  return (
    <section>
      <SectionHeader
        index="01"
        eyebrow="Website teardown"
        title="What the site says today"
        description="Positioning, value props, and AI-answer-engine readiness inferred from the client's public pages."
      />

      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="p-5 lg:col-span-2">
          <div className="text-xs font-mono text-muted-foreground mb-1">CURRENT POSITIONING</div>
          <p className="text-sm leading-relaxed" data-testid="text-positioning">
            {extraction.positioningStatement}
          </p>
          <Separator className="my-4" />
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <div className="text-xs font-mono text-muted-foreground mb-2">VALUE PROPS</div>
              {extraction.valueProps && extraction.valueProps.length > 0 ? (
                <ul className="space-y-1 text-sm">
                  {extraction.valueProps.map((v, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-accent">›</span>
                      <span>{v}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  No value propositions found on-site. This is a positioning gap — the site does not clearly articulate customer benefits and is a candidate for messaging work.
                </p>
              )}
            </div>
            <div>
              <div className="text-xs font-mono text-muted-foreground mb-2">OFFERINGS</div>
              {extraction.offerings && extraction.offerings.length > 0 ? (
                <ul className="space-y-1 text-sm">
                  {extraction.offerings.map((v, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-accent">›</span>
                      <span>{v}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  No offerings visible on-site. The site does not present distinct products or services — a candidate for an offer-architecture engagement.
                </p>
              )}
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-1">AEO READINESS</div>
          <div className="flex items-baseline gap-2">
            <span className="font-serif text-4xl text-accent" data-testid="text-aeo-score">
              {extraction.aeoReadinessScore}
            </span>
            <span className="text-sm text-muted-foreground">/ 100</span>
          </div>
          <p className="text-sm text-muted-foreground mt-2">
            {extraction.aeoReadinessNotes}
          </p>
          <Separator className="my-4" />
          <div className="text-xs font-mono text-muted-foreground mb-1">CTA AUDIT</div>
          <p className="text-sm">{extraction.ctaAudit}</p>
        </Card>
      </div>

      <div className="grid sm:grid-cols-2 gap-4 mt-4">
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">TARGET AUDIENCE (INFERRED)</div>
          <p className="text-sm">{extraction.targetAudience}</p>
        </Card>
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">EVIDENCE ELEMENTS</div>
          {extraction.evidenceElements && extraction.evidenceElements.length > 0 ? (
            <ul className="space-y-1 text-sm">
              {extraction.evidenceElements.map((v, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-accent">›</span>
                  <span>{v}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground italic">
              No evidence elements visible on-site (no case studies, testimonials, client logos, or trust marks). This is one of the highest-leverage credibility gaps to close.
            </p>
          )}
        </Card>
      </div>
    </section>
  );
}

// -------- Competitors --------

export function CompetitorsSection({ competitors }: { competitors: Competitor[] }) {
  return (
    <section>
      <SectionHeader
        index="02"
        eyebrow="Competitive set"
        title="Who you're actually competing with"
        description="Four category-relevant competitors with positioning, strengths, weaknesses, and paid-ad hook angles you can use to steal share."
      />
      <div className="grid md:grid-cols-2 gap-4">
        {competitors?.map((c, i) => (
          <Card key={i} className="p-5" data-testid={`card-competitor-${i}`}>
            <div className="flex items-start justify-between mb-1">
              <div>
                <div className="font-semibold text-base">{c.name}</div>
                {c.url && (
                  <a
                    href={c.url.startsWith("http") ? c.url : `https://${c.url}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-muted-foreground hover:text-accent inline-flex items-center gap-1"
                  >
                    {c.url.replace(/^https?:\/\//, "")}
                    <ArrowUpRight className="h-3 w-3" />
                  </a>
                )}
              </div>
              <Badge variant="outline">#{i + 1}</Badge>
            </div>
            <p className="text-sm text-muted-foreground mt-2">{c.positioning}</p>
            <Separator className="my-4" />
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs font-mono text-muted-foreground mb-2">STRENGTHS</div>
                <ul className="space-y-1">
                  {c.strengths?.map((v, j) => (
                    <li key={j} className="text-xs flex gap-2">
                      <span className="text-accent">+</span>
                      <span>{v}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-xs font-mono text-muted-foreground mb-2">WEAKNESSES</div>
                <ul className="space-y-1">
                  {c.weaknesses?.map((v, j) => (
                    <li key={j} className="text-xs flex gap-2">
                      <span className="text-destructive">−</span>
                      <span>{v}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="mt-4">
              <div className="text-xs font-mono text-muted-foreground mb-2">
                HOOK ANGLES TO STEAL SHARE
              </div>
              <ul className="space-y-1.5">
                {c.hookIdeas?.map((v, j) => (
                  <li
                    key={j}
                    className="text-sm rounded-md border border-card-border bg-muted/40 px-3 py-2"
                  >
                    "{v}"
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}

// -------- Strategy --------

export function StrategySection({ strategy }: { strategy: Strategy }) {
  return (
    <section>
      <SectionHeader
        index="03"
        eyebrow="Strategy"
        title="The recommended play"
        description="ICP, positioning gaps, messaging shifts, content pillars, channel mix, and the 90-day on-ramp to a 12-month engagement."
      />

      <div className="grid lg:grid-cols-3 gap-4">
        {/* ICP */}
        <Card className="p-5 lg:col-span-2">
          <div className="text-xs font-mono text-muted-foreground mb-1">IDEAL CUSTOMER PROFILE</div>
          <p className="text-sm mb-4">{strategy.icp?.summary}</p>
          <div className="grid sm:grid-cols-3 gap-4">
            {[
              { label: "FIRMOGRAPHICS", items: strategy.icp?.firmographics },
              { label: "PAIN POINTS", items: strategy.icp?.painPoints },
              { label: "BUYING TRIGGERS", items: strategy.icp?.buyingTriggers },
            ].map((col) => (
              <div key={col.label}>
                <div className="text-xs font-mono text-muted-foreground mb-2">{col.label}</div>
                <ul className="space-y-1 text-xs">
                  {col.items?.map((v, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-accent">›</span>
                      <span>{v}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>

        {/* Quick wins */}
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">QUICK WINS (30 DAYS)</div>
          <ol className="space-y-2 text-sm">
            {strategy.quickWins?.map((v, i) => (
              <li key={i} className="flex gap-3">
                <span className="font-mono text-accent text-xs mt-0.5">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span>{v}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {/* Positioning gaps + messaging + AEO */}
      <div className="grid md:grid-cols-3 gap-4 mt-4">
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">POSITIONING GAPS</div>
          <ul className="space-y-2 text-sm">
            {strategy.positioningGaps?.map((v, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-destructive">△</span>
                <span>{v}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">MESSAGING SHIFTS</div>
          <ul className="space-y-2 text-sm">
            {strategy.messagingRecommendations?.map((v, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-accent">›</span>
                <span>{v}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">AEO / AI-SEARCH MOVES</div>
          <ul className="space-y-2 text-sm">
            {strategy.aeoRecommendations?.map((v, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-accent">›</span>
                <span>{v}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {/* Content pillars */}
      <div className="mt-4">
        <div className="text-xs font-mono text-muted-foreground mb-2">CONTENT PILLARS</div>
        <div className="grid md:grid-cols-3 gap-4">
          {strategy.contentPillars?.map((p, i) => (
            <Card key={i} className="p-5">
              <div className="text-xs font-mono text-accent mb-1">
                Pillar 0{i + 1}
              </div>
              <div className="font-semibold text-base mb-1">{p.name}</div>
              <p className="text-sm text-muted-foreground mb-3">{p.description}</p>
              <div className="text-xs font-mono text-muted-foreground mb-2">SAMPLE TITLES</div>
              <ul className="space-y-1 text-sm">
                {p.sampleTitles?.map((t, j) => (
                  <li key={j} className="text-sm">
                    · {t}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </div>

      {/* Channel mix */}
      <div id="report-channel-mix" className="mt-4 scroll-mt-24">
        <div className="text-xs font-mono text-muted-foreground mb-2">CHANNEL MIX</div>
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Channel</th>
                <th className="text-left px-4 py-2 font-medium">Role</th>
                <th className="text-left px-4 py-2 font-medium">Priority</th>
              </tr>
            </thead>
            <tbody>
              {strategy.channelMix?.map((c, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="px-4 py-3 font-medium">{c.channel}</td>
                  <td className="px-4 py-3 text-muted-foreground">{c.role}</td>
                  <td className="px-4 py-3">
                    <Badge
                      variant={
                        c.priority === "High"
                          ? "default"
                          : c.priority === "Medium"
                          ? "secondary"
                          : "outline"
                      }
                    >
                      {c.priority}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      {/* 90-day plan */}
      <div className="mt-4">
        <div className="text-xs font-mono text-muted-foreground mb-2">{ENGAGEMENT.onRampTitle}</div>
        <p className="text-sm text-muted-foreground mb-4">{ENGAGEMENT.onRamp}</p>
        <div className="grid md:grid-cols-3 gap-4">
          {strategy.ninetyDayPlan?.map((phase, i) => (
            <Card key={i} className="p-5">
              <div className="flex items-baseline justify-between mb-1">
                <div className="font-semibold text-base">{phase.phase}</div>
                <div className="text-xs font-mono text-muted-foreground">{phase.weeks}</div>
              </div>
              <p className="text-sm text-muted-foreground mb-3">{phase.focus}</p>
              <div className="text-xs font-mono text-muted-foreground mb-2">OUTCOMES</div>
              <ul className="space-y-1 text-sm">
                {phase.outcomes?.map((o, j) => (
                  <li key={j} className="flex gap-2">
                    <span className="text-accent">›</span>
                    <span>{o}</span>
                  </li>
                ))}
              </ul>
              {(phase as any).rationale && (
                <RationaleBlock rationale={(phase as any).rationale} />
              )}
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}

function RationaleBlock({ rationale }: { rationale: StrategicRationale }) {
  return (
    <div className="mt-4 pt-3 border-t border-border/60">
      <div className="text-[10px] font-mono text-accent mb-1 tracking-wider">STRATEGIC RATIONALE</div>
      <p className="text-xs leading-relaxed text-muted-foreground italic">{rationale.why}</p>
      {rationale.citations && rationale.citations.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {rationale.citations.map((c, i) => (
            <span
              key={i}
              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-accent/10 text-accent"
              data-testid={`rationale-cite-${c}`}
            >
              {c}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// -------- SOW --------

function SOWSection({ sow, clientName }: { sow: SOW; clientName: string }) {
  sow = currentOfferSow(sow);
  return (
    <section>
      <SectionHeader
        index="04"
        eyebrow="Scope of work"
        title="Brex service packages"
        description={`A 12-month fractional CMO engagement for ${clientName}, with an initial six-month commitment.`}
      />

      <EngagementTerms />
      <Card className="p-6 mb-4">
        <div className="text-xs font-mono text-muted-foreground mb-2">EXECUTIVE SUMMARY</div>
        <p className="text-sm leading-relaxed">{sow.engagementSummary}</p>
      </Card>

      {/* Price tiers */}
      <p className="text-sm text-muted-foreground mb-5" data-testid="package-scope-note">{PACKAGE_SCOPE_NOTE} Confirm package fit and final scope before sending a proposal.</p>
      <div className="grid md:grid-cols-3 gap-4 mb-6">
        {sow.priceTiers?.map((tier, i) => {
          const featured = BREX_TIERS[i]?.key === sow.recommendedTier;
          return (
            <Card
              key={i}
              className={`p-6 relative ${
                featured
                  ? "border-accent/60 bg-gradient-to-b from-accent/[0.06] to-transparent"
                  : ""
              }`}
              data-testid={`card-tier-${i}`}
            >
              {featured && (
                <Badge className="absolute -top-2 right-4" variant="default">
                  Suggested · review required
                </Badge>
              )}
              <div className="text-xs font-mono text-muted-foreground mb-1">
                TIER 0{i + 1}
              </div>
              <div className="font-serif text-xl mb-1">{tier.name}</div>
              <div className="font-serif text-xl text-accent mb-3">{tier.monthly}</div>
              <div className="text-xs text-muted-foreground mb-4">
                Best for: {tier.bestFor}
              </div>
              <Separator className="my-3" />
              <ul className="space-y-2 text-sm">
                {tier.inclusions?.map((v, j) => (
                  <li key={j} className="flex gap-2">
                    <CheckCircle2 className="h-4 w-4 text-accent flex-shrink-0 mt-0.5" />
                    <span>{v}</span>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>

      {/* Brex vs. Market comparative matrix */}
      <BrexVsMarketMatrix />

      {/* Phases */}
      <div id="report-phases" className="mb-6 scroll-mt-24">
        <div className="text-xs font-mono text-muted-foreground mb-2">ENGAGEMENT PHASES</div>
        <p className="text-sm text-muted-foreground mb-4">Saved delivery phases below. Any 90-day plan is the on-ramp quarter; subsequent quarterly plans build on performance and agreed priorities.</p>
        <div className="grid md:grid-cols-2 gap-4">
          {sow.phases?.map((p, i) => (
            <Card key={i} className="p-5">
              <div className="flex items-baseline justify-between mb-1">
                <div className="font-semibold text-base">{p.name}</div>
                <div className="text-xs font-mono text-muted-foreground">{p.weeks}</div>
              </div>
              <div className="grid grid-cols-2 gap-4 mt-3">
                <div>
                  <div className="text-xs font-mono text-muted-foreground mb-2">
                    DELIVERABLES
                  </div>
                  <ul className="space-y-1 text-xs">
                    {p.deliverables?.map((v, j) => (
                      <li key={j} className="flex gap-2">
                        <span className="text-accent">›</span>
                        <span>{v}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="text-xs font-mono text-muted-foreground mb-2">OUTCOMES</div>
                  <ul className="space-y-1 text-xs">
                    {p.outcomes?.map((v, j) => (
                      <li key={j} className="flex gap-2">
                        <span className="text-accent">›</span>
                        <span>{v}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              {(p as any).rationale && (
                <RationaleBlock rationale={(p as any).rationale} />
              )}
            </Card>
          ))}
        </div>
      </div>

      {/* Team + terms */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-5">
          <div className="text-xs font-mono text-muted-foreground mb-2">TEAM</div>
          <ul className="space-y-2 text-sm">
            {sow.team?.map((v, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-accent">›</span>
                <span>{v}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card id="report-terms" className="p-5 scroll-mt-24">
          <div className="text-xs font-mono text-muted-foreground mb-2">TERMS</div>
          <ul className="space-y-2 text-sm">
            {sow.termsNotes?.map((v, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-accent">›</span>
                <span>{v}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </section>
  );
}

// -------- Markdown export --------

function renderMarkdown(a: Analysis): string {
  const parts: string[] = [];
  parts.push(`# ${a.clientName} — Brex Atlas brief`);
  parts.push(`Website: ${a.clientUrl}`);
  if (a.industry) parts.push(`Industry: ${a.industry}`);
  if (a.revenueBand) parts.push(`Revenue band: ${a.revenueBand}`);
  if (a.budgetBand) parts.push(`Budget band: ${a.budgetBand}`);
  parts.push("");

  const ext = a.extraction ? (JSON.parse(a.extraction) as Extraction) : null;
  const comps = a.competitors ? (JSON.parse(a.competitors) as Competitor[]) : null;
  const strat = a.strategy ? (JSON.parse(a.strategy) as Strategy) : null;
  const sow = a.sow ? currentOfferSow(JSON.parse(a.sow) as SOW) : null;

  if (ext) {
    parts.push(`## 01 · Website teardown`);
    parts.push(`**Positioning:** ${ext.positioningStatement}`);
    parts.push(`**Value props:**\n${ext.valueProps.map((v) => `- ${v}`).join("\n")}`);
    parts.push(`**Offerings:**\n${ext.offerings.map((v) => `- ${v}`).join("\n")}`);
    parts.push(`**Target audience:** ${ext.targetAudience}`);
    parts.push(`**AEO readiness:** ${ext.aeoReadinessScore}/100 — ${ext.aeoReadinessNotes}`);
    parts.push(`**CTA audit:** ${ext.ctaAudit}`);
    parts.push("");
  }

  if (comps) {
    parts.push(`## 02 · Competitors`);
    comps.forEach((c) => {
      parts.push(`### ${c.name} (${c.url})`);
      parts.push(c.positioning);
      parts.push(`**Strengths:** ${c.strengths.join("; ")}`);
      parts.push(`**Weaknesses:** ${c.weaknesses.join("; ")}`);
      parts.push(`**Hook angles:** ${c.hookIdeas.map((h) => `"${h}"`).join("; ")}`);
      parts.push("");
    });
  }

  if (strat) {
    parts.push(`## 03 · Strategy`);
    parts.push(`**ICP:** ${strat.icp.summary}`);
    parts.push(`**Positioning gaps:**\n${strat.positioningGaps.map((v) => `- ${v}`).join("\n")}`);
    parts.push(`**Messaging shifts:**\n${strat.messagingRecommendations.map((v) => `- ${v}`).join("\n")}`);
    parts.push(`**AEO moves:**\n${strat.aeoRecommendations.map((v) => `- ${v}`).join("\n")}`);
    parts.push(`**Quick wins (30d):**\n${strat.quickWins.map((v) => `- ${v}`).join("\n")}`);
    parts.push(`**Channel mix:**`);
    strat.channelMix.forEach((c) => parts.push(`- **${c.channel}** (${c.priority}) — ${c.role}`));
    parts.push(`### ${ENGAGEMENT.onRampTitle}`);
    parts.push(ENGAGEMENT.onRamp);
    strat.ninetyDayPlan.forEach((p) => {
      parts.push(`- **${p.phase} (${p.weeks})** — ${p.focus}`);
      p.outcomes.forEach((o) => parts.push(`  - ${o}`));
    });
    parts.push("");
  }

  if (sow) {
    parts.push(`## 04 · Scope of work`);
    parts.push(ENGAGEMENT_TERMS.join("\n\n"), ENGAGEMENT.continuation);
    parts.push(sow.engagementSummary);
    parts.push(`### Price tiers`);
    sow.priceTiers.forEach((t) => {
      parts.push(`- **${t.name}** — ${t.monthly} — Best for: ${t.bestFor}`);
      t.inclusions.forEach((i) => parts.push(`  - ${i}`));
    });
    parts.push(`### Phases`);
    sow.phases.forEach((p) => {
      parts.push(`**${p.name} — ${p.weeks}**`);
      parts.push(`Deliverables: ${p.deliverables.join("; ")}`);
      parts.push(`Outcomes: ${p.outcomes.join("; ")}`);
    });
    parts.push(`### Team`);
    sow.team.forEach((v) => parts.push(`- ${v}`));
    parts.push(`### Terms`);
    sow.termsNotes.forEach((v) => parts.push(`- ${v}`));
  }

  return parts.join("\n");
}

// =============================================================
// Brex vs. Market comparative matrix
// =============================================================
function BrexVsMarketMatrix() {
  return (
    <div className="mb-6">
      <div className="text-xs font-mono text-muted-foreground mb-2">
        BREX VS. MARKET RATE
      </div>

      {/* Tier comparison table */}
      <p className="text-sm text-muted-foreground mb-3">{PACKAGE_SCOPE_NOTE}</p>
      <div className="overflow-x-auto mb-4">
      <Card className="p-0 overflow-hidden min-w-[760px]">
        <div className="bg-primary/95 text-primary-foreground grid grid-cols-12 gap-2 px-4 py-3 text-xs font-mono uppercase tracking-wider">
          <div className="col-span-3">Brex Tier</div>
          <div className="col-span-2">Brex Price</div>
          <div className="col-span-3">Industry Mid-Market</div>
          <div className="col-span-2">vs Industry Mid</div>
          <div className="col-span-2">Final Fee</div>
        </div>
        {BREX_TIERS.map((tier, idx) => {
          const industryMid = (tier.industryLow + tier.industryHigh) / 2;
          const vsMid = packageSavingsRange(tier, industryMid);
          return (
            <div
              key={tier.key}
              className={`grid grid-cols-12 gap-2 px-4 py-4 items-center border-t text-sm ${
                idx % 2 === 1 ? "bg-muted/30" : ""
              }`}
              data-testid={`row-tier-${tier.key}`}
            >
              <div className="col-span-3">
                <div className="font-semibold">{tier.name}</div>
                <div className="text-xs text-muted-foreground mt-0.5 leading-tight">
                  {tier.bestFor}
                </div>
              </div>
              <div className="col-span-2">
                <div className="font-semibold text-sm text-accent">
                  {packageRange(tier)}
                </div>
                <div className="text-xs text-muted-foreground">per month</div>
              </div>
              <div className="col-span-3">
                <div className="font-semibold">
                  ${(tier.industryLow / 1000).toFixed(0)}k – $
                  {(tier.industryHigh / 1000).toFixed(0)}k
                </div>
                <div className="text-xs text-muted-foreground">
                  Mid: ${(industryMid / 1000).toFixed(0)}k/mo
                </div>
              </div>
              <div className="col-span-2">
                <div
                  className="font-semibold text-sm"
                >
                  {vsMid}
                </div>
                <div className="text-xs text-muted-foreground">vs mid</div>
              </div>
              <div className="col-span-2">
                <div className="font-semibold">Scope-based</div>
                <div className="text-xs text-muted-foreground">
                  Confirmed in proposal
                </div>
              </div>
            </div>
          );
        })}
      </Card>
      </div>

      {/* Per-service line items */}
      <div className="text-xs font-mono text-muted-foreground mb-2">
        TACTICAL CMO LINE ITEMS · ${BREX_BLENDED_HOURLY}/HR BLENDED SENIOR RATE
      </div>
      <div className="overflow-x-auto">
      <Card className="p-0 overflow-hidden min-w-[760px]">
        <div className="bg-primary/95 text-primary-foreground grid grid-cols-12 gap-2 px-4 py-2 text-xs font-mono uppercase tracking-wider">
          <div className="col-span-4">Service</div>
          <div className="col-span-2">Brex</div>
          <div className="col-span-3">Industry Mid-Market</div>
          <div className="col-span-1">vs Mid</div>
          <div className="col-span-2">Positioning</div>
        </div>
        {BREX_LINE_ITEMS.map((item, idx) => {
          const vs = computeSavings(item.brexPrice, item.benchmarkMid);
          const pos = positioningColor(item.positioning);
          return (
            <div
              key={item.key}
              className={`grid grid-cols-12 gap-2 px-4 py-3 items-center border-t text-sm ${
                idx % 2 === 1 ? "bg-muted/30" : ""
              }`}
              data-testid={`row-service-${item.key}`}
            >
              <div className="col-span-4">
                <div className="font-semibold">{item.service}</div>
                {item.notes && (
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {item.notes}
                  </div>
                )}
              </div>
              <div className="col-span-2 font-semibold text-accent">
                {formatBrexPrice(item.brexPrice, item.brexUnit)}
              </div>
              <div className="col-span-3 text-muted-foreground">
                {formatBrexPrice(item.benchmarkLow, item.benchmarkUnit)} –{" "}
                {formatBrexPrice(item.benchmarkHigh, item.benchmarkUnit)}
              </div>
              <div
                className={`col-span-1 font-semibold ${
                  vs.deltaPct >= 0 ? "text-emerald-600" : "text-red-600"
                }`}
              >
                {vs.label}
              </div>
              <div
                className="col-span-2 text-xs font-semibold uppercase tracking-wider"
                style={{ color: pos.hex }}
              >
                {pos.label}
              </div>
            </div>
          );
        })}
      </Card>

      </div>
      <p className="text-xs text-muted-foreground italic mt-3">
        Brex ranges are scope-based, not a guaranteed discount. Industry ranges compiled from 2026
        pricing surveys: Treetop Fractional Executive Report, MarkCMO, Averi,
        Pitchkitchen, O-CMO, RankedCMO, Digital Applied, Windmill Growth,
        Remarkable Agency, and Troo Inbound. Full citations in the exported
        report.
      </p>
    </div>
  );
}

// -------- Frameworks (SWOT / PESTEL / Porter's) --------

// Retry ONLY the strategic frameworks (SWOT, PESTEL, Porter's, Customer Insights)
// without re-running extraction / competitors / strategy / SOW. Used when a transient
// LLM failure left the tab empty even though the toggles were on.
function RetryFrameworksButton({
  analysisId,
  label = "Retry frameworks",
}: {
  analysisId: string;
  label?: string;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const retryMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest(
        "POST",
        `/api/analyses/${analysisId}/regenerate-frameworks`,
      );
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Retrying frameworks",
        description: "This usually takes 20–40 seconds. The tab will refresh automatically.",
      });
      // Poll analysis for updated fields
      const start = Date.now();
      const poll = setInterval(() => {
        queryClient.invalidateQueries({ queryKey: [`/api/analyses/${analysisId}`] });
        if (Date.now() - start > 90_000) clearInterval(poll);
      }, 4_000);
    },
    onError: (err: any) => {
      toast({
        title: "Retry failed",
        description: String(err?.message ?? err),
        variant: "destructive",
      });
    },
  });
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => retryMutation.mutate()}
      disabled={retryMutation.isPending}
      data-testid="button-retry-frameworks"
    >
      {retryMutation.isPending ? "Retrying…" : label}
    </Button>
  );
}

function FrameworksSection({
  swot,
  pestel,
  porters,
  status,
  analysisId,
  wantsPestel,
  wantsPorters,
  errorMessage,
}: {
  swot: SwotAnalysis | null;
  pestel: PestelAnalysis | null;
  porters: PortersFiveForces | null;
  status: string;
  analysisId: string;
  wantsPestel: boolean;
  wantsPorters: boolean;
  errorMessage?: string | null;
}) {
  const anyLoaded = !!(swot || pestel || porters);
  const isRunning = status !== "done" && status !== "error";
  // Any toggle was on but nothing came back → this is a failure, not a config choice
  const requestedButMissing =
    (!swot || (wantsPestel && !pestel) || (wantsPorters && !porters)) && !isRunning;

  if (!anyLoaded) {
    return (
      <Card className="p-6 space-y-3">
        {isRunning ? (
          <p className="text-sm text-muted-foreground">Strategic frameworks are generating…</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {requestedButMissing
                ? "Frameworks were requested but didn't finish generating — usually a transient LLM timeout. Retry runs SWOT, PESTEL, and Porter's again without redoing extraction or strategy."
                : "No frameworks generated for this analysis. Re-run the intake with PESTEL / Porter's toggles enabled to get macro + industry-structure research with cited sources."}
            </p>
            {errorMessage && (
              <p className="text-xs font-mono text-muted-foreground bg-muted/50 p-2 rounded border border-border">
                Last error: {errorMessage}
              </p>
            )}
            {requestedButMissing && <RetryFrameworksButton analysisId={analysisId} />}
          </>
        )}
      </Card>
    );
  }

  // Partial — some frameworks succeeded but others requested went missing.
  const missing: string[] = [];
  if (!swot) missing.push("SWOT");
  if (wantsPestel && !pestel) missing.push("PESTEL");
  if (wantsPorters && !porters) missing.push("Porter's");

  return (
    <div className="space-y-10">
      {missing.length > 0 && !isRunning && (
        <Card className="p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/30">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
                Frameworks partial — {missing.join(", ")} didn't complete
              </p>
              {errorMessage && (
                <p className="text-xs font-mono text-amber-900/80 dark:text-amber-100/80">
                  {errorMessage}
                </p>
              )}
            </div>
            <RetryFrameworksButton analysisId={analysisId} label={`Retry ${missing.join(" + ")}`} />
          </div>
        </Card>
      )}
      {swot && <SwotView swot={swot} />}
      {pestel && <PestelView pestel={pestel} />}
      {porters && <PortersView porters={porters} />}
      {!pestel && !porters && !wantsPestel && !wantsPorters && (
        <Card className="p-5 bg-muted/30 border-dashed">
          <div className="text-xs font-mono text-muted-foreground mb-1">TIP</div>
          <p className="text-sm">
            Turn on <span className="font-semibold">PESTEL</span> or{" "}
            <span className="font-semibold">Porter's Five Forces</span> in the intake form
            to add macro & industry-structure research with cited 2025–2026 sources.
          </p>
        </Card>
      )}
    </div>
  );
}

export function SwotView({ swot }: { swot: SwotAnalysis }) {
  const quadrants: Array<{
    key: "strengths" | "weaknesses" | "opportunities" | "threats";
    label: string;
    tone: string;
    items: Array<{ id: string; title: string; evidence: string }>;
  }> = [
    { key: "strengths", label: "Strengths", tone: "text-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200/50 dark:border-emerald-800/50", items: swot.strengths },
    { key: "weaknesses", label: "Weaknesses", tone: "text-rose-600 bg-rose-50 dark:bg-rose-950/30 border-rose-200/50 dark:border-rose-800/50", items: swot.weaknesses },
    { key: "opportunities", label: "Opportunities", tone: "text-sky-600 bg-sky-50 dark:bg-sky-950/30 border-sky-200/50 dark:border-sky-800/50", items: swot.opportunities },
    { key: "threats", label: "Threats", tone: "text-amber-700 bg-amber-50 dark:bg-amber-950/30 border-amber-200/50 dark:border-amber-800/50", items: swot.threats },
  ];

  return (
    <section>
      <SectionHeader
        index="F1"
        eyebrow="SWOT"
        title="Strengths, weaknesses, opportunities, threats"
        description={`Grounded in the ${swot.industry} extraction and competitor teardown. Every item has a stable ID for cross-referencing.`}
      />
      {swot.summary && (
        <Card className="p-5 mb-4 bg-accent/[0.04] border-accent/20">
          <div className="text-xs font-mono text-accent mb-1">STRATEGIC READ</div>
          <p className="text-sm leading-relaxed">{swot.summary}</p>
        </Card>
      )}
      <div className="grid md:grid-cols-2 gap-4">
        {quadrants.map((q) => (
          <Card key={q.key} className={`p-5 border ${q.tone}`}>
            <div className="text-xs font-mono uppercase tracking-wider mb-3 font-semibold">
              {q.label}
            </div>
            <ul className="space-y-3">
              {q.items?.map((item) => (
                <li key={item.id} className="text-sm" data-testid={`swot-${item.id}`}>
                  <div className="flex gap-2 items-baseline">
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-background border border-border">
                      {item.id}
                    </span>
                    <span className="font-semibold">{item.title}</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {item.evidence}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </section>
  );
}

export function PestelView({ pestel }: { pestel: PestelAnalysis }) {
  const factors: Array<{ key: PestelFinding["factor"]; label: string }> = [
    { key: "political", label: "Political & Regulatory" },
    { key: "economic", label: "Economic" },
    { key: "social", label: "Social & Demographic" },
    { key: "technological", label: "Technological" },
    { key: "environmental", label: "Environmental & ESG" },
    { key: "legal", label: "Legal & Compliance" },
  ];

  const grouped = factors.map((f) => ({
    ...f,
    findings: pestel.findings.filter((x) => x.factor === f.key),
  }));

  return (
    <section>
      <SectionHeader
        index="F2"
        eyebrow="PESTEL"
        title="Macro factors with cited sources"
        description={`External forces shaping the ${pestel.industry} industry in 2025–2026. Each finding is tied to industry publications, government reports, or analyst commentary.`}
      />
      {pestel.summary && (
        <Card className="p-5 mb-4 bg-accent/[0.04] border-accent/20">
          <div className="text-xs font-mono text-accent mb-1">MACRO THEME</div>
          <p className="text-sm leading-relaxed">{pestel.summary}</p>
        </Card>
      )}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {grouped.map((g) => (
          <Card key={g.key} className="p-5">
            <div className="text-xs font-mono uppercase tracking-wider text-accent mb-3">
              {g.label}
            </div>
            {g.findings.length === 0 && (
              <div className="text-xs text-muted-foreground italic">
                No findings for this factor.
              </div>
            )}
            <ul className="space-y-4">
              {g.findings.map((f) => (
                <li key={f.id} className="text-sm" data-testid={`pestel-${f.id}`}>
                  <div className="flex gap-2 items-baseline mb-1">
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-background border border-border">
                      {f.id}
                    </span>
                    <ImpactBadge impact={f.impact} />
                    <HorizonBadge horizon={f.timeHorizon} />
                  </div>
                  <p className="text-sm leading-relaxed">{f.insight}</p>
                  {f.sources && f.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {f.sources.map((s, i) => (
                        <a
                          key={i}
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-teal-700 text-white hover:bg-teal-800 transition-colors"
                          data-testid={`pestel-source-${f.id}-${i}`}
                        >
                          <span>{s.publisher || domainFromUrl(s.url)}</span>
                          <ArrowUpRight className="h-2.5 w-2.5" />
                        </a>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </section>
  );
}

export function PortersView({ porters }: { porters: PortersFiveForces }) {
  const orderedForces = [
    porters.forces.find((f) => f.force === "rivalry"),
    porters.forces.find((f) => f.force === "newEntrants"),
    porters.forces.find((f) => f.force === "substitutes"),
    porters.forces.find((f) => f.force === "buyerPower"),
    porters.forces.find((f) => f.force === "supplierPower"),
  ].filter((f): f is PortersForce => !!f);

  const forceLabels: Record<PortersForce["force"], string> = {
    rivalry: "Competitive Rivalry",
    newEntrants: "Threat of New Entrants",
    substitutes: "Threat of Substitutes",
    buyerPower: "Buyer Power",
    supplierPower: "Supplier Power",
  };

  return (
    <section>
      <SectionHeader
        index="F3"
        eyebrow="Porter's Five Forces"
        title="Industry structure & competitive intensity"
        description={`Five-force analysis of ${porters.industry}. Each force has an intensity rating (low/medium/high), drivers, and cited 2025–2026 sources.`}
      />
      {(porters.overallStructure || porters.summary) && (
        <Card className="p-5 mb-4 bg-accent/[0.04] border-accent/20 space-y-2">
          {porters.overallStructure && (
            <div>
              <div className="text-xs font-mono text-accent mb-1">INDUSTRY STRUCTURE</div>
              <p className="text-sm leading-relaxed">{porters.overallStructure}</p>
            </div>
          )}
          {porters.summary && (
            <div>
              <div className="text-xs font-mono text-accent mb-1">DECISIVE FORCE</div>
              <p className="text-sm leading-relaxed">{porters.summary}</p>
            </div>
          )}
        </Card>
      )}
      <div className="space-y-4">
        {orderedForces.map((f) => (
          <Card key={f.id} className="p-5" data-testid={`porters-${f.id}`}>
            <div className="flex items-center gap-3 mb-3">
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-background border border-border">
                {f.id}
              </span>
              <div className="font-semibold text-base flex-1">{forceLabels[f.force]}</div>
              <IntensityBadge intensity={f.intensity} />
            </div>
            <p className="text-sm leading-relaxed mb-3">{f.rationale}</p>
            {f.drivers && f.drivers.length > 0 && (
              <div className="mb-3">
                <div className="text-xs font-mono text-muted-foreground mb-2">KEY DRIVERS</div>
                <ul className="space-y-1 text-sm">
                  {f.drivers.map((d, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-accent">›</span>
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {f.sources && f.sources.length > 0 && (
              <div className="pt-3 border-t border-border/50">
                <div className="text-xs font-mono text-muted-foreground mb-2">SOURCES</div>
                <div className="flex flex-wrap gap-1.5">
                  {f.sources.map((s, i) => (
                    <a
                      key={i}
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-teal-700 text-white hover:bg-teal-800 transition-colors"
                      data-testid={`porters-source-${f.id}-${i}`}
                    >
                      <span>{s.publisher || domainFromUrl(s.url)}</span>
                      <ArrowUpRight className="h-2.5 w-2.5" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}

function ImpactBadge({ impact }: { impact: "positive" | "negative" | "neutral" }) {
  const map = {
    positive: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    negative: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300",
    neutral: "bg-slate-100 text-slate-700 dark:bg-slate-800/40 dark:text-slate-300",
  };
  return (
    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded uppercase tracking-wider ${map[impact]}`}>
      {impact}
    </span>
  );
}

function HorizonBadge({ horizon }: { horizon: "near" | "mid" | "long" }) {
  const label = horizon === "near" ? "<12mo" : horizon === "mid" ? "12-36mo" : "3yr+";
  return (
    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded uppercase tracking-wider bg-muted text-muted-foreground">
      {label}
    </span>
  );
}

function IntensityBadge({ intensity }: { intensity: "low" | "medium" | "high" }) {
  const map = {
    low: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
    medium: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    high: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300",
  };
  return (
    <span className={`text-[10px] font-mono px-2 py-0.5 rounded uppercase tracking-wider font-semibold ${map[intensity]}`}>
      {intensity}
    </span>
  );
}

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// ============================================================================
// Underlying Assumptions dialog — edit assumptions live with a prospect and
// optionally regenerate the analysis with the new numbers.
// ============================================================================
type AssumptionsForm = {
  currentAnnualRevenue: string;
  currentMarketingBudget: string;
  grossMarginPct: string;
  revenueGrowthTargetPct: string;
  topCompetitors: string;
  preferredTier: string;
};

function AssumptionsDialog({ analysis }: { analysis: Analysis }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  // Parse existing assumptions JSON from the analysis row into form strings
  const parseInitial = (): AssumptionsForm => {
    let saved: any = {};
    try {
      saved = analysis.assumptions ? JSON.parse(analysis.assumptions as string) : {};
    } catch { saved = {}; }
    return {
      currentAnnualRevenue: saved.currentAnnualRevenue?.toString() ?? "",
      currentMarketingBudget: saved.currentMarketingBudget?.toString() ?? "",
      grossMarginPct: saved.grossMarginPct?.toString() ?? "",
      revenueGrowthTargetPct: saved.revenueGrowthTargetPct?.toString() ?? "",
      topCompetitors: saved.topCompetitors ?? "",
      preferredTier: saved.preferredTier ?? "",
    };
  };

  const [form, setForm] = useState<AssumptionsForm>(parseInitial);

  // Re-parse when dialog opens (in case the row updated since mount)
  useEffect(() => {
    if (open) setForm(parseInitial());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, analysis.assumptions]);

  // Parse the string form into the API payload
  function buildPayload(): Record<string, unknown> {
    const parseNum = (v: string) => {
      if (!v) return undefined;
      const cleaned = v.replace(/[$,\s]/g, "");
      const n = parseFloat(cleaned);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const out: Record<string, unknown> = {};
    const rev = parseNum(form.currentAnnualRevenue);
    const mkt = parseNum(form.currentMarketingBudget);
    const gm = parseNum(form.grossMarginPct);
    const grow = parseNum(form.revenueGrowthTargetPct);
    if (rev !== undefined) out.currentAnnualRevenue = rev;
    if (mkt !== undefined) out.currentMarketingBudget = mkt;
    if (gm !== undefined && gm <= 100) out.grossMarginPct = gm;
    if (grow !== undefined) out.revenueGrowthTargetPct = grow;
    if (form.topCompetitors.trim()) out.topCompetitors = form.topCompetitors.trim();
    if (form.preferredTier && form.preferredTier !== "") out.preferredTier = form.preferredTier;
    return out;
  }

  // Save without regenerating — just persist the JSON blob
  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PATCH", `/api/analyses/${analysis.id}/assumptions`, buildPayload());
      return await res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/analyses", analysis.id] });
      toast({ title: "Assumptions saved", description: "Click Regenerate to re-run the analysis with these values." });
    },
    onError: (err: any) => {
      toast({ title: "Save failed", description: err?.message ?? "Try again.", variant: "destructive" });
    },
  });

  // Save AND regenerate the analysis with these assumptions
  const regenerateMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/analyses/${analysis.id}/regenerate`, buildPayload());
      return await res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/analyses", analysis.id] });
      setOpen(false);
      toast({
        title: "Regeneration started",
        description: "The analysis is re-running with the updated assumptions. Refresh in ~2 minutes.",
      });
    },
    onError: (err: any) => {
      toast({ title: "Regenerate failed", description: err?.message ?? "Try again.", variant: "destructive" });
    },
  });

  const busy = saveMutation.isPending || regenerateMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" data-testid="btn-edit-assumptions">
          <Sliders className="h-3.5 w-3.5 mr-1.5" />
          Edit assumptions
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Underlying assumptions</DialogTitle>
          <DialogDescription>
            These drive the ROI math, growth targets, and framework recommendations.
            Save to persist, or Regenerate to re-run the full analysis with new numbers.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Current annual revenue (USD)</Label>
              <Input
                placeholder="e.g. 5000000"
                value={form.currentAnnualRevenue}
                onChange={(e) => setForm({ ...form, currentAnnualRevenue: e.target.value })}
                data-testid="dialog-assumption-revenue"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Current marketing budget (USD/yr)</Label>
              <Input
                placeholder="e.g. 250000"
                value={form.currentMarketingBudget}
                onChange={(e) => setForm({ ...form, currentMarketingBudget: e.target.value })}
                data-testid="dialog-assumption-marketing-budget"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Gross margin %</Label>
              <Input
                placeholder="e.g. 65"
                value={form.grossMarginPct}
                onChange={(e) => setForm({ ...form, grossMarginPct: e.target.value })}
                data-testid="dialog-assumption-margin"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Revenue growth target (12mo, %)</Label>
              <Input
                placeholder="e.g. 25"
                value={form.revenueGrowthTargetPct}
                onChange={(e) => setForm({ ...form, revenueGrowthTargetPct: e.target.value })}
                data-testid="dialog-assumption-growth"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Top 3 known competitors</Label>
            <Input
              placeholder="e.g. Sage Intacct, SAP Business One, Microsoft Dynamics"
              value={form.topCompetitors}
              onChange={(e) => setForm({ ...form, topCompetitors: e.target.value })}
              data-testid="dialog-assumption-competitors"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Preferred engagement tier</Label>
            <Select value={form.preferredTier} onValueChange={(v) => setForm({ ...form, preferredTier: v })}>
              <SelectTrigger data-testid="dialog-assumption-tier"><SelectValue placeholder="No preference" /></SelectTrigger>
              <SelectContent>
                {BREX_TIERS.map(t => <SelectItem key={t.key} value={t.key}>{t.name} · {packageMonthlyLabel(t)}</SelectItem>)}
                <SelectItem value="unknown">Not sure yet</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            variant="outline"
            onClick={() => saveMutation.mutate()}
            disabled={busy}
            data-testid="btn-save-assumptions"
          >
            {saveMutation.isPending ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
            Save only
          </Button>
          <Button
            onClick={() => regenerateMutation.mutate()}
            disabled={busy}
            data-testid="btn-regenerate-analysis"
          >
            {regenerateMutation.isPending
              ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              : <RotateCw className="h-3.5 w-3.5 mr-1.5" />}
            Save & regenerate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------- Customer Insights section --------
export function CustomerInsightsSection({
  ci,
  status,
  analysisId,
  wantsCI,
  errorMessage,
}: {
  ci: CustomerInsights | null | undefined;
  status: string | null | undefined;
  analysisId: string;
  wantsCI: boolean;
  errorMessage?: string | null;
}) {
  const isRunning = status === "running" || (status !== "done" && status !== "error");
  if (!ci) {
    // Toggle WAS on but nothing came back → this is a failure, not a config choice
    const requestedButMissing = wantsCI && !isRunning;
    return (
      <Card className="p-6 space-y-3" data-testid="ci-empty">
        {isRunning ? (
          <p className="text-sm text-muted-foreground">Customer Insights still generating…</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {requestedButMissing
                ? "Customer Insights was requested but didn't finish generating — usually a transient LLM timeout. Retry runs the 12 buyer-intelligence analyses again without redoing extraction or strategy."
                : "No Customer Insights generated. Re-run the intake with the Customer Insights toggle enabled to add 12 buyer-intelligence analyses across four panels."}
            </p>
            {errorMessage && (
              <p className="text-xs font-mono text-muted-foreground bg-muted/50 p-2 rounded border border-border">
                Last error: {errorMessage}
              </p>
            )}
            {requestedButMissing && (
              <RetryFrameworksButton analysisId={analysisId} label="Retry Customer Insights" />
            )}
          </>
        )}
      </Card>
    );
  }

  const evidenceLabel =
    ci.vocEvidenceMode === "real"
      ? { label: "VoC · Real Research", tone: "bg-emerald-100 text-emerald-800 border-emerald-200" }
      : ci.vocEvidenceMode === "mixed"
      ? { label: "VoC · Mixed", tone: "bg-amber-100 text-amber-800 border-amber-200" }
      : { label: "VoC · Representative Language", tone: "bg-muted text-muted-foreground border-border" };

  return (
    <section className="space-y-6">
      <SectionHeader
        index="05"
        eyebrow="Customer Insights"
        title="Deep buyer intelligence"
        description={`12 sub-analyses across four panels — persona, pain, validation, and deal mechanics for the ${ci.industry} buyer.`}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide border rounded ${evidenceLabel.tone}`}>
          {evidenceLabel.label}
        </span>
        {ci.voiceOfCustomer?.some((q) => q.isParaphrased) && ci.vocEvidenceMode !== "paraphrased" && (
          <span className="text-xs text-muted-foreground">Some quotes are representative language, not verbatim.</span>
        )}
      </div>

      {ci.summary && (
        <Card className="p-5 border-l-4 border-l-accent">
          <div className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-2">Executive Read</div>
          <p className="text-sm leading-relaxed">{ci.summary}</p>
        </Card>
      )}

      {/* Panel A — Who they are */}
      <div>
        <div className="text-[11px] font-mono uppercase tracking-wider text-accent mb-2">Panel A</div>
        <h3 className="font-serif text-xl mb-4">Who They Are</h3>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(ci.personas ?? []).map((p, i) => (
            <Card key={p.name + i} className="p-5" data-testid={`ci-persona-${i}`}>
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-1">
                {i === 0 ? "Primary" : "Secondary"} · {p.role}
              </div>
              <h4 className="font-serif text-lg mb-1">{p.name}</h4>
              <p className="text-xs text-muted-foreground mb-3">
                {p.orgSize} · {p.industry}
              </p>
              <div className="flex flex-wrap gap-1.5">
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-secondary text-secondary-foreground">{p.seniority}</span>
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-accent/10 text-accent">{p.authority}</span>
              </div>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
          {ci.psychographics && (
            <Card className="p-5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Psychographics</div>
              <dl className="space-y-2 text-sm">
                <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted-foreground">Personality</dt><dd>{ci.psychographics.personalityType}</dd></div>
                <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted-foreground">Buyer</dt><dd>{ci.psychographics.buyerType} · {ci.psychographics.buyerStage}</dd></div>
                <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted-foreground">Decision</dt><dd>{ci.psychographics.decisionStyle} · {ci.psychographics.riskTolerance} risk</dd></div>
                <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted-foreground">Brand rel.</dt><dd>{ci.psychographics.brandRelationship}</dd></div>
                {ci.psychographics.informationDiet?.length ? (
                  <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted-foreground">Diet</dt><dd>{ci.psychographics.informationDiet.join(" · ")}</dd></div>
                ) : null}
              </dl>
            </Card>
          )}
          {ci.sociotype?.archetype && (
            <Card className="p-5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-1">Sociotype</div>
              <h4 className="font-serif text-lg mb-3">{ci.sociotype.archetype}</h4>
              <dl className="space-y-2 text-sm">
                <div><dt className="text-muted-foreground text-xs uppercase tracking-wide">I am</dt><dd>{ci.sociotype.iAm}</dd></div>
                <div><dt className="text-muted-foreground text-xs uppercase tracking-wide">I crave</dt><dd>{ci.sociotype.iCrave}</dd></div>
                <div><dt className="text-muted-foreground text-xs uppercase tracking-wide">But also</dt><dd>{ci.sociotype.butAlso}</dd></div>
                <div><dt className="text-muted-foreground text-xs uppercase tracking-wide">I struggle with</dt><dd>{ci.sociotype.iStruggleWith}</dd></div>
                <div><dt className="text-muted-foreground text-xs uppercase tracking-wide">I consume</dt><dd>{ci.sociotype.iConsume}</dd></div>
              </dl>
            </Card>
          )}
        </div>
      </div>

      {/* Panel B — Pain + JTBD + VoC */}
      <div>
        <div className="text-[11px] font-mono uppercase tracking-wider text-accent mb-2">Panel B</div>
        <h3 className="font-serif text-xl mb-4">What Hurts, What They Hire Us For</h3>

        {ci.painPoints?.length ? (
          <Card className="p-5 mb-4">
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Ranked Pain Points</div>
            <ol className="space-y-3">
              {ci.painPoints.map((p) => (
                <li key={p.rank} className="flex gap-3" data-testid={`ci-pain-${p.rank}`}>
                  <span className="flex-shrink-0 w-8 h-8 rounded bg-accent text-accent-foreground font-serif text-lg flex items-center justify-center">{p.rank}</span>
                  <div className="flex-1">
                    <div className="font-semibold text-sm">{p.label}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">Symptom: {p.symptom}</div>
                    <div className="text-xs text-muted-foreground">Cost: {p.businessCost}</div>
                    <div className="text-xs italic text-muted-foreground mt-1">Workaround: {p.currentWorkaround} → our leverage: {p.ourLeverage}</div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        ) : null}

        {ci.jtbd?.length ? (
          <Card className="p-5 mb-4">
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Jobs to Be Done</div>
            <ul className="space-y-3">
              {ci.jtbd.map((j, i) => (
                <li key={i} className="text-sm" data-testid={`ci-jtbd-${i}`}>
                  <span className="font-semibold">When</span> {j.situation}, <span className="font-semibold">I want to</span> {j.motivation}, <span className="font-semibold">so I can</span> {j.outcome}.
                  <div className="text-xs text-muted-foreground italic mt-1">Functional: {j.functionalJob} · Emotional: {j.emotionalJob} · Social: {j.socialJob}</div>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {ci.voiceOfCustomer?.length ? (
          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">Voice of Customer</div>
              <div className="text-[11px] text-muted-foreground">{ci.voiceOfCustomer.length} quotes</div>
            </div>
            <div className="space-y-3">
              {ci.voiceOfCustomer.map((q, i) => (
                <div key={i} className={`border-l-4 pl-3 py-1 ${q.isParaphrased ? "border-l-muted" : "border-l-emerald-500"}`} data-testid={`ci-voc-${i}`}>
                  <p className="text-sm italic">&ldquo;{q.quote}&rdquo;</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-xs font-semibold">{q.speaker}</span>
                    <span className="text-xs text-muted-foreground">·</span>
                    <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${q.isParaphrased ? "bg-muted text-muted-foreground" : "bg-emerald-50 text-emerald-700"}`}>
                      {q.isParaphrased ? "Representative" : "Verbatim"}
                    </span>
                    {q.theme && <span className="text-xs text-muted-foreground">· {q.theme}</span>}
                  </div>
                  {q.sourceUrl && (
                    <a href={q.sourceUrl} target="_blank" rel="noreferrer" className="text-[11px] text-accent hover:underline break-all">{q.sourceUrl}</a>
                  )}
                </div>
              ))}
            </div>
          </Card>
        ) : null}
      </div>

      {/* Panel C — Validation */}
      <div>
        <div className="text-[11px] font-mono uppercase tracking-wider text-accent mb-2">Panel C</div>
        <h3 className="font-serif text-xl mb-4">Will They Buy?</h3>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {ci.wouldTheyBuySignals?.length ? (
            <Card className="p-5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Would-They-Buy Signals</div>
              <ul className="space-y-3">
                {ci.wouldTheyBuySignals.map((s, i) => {
                  const tone = s.strength === "strong" ? "bg-emerald-50 text-emerald-700" : s.strength === "moderate" ? "bg-amber-50 text-amber-700" : "bg-muted text-muted-foreground";
                  return (
                    <li key={i} className="text-sm" data-testid={`ci-wtb-${i}`}>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${tone}`}>{s.strength}</span>
                        <span className="font-semibold">{s.signal}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">{s.whatItMeans}</div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}

          {ci.momTestQuestions?.length ? (
            <Card className="p-5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Mom Test Questions</div>
              <ol className="space-y-3">
                {ci.momTestQuestions.map((q, i) => (
                  <li key={i} className="text-sm" data-testid={`ci-mom-${i}`}>
                    <div className="font-semibold">{q.question}</div>
                    <div className="text-xs text-muted-foreground italic mt-1">Why it works: {q.whyItWorks}</div>
                    <div className="text-xs text-destructive italic mt-1">Avoid: &ldquo;{q.antipattern}&rdquo;</div>
                  </li>
                ))}
              </ol>
            </Card>
          ) : null}
        </div>

        {ci.buyingSignals?.length ? (
          <Card className="p-5 mt-4">
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">In-Market Buying Signals</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {ci.buyingSignals.map((b, i) => {
                const tone = b.urgency === "in-market" ? "bg-destructive text-destructive-foreground" : b.urgency === "hot" ? "bg-amber-500 text-white" : b.urgency === "warming" ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground";
                return (
                  <div key={i} className="border rounded p-3" data-testid={`ci-signal-${i}`}>
                    <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                      <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-secondary text-secondary-foreground">{b.category}</span>
                      <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${tone}`}>{b.urgency}</span>
                    </div>
                    <div className="text-sm font-semibold">{b.trigger}</div>
                    <div className="text-xs text-muted-foreground mt-1">Play: {b.action}</div>
                  </div>
                );
              })}
            </div>
          </Card>
        ) : null}
      </div>

      {/* Panel D — Deal mechanics */}
      <div>
        <div className="text-[11px] font-mono uppercase tracking-wider text-accent mb-2">Panel D</div>
        <h3 className="font-serif text-xl mb-4">How the Deal Closes</h3>

        {ci.decisionCommittee?.length ? (
          <Card className="p-5 mb-4">
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Decision Committee</div>
            <div className="space-y-3">
              {ci.decisionCommittee.map((r, i) => {
                const tone = r.ourPlay === "champion" ? "bg-emerald-50 text-emerald-700" : r.ourPlay === "neutralize" ? "bg-destructive/10 text-destructive" : r.ourPlay === "bypass" ? "bg-muted text-muted-foreground" : "bg-amber-50 text-amber-700";
                return (
                  <div key={i} className="border-l-2 border-l-accent pl-3" data-testid={`ci-committee-${i}`}>
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className="font-semibold text-sm">{r.role}</span>
                      <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${tone}`}>Play: {r.ourPlay}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">Motivation: {r.motivation}</div>
                    <div className="text-xs text-muted-foreground">Blocker: {r.blocker}</div>
                    <div className="text-xs italic text-muted-foreground">Objection: &ldquo;{r.primaryObjection}&rdquo;</div>
                  </div>
                );
              })}
            </div>
          </Card>
        ) : null}

        {ci.objections?.length ? (
          <Card className="p-5 mb-4">
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Objection Handling</div>
            <div className="space-y-3">
              {ci.objections.map((o, i) => (
                <div key={i} className="border rounded p-3" data-testid={`ci-objection-${i}`}>
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <p className="font-semibold text-sm">&ldquo;{o.objection}&rdquo;</p>
                    <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-secondary text-secondary-foreground shrink-0">{o.frame}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">Fear: {o.underlyingFear}</div>
                  <div className="text-xs text-emerald-700 mt-1"><span className="font-semibold">Reframe:</span> {o.reframe}</div>
                  <div className="text-xs text-muted-foreground italic mt-1">Proof: {o.proofAsset}</div>
                </div>
              ))}
            </div>
          </Card>
        ) : null}

        {ci.journeyStages?.length ? (
          <Card className="p-5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Buyer Journey</div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
              {ci.journeyStages.map((j, i) => (
                <div key={i} className="border rounded p-3" data-testid={`ci-stage-${i}`}>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-accent mb-2">{i + 1}. {j.stage.replace("-", " ")}</div>
                  <dl className="space-y-1.5 text-xs">
                    <div><dt className="font-semibold text-muted-foreground">Mindset</dt><dd>{j.mindset}</dd></div>
                    <div><dt className="font-semibold text-muted-foreground">Asks</dt><dd>{j.primaryQuestion}</dd></div>
                    <div><dt className="font-semibold text-muted-foreground">Where</dt><dd>{j.channel}</dd></div>
                    <div><dt className="font-semibold text-muted-foreground">Asset</dt><dd>{j.contentAsset}</dd></div>
                    <div><dt className="font-semibold text-muted-foreground">CTA</dt><dd>{j.cta}</dd></div>
                  </dl>
                </div>
              ))}
            </div>
          </Card>
        ) : null}
      </div>

      {ci.vocSources?.length ? (
        <Card className="p-5">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-3">Voice-of-Customer Sources</div>
          <ol className="space-y-1.5 text-xs">
            {ci.vocSources.map((s, i) => (
              <li key={i}>
                <a href={s.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                  {s.title || s.url}
                </a>
                {s.publisher && <span className="text-muted-foreground"> — {s.publisher}</span>}
                {s.date && <span className="text-muted-foreground"> ({s.date})</span>}
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </section>
  );
}
