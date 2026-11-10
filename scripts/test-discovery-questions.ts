import assert from "node:assert/strict";
import { buildDiscoveryGuide, discoveryGuideText } from "../shared/discovery-questions";
import type { Analysis } from "../shared/schema";

const base: Analysis = {
  id:"fixture-report", clientName:"Example Manufacturing", clientUrl:"https://example.test",
  status:"done", progress:100, createdAt:0, currentStep:null, errorMessage:null,
  industry:null, revenueBand:null, notes:null, budgetBand:"$15K-$30K/mo",
  goals:"Grow qualified sales by 20% in 12 months",
  assumptions:null, includePestel:0, includePorters:0, includeCustomerInsights:0,
  extraction:JSON.stringify({positioningStatement:"Custom parts for equipment makers"}),
  strategy:JSON.stringify({
    positioningGaps:["Undefined category promise"],
    channelMix:[{channel:"Organic social",priority:"Low",role:"Awareness"},
      {channel:"Google Search",priority:"High",role:"Capture high-intent demand"}],
    quickWins:["Evaluate Northstar Industrial's differentiation"],
    ninetyDayPlan:[{phase:"Foundation",weeks:"Weeks 1-4",focus:"Validate the best customer segment",
      rationale:{citations:["W2"]}}],
  }),
  swot:JSON.stringify({weaknesses:[
    {id:"W1",title:"Minor content gap",evidence:"Low priority"},
    {id:"W2",title:"Unclear high-value customer segment",evidence:"Multiple audiences appear in the report"},
  ]}),
  competitors:JSON.stringify([{name:"Other Parts",positioning:"Fast production"},
    {name:"Northstar Industrial",positioning:"Specialist equipment parts"}]),
  sow:JSON.stringify({phases:[]}), pestel:null, porters:null, customerInsights:null,
};
let count = 0;
function test(label: string, run: () => void) { run(); count++; console.log(`PASS ${label}`); }
test("exactly five distinct questions for completed report",()=>{
  const g=buildDiscoveryGuide(base);
  assert.equal(g.questions.length,5);
  assert.equal(new Set(g.questions.map(q=>q.id)).size,5);
  assert.equal(new Set(g.questions.map(q=>q.question)).size,5);
});
test("non-complete report withheld",()=>{
  for(const status of ["queued","strategy","error"]) assert.equal(buildDiscoveryGuide({...base,status}).questions.length,0);
});
test("quoted goal comes from intake",()=>{
  const q=buildDiscoveryGuide(base).questions[0];
  assert.ok(q.question.includes(base.goals!)); assert.equal(q.basis,"saved-input");
});
test("roadmap-cited weakness outranks source order",()=>{
  const q=buildDiscoveryGuide(base).questions[1];
  assert.ok(q.question.includes("Unclear high-value")); assert.ok(q.source.label.includes("W2"));
  assert.ok(q.question.includes("support or contradict"));
});
test("competitor relevance wins and competitor match is a question",()=>{
  const q=buildDiscoveryGuide(base).questions[2];
  assert.ok(q.question.startsWith("Does Northstar Industrial actually"));
  assert.ok(!q.question.includes("Other Parts")); assert.equal(q.basis,"report-inference");
});
test("high-priority channel selected without assuming existing spend",()=>{
  const q=buildDiscoveryGuide(base).questions[3];
  assert.ok(q.question.includes("Google Search")); assert.ok(q.question.includes("if any"));
});
test("execution question refers to report plan without inferring staff",()=>{
  const q=buildDiscoveryGuide(base).questions[4];
  assert.ok(q.question.includes("Validate the best customer segment"));
  assert.ok(q.question.includes("who could own"));
});
test("all-null old report yields labeled gaps, not fabricated research",()=>{
  const g=buildDiscoveryGuide({...base,goals:null,extraction:null,strategy:null,swot:null,competitors:null,sow:null});
  assert.equal(g.questions.length,5);
  assert.ok(g.questions.every(q=>q.basis==="information-gap"));
  assert.ok(!discoveryGuideText(g).includes("Northstar"));
});
test("malformed JSON and malformed lists never throw",()=>{
  for(const invalid of ["{broken","null","[]","5",JSON.stringify({weaknesses:"oops",channelMix:{},ninetyDayPlan:[null],positioningGaps:[{},2]})]) {
    const g=buildDiscoveryGuide({...base,strategy:invalid,swot:invalid,competitors:invalid,sow:invalid,extraction:invalid});
    assert.equal(g.questions.length,5); assert.ok(!JSON.stringify(g).includes("[object Object]"));
  }
});
test("unknown placeholders remain information gaps",()=>{
  assert.equal(buildDiscoveryGuide({...base,goals:"Not provided"}).questions[0].basis,"information-gap");
});
test("company switching cannot reuse previous company facts",()=>{
  const g=buildDiscoveryGuide({...base,clientName:"Second Client",goals:null,strategy:null,swot:null,competitors:null,sow:null,extraction:null});
  assert.equal(g.company,"Second Client");
  assert.ok(!discoveryGuideText(g).includes("Example Manufacturing"));
});
test("saved edits immediately change derived questions",()=>{
  assert.ok(buildDiscoveryGuide({...base,goals:"Improve retention"}).questions[0].question.includes("Improve retention"));
});
test("source report is never mutated",()=>{
  const before=JSON.stringify(base); buildDiscoveryGuide(base); assert.equal(JSON.stringify(base),before);
});
test("long, marked-up text bounded and HTML stripped",()=>{
  const g=buildDiscoveryGuide({...base,goals:"<script>alert(1)</script> **Very long** "+ "goal ".repeat(300)});
  assert.ok(!g.questions[0].question.includes("<script>"));
  assert.ok(g.questions[0].question.length<400);
  assert.ok(g.questions[0].source.excerpt!.endsWith("…"));
});
test("self is not selected as a competitor",()=>{
  const g=buildDiscoveryGuide({...base,competitors:JSON.stringify([{name:base.clientName}])});
  assert.equal(g.questions[2].basis,"information-gap");
});
test("copy includes source, caveat and all five questions",()=>{
  const text=discoveryGuideText(buildDiscoveryGuide(base));
  assert.equal((text.match(/Report basis:/g)||[]).length,5);
  assert.ok(text.includes("client confirmation"));
});
console.log(`${count} discovery-guide tests passed`);
