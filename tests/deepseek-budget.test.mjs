import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDeployHandler} from '../lib/deploy-context.mjs';
import {handler} from '../lib/live.mjs';
import {DEEPSEEK_RESERVE,DEEPSEEK_PRICE_REV,DEEPSEEK_ID,pricedUsage} from '../lib/deepseek-budget.mjs';

const now=()=>Date.UTC(2026,11,17,15),D=DEEPSEEK_ID,G='openai/gpt-oss-120b',proof='f'.repeat(64),
 PROD={deploy:{context:'production',published:true}},path='https://prod.invalid/api/quiz-live-check',hold='12345678-1234-4234-a234-123456789012';
const env={QA_LIVE_ENABLED:'true',QA_PRODUCTION_LIVE_ENABLED:'true',QA_PUBLIC_GUEST_ENABLED:'true',
 QA_PUBLIC_GUEST_RPC_SECRET:proof,QA_CONFIRMED_FREE_MODELS:G,QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_FOR_LOCAL_ONLY_69',
 QA_DEEPSEEK_PAID_ENABLED:'true',QA_DEEPSEEK_LIFETIME_MICRO_USD:'650000',QA_DEEPSEEK_PRICE_REV:DEEPSEEK_PRICE_REV,
 QA_DEEPSEEK_PRICE_VALID_UNTIL:'2026-12-17T19:00:00Z',DEEPSEEK_API_KEY_1:'fake_deepseek_01',GROQ_GPT_OSS_API_KEY_1:'fake_groq_01'};
const source={id:'q1',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}]};
const target={...source,question:'Какой фрукт жёлтый, когда созревает?'};
const body={source,target,mode:'single',model_id:D,allow_paid:true};
const req=(p=body)=>new Request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
const usage={prompt_tokens:1500,completion_tokens:90,total_tokens:1590};
const valid={id:'q1',status:'proposed',candidate_option_id:'a',reason:'Bananas are yellow when ripe.',
 source_evidence:{stem_quote:'yellow when ripe',option_quote:'Banana'},
 translation:{id:'q1',verdict:'ok',issue_type:'none',explanation:'Both versions test the same fact.'}};
function rig({e={},reservation={status:'reserved',id:hold},reserveStatus=200,responseCode=200,providerModel=D,providerUsage=usage,timeOut=false,schema=valid,settleStatus=200,clock=now}={}){
 const wire=[],reads=[];
 const src=new Proxy({...env,...e},{get(o,k){reads.push(k);if(k==='DEEPSEEK_API_KEY_2')throw Error('Should not read slot two');return o[k];}});
 const io=async(u,o)=>{
  wire.push([u,o]);
  if(u.endsWith('/reserve_quiz_qa_deepseek'))return Response.json(reservation,{status:reserveStatus});
  if(u.endsWith('/settle_quiz_qa_deepseek'))return Response.json(settleStatus===200,{status:settleStatus});
  if(u.endsWith('/claim_quiz_qa_public_guest'))return Response.json('allow');
  if(timeOut)throw new DOMException('timeout','TimeoutError');
  if(responseCode!==200)return Response.json({error:{message:'private provider body MUST NOT LEAK'}},{status:responseCode});
  const issued=JSON.parse(o.body),q=JSON.parse(issued.messages.at(-1).content);
  return Response.json({model:providerModel,usage:providerUsage,choices:[{finish_reason:'stop',message:{content:JSON.stringify(q.id?valid.translation:schema)}}]});
 };
 return {wire,reads,run:makeDeployHandler({env:src,now:clock,factory:({env})=>handler({env,io,clock:()=>0,wall:clock,sleep:()=>{throw Error('no paid retry')}})})};
}
test('priced maximum and valid official usage; invalid totals/model/limits never release',()=>{
 assert.equal(DEEPSEEK_RESERVE,315893);
 const a={model:D,usage,choices:[{message:{}}]};
 assert.deepEqual(pricedUsage(a),{input_tokens:1500,output_tokens:90});
 for(const u of [{...usage,total_tokens:12},{...usage,prompt_tokens:1048577},{...usage,completion_tokens:1101},{...usage,prompt_tokens:'1500'},null]){
  assert.equal(pricedUsage({...a,usage:u}),null);
 }
 assert.equal(pricedUsage({...a,model:'deepseek-v4-pro'}),null);
 assert.equal(pricedUsage({...a,choices:[{message:{tool_calls:[{}]}}]}),null);
});
test('paid path reserves first, makes one bounded call, settles verified usage only once',async()=>{
 const x=rig(),r=await x.run(req(),PROD);assert.equal(r.status,200);const d=await r.json();
 assert.equal(d.result.verdict,'ok');assert.equal(d.meta.model_used,D);assert.equal(d.meta.http_attempts,1);
 assert.equal(x.wire.length,3);
 assert.match(x.wire[0][0],/reserve_quiz_qa_deepseek$/);
 const {authorized_cap,revision}=JSON.parse(x.wire[0][1].body);assert.equal(authorized_cap,650000);assert.equal(revision,DEEPSEEK_PRICE_REV);
 assert.equal(x.wire[1][0],'https://api.deepseek.com/chat/completions');
 const p=JSON.parse(x.wire[1][1].body);assert.equal(p.max_tokens,1100);assert.equal(p.model,D);assert.equal(p.thinking.type,'disabled');assert.equal(p.tools,undefined);
 assert.deepEqual(JSON.parse(x.wire[2][1].body),{server_proof:proof,reservation_id:hold,input_tokens:1500,output_tokens:90});
 assert.ok(!JSON.stringify(d).includes(proof));
});
test('absent authorization, stale or invalid cap, explicit paid consent, and Auto never dispatch',async()=>{
 for(const e of [{QA_DEEPSEEK_PAID_ENABLED:'false'}, {QA_DEEPSEEK_LIFETIME_MICRO_USD:''},{QA_DEEPSEEK_LIFETIME_MICRO_USD:'650001'}, {QA_DEEPSEEK_PRICE_VALID_UNTIL:'2026-12-17T14:00:00Z'}, {QA_DEEPSEEK_PRICE_REV:'wrong'}]){
  const x=rig({e});assert.equal((await x.run(req(),PROD)).status,403);assert.equal(x.wire.length,0);assert.ok(!x.reads.includes('DEEPSEEK_API_KEY_1'));
 }
 for(const b of [{...body,allow_paid:false},{...body,mode:'auto',model_id:null,allow_paid:false}]){
  const x=rig();const r=await x.run(req(b),PROD);assert.ok([403,409].includes(r.status));assert.equal(x.wire.length,0);
 }
});
test('SQL denied/missing and exhausted cumulative balance fail before a paid provider call',async()=>{
 for(const [opts,status] of [[{reservation:{status:'budget'}},429],[{reservation:{status:'limit'}},429],[{reservation:{status:'deny'}},503],[{reserveStatus:404},503]]){
  const x=rig(opts);assert.equal((await x.run(req(),PROD)).status,status);assert.equal(x.wire.length,1);assert.match(x.wire[0][0],/reserve_quiz_qa_deepseek$/);
 }
});
test('retains full hold on timeout/402/invalid result/missing or untrusted usage, no retry',async()=>{
 for(const opt of [{timeOut:true},{responseCode:402},{schema:{nonsense:true}},{providerUsage:null},{providerUsage:{...usage,total_tokens:0}},{providerModel:'deepseek-v4-pro'}]){
  const x=rig(opt),r=await x.run(req(),PROD),j=await r.json();assert.ok([200,502].includes(r.status));assert.equal(x.wire.length,2);
  assert.ok(!JSON.stringify(j).includes('private provider body'));
 }
});
test('free Groq still uses original shared free claim and never reserves a paid hold',async()=>{
 const x=rig();const r=await x.run(req({...body,model_id:G,allow_paid:false}),PROD);
 assert.equal(r.status,200);assert.equal(x.wire.length,2);assert.match(x.wire[0][0],/claim_quiz_qa_public_guest$/);
 assert.equal(x.wire[1][0],'https://api.groq.com/openai/v1/chat/completions');
});
