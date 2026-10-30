# Native Growth Investment Brief integration

Private branch only. No production deployment, DB writes, email or alert changes.

## Report to Brief
- Open a completed main report; its header offers Generate Growth Investment Brief.
- Clicking opens that analysis's Brief, assembled from its saved analysis and latest saved content plan.
- No model calls, new assumptions, duplicated saved model or financial recomputation.
- Incomplete reports and Demo mode cannot reveal a full-data Brief.

## Brief to report
- Return to report opens the same analysis.
- Goal and budget open visible report inputs.
- Recommendation and delivery sequence open the SOW phases.
- Channels opens Strategy, expands full strategy and scrolls to channel mix.
- Financials opens Content Studio with ROI Projections selected; no automatic recomputation.
- Approval opens SOW terms. Competitors opens Overview and expands competitive analysis.
- Check actual destination content, selected tab and expanded section, not just URL.
- Cold navigation, browser Back, keyboard and mobile work.

## Preserve existing flows
- Main report Overview, Strategy, SOW, Frameworks and Buyer tabs.
- Report visual controls and supporting details.
- Content Studio ROI, sitemap and channel tabs; export/edit controls remain unchanged in production.
- Existing auth gate, history, demo boundary and report sharing unchanged.
- Private preview is restricted to MG Financial; write endpoints are unavailable.

## Source consistency and failures
- Query keys and route carry current analysis ID; no fixed company in production code.
- Re-read on open/focus, every 60 seconds while visible and on Refresh.
- Missing latest plan means missing figures, not an older model or zero.
- Failed refresh shows stale warning; initial failure shows retry.
- Test another analysis fixture, malformed model, pending latest plan and unauthorized response.

## Retained widget baseline (prior release; not changed by this integration)

- Homepage embeds `/widget` and serves Growth Snapshot V2; `/widget.html` and `/excavate` are aliases. V1 remains `/excavate-v1`.
- V2 collects website, name, company email, revenue and four answers. It returns self-reported readiness, an inquiry receipt, research progress and cited findings.
- Unknown answers stay Pending; no inferred service-tier recommendation. Retry preserves receipt/answers; Edit cancels prior work.
- Copy link, download text and saved results remain available without contact details. Permission checkboxes start unchecked. Requested email and promotional permission stay separate.
- Discuss My Growth Snapshot uses the established HubSpot meeting page.
- Market/strength/competitor/strategy evidence rules remain unchanged. Existing ready snapshots survive a failed optional research refresh.
- Prior release verified V1 fallback, public homepage embed, unchanged workflow enrollment and zero additional test emails. Those delivery checks are historical, not claimed as rerun for this report-only change.
- No widget, email, notification, capture, workflow, report-sharing, pricing or export-generation modules are modified by this integration.
