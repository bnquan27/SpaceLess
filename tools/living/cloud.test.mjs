import test from "node:test";
import assert from "node:assert/strict";
import {compare, openBudget, reserve, routing, parseDecision} from "./cloud.mjs";

const env = {LIVING_CONFIRMED_FREE:"yes", LIVING_SYNTHETIC_ONLY:"yes", CLOUDFLARE_ACCOUNT_ID:"a".repeat(32), CLOUDFLARE_API_TOKEN:"fixture"};
const rows = [{messages:["Đi ăn trưa nhé?"], author:"hidden-author",expected:{action:"create"}}];
const base = [{route:"cloud",candidate:false,source:0,scenario:"meal",action:"create"}];

test("no network with missing attestation or filtered rows",async()=>{
  const db=openBudget(":memory:");
  let calls=0;
  const request=()=>calls++;
  for(const k of Object.keys(env)) {
    await assert.rejects(compare(rows,base,"gpt",db,{...env,[k]:""},request),/disabled/);
  }
  await compare(rows,[{...base[0],route:"local"}],"gemma",db,env,request);
  for (const route of ["blocked",undefined]) {
    await compare(rows,[{...base[0],route,candidate:true}],"gemma",db,env,request);
  }
  assert.equal(calls,0);
  db.close();
});

test("reservations hold for timeouts, invalid usage and failed status",async()=>{
  const db=openBudget(":memory:");
  for(const request of [async()=>{throw new Error("timeout")}, async()=>new Response(null,{status:429}), async()=>Response.json({success:true,result:{}})]) {
    db.exec("DELETE FROM calls");
    await assert.rejects(compare(rows,base,"gpt",db,env,request));
    assert.ok(db.prepare("SELECT cost FROM calls").get().cost>0);
  }
  db.close();
});

test("UTC daily boundary and 18h local reserve for room and total",()=>{
  const db=openBudget(":memory:");
  const morning=new Date("2026-12-16T10:59:00Z"), night=new Date("2026-12-16T11:00:00Z");
  for(let i=0;i<20;i++) reserve(db,i,200000,morning);
  assert.throws(()=>reserve(db,20,1,morning));
  reserve(db,0,200000,night);
  assert.throws(()=>reserve(db,0,1,night));
  reserve(db,0,200000,new Date("2026-12-17T00:00:00Z"));
  db.close();
});

test("no labels transmitted, measured usage, resumable, invalid decisions fail closed",async()=>{
  const db=openBudget(":memory:");
  const request=async(url,{body})=>{
    assert.ok(!body.includes("hidden-author"));
    assert.deepEqual(JSON.parse(JSON.parse(body).messages[1].content),rows[0].messages);
    return Response.json({success:true,result:{response:'{"scenario":"meal","action":"conflict","source":0}',usage:{prompt_tokens:1000,completion_tokens:400,neurons:29.0912}}});
  };
  const first=await compare(rows,base,"gpt",db,env,request);
  assert.equal(first.stats.reportedNeurons,29.0912);
  assert.equal(first.stats.estimatedNeurons,29.092);
  assert.equal(first.predictions[0].action,"conflict");
  const second=await compare(rows,base,"gpt",db,env,()=>assert.fail());
  assert.equal(second.stats.cached,1);
  assert.equal(second.stats.estimatedNeurons,0);
  assert.equal(second.stats.calls,0);
  assert.equal(second.stats.reportedNeurons,null);
  const bad=await compare(rows,base,"gemma",db,env,async()=>Response.json({
    success:true,result:{response:"{}",usage:{prompt_tokens:200,completion_tokens:20}},
  }));
  assert.deepEqual(bad.predictions,[null]);
  assert.equal(bad.stats.invalid,1);
  for(const response of ["bad JSON",'{"source":42,"action":"ignore","scenario":"none"}','{"source":0,"action":"create","scenario":"none"}']) {
    assert.equal(parseDecision({response},0),null);
  }
  db.close();
});

test("selection counts missed positives and distinguishes blocked rows",()=>{
  const r={messages:["x"],expected:{scenario:"meal",action:"create",source:0}};
  const summary=routing([r,r,r],[{...base[0],route:"local"},{...base[0],route:"blocked"},{...base[0],action:"ignore"}]);
  assert.equal(summary.selected,1);
  assert.equal(summary.caught,1);
  assert.equal(summary.errors,1);
  assert.ok(summary.coldReservations.gpt>summary.coldReservations.gemma);
});

test("high confidence update precision and recall count abstentions separately",()=>{
  const p={...base[0],action:"update",route:"local",confidence:"high",reason:"supported_update"};
  const row={messages:["x"],expected:p};
  const low={...p,route:"cloud",confidence:"low",reason:"missing_state"};
  const {highConfidenceUpdates:m,updateEvidence}=routing([row,rows[0],row],[p,p,low]);
  assert.equal(m.accepted,2);
  assert.equal(m.wrong,1);
  assert.equal(m.precision,50);
  assert.equal(m.recall,50);
  assert.ok(m.precision95.lower<50 && m.precision95.upper>50);
  assert.equal(updateEvidence.missing_state.exact,1);
  assert.equal(routing([row],[low]).highConfidenceUpdates.precision,null);
});
