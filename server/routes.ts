import type { Express } from "express";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { storage } from "./storage";
import { intakeSchema, assumptionsSchema } from "@shared/schema";
import { runPipeline } from "./pipeline";
import { missingStrategyParts, recoverBrokenStrategy, respaceProse } from "./strategy-recovery";
import { generateSwot } from "./swot";
import { generatePestel } from "./pestel";
import { generatePorters } from "./porters";
import { generateCustomerInsights } from "./customer-insights";
import type { Extraction, Competitor } from "@shared/schema";
import { runContentPlanGeneration } from "./content-pipeline";
import { requireAuth } from "./auth";
import { registerWidgetRoutes } from "./widget";
import { registerSnapshotRoutes } from "./widget-snapshot";
import {registerWidgetV2Routes,WIDGET_V2_DEFAULT} from "./widget-v2";
import { normalizeBlogCalendar } from "./blog-calendar";
import { streamContentPlanPdf, type PdfScope } from "./pdf-export";
import { parsePdfPov } from "@shared/pdf-export-options";
import { parseDeckScope, deckFilename } from "@shared/deck-export-options";
import { buildContentPlanPptx } from "./pptx-export";
import { llmJson, SCHEMA_ROI_ASSUMPTIONS } from "./llm";
import { isPerplexityConfigured, pplxAsk } from "./perplexity-search";
import { calculateRoiProjections, FALLBACK_ASSUMPTIONS, ROI_INFERENCE_SYSTEM_PROMPT } from "./roi-calc";
import type { RoiAssumptions } from "@shared/schema";
import type { ContentPlanPayload } from "@shared/schema";
import { buildDemoReport } from "./demo-report";
import { CompanyProfileError, researchAndSaveCompanyProfile } from "./company-profile";
import { currentOfferSow } from "@shared/engagement-terms";
import { parseCurrentSow } from "@shared/service-packages";
import { applyPackageCost } from "./roi-calc";
import { registerClientReportRoutes } from "./client-report";

// Defensive parse for Customer Insights JSON — same pattern as PDF export uses
// for SWOT/PESTEL. A corrupt row must not crash a whole export.
function safeParseCI(raw: string | null): any {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error("[routes] failed to parse customer_insights JSON:", err);
    return null;
  }
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // PUBLIC widget routes (/api/widget/*) — mounted BEFORE requireAuth so the
  // embeddable prospect diagnostic on brexconsulting.com works without login.
  // These endpoints intentionally never touch real client data or paid-tier
  // research; see server/widget.ts.
  registerWidgetRoutes(app);
  registerSnapshotRoutes(app);
  registerWidgetV2Routes(app);
  registerClientReportRoutes(app);

  // PUBLIC widget page — serves the standalone HTML at /excavate so it can be
  // iframed from brexconsulting.com. In production the built file lives at
  // dist/public/widget.html (copied by Vite from client/public/); in dev
  // Vite's dev middleware serves it from client/public/widget.html.
  // /widget is preserved as an alias for any pre-existing embeds.
  app.get(["/excavate", "/widget", "/widget.html", "/excavate-v1", "/excavate-v2"], async (_req, res) => {
    // Allow embedding from any origin (widget is designed for iframe use)
    res.setHeader("X-Frame-Options", "ALLOWALL");
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors *; default-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; connect-src 'self'; font-src https://fonts.gstatic.com;",
    );
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const file=_req.path==="/excavate-v1"?"widget.html":
      (_req.path==="/excavate-v2"||WIDGET_V2_DEFAULT)?"widget-v2/index.html":"widget.html";
    const candidates = [
      path.resolve(__dirname, "public", file),
      path.resolve(process.cwd(), "dist", "public", file),
      path.resolve(process.cwd(), "client", "public", file),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return res.sendFile(p);
      }
    }
    return res.status(404).send("Widget not built.");
  });

  // All /api routes below require an authenticated session.
  // Auth endpoints themselves (/api/login, /api/logout, /api/auth/status)
  // are registered in setupAuth() before this and stay unprotected.
  app.use("/api", requireAuth);

  // Config health check — which optional integrations are wired?
  app.get("/api/config-status", async (_req, res) => {
    res.json({
      perplexity: {
        configured: isPerplexityConfigured(),
      },
      anthropic: {
        configured: !!process.env.CUSTOM_CRED_API_ANTHROPIC_COM_TOKEN,
      },
    });
  });

  // Live smoke test of the Perplexity Sonar client. Returns the number
  // of citations returned for a trivial query; 0 (or configured=false)
  // means the key isn't working.
  app.get("/api/config-status/perplexity-test", async (_req, res) => {
    if (!isPerplexityConfigured()) {
      return res.json({ configured: false, ok: false, error: "PERPLEXITY_API_KEY not set" });
    }
    const result = await pplxAsk("What is the current US federal funds rate?", { maxTokens: 200 });
    if (!result) {
      return res.json({ configured: true, ok: false, error: "pplxAsk returned null — check server logs" });
    }
    res.json({
      configured: true,
      ok: true,
      citations: result.citations.length,
      answerPreview: result.answer.slice(0, 200),
      sampleCitation: result.citations[0] ?? null,
    });
  });

  // Create a new analysis and kick off the pipeline (fire-and-forget)
  app.post("/api/analyses", async (req, res) => {
    const parsed = intakeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
    }
    const created = await storage.createAnalysis(parsed.data);
    // Kick off asynchronously — do not block response
    runPipeline(created.id).catch((err) => console.error("[pipeline] fatal", err));
    res.status(201).json(created);
  });

  // Poll status / full record
  app.get("/api/analyses/:id/demo", async (req, res) => {
    const row = await storage.getAnalysis(req.params.id);
    if (!row) return res.status(404).json({ error: "Not found" });
    const plan = await storage.getContentPlanByAnalysis(row.id);
    res.setHeader("Cache-Control", "no-store");
    res.json(buildDemoReport(row, plan ?? null));
  });

  app.get("/api/analyses/:id", async (req, res) => {
    const row = await storage.getAnalysis(req.params.id);
    if (!row) return res.status(404).json({ error: "Not found" });
    const sow = parseCurrentSow(row.sow);
    res.json({ ...row, sow: sow ? JSON.stringify(currentOfferSow(sow)) : row.sow });
  });

  // List all
  app.get("/api/analyses", async (_req, res) => {
    const rows = await storage.listAnalyses();
    res.json(rows);
  });

  // Update only the introduction, never rerun strategy/frameworks/content.
  app.post("/api/analyses/:id/company-profile", async (req, res) => {
    try {
      res.json(await researchAndSaveCompanyProfile(req.params.id, storage));
    } catch (err) {
      if (err instanceof CompanyProfileError) return res.status(err.status).json({ error: err.message });
      console.error("[company-profile]", err);
      res.status(503).json({ error: "Could not complete source-backed company research. Your saved report is unchanged. Please try again." });
    }
  });

  // Update the underlying assumptions blob for an analysis.
  // Persists ONLY — the client can call the regenerate endpoint separately
  // when they want the LLM outputs re-run with the new assumptions.
  app.patch("/api/analyses/:id/assumptions", async (req, res) => {
    const existing = await storage.getAnalysis(req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    const parsed = assumptionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid assumptions", details: parsed.error.flatten() });
    }
    // Persist the parsed object; storage layer will marshal to string (SQLite) or jsonb (Supabase).
    const updated = await storage.updateAnalysis(req.params.id, {
      assumptions: JSON.stringify(parsed.data),
    } as any);
    res.json(updated);
  });

  // Regenerate the analysis with (optionally) fresh assumptions.
  // Body may include the new assumptions to persist first; if omitted we
  // reuse whatever's already saved. Re-runs the full pipeline fire-and-forget.
  app.post("/api/analyses/:id/regenerate", async (req, res) => {
    const existing = await storage.getAnalysis(req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    if (existing.status !== "done" && existing.status !== "error") {
      return res.status(400).json({ error: "Analysis is still running; wait for it to finish before regenerating" });
    }
    // Persist any assumptions passed in this request
    if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0) {
      const parsed = assumptionsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid assumptions", details: parsed.error.flatten() });
      }
      await storage.updateAnalysis(req.params.id, {
        assumptions: JSON.stringify(parsed.data),
      } as any);
    }
    // Reset stage state so the pipeline runs clean; keep the row id/assumptions
    await storage.updateAnalysis(req.params.id, {
      status: "queued",
      progress: 0,
      currentStep: "Regenerating with updated assumptions",
      errorMessage: null,
      extraction: null,
      competitors: null,
      strategy: null,
      sow: null,
      swot: null,
      pestel: null,
      porters: null,
      customerInsights: null,
    } as any);
    runPipeline(req.params.id).catch((err) => console.error("[pipeline] regenerate fatal", err));
    const updated = await storage.getAnalysis(req.params.id);
    res.status(202).json(updated);
  });

  // Repair a saved strategy whose later sections were swallowed into
  // positioningGaps (model returned the rest of the object as one string).
  // No AI call, no cost: it re-reads the saved text and touches only `strategy`.
  app.post("/api/analyses/:id/repair-strategy", async (req, res) => {
    const existing = await storage.getAnalysis(req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    if (existing.status !== "done") return res.status(400).json({ error: "Analysis must be complete before repairing strategy" });
    let current: any = null;
    try {
      current = typeof existing.strategy === "string" ? JSON.parse(existing.strategy) : existing.strategy;
    } catch {
      return res.status(422).json({ repaired: false, error: "Saved strategy is not valid JSON" });
    }
    const missingBefore = missingStrategyParts(current);
    if (missingBefore.length === 0) {
      // One-off clean-up for strategies repaired by the first version of this
      // endpoint, which dropped the space after commas. Opt-in: ?respace=1.
      if (req.query.respace === "1") {
        const { icp, ...rest } = current;
        const respaced = { icp, ...respaceProse(rest) };
        await storage.updateAnalysis(req.params.id, { strategy: JSON.stringify(respaced) } as any);
        return res.json({ repaired: true, respaced: true });
      }
      return res.json({ repaired: false, reason: "Strategy is already complete" });
    }
    const recovered = recoverBrokenStrategy(current);
    if (!recovered) {
      return res.status(422).json({ repaired: false, missing: missingBefore, error: "Could not recover from saved text; use Regenerate" });
    }
    await storage.updateAnalysis(req.params.id, { strategy: JSON.stringify(recovered) } as any);
    console.log(`[repair-strategy] ${req.params.id} recovered: ${missingBefore.join(",")}`);
    res.json({ repaired: true, recoveredParts: missingBefore });
  });

  // Regenerate ONLY the strategic frameworks (SWOT, PESTEL, Porter's, Customer
  // Insights) for an analysis whose core pipeline already succeeded. Fast retry
  // path when a transient LLM failure left the Frameworks / Buyer tabs empty.
  // Skips extraction, competitors, strategy, and SOW — they're preserved.
  app.post("/api/analyses/:id/regenerate-frameworks", async (req, res) => {
    const existing = await storage.getAnalysis(req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    if (existing.status !== "done") {
      return res.status(400).json({ error: "Analysis must be complete before retrying frameworks" });
    }
    if (!existing.extraction || !existing.competitors) {
      return res.status(400).json({ error: "Core analysis data missing; use /regenerate instead" });
    }

    const extraction = JSON.parse(existing.extraction) as Extraction;
    const competitors = JSON.parse(existing.competitors) as Competitor[];
    const wantsPestel = (existing as any).includePestel === 1 || (existing as any).includePestel === true;
    const wantsPorters = (existing as any).includePorters === 1 || (existing as any).includePorters === true;
    const wantsCI =
      (existing as any).includeCustomerInsights === 1 || (existing as any).includeCustomerInsights === true;

    // Fire and forget — client polls the analysis GET for updated fields.
    (async () => {
      const errors: string[] = [];
      let swot: any = null;
      let pestel: any = null;
      let porters: any = null;
      let ci: any = null;

      try {
        swot = await generateSwot({
          clientName: existing.clientName,
          industry: existing.industry,
          extraction,
          competitors,
          notes: existing.notes ?? "",
        });
      } catch (err: any) {
        console.error("[regen-frameworks/swot] failed:", err);
        errors.push(`SWOT: ${String(err?.message ?? err).slice(0, 200)}`);
      }

      const industry = existing.industry || swot?.industry || "General B2B";

      const [pestelR, portersR, ciR] = await Promise.all([
        wantsPestel
          ? generatePestel({ clientName: existing.clientName, industry }).catch((err) => {
              console.error("[regen-frameworks/pestel] failed:", err);
              errors.push(`PESTEL: ${String(err?.message ?? err).slice(0, 200)}`);
              return null;
            })
          : Promise.resolve(null),
        wantsPorters
          ? generatePorters({ clientName: existing.clientName, industry, competitors }).catch(
              (err) => {
                console.error("[regen-frameworks/porters] failed:", err);
                errors.push(`Porter's: ${String(err?.message ?? err).slice(0, 200)}`);
                return null;
              },
            )
          : Promise.resolve(null),
        wantsCI
          ? generateCustomerInsights({
              clientName: existing.clientName,
              industry,
              extraction,
              competitors,
              notes: existing.notes,
              brexContext: false,
            }).catch((err) => {
              console.error("[regen-frameworks/customer-insights] failed:", err);
              errors.push(`Customer Insights: ${String(err?.message ?? err).slice(0, 200)}`);
              return null;
            })
          : Promise.resolve(null),
      ]);
      pestel = pestelR;
      porters = portersR;
      ci = ciR;

      const missing: string[] = [];
      if (!swot) missing.push("SWOT");
      if (wantsPestel && !pestel) missing.push("PESTEL");
      if (wantsPorters && !porters) missing.push("Porter's");
      if (wantsCI && !ci) missing.push("Customer Insights");

      await storage.updateAnalysis(existing.id, {
        swot: swot ? JSON.stringify(swot) : null,
        pestel: pestel ? JSON.stringify(pestel) : null,
        porters: porters ? JSON.stringify(porters) : null,
        customerInsights: ci ? JSON.stringify(ci) : null,
        currentStep:
          missing.length === 0
            ? "Complete"
            : `Complete (frameworks partial — retry: ${missing.join(", ")})`,
        errorMessage: errors.length ? errors.join(" | ") : null,
      } as any);
    })().catch((err) => console.error("[regen-frameworks] fatal:", err));

    res.status(202).json({ ok: true, message: "Framework regeneration started" });
  });

  // -------- Content plan endpoints --------

  // Kick off the 12-week content plan for an analysis. Fire-and-forget.
  app.post("/api/analyses/:id/content-plan", async (req, res) => {
    const analysis = await storage.getAnalysis(req.params.id);
    if (!analysis) return res.status(404).json({ error: "Analysis not found" });
    if (analysis.status !== "done") {
      return res.status(400).json({ error: "Analysis must be completed before generating a content plan" });
    }
    // If a plan already exists AND is still active, return it
    const existing = await storage.getContentPlanByAnalysis(analysis.id);
    if (existing && existing.status !== "error") {
      return res.status(200).json(existing);
    }
    const created = await storage.createContentPlan(analysis.id);
    runContentPlanGeneration(created.id).catch((err) => console.error("[content-plan] fatal", err));
    res.status(201).json(created);
  });

  // Poll plan status
  app.get("/api/content-plans/:id", async (req, res) => {
    const row = await storage.getContentPlan(req.params.id);
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  // Get the plan (if any) attached to an analysis
  app.get("/api/analyses/:id/content-plan", async (req, res) => {
    const row = await storage.getContentPlanByAnalysis(req.params.id);
    if (!row) return res.status(404).json({ error: "No plan yet" });
    res.json(row);
  });

  // Export the plan as a branded PDF (streams the file back)
  // ?scope=full (default) | strategy | summary
  // Compute (or recompute) ROI projections for an existing plan.
  // Idempotent — pass ?force=1 to override cached projections.
  app.post("/api/content-plans/:id/roi", async (req, res) => {
    const plan = await storage.getContentPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (plan.status !== "ready" || !plan.planJson) {
      return res.status(400).json({ error: "Plan is not ready" });
    }
    const analysis = await storage.getAnalysis(plan.analysisId);
    if (!analysis) return res.status(404).json({ error: "Analysis not found" });

    let payload: ContentPlanPayload;
    try {
      payload = typeof plan.planJson === "string"
        ? (JSON.parse(plan.planJson) as ContentPlanPayload)
        : (plan.planJson as unknown as ContentPlanPayload);
    } catch {
      return res.status(500).json({ error: "Plan data is malformed" });
    }

    const force = req.query.force === "1";
    if (!force && payload.roiProjections) {
      return res.json({ roi: payload.roiProjections, cached: true });
    }

    try {
      // Brex SOW prices are program costs, never the prospect's customer revenue.
      const analysisContext = JSON.stringify({
        clientName: analysis.clientName,
        clientUrl: analysis.clientUrl,
        extraction: analysis.extraction,
        strategy: analysis.strategy,
        sow: parseCurrentSow(analysis.sow),
        competitors: analysis.competitors,
      }).slice(0, 12000);

      const roiUser = `# Client Analysis\n${analysisContext}\n\n# Content Plan Summary\n${(payload.summary ?? "").slice(0, 800)}\n\nInfer realistic ROI assumptions for this client's business. Brex package fees are costs only, not the client's average customer deal size.`;

      let assumptions: RoiAssumptions;
      try {
        assumptions = (await llmJson(
          ROI_INFERENCE_SYSTEM_PROMPT,
          roiUser,
          2000,
          SCHEMA_ROI_ASSUMPTIONS,
        )) as RoiAssumptions;
      } catch (llmErr) {
        console.error("[roi-inference] LLM failed, using fallback", llmErr);
        assumptions = FALLBACK_ASSUMPTIONS;
      }

      const projections = calculateRoiProjections(applyPackageCost(assumptions, analysis), payload);
      payload.roiProjections = projections;

      await storage.updateContentPlan(plan.id, { planJson: JSON.stringify(payload) });
      return res.json({ roi: projections, cached: false });
    } catch (err: any) {
      console.error("[roi] failed", err);
      return res.status(500).json({ error: err?.message ?? "ROI calculation failed" });
    }
  });

  // Manual-override recompute: skip the LLM entirely, take user-tuned
  // assumptions from the request body, run the deterministic calculator.
  // Body: { assumptions: Partial<RoiAssumptions> }
  // Missing fields fall back to the cached assumptions on the plan (or the
  // FALLBACK_ASSUMPTIONS if none exist). Rationale is auto-updated to note
  // manual override so the PDF/PPTX exports show it was user-tuned.
  app.post("/api/content-plans/:id/roi/recompute", async (req, res) => {
    const plan = await storage.getContentPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (plan.status !== "ready" || !plan.planJson) {
      return res.status(400).json({ error: "Plan is not ready" });
    }

    let payload: ContentPlanPayload;
    try {
      payload = typeof plan.planJson === "string"
        ? (JSON.parse(plan.planJson) as ContentPlanPayload)
        : (plan.planJson as unknown as ContentPlanPayload);
    } catch {
      return res.status(500).json({ error: "Plan data is malformed" });
    }

    const overrides = (req.body?.assumptions ?? {}) as Partial<RoiAssumptions>;
    const baseline = payload.roiProjections?.assumptions ?? FALLBACK_ASSUMPTIONS;

    // Clamp helper — keep every field inside the schema's declared range so
    // a user can't accidentally break the calculator with wild values.
    const clamp = (n: unknown, min: number, max: number, fallback: number): number => {
      const num = typeof n === "number" && Number.isFinite(n) ? n : fallback;
      return Math.min(max, Math.max(min, num));
    };

    const merged: RoiAssumptions = {
      pricingVersion: baseline.pricingVersion,
      avgDealSize: clamp(overrides.avgDealSize, 500, 10_000_000, baseline.avgDealSize),
      dealType: overrides.dealType === "acv" || overrides.dealType === "one-time"
        ? overrides.dealType
        : baseline.dealType,
      grossMargin: clamp(overrides.grossMargin, 0.1, 0.95, baseline.grossMargin),
      salesCycleDays: clamp(overrides.salesCycleDays, 7, 365, baseline.salesCycleDays),
      visitorToLeadRate: clamp(overrides.visitorToLeadRate, 0.001, 0.1, baseline.visitorToLeadRate),
      leadToMqlRate: clamp(overrides.leadToMqlRate, 0.05, 0.9, baseline.leadToMqlRate),
      mqlToSqlRate: clamp(overrides.mqlToSqlRate, 0.05, 0.9, baseline.mqlToSqlRate),
      sqlToWonRate: clamp(overrides.sqlToWonRate, 0.05, 0.6, baseline.sqlToWonRate),
      monthlyVisitorsPerPost: clamp(overrides.monthlyVisitorsPerPost, 5, 500, baseline.monthlyVisitorsPerPost),
      monthsToRank: clamp(overrides.monthsToRank, 2, 9, baseline.monthsToRank),
      contentDecayFactor: clamp(overrides.contentDecayFactor, 0.7, 0.98, baseline.contentDecayFactor),
      programCost12Mo: clamp(overrides.programCost12Mo, 20_000, 500_000, baseline.programCost12Mo),
      paidCacBaseline: clamp(overrides.paidCacBaseline, 50, 5000, baseline.paidCacBaseline),
      rationale: {
        dealSize: `Manually tuned: $${Math.round(overrides.avgDealSize ?? baseline.avgDealSize).toLocaleString()} ${overrides.dealType ?? baseline.dealType}. Original: ${baseline.rationale.dealSize}`,
        conversionRates: `Manually tuned. Original: ${baseline.rationale.conversionRates}`,
        trafficRamp: `Manually tuned. Original: ${baseline.rationale.trafficRamp}`,
        programCost: `Manually tuned: $${Math.round(overrides.programCost12Mo ?? baseline.programCost12Mo).toLocaleString()}/12mo. Original: ${baseline.rationale.programCost}`,
      },
    };

    try {
      const projections = calculateRoiProjections(merged, payload);
      payload.roiProjections = projections;
      await storage.updateContentPlan(plan.id, { planJson: JSON.stringify(payload) });
      return res.json({ roi: projections, cached: false, tuned: true });
    } catch (err: any) {
      console.error("[roi/recompute] failed", err);
      return res.status(500).json({ error: err?.message ?? "ROI recompute failed" });
    }
  });

  // Sitemap regenerate: rebuild the SEO/GEO Site Architecture async because
  // full generation can take 10+ minutes (Railway edge times out at 5min).
  // POST returns immediately with a job status; GET polls progress. When
  // running, plan.currentStep is 'Regenerating site architecture' with
  // progress 97; when done, status returns to 'ready' with progress 100.
  app.post("/api/content-plans/:id/sitemap/regenerate", async (req, res) => {
    const plan = await storage.getContentPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (plan.status !== "ready" || !plan.planJson) {
      return res.status(400).json({ error: "Plan is not ready" });
    }
    const analysis = await storage.getAnalysis(plan.analysisId);
    if (!analysis) return res.status(404).json({ error: "Analysis not found" });

    let payload: ContentPlanPayload;
    try {
      payload = typeof plan.planJson === "string"
        ? (JSON.parse(plan.planJson) as ContentPlanPayload)
        : (plan.planJson as unknown as ContentPlanPayload);
    } catch {
      return res.status(500).json({ error: "Plan data is malformed" });
    }

    // Mark as regenerating and return immediately
    await storage.updateContentPlan(plan.id, {
      status: "generating",
      progress: 97,
      currentStep: "Regenerating site architecture",
      errorMessage: null,
    });

    // Fire and forget — the async worker updates status on completion
    (async () => {
      try {
        const { generateSitemap, crossLinkContentToSitemap } = await import("./sitemap");
        const sitemap = await generateSitemap({
          analysis,
          extraction: analysis.extraction as any,
          strategy: analysis.strategy as any,
          swot: analysis.swot as any,
          porters: analysis.porters as any,
          pestel: analysis.pestel as any,
          customerInsights: analysis.customerInsights as any,
          competitors: (analysis.competitors as any) ?? [],
        });
        payload.sitemap = sitemap;
        await storage.updateContentPlan(plan.id, {
          progress: 99,
          currentStep: "Cross-linking content to sitemap",
        });
        await crossLinkContentToSitemap(payload);
        await storage.updateContentPlan(plan.id, {
          status: "ready",
          progress: 100,
          currentStep: "Ready",
          planJson: JSON.stringify(payload),
        });
        console.log(`[sitemap regenerate] ${plan.id} complete: ${sitemap.totalPages} pages`);
      } catch (err: any) {
        console.error("[sitemap regenerate] failed", err);
        // Restore plan to ready state so user isn't stuck; surface error
        await storage.updateContentPlan(plan.id, {
          status: "ready",
          progress: 100,
          currentStep: "Ready",
          errorMessage: `Sitemap regenerate failed: ${err?.message ?? String(err)}`.slice(0, 500),
        });
      }
    })().catch((e) => console.error("[sitemap regenerate] outer", e));

    return res.status(202).json({
      ok: true,
      status: "generating",
      message: "Sitemap regeneration started. Poll GET /api/content-plans/:id for status.",
    });
  });

  // Crosslink-only: re-run the cross-linker against an existing sitemap
  // without regenerating the sitemap itself. Fast (2 Claude calls, ~30s)
  // and used to fix stale blog/social ↔ sitemap mappings after prompt tweaks.
  app.post("/api/content-plans/:id/sitemap/crosslink", async (req, res) => {
    const plan = await storage.getContentPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (plan.status !== "ready" || !plan.planJson) {
      return res.status(400).json({ error: "Plan is not ready" });
    }
    let payload: ContentPlanPayload;
    try {
      payload = typeof plan.planJson === "string"
        ? (JSON.parse(plan.planJson) as ContentPlanPayload)
        : (plan.planJson as unknown as ContentPlanPayload);
    } catch {
      return res.status(500).json({ error: "Plan data is malformed" });
    }
    if (!payload.sitemap || (payload.sitemap.pages?.length ?? 0) === 0) {
      return res.status(400).json({ error: "Plan has no sitemap yet — run /sitemap/regenerate first" });
    }
    try {
      const { crossLinkContentToSitemap } = await import("./sitemap");
      await crossLinkContentToSitemap(payload);
      await storage.updateContentPlan(plan.id, { planJson: JSON.stringify(payload) });
      return res.json({
        ok: true,
        linkingSummary: payload.sitemap?.linkingSummary,
      });
    } catch (err: any) {
      console.error("[sitemap crosslink] failed", err);
      return res.status(500).json({ error: err?.message ?? "Crosslink failed" });
    }
  });

  app.get("/api/content-plans/:id/pptx", async (req, res) => {
    let scope;
    try {
      scope = parseDeckScope(req.query.scope);
    } catch {
      return res.status(400).json({ error: "Deck scope must be summary or full" });
    }
    const plan = await storage.getContentPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (plan.status !== "ready" || !plan.planJson) {
      return res.status(400).json({ error: "Plan is not ready to export" });
    }
    const analysis = await storage.getAnalysis(plan.analysisId);
    if (!analysis) return res.status(404).json({ error: "Analysis not found" });

    let payload: ContentPlanPayload;
    try {
      payload = typeof plan.planJson === "string"
        ? (JSON.parse(plan.planJson) as ContentPlanPayload)
        : (plan.planJson as unknown as ContentPlanPayload);
    } catch {
      return res.status(500).json({ error: "Plan data is malformed" });
    }

    try {
      payload.blogCalendar = normalizeBlogCalendar(payload.blogCalendar);
    } catch (error) {
      console.error(`[pptx-export] invalid calendar for ${plan.id}:`, error);
      return res.status(422).json({ error: "The blog calendar is malformed. Please regenerate the plan or contact support to recover the existing calendar." });
    }

    try {
      const buffer = await buildContentPlanPptx({
        payload,
        scope,
        clientName: analysis.clientName,
        clientUrl: analysis.clientUrl,
        swot: analysis.swot ? JSON.parse(analysis.swot) : null,
        pestel: analysis.pestel ? JSON.parse(analysis.pestel) : null,
        porters: analysis.porters ? JSON.parse(analysis.porters) : null,
        customerInsights: analysis.customerInsights ? safeParseCI(analysis.customerInsights) : null,
      });

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${deckFilename(analysis.clientName, scope)}"`,
      );
      res.setHeader("Content-Length", String(buffer.length));
      res.end(buffer);
    } catch (err) {
      console.error("[pptx-export] failed", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "PPTX generation failed" });
      } else {
        res.end();
      }
    }
  });

  app.get("/api/content-plans/:id/pdf", async (req, res) => {
    let pov;
    try {
      pov = parsePdfPov(req.query.pov);
    } catch {
      return res.status(400).json({ error: "POV must be CEO, COO, CMO, or CFO" });
    }
    const plan = await storage.getContentPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    if (plan.status !== "ready" || !plan.planJson) {
      return res.status(400).json({ error: "Plan is not ready to export" });
    }
    const analysis = await storage.getAnalysis(plan.analysisId);
    if (!analysis) return res.status(404).json({ error: "Analysis not found" });

    const rawScope = typeof req.query.scope === "string" ? req.query.scope : "full";
    const scope: PdfScope =
      rawScope === "strategy" || rawScope === "summary" ? rawScope : "full";

    let payload: ContentPlanPayload;
    try {
      payload = typeof plan.planJson === "string"
        ? (JSON.parse(plan.planJson) as ContentPlanPayload)
        : (plan.planJson as unknown as ContentPlanPayload);
    } catch {
      return res.status(500).json({ error: "Plan data is malformed" });
    }

    // Recover encoded arrays when possible, and retain the size/shape safety
    // checks before streaming. Never truncate an oversized or incomplete row.
    try {
      payload.blogCalendar = normalizeBlogCalendar(payload.blogCalendar);
    } catch (error) {
      console.error(`[pdf-export] invalid calendar for ${plan.id}:`, error);
      return res.status(422).json({ error: "The blog calendar is malformed. Please regenerate the plan or contact support to recover the existing calendar." });
    }

    try {
      streamContentPlanPdf({
        res,
        payload,
        clientName: analysis.clientName,
        clientUrl: analysis.clientUrl,
        scope,
        pov,
        executiveInput: {
          extraction: analysis.extraction,
          strategy: analysis.strategy,
          swot: analysis.swot,
          porters: analysis.porters,
          customerInsights: analysis.customerInsights,
        },
        swot: analysis.swot ? JSON.parse(analysis.swot) : null,
        pestel: analysis.pestel ? JSON.parse(analysis.pestel) : null,
        porters: analysis.porters ? JSON.parse(analysis.porters) : null,
        customerInsights: analysis.customerInsights ? safeParseCI(analysis.customerInsights) : null,
      });
    } catch (err) {
      console.error("[pdf-export] failed", err);
      // If headers already sent (stream started), we can only end the response
      if (!res.headersSent) {
        res.status(500).json({ error: "PDF generation failed" });
      } else {
        res.end();
      }
    }
  });

  // -------- Content piece endpoints --------

  // List all pieces for a plan (optionally filtered by channel)
  app.get("/api/content-plans/:id/pieces", async (req, res) => {
    const channel = typeof req.query.channel === "string" ? req.query.channel : undefined;
    const rows = await storage.listContentPiecesByPlan(req.params.id, channel);
    res.json(rows);
  });

  // Get a single piece
  app.get("/api/content-pieces/:id", async (req, res) => {
    const row = await storage.getContentPiece(req.params.id);
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  // Strategy-only review actions — approve or reject a planned entry
  app.post("/api/content-pieces/:id/approve", async (req, res) => {
    const notes = typeof req.body?.notes === "string" ? req.body.notes : null;
    const updated = await storage.updateContentPiece(req.params.id, { status: "approved", reviewNotes: notes });
    if (!updated) return res.status(404).json({ error: "Not found" });
    res.json(updated);
  });

  app.post("/api/content-pieces/:id/reject", async (req, res) => {
    const notes = typeof req.body?.notes === "string" ? req.body.notes : null;
    const updated = await storage.updateContentPiece(req.params.id, { status: "rejected", reviewNotes: notes });
    if (!updated) return res.status(404).json({ error: "Not found" });
    res.json(updated);
  });

  // Inline edit — title and review notes only (no drafts to edit in strategy mode)
  app.patch("/api/content-pieces/:id", async (req, res) => {
    const allowed: any = {};
    if (req.body?.reviewNotes !== undefined) allowed.reviewNotes = req.body.reviewNotes;
    if (req.body?.title !== undefined) allowed.title = req.body.title;
    const updated = await storage.updateContentPiece(req.params.id, allowed);
    if (!updated) return res.status(404).json({ error: "Not found" });
    res.json(updated);
  });

  return httpServer;
}
