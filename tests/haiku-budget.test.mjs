import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDeployHandler} from '../lib/deploy-context.mjs';
import {handler} from '../lib/live.mjs';
import {HAIKU_ID as H,HAIKU_PRICE_REV,HAIKU_RESERVE,HAIKU_MAX_INPUT,HAIKU_MAX_OUTPUT,haikuMicroUsd,haikuUsage} from '../lib/haiku-budget.mjs';
import {verifyReceipt} from '../lib/run-receipts.mjs';

const proof='f'.repeat(64),G='openai/gpt-oss-120b',hold='12345678-1234-4234-a234-123456789012',
 PROD={deploy:{context:'production',published:true}},path='https://prod.invalid/api/quiz-live-check',now=()=>Date.UTC(2026,11,18,12);
const env={QA_LIVE_ENABLED:'true',QA_PRODUCTION_LIVE_ENABLED:'true',QA_PUBLIC_GUEST_ENABLED:'true',QA_PUBLIC_GUEST_RPC_SECRET:proof,
 QA_CONFIRMED_FREE_MODELS:G,QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_FOR_LOCAL_ONLY_69',GROQ_GPT_OSS_API_KEY_1:'fake_groq_01',
 QA_HAIKU_PAID_ENABLED:'true',OPENROUTER_PAID_API_KEY_1:'fake_or_paid_01',QA_RUNS_HISTORY_ENABLED:'true'};
const source={id:'q1',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:true},{id:'b',text:'Blueberry',correct:false}]};
const target={...source,question:'Какой фрукт жёлтый, когда созревает?'};
const body={source,target,mode:'single',model_id:H,allow_paid:false};
const req=(p=body)=>new Request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
const verdict={id:'q1',verdict:'check',issue_type:'word_repeat_giveaway',explanation:'The Russian stem echoes the keyed option.'};
const usage={prompt_tokens:6000,completion_tokens:800,total_tokens:6800};

function rig({e={},reservation={status:'reserved',id:hold},reserveStatus=200,provider='ok',providerUsage=usage,settleThrows=false}={}){
 const wire=[];
 const io=async(u,o)=>{
  wire.push([u,o]);
  if(u.endsWith('/reserve_quiz_qa_haiku'))return Response.json(reservation,{status:reserveStatus});
  if(u.endsWith('/settle_quiz_qa_haiku')){if(settleThrows)throw new TypeError('down');return Response.json(true);}
  if(u.endsWith('/claim_quiz_qa_public_guest'))return Response.json('allow');
  if(provider==='timeout')throw new DOMException('timeout','TimeoutError');
  if(provider==='500')return Response.json({error:{message:'x'}},{status:500});
  if(provider==='garbage')return Response.json({usage:providerUsage,choices:[{finish_reason:'stop',message:{content:'not json'}}]});
  return Response.json({model:H,usage:providerUsage,choices:[{finish_reason:'stop',message:{content:JSON.stringify(verdict)}}]});
 };
 return {wire,run:makeDeployHandler({env:{...env,...e},now,factory:({env})=>handler({env,io,clock:()=>0,wall:now,sleep:async()=>{}})})};
}
const sent=w=>JSON.parse(w[1].body);

test('price constants and usage parsing',()=>{
 assert.equal(HAIKU_PRICE_REV,'haiku-5.5-or-1218-in010-out050');
 assert.equal(HAIKU_RESERVE,3687);assert.equal(haikuMicroUsd(6000,800),1000);assert.equal(haikuMicroUsd(1,1),1);
 assert.deepEqual(haikuUsage({usage}),{input_tokens:6000,output_tokens:800,cost_micro_usd:null});
 assert.equal(haikuUsage({usage:{...usage,cost:0.0011}}).cost_micro_usd,1100);
 for(const u of [null,{prompt_tokens:'1',completion_tokens:1},{prompt_tokens:-1,completion_tokens:1},{prompt_tokens:1}])assert.equal(haikuUsage({usage:u}),null);
});

test('GET lists Haiku as available and paid only behind the flag and key; history flag follows env',async()=>{
 const on=await (await rig().run(new Request(path),PROD)).json();
 assert.deepEqual(on.models.filter(m=>m.available).map(m=>m.id),[G,H]);assert.equal(on.models.find(m=>m.id===H).paid,true);assert.equal(on.history,true);
 for(const e of [{QA_HAIKU_PAID_ENABLED:'false'},{OPENROUTER_PAID_API_KEY_1:''},{OPENROUTER_PAID_API_KEY_1:undefined}]){
  const s=await (await rig({e}).run(new Request(path),PROD)).json();
  assert.equal(s.models.find(m=>m.id===H).available,false);
 }
 // Listing Haiku as a "free" model never enables it without the paid flag.
 const s=await (await rig({e:{QA_HAIKU_PAID_ENABLED:'false',QA_CONFIRMED_FREE_MODELS:G+','+H}}).run(new Request(path),PROD)).json();
 assert.equal(s.models.find(m=>m.id===H).available,false);
 // Haiku alone (no free model) is enough to go live.
 const only=await (await rig({e:{QA_CONFIRMED_FREE_MODELS:''}}).run(new Request(path),PROD)).json();
 assert.deepEqual(only.models.filter(m=>m.available).map(m=>m.id),[H]);
 // Previews never get Haiku.
 const prev=await (await rig().run(new Request(path),{deploy:{context:'deploy-preview'}})).json();
 assert.equal(prev.enabled,false);
});

test('reserve before, one bounded dispatch, settle actual tokens after, signed receipt returned',async()=>{
 const x=rig(),r=await x.run(req(),PROD),d=await r.json();
 assert.equal(r.status,200);assert.equal(d.result.verdict,'check');
 assert.equal(x.wire.length,3);
 assert.match(x.wire[0][0],/\/rpc\/reserve_quiz_qa_haiku$/);assert.deepEqual(sent(x.wire[0]),{server_proof:proof,revision:HAIKU_PRICE_REV});
 assert.equal(x.wire[1][0],'https://openrouter.ai/api/v1/chat/completions');
 assert.equal(x.wire[1][1].headers.Authorization,'Bearer fake_or_paid_01');assert.equal(sent(x.wire[1]).max_tokens,HAIKU_MAX_OUTPUT);
 assert.match(x.wire[2][0],/\/rpc\/settle_quiz_qa_haiku$/);
 assert.deepEqual(sent(x.wire[2]),{server_proof:proof,reservation_id:hold,input_tokens:6000,output_tokens:800,cost_micro_usd:null});
 assert.ok(!x.wire.some(w=>/claim_quiz_qa_public_guest/.test(w[0])),'no 12/day guest counter for Haiku');
 const p=verifyReceipt(proof,d.receipt,now());
 assert.equal(p.h,hold);assert.equal(p.m,H);assert.equal(p.q,'q1');assert.equal(p.v,'check');assert.equal(p.t,'word_repeat_giveaway');
 assert.equal(verifyReceipt('0'.repeat(64),d.receipt,now()),null);
 assert.ok(!JSON.stringify(d).includes(proof));
});

test('settles on failure: full hold when usage is unknown, actual usage when reported, release when nothing dispatched',async()=>{
 for(const provider of ['timeout','500']){
  const x=rig({provider}),r=await x.run(req(),PROD);
  assert.equal(r.status,502);assert.equal(x.wire.length,3);
  assert.deepEqual(sent(x.wire[2]),{server_proof:proof,reservation_id:hold,input_tokens:HAIKU_MAX_INPUT,output_tokens:HAIKU_MAX_OUTPUT,cost_micro_usd:null});
  assert.equal((await r.json()).receipt,undefined);
 }
 const g=rig({provider:'garbage',providerUsage:{...usage,cost:0.002}}),gr=await g.run(req(),PROD);
 assert.equal(gr.status,502);assert.deepEqual(sent(g.wire[2]),{server_proof:proof,reservation_id:hold,input_tokens:6000,output_tokens:800,cost_micro_usd:2000});
 // Oversize input is refused before any provider call and the hold is released.
 const long='x'.repeat(3900),big={...body,source:{...source,question:long,options:source.options.map(o=>({...o,text:long}))},target:{...target,question:long,options:target.options.map(o=>({...o,text:long}))}};
 const b=rig(),br=await b.run(req(big),PROD);
 assert.equal(br.status,502);assert.equal((await br.json()).error,'input_too_large');
 assert.equal(b.wire.length,2);assert.deepEqual(sent(b.wire[1]),{server_proof:proof,reservation_id:hold,input_tokens:0,output_tokens:0,cost_micro_usd:null});
 // A failing settle RPC leaves the full hold in place but does not break the response.
 const s=rig({settleThrows:true}),sr=await s.run(req(),PROD);assert.equal(sr.status,200);
});

test('budget exhausted, burst limit, denied or unreachable Supabase: fail closed before any provider call',async()=>{
 for(const [opts,status,error] of [[{reservation:{status:'budget'}},429,'demo_budget_exhausted'],[{reservation:{status:'limit'}},429,'haiku_rate_limit'],
   [{reservation:{status:'deny'}},503,'paid_budget_unavailable'],[{reserveStatus:404},503,'paid_budget_unavailable'],[{reservation:{status:'reserved',id:'nope'}},503,'paid_budget_unavailable']]){
  const x=rig(opts),r=await x.run(req(),PROD);
  assert.equal(r.status,status);assert.equal((await r.json()).error,error);
  assert.equal(x.wire.length,1);assert.match(x.wire[0][0],/reserve_quiz_qa_haiku$/);
 }
 const down=makeDeployHandler({env,now,factory:({env})=>handler({env,io:async()=>{throw new TypeError('offline')},clock:()=>0,wall:now})});
 const r=await down(req(),PROD);assert.equal(r.status,503);
});

test('20 sequential Check-all requests are all reserved and settled (no daily count or cooldown)',async()=>{
 const x=rig();
 for(let i=0;i<20;i++)assert.equal((await x.run(req(),PROD)).status,200);
 assert.equal(x.wire.filter(w=>/reserve_quiz_qa_haiku$/.test(w[0])).length,20);
 assert.equal(x.wire.filter(w=>/settle_quiz_qa_haiku$/.test(w[0])).length,20);
});

test('free routes keep the shared guest claim and never touch the Haiku budget',async()=>{
 const x=rig(),r=await x.run(req({...body,model_id:G}),PROD);
 assert.equal(r.status,200);assert.match(x.wire[0][0],/claim_quiz_qa_public_guest$/);
 assert.ok(!x.wire.some(w=>/haiku/.test(w[0])));assert.equal((await r.json()).receipt,undefined);
});
