import assert from 'node:assert/strict';
import test from 'node:test';
import {makeDeployHandler} from '../lib/deploy-context.mjs';
import {handler} from '../lib/live.mjs';
const G='openai/gpt-oss-120b',R='z-ai/glm-5.3:free',D='deepseek-flash',PROD={deploy:{context:'production',published:true}}, PRE={deploy:{context:'deploy-preview',published:false}};
const proof='b'.repeat(64);
const env={QA_LIVE_ENABLED:'true',QA_PRODUCTION_LIVE_ENABLED:'true',QA_PUBLIC_GUEST_ENABLED:'true',
 QA_PUBLIC_GUEST_RPC_SECRET:proof,QA_CONFIRMED_FREE_MODELS:G+','+R,QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_FAKE_ONLY_TEST_TEST_TEST',
 GROQ_GPT_OSS_API_KEY_1:'fake-groq-public-first',OPENROUTER_API_KEY_1:'fake-openrouter-public-first',DEEPSEEK_API_KEY_1:'unread-paid-key'};
const s={id:'q1',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}]};
const t={...s,question:'Какой фрукт жёлтый, когда созревает?'};
const body={mode:'single',model_id:G,allow_paid:false,source:s,target:t};
const path='https://prod.invalid/api/quiz-live-check';
const req=(b=body, a)=>new Request(path,{method:'POST',headers:{'Content-Type':'application/json',...(a?{Authorization:a}:{})},body:JSON.stringify(b)});
const proposed={id:'q1',status:'proposed',candidate_option_id:'a',reason:'A ripe banana is usually yellow.',
 source_evidence:{stem_quote:'yellow when ripe',option_quote:'Banana'},
 translation:{id:'q1',verdict:'ok',issue_type:'none',explanation:'Both test the same distinction.'}};
const completion=d=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(d)}}]});
function setup({e={},budget='allow',status=200,timeout=false}={}){
 const requests=[],reads=[],scope=new Proxy({...env,...e},{get(x,k){reads.push(k);if(/(?:DEEPSEEK|NVIDIA|GEMINI).*API_KEY|_API_KEY_2/.test(String(k)))throw Error('Unexpected credential read');return x[k];}});
 const io=async(u,o)=>{
  requests.push([u,o]);
  if(u.includes('/rpc/claim_quiz_qa_public_guest'))return typeof budget==='number'?new Response('',{status:budget}):Response.json(budget);
  if(u.endsWith('/auth/v1/user'))throw Error('Public guest must not authenticate');
  if(timeout)throw new DOMException('abort', 'TimeoutError');
  if(status!==200)return Response.json({error:{message:'private raw body secret'}},{status,headers:{'Retry-After':'20'}});
  const p=JSON.parse(o.body), input=JSON.parse(p.messages.at(-1).content);
  return completion(input.id?proposed.translation:proposed);
 };
 return {requests,reads,run:makeDeployHandler({env:scope,factory:({env})=>handler({env,io,clock:()=>0,sleep:()=>{throw Error('no retries')}})})};
}
test('public guest needs no app account and uses one verified route fast call; all public shared capacity',async()=>{
 const x=setup(), status=await (await x.run(new Request(path),PROD)).json();
 assert.equal(status.public_guest,true);assert.equal(status.auto,false);assert.equal(status.fast_keyless,true);
 assert.deepEqual(status.models.filter(x=>x.available).map(x=>x.id),[G,R]);
 assert.equal(x.requests.length,0);assert.ok(!JSON.stringify(status).includes(proof));
 const r=await x.run(req(),PROD);assert.equal(r.status,200);const j=await r.json();
 assert.equal(j.meta.http_attempts,1);assert.equal(j.result.verdict,'ok');assert.equal(j.independent_answer,false);assert.ok(!JSON.stringify(j).includes(proof));
 assert.equal(x.requests.length,2);
 assert.deepEqual(JSON.parse(x.requests[0][1].body),{server_proof:proof,target_model:G});
 assert.equal(x.requests[1][0],'https://api.groq.com/openai/v1/chat/completions');
 assert.equal(x.requests[1][1].headers.Authorization,'Bearer fake-groq-public-first');assert.ok(!x.requests[1][1].body.includes(proof));
 assert.ok(!x.reads.includes('QA_LIVE_ALLOWED_USER_IDS'));
});
test('known key consumes one dispatch and guest has no account-based login path in production public mode',async()=>{
 const x=setup();
 let r=await x.run(req(body,'Bearer jwt.test.token'),PROD);assert.equal(r.status,400);assert.equal(x.requests.length,0);
 const set=s=>({...s,options:s.options.map(q=>({...q,correct:q.id==='a'}))});
 r=await x.run(req({...body,source:set(s),target:set(t),fast_keyless:true}),PROD);assert.equal(r.status,200);
 const j=await r.json();assert.equal(j.answer_basis,'supplied');assert.equal(j.meta.http_attempts,1);
});
test('no Auto, paid, unapproved routes, guest spoof or missing fallback',async()=>{
 const x=setup();
 for(const p of [{mode:'auto',model_id:null},{model_id:D,allow_paid:true},{model_id:'gemini-4-hydrogen'}]){
  assert.equal((await x.run(req({...body,...p}),PROD)).status,p.model_id===D?403:409);
 }
 assert.equal((await x.run(req(),PRE)).status,503);assert.equal((await x.run(req(),{deploy:{context:'production',published:false}})).status,503);
 assert.equal(x.requests.length,0);
});
test('global/route cap, invalid proof and missing RPC all fail closed; fast upstream failures not retried',async()=>{
 for(const [b,code] of [['limit',429],['deny',503],[404,503],['bogus',503]]){
  const x=setup({budget:b});assert.equal((await x.run(req(),PROD)).status,code);assert.equal(x.requests.length,1);
 }
 for(const [status,code] of [[429,429],[401,502],[503,502]]){
  const x=setup({status});const r=await x.run(req(),PROD);assert.equal(r.status,code);
  assert.equal(x.requests.length,2);assert.ok(!(await r.text()).includes('private raw body secret'));
 }
 const x=setup({timeout:true});const r=await x.run(req(),PROD);assert.equal(r.status,502);assert.equal((await r.json()).error,'timeout');assert.equal(x.requests.length,2);
});
test('production public opt-in and valid dedicated proof required; approved account-only route remains separate',async()=>{
 for(const e of [{QA_PRODUCTION_LIVE_ENABLED:'false'},{QA_PUBLIC_GUEST_RPC_SECRET:''},{QA_PUBLIC_GUEST_ENABLED:'false'}]){
  const x=setup({e});assert.equal((await x.run(req(),PROD)).status,503);assert.equal(x.requests.length,0);
 }
 const x=setup({e:{QA_PUBLIC_GUEST_ENABLED:'false',QA_LIVE_ALLOWED_USER_IDS:'12345678-1234-4234-8234-123456789012'}});
 assert.equal((await x.run(req(),PROD)).status,401);
 assert.equal(x.requests.length,0);
});
