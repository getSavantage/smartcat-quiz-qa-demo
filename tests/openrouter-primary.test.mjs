import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDeployHandler} from '../lib/deploy-context.mjs';
import {handler} from '../lib/live.mjs';
const M='z-ai/glm-5.3:free',uid='12345678-1234-4234-8234-123456789012',PROD={deploy:{context:'production',published:true}};
const raw={QA_HAIKU_PAID_ENABLED:'false',QA_LIVE_ENABLED:'true',QA_PRODUCTION_LIVE_ENABLED:'true',QA_PUBLIC_GUEST_ENABLED:'true',QA_PUBLIC_GUEST_RPC_SECRET:'b'.repeat(64),QA_CONFIRMED_FREE_MODELS:M,
 QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_ONLY_ABCDEFGHIJKLMNOP',QA_OPENROUTER_PUBLIC_PRIMARY_SLOT:'2',OPENROUTER_API_KEY_2:'fake_selected_primary_02'};
const source={id:'q1',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}]};
const path='https://prod.invalid/api/quiz-live-check';
const req=new Request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'single',model_id:M,allow_paid:false,source,target:{...source,question:'Какой фрукт жёлтый?'}})});
const fixture={id:'q1',status:'proposed',candidate_option_id:'a',reason:'A ripe banana is yellow.',source_evidence:{stem_quote:'yellow when ripe',option_quote:'Banana'},translation:{id:'q1',verdict:'ok',issue_type:'none',explanation:'Both versions test the same knowledge.'}};
function harness({status=200,e={}}={}){
 const wire=[],reads=[];
 const env=new Proxy({...raw,...e},{get(o,k){reads.push(k);if(/_API_KEY_\d$/.test(String(k))&&k!=='OPENROUTER_API_KEY_2')throw Error('Unexpected key lookup: '+String(k));return o[k];}});
 const io=async(u,o)=>{wire.push([u,o]);if(u.includes('/rpc/'))return Response.json('allow');if(status==='timeout')throw new DOMException('timed out','TimeoutError');if(status!==200)return Response.json({error:{message:'private failure'}},{status,headers:{'Retry-After':'90'}});return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(fixture)}}]});};
 return {wire,reads,run:makeDeployHandler({env,factory:({env})=>handler({env,io,clock:()=>0,sleep:()=>{throw Error('No retries permitted')}})})};
}
test('configured public primary reads only slot2 and sends exact free model/low/no fallback',async()=>{
 const x=harness(),r=await x.run(req.clone(),PROD);assert.equal(r.status,200);
 const j=await r.json();assert.equal(j.meta.model_used,M);assert.equal(j.meta.http_attempts,1);assert.ok(!JSON.stringify(j).includes('fake_selected'));
 assert.deepEqual(new Set(x.reads.filter(k=>/_API_KEY_\d$/.test(k))),new Set(['OPENROUTER_API_KEY_2']));
 assert.equal(x.wire.length,2);assert.equal(x.wire[1][0],'https://openrouter.ai/api/v1/chat/completions');
 assert.equal(x.wire[1][1].headers.Authorization,'Bearer fake_selected_primary_02');
 const body=JSON.parse(x.wire[1][1].body);assert.equal(body.model,M);assert.deepEqual(body.reasoning,{effort:'low'});
 assert.deepEqual(body.provider,{allow_fallbacks:false,require_parameters:true});assert.equal(body.models,undefined);
});
test('rate, auth, timeout or missing selected key cannot rotate',async()=>{
 for(const status of [429,401,503,'timeout']){
  const x=harness({status});const r=await x.run(req.clone(),PROD);assert.equal(r.status,status===429?429:502);
  assert.equal(x.wire.length,2);assert.ok(!x.reads.includes('OPENROUTER_API_KEY_1'));
 }
 for(const e of [{OPENROUTER_API_KEY_2:''},{QA_OPENROUTER_PUBLIC_PRIMARY_SLOT:'bad'}]){
  const x=harness({e});assert.equal((await x.run(req.clone(),PROD)).status,409);assert.equal(x.wire.length,0);
 }
});
