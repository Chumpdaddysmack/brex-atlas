import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { missingStrategyParts, recoverBrokenStrategy, recoverEmbeddedFields, respaceProse } from "./strategy-recovery";
import { sanitizeLlmJson } from "./llm";

const complete = {
  icp: { summary: "s", firmographics: [], painPoints: [], buyingTriggers: [] },
  positioningGaps: ["g1, with comma", "g2"],
  messagingRecommendations: ["m1"],
  aeoRecommendations: ["a1"],
  contentPillars: [{ name: "p", description: "d", sampleTitles: ["t"] }],
  channelMix: [{ channel: "SEO", role: "r", priority: "High" }],
  quickWins: ["q1", "q2; with semicolon"],
  ninetyDayPlan: [{ phase: "Foundation", weeks: "Weeks 1-4", focus: "f", outcomes: ["o"] }],
};

// The exact failure: everything after positioningGaps arrives as one string.
function blobFrom(obj: any) {
  const { icp, positioningGaps, ...rest } = obj;
  const restJson = JSON.stringify(rest);
  return JSON.stringify(positioningGaps) + "," + restJson.slice(1, -1);
}

test("sanitizeLlmJson recovers sections embedded in positioningGaps instead of comma-splitting", () => {
  const broken = { icp: complete.icp, positioningGaps: blobFrom(complete) };
  const out = sanitizeLlmJson(broken);
  assert.deepEqual(missingStrategyParts(out), []);
  assert.deepEqual(out.positioningGaps, complete.positioningGaps);
  assert.deepEqual(out.quickWins, complete.quickWins);
  assert.deepEqual(out.ninetyDayPlan, complete.ninetyDayPlan);
});

test("ordinary delimited-list salvage is unchanged", () => {
  const out = sanitizeLlmJson({ quickWins: "a, b; c" });
  assert.deepEqual(out.quickWins, ["a", "b", "c"]);
  assert.equal(recoverEmbeddedFields("quickWins", "a, b; c"), null);
});

test("missingStrategyParts flags missing, empty and comma-split blobs", () => {
  assert.deepEqual(missingStrategyParts(complete), []);
  assert.deepEqual(missingStrategyParts({ ...complete, quickWins: [] }), ["quickWins"]);
  assert.ok(missingStrategyParts({ ...complete, positioningGaps: new Array(40).fill("x") }).includes("positioningGaps"));
  assert.ok(missingStrategyParts(null).length > 0);
});

test("recoverBrokenStrategy repairs an already-saved comma-split strategy", () => {
  const fragments = blobFrom(complete).split(/,/);
  const saved = { icp: complete.icp, positioningGaps: fragments };
  const fixed = recoverBrokenStrategy(saved)!;
  assert.deepEqual(missingStrategyParts(fixed), []);
  assert.deepEqual(fixed.messagingRecommendations, complete.messagingRecommendations);
  assert.equal(recoverBrokenStrategy(complete), null);
});

for (const name of ["pss", "shadow"]) {
  const path = `.fixtures/${name}.json`;
  test(`real saved report (${name}) is fully recovered`, { skip: !existsSync(path) }, () => {
    const saved = JSON.parse(JSON.parse(readFileSync(path, "utf8")).strategy);
    assert.ok(missingStrategyParts(saved).length > 0);
    const fixed = recoverBrokenStrategy(saved)!;
    assert.ok(fixed);
    assert.deepEqual(missingStrategyParts(fixed), []);
    assert.equal(fixed.quickWins.length, 5);
    assert.equal(fixed.ninetyDayPlan.length, 3);
    assert.ok(fixed.icp.summary.length > 50);
  });
}

test("respaceProse restores spaces after commas but leaves numbers alone", () => {
  assert.equal(respaceProse("traffic,stand up and outreach,double down"), "traffic, stand up and outreach, double down");
  assert.equal(respaceProse("Reserve a Seat — $2,295/rep"), "Reserve a Seat — $2,295/rep");
  assert.equal(respaceProse("already, spaced"), "already, spaced");
  assert.deepEqual(respaceProse({ a: ["x,y"], n: 3 }), { a: ["x, y"], n: 3 });
});

test("recovered saved strategy has normal comma spacing", { skip: !existsSync(".fixtures/pss.json") }, () => {
  const saved = JSON.parse(JSON.parse(readFileSync(".fixtures/pss.json", "utf8")).strategy);
  const fixed = recoverBrokenStrategy(saved)!;
  assert.ok(!/,[A-Za-z]/.test(JSON.stringify(fixed.quickWins.concat(fixed.messagingRecommendations, fixed.aeoRecommendations))));
  assert.ok(fixed.quickWins.some((q: string) => q.includes("$2,295")));
});
