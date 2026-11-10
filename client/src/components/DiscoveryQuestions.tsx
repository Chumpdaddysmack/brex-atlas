import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Copy, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { buildDiscoveryGuide, discoveryGuideText, type DiscoverySource } from "@shared/discovery-questions";
import type { Analysis } from "@shared/schema";

export function DiscoveryQuestions({analysis, onOpenSource}: {
  analysis: Analysis;
  onOpenSource: (source: DiscoverySource) => void;
}) {
  const guide = useMemo(() => buildDiscoveryGuide(analysis), [analysis]);
  const text = useMemo(() => discoveryGuideText(guide), [guide]);
  const [copyStatus, setCopyStatus] = useState<"idle"|"copied"|"fallback">("idle");
  useEffect(() => { setCopyStatus("idle"); }, [text]);
  if (!guide.questions.length) return null;
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyStatus("copied");
    } catch { setCopyStatus("fallback"); }
  }
  return (
    <section id="discovery-call-preparation" aria-labelledby="discovery-heading"
      className="scroll-mt-24 min-w-0" data-testid="discovery-call-preparation">
      <Card className="overflow-hidden">
        <div className="p-5 sm:p-6 space-y-3 border-b border-border">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Internal call guide</p>
              <h2 id="discovery-heading" className="text-xl font-semibold flex items-center gap-2">
                <MessageSquare className="h-5 w-5 shrink-0" aria-hidden="true"/>
                Discovery Call Preparation
              </h2>
            </div>
            <Button variant="outline" className="min-h-11" onClick={copy} data-testid="copy-discovery-guide">
              <Copy className="mr-2 h-4 w-4" aria-hidden="true"/>Copy call guide
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            Five questions for {guide.company}, drawn from this saved report. Confirm the findings with the client before acting on them.
          </p>
          <p className="text-xs text-muted-foreground">
            Selection: goal, roadmap-linked weakness, competitor relevance, channel priority, and execution readiness.
            Not included in client shares, PDFs, or slide decks.
          </p>
          <div aria-live="polite" data-testid="discovery-copy-status">
            {copyStatus === "copied" && <p className="text-sm font-medium">Call guide copied.</p>}
            {copyStatus === "fallback" && <div className="space-y-2">
              <label htmlFor="discovery-copy-text" className="block text-sm">
                Clipboard access is blocked. Select the guide below and copy it manually.
              </label>
              <textarea id="discovery-copy-text" readOnly value={text} rows={7}
                onFocus={event => event.currentTarget.select()}
                className="w-full min-w-0 rounded-md border border-input bg-background p-3 text-sm"
                data-testid="discovery-copy-fallback"/>
            </div>}
          </div>
        </div>
        <ol className="divide-y divide-border">
          {guide.questions.map((q,index) => (
            <li key={q.id} className="p-5 sm:p-6 min-w-0 [overflow-wrap:anywhere]" data-testid={`discovery-question-${index+1}`}>
              <div className="flex gap-3">
                <span className="font-mono text-sm text-muted-foreground pt-0.5" aria-hidden="true">{String(index+1).padStart(2,"0")}</span>
                <div className="min-w-0 flex-1 space-y-3">
                  <h3 className="text-sm font-semibold text-muted-foreground">{q.focus}</h3>
                  <p className="text-base font-medium leading-relaxed" data-testid={`discovery-prompt-${index+1}`}>{q.question}</p>
                  <details className="bg-muted/40 rounded-md p-3" data-testid={`discovery-context-${index+1}`}>
                    <summary className="cursor-pointer min-h-11 flex items-center text-sm font-medium underline underline-offset-4"
                      data-testid={`discovery-toggle-${index+1}`}>Why this question · Report basis</summary>
                    <div className="space-y-2 pt-2">
                    <p className="text-sm"><strong>Why ask:</strong> {q.why}</p>
                    <p className="text-xs font-semibold">
                      {q.basis === "saved-input" ? "Client-supplied input" : q.basis === "report-inference" ? "Report inference · confirm on the call" : "Information gap · ask rather than assume"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {q.source.excerpt || "No usable finding was saved for this topic. This question fills a discovery gap."}
                    </p>
                    <Button variant="ghost" className="h-auto min-h-11 px-2 text-left whitespace-normal justify-start underline underline-offset-4"
                      onClick={() => onOpenSource(q.source)} data-testid={`discovery-source-${index+1}`}>
                      <span>{q.source.label}</span><ArrowUpRight className="h-4 w-4 shrink-0 ml-1" aria-hidden="true"/>
                    </Button>
                    </div>
                  </details>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </section>
  );
}
