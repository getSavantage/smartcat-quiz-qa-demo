import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from '../lib/live.mjs';
import {makeDeployHandler} from '../lib/deploy-context.mjs';

const G='openai/gpt-oss-120b',R='z-ai/glm-5.3:free',PRE={deploy:{context:'deploy-preview',published:false}},uid='12345678-1234-4234-8234-123456789012';
const cfg={QA_LIVE_ENABLED:'true',QA_PREVIEW_SMOKE_MODEL:G,QA_FAST_KEYLESS_ENABLED:'true',
 QA_CONFIRMED_FREE_MODELS:G+','+R+',deepseek-flash',QA_ALLOW_PAID_DEEPSEEK:'true',
 QA_LIVE_ALLOWED_USER_IDS:uid,QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_NOT_A_REAL_KEY_TEST_ONLY',
 GROQ_GPT_OSS_API_KEY_1:'fake-groq-preview-slot1',OPENROUTER_API_KEY_1:'fake-or-preview-slot1'};
const src={id:'q1',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}]};
const ru={...src,question:'Какой фрукт жёлтый, когда созреет?'};
const cap=new Request('https://deploy-preview-17--smartcat.example/api/quiz-live-check');
const ask=(model=G,mode='single',token='mock.user.jwt')=>new Request(cap.url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
 body:JSON.stringify({mode,model_id:model,source:src,target:ru,fast_keyless:true,allow_paid:false})});
const answer={id:'q1',status:'proposed',candidate_option_id:'a',reason:'Banana is yellow when ripe.',
 source_evidence:{stem_quote:'yellow when ripe',option_quote:'Banana'},
 translation:{id:'q1',verdict:'ok',issue_type:'none',explanation:'The translation asks the same thing.'}};
function harness({env={},onlyKey='GROQ_GPT_OSS_API_KEY_1',quota=true,status=200}={}){
 const reads=[],wire=[];
 const scope=new Proxy({...cfg,...env},{get(target,key){
  reads.push(key);
  if(/_API_KEY_\d$/.test(String(key))&&key!==onlyKey)throw Error('PROHIBITED SECOND OR OTHER PROVIDER KEY READ: '+key);
  return target[key];
 }});
 const io=async(u,o)=>{
  wire.push({u,o});
  if(u.endsWith('/auth/v1/user'))return Response.json({id:uid,role:'authenticated',is_anonymous:false});
  if(u.endsWith('/rpc/claim_quiz_qa_live_check'))return Response.json(quota);
  if(status!==200)return Response.json({error:{code:'invalid_api_key',message:'redacted fixture'}},{status,headers:{'Retry-After':'80'}});
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
 };
 const run=makeDeployHandler({env:scope,factory:({env})=>handler({env,io,clock:()=>0,sleep:()=>{throw Error('No retry permitted')}})});
 return {run,reads,wire};
}
test('explicit GPT OSS Preview is single slot, single dispatch, small reasoning and structured JSON',async()=>{
 const x=harness(),s=await (await x.run(cap,PRE)).json();
 assert.deepEqual(s.models.filter(m=>m.available).map(m=>m.id),[G]);assert.equal(s.auto,false);
 assert.equal(x.wire.length,0);
 const r=await x.run(ask(),PRE);assert.equal(r.status,200);const j=await r.json();assert.equal(j.result.verdict,'ok');
 assert.equal(j.independent_answer,false);assert.equal(j.meta.http_attempts,1);assert.equal(j.meta.model_used,G);
 assert.equal(x.wire.length,3);assert.equal(x.wire.at(-1).u,'https://api.groq.com/openai/v1/chat/completions');
 const o=x.wire.at(-1).o,p=JSON.parse(o.body);
 assert.equal(o.headers.Authorization,'Bearer fake-groq-preview-slot1');assert.equal(p.model,G);
 assert.equal(p.include_reasoning,false);assert.equal(p.reasoning_effort,'low');assert.deepEqual(p.response_format,{type:'json_object'});
 assert.deepEqual(new Set(x.reads.filter(k=>/_API_KEY_\d$/.test(k))),new Set(['GROQ_GPT_OSS_API_KEY_1']));
 assert.ok(!JSON.stringify(j).includes('fake-groq-preview-slot1'));
});
test('explicit enum defaults off and rejects cross-route and Auto',async()=>{
 for(const model of [undefined,'qwen/qwen3.8-27b',G+','+R,'deepseek-flash']){
  const x=harness({env:{QA_PREVIEW_SMOKE_MODEL:model},onlyKey:null});
  assert.equal((await x.run(ask(),PRE)).status,503);assert.equal(x.wire.length,0);
 }
 for(const entry of [ask(R),ask(null,'auto'),ask('deepseek-flash')]){
  const x=harness();assert.equal((await x.run(entry,PRE)).status,409);assert.equal(x.wire.length,1);
 }
 const x=harness({env:{QA_OPENROUTER_SMOKE_ONLY:'true'},onlyKey:null});assert.equal((await x.run(ask(),PRE)).status,503);assert.equal(x.wire.length,0);
});
test('explicit OpenRouter remains an exclusive alternative without Groq wire options',async()=>{
 const x=harness({env:{QA_PREVIEW_SMOKE_MODEL:R},onlyKey:'OPENROUTER_API_KEY_1'});
 assert.equal((await x.run(ask(R),PRE)).status,200);const p=JSON.parse(x.wire.at(-1).o.body);
 assert.equal(p.model,R);assert.equal(p.reasoning_effort,undefined);assert.equal(p.response_format,undefined);
 assert.ok(!x.reads.includes('GROQ_GPT_OSS_API_KEY_1'));
});
test('auth/quota/403/429 safeguards never use another key or dispatch',async()=>{
 let x=harness();assert.equal((await x.run(ask(G,'single','guest'),PRE)).status,401);assert.equal(x.wire.length,0);
 x=harness({quota:false});assert.equal((await x.run(ask(),PRE)).status,429);assert.equal(x.wire.length,2);
 for(const status of [401,403,429,503]){
  x=harness({status});const r=await x.run(ask(),PRE);assert.equal(r.status,status===429?429:502);assert.equal(x.wire.length,3);
  assert.deepEqual(new Set(x.reads.filter(k=>/_API_KEY_\d$/.test(k))),new Set([ 'GROQ_GPT_OSS_API_KEY_1' ]));
 }
});
