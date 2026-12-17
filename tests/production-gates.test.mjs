import assert from 'node:assert/strict';
import test from 'node:test';
import {makeDeployHandler} from '../lib/deploy-context.mjs';
import {handler} from '../lib/live.mjs';

const uid='12345678-1234-4234-8234-123456789012', R='z-ai/glm-5.3:free', G='gemini-4-hydrogen',D='deepseek-flash';
const PROD={deploy:{context:'production',published:true}}, PRE={deploy:{context:'deploy-preview',published:false}};
const env={QA_PRODUCTION_LIVE_ENABLED:'true',QA_LIVE_ENABLED:'true',
 QA_LIVE_ALLOWED_USER_IDS:uid,QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_MOCK_ONLY_ABCDEFGHIJKLMNOP',
 QA_CONFIRMED_FREE_MODELS:R+','+G,QA_FAST_KEYLESS_ENABLED:'true',QA_ALLOW_PAID_DEEPSEEK:'true',
 OPENROUTER_API_KEY_1:'test_or_1',OPENROUTER_API_KEY_2:'test_or_2',GEMINI_API_KEY_1:'test_g_1',DEEPSEEK_API_KEY_1:'test_paid_1'};
const source={id:'q01',question:'Which fruit is yellow?',options:[{id:'a',text:'Banana',correct:true},{id:'b',text:'Blueberry',correct:false}]};
const url='https://smartcat-quiz-qa-demo.netlify.app/api/quiz-live-check';
const status=()=>new Request(url);
const ask=(model=R,token='fake.test.jwt')=>new Request(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
body:JSON.stringify({mode:'single',model_id:model,allow_paid:model===D,source,target:{...source,question:'Какой фрукт жёлтый?'}})});
const verdict={id:'q01',verdict:'ok',issue_type:'none',explanation:'The same answer remains correct.'};
function rig({vars={},budget=true,user=uid,providerStatus=200}={}){
 const lookups=[],wire=[];
 const cfg=new Proxy({...env,...vars},{get(a,k){lookups.push(k);return a[k];}});
 const io=async (u,o)=>{
  wire.push({u,o});
  if(u.endsWith('/auth/v1/user'))return Response.json({id:user,role:'authenticated',is_anonymous:false});
  if(u.endsWith('/rpc/claim_quiz_qa_live_check'))return typeof budget==='number'?new Response('',{status:budget}):Response.json(budget);
  if(providerStatus!==200)return Response.json({error:{code:'rate_limit',message:'raw must not leak'}},{status:providerStatus,headers:{'Retry-After':'70'}});
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(verdict)}}]});
 };
 return {lookups,wire,run:makeDeployHandler({env:cfg,factory:({env})=>handler({env,io,clock:()=>0,sleep:()=>{throw Error('production must not rotate') }})})};
}
test('missing production switch, unpublished or spoofed context fails closed before identity or provider',async()=>{
 for(const context of [undefined,{deploy:{context:'branch-deploy',published:true}},{deploy:{context:'production',published:false}}]){
  const x=rig();assert.equal((await x.run(ask(),context)).status,503);assert.equal(x.wire.length,0);
 }
 const x=rig({vars:{QA_PRODUCTION_LIVE_ENABLED:''}});
 assert.equal((await x.run(ask(),PROD)).status,503);assert.equal(x.wire.length,0);
 assert.equal((await (await x.run(status(),PROD)).json()).models.every(m=>!m.available),true);
 assert.ok(!x.lookups.some(k=>String(k).includes('API_KEY')));
});
test('verified deployment enables only independently allowlisted free routes, no key reads outside them',async()=>{
 let x=rig();
 const s=await (await x.run(status(),PROD)).json();
 assert.deepEqual(s.models.filter(m=>m.available).map(m=>m.id),[G,R]);
 assert.ok(!JSON.stringify(s).includes('test_'));
 assert.ok(!x.lookups.includes('DEEPSEEK_API_KEY_1')&&!x.lookups.includes('OPENROUTER_API_KEY_2'));
 assert.equal((await x.run(ask(D),PROD)).status,409);assert.equal(x.wire.length,1); // auth only
 x=rig();const r=await x.run(ask(G),PROD);assert.equal(r.status,200);assert.equal(x.wire.length,3);
 assert.ok(x.wire.at(-1).u.includes('generativelanguage.googleapis.com'));
 assert.equal(x.wire.at(-1).o.headers.Authorization,'Bearer test_g_1');
});
test('misconfigured or unapproved production route set disabled',async()=>{
 for(const vars of [{QA_LIVE_ALLOWED_USER_IDS:'not-uuid'},{QA_SUPABASE_PUBLISHABLE_KEY:'service_role_no'},{QA_CONFIRMED_FREE_MODELS:D},{QA_OPENROUTER_SMOKE_ONLY:'true'}, {QA_LIVE_ENABLED:'false'}]){
  const x=rig({vars});assert.equal((await x.run(ask(),PROD)).status,503);assert.equal(x.wire.length,0);
 }
});
test('guest, not on invited list, quota exhausted or RPC missing denies provider',async()=>{
 let x=rig();assert.equal((await x.run(ask(R,'invalid'),PROD)).status,401);assert.equal(x.wire.length,0);
 x=rig({user:'22345678-1234-4234-8234-123456789012'});assert.equal((await x.run(ask(R),PROD)).status,403);assert.equal(x.wire.length,1);
 x=rig({budget:false});assert.equal((await x.run(ask(R),PROD)).status,429);assert.equal(x.wire.length,2);
 x=rig({budget:404});assert.equal((await x.run(ask(R),PROD)).status,503);assert.equal(x.wire.length,2);
});
test('scope prevents paid/alternate model in Preview even with inherited config; slot 2 never rotates',async()=>{
 let x=rig({vars:{QA_OPENROUTER_SMOKE_ONLY:'true',QA_PREVIEW_SMOKE_MODEL:R}});
 const s=await (await x.run(status(),PRE)).json();
 assert.deepEqual(s.models.filter(m=>m.available).map(m=>m.id),[R]);assert.equal(s.auto,false);
 assert.ok(!x.lookups.includes('GEMINI_API_KEY_1')&&!x.lookups.includes('OPENROUTER_API_KEY_2'));
 x=rig({providerStatus:429});const r=await x.run(ask(R),PROD);assert.equal(r.status,429);
 assert.equal(x.wire.length,3);assert.equal(x.wire.at(-1).o.headers.Authorization,'Bearer test_or_1');
 assert.ok(!(await r.text()).includes('raw must not leak'));
});
