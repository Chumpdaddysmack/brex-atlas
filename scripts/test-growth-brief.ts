import assert from "node:assert/strict";
import {buildGrowthInvestmentBrief} from "../shared/growth-investment-brief";
// Synthetic fixtures only: client report data is never committed to source control.
const analysis = {
  id:"example-report",clientName:"Example Company",status:"done",goals:"Grow sales 15% ",
  budgetBand:"$10K-$20K/mo",strategy:{channelMix:[{channel:"SEO",priority:"High"}]},
  sow:{phases:[{name:"On-ramp",weeks:"Months 1-3",deliverables:["Clarify the positioning"]}]},
  competitors:[{name:"Example Competitor"}],
} as any;
const plan = {
  analysisId:analysis.id,status:"ready",planJson:{roiProjections:{
    assumptions:{programCost12Mo:100000},outcomes:{totalGrossProfit:240000,roiMultiple:2.4}
  }}
} as any;
const data=buildGrowthInvestmentBrief(analysis,plan);
assert.equal(data.programCost,100000);assert.equal(data.multiple,2.4);
assert.equal(data.goal,analysis.goals.trim());assert.equal(data.budget,analysis.budgetBand.trim());
assert.equal(data.recommendation,analysis.sow.phases[0].deliverables[0]);
assert.equal(data.phases.length,analysis.sow.phases.length);
assert.equal(buildGrowthInvestmentBrief(analysis,null).programCost,null);
assert.equal(buildGrowthInvestmentBrief(analysis,{...plan,status:"generating"}).grossProfit,null);
assert.equal(buildGrowthInvestmentBrief(analysis,{...plan,planJson:{}}).multiple,null);
assert.throws(()=>buildGrowthInvestmentBrief(analysis,{...plan,analysisId:"other"}));
assert.throws(()=>buildGrowthInvestmentBrief({...analysis,status:"generating"},plan));
assert.throws(()=>buildGrowthInvestmentBrief(analysis,{...plan,planJson:"bad json"}));
const other={...analysis,id:"other",clientName:"Another company",goals:"Grow recurring revenue 12%",budgetBand:"Custom"};
const different=buildGrowthInvestmentBrief(other,{...plan,analysisId:"other",planJson:{roiProjections:{assumptions:{programCost12Mo:12345},outcomes:{roiMultiple:1.2345}}}});
assert.equal(different.company,"Another company");assert.equal(different.programCost,12345);
assert.equal(different.multiple,1.2345);assert.equal(different.goal,other.goals);
assert.equal(buildGrowthInvestmentBrief(analysis,{...plan,planJson:{roiProjections:{assumptions:{programCost12Mo:0},outcomes:{roiMultiple:0}}}}).programCost,0);
console.log("PASS: 17 source-lineage, missing-model, identity, malformed-source and no-recalculation checks.");
