# Report-native Growth Investment Brief

## Scope and release state

Local feature branch only, based on production 70de86e. No remote push or Railway deployment yet.
The existing private Growth Investment Brief preview now demonstrates the actual main report and native Brief route using MG Financial-only, read-only source access.

## Cause and correction

The previous preview used pathname report URLs for a hash-router app and source buttons opened informational dialogs rather than report destinations. The prior link check observed a popup URL, not the rendered report. New tests require the correct selected tab and visible target content.

## Passed checks

- TypeScript check and full production client/server build.
- Seventeen synthetic projection tests: exact saved values, second company, no recalculation, zero/null distinction, incomplete report, absent/pending/malformed model and cross-report model rejection.
- Actual MG Financial source: cost $87,000 and saved 2.99x multiple unchanged. The Brief does not relabel the multiple as net ROI.
- Main report's Generate Growth Investment Brief button opens its own report-specific Brief.
- All eight source destinations passed locally and in a fresh hosted context: goal, budget, recommendation, channels, roadmap, approval, competitors and financial model.
- Correct tab selected and target visible; collapsed strategy/competitor detail expands. Targets scroll into view below the header.
- Full-report return, browser Back, manual refresh, five report tabs and positioning visual control.
- Mobile 375px and desktop 1440px reviewed; no Brief overflow, overlapping content or clipping.
- Failed-refresh stale state, recovery, missing/latest-pending model, second-company rendering, auth/login and Demo guard.
- Actual sixty-second automatic refresh observed with a changing source fixture. No production values were modified for tests.
- No new JavaScript page errors or POST/PUT/PATCH/DELETE during the report-to-Brief and all source-link flows.
- Private adapter rejects writes, other analysis IDs and query injection.
- Hosted sandboxed opaque iframe passed main report → Brief → View model → visible ROI tab, including the second financial link.
- Hosted private connector reads continued through server age 611 seconds without restart, beyond the initial ten-minute credential lifetime.

## Limits

The private adapter is not production authentication and is not deployed to Railway. Production uses the existing session-protected APIs unchanged. No database migrations or mutations, AI generation, prospect emails, internal alerts or widget changes.
Export generation, report publication and edits are deliberately unavailable in the private adapter and were not exercised against production.
An early fake-clock QA attempt missed already-mounted timers; the successful polling check used real elapsed time instead.
Existing build warnings concern the PostCSS plugin and large bundle; builds succeed.
