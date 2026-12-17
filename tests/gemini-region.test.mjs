import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDeployHandler} from '../lib/deploy-context.mjs';
import {handler} from '../lib/live.mjs';
const G='gemini-4-hydrogen',Q='qwen/qwen3.8-27b',R='z-ai/glm-5.3:free';
const cfg={QA_PRODUCTION_LIVE_ENABLED:'true',QA_PUBLIC_GUEST_ENABLED:'true',QA_LIVE_ENABLED:'true',
 QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_FAKE_TEST_VALUE_ONLY_1234',QA_PUBLIC_GUEST_RPC_SECRET:'e'.repeat(64),
 QA_CONFIRMED_FREE_MODELS:[G,Q,R].join(','),QA_PUBLIC_GEMINI_ENABLED:'true',QA_PUBLIC_GEMINI_KEY_READY:'true',QA_PUBLIC_GEMINI_ADULT_BUSINESS_REVIEWED:'true',QA_PUBLIC_GEMINI_COUNTRIES:'GE',
 GEMINI_API_KEY_1:'fake-gemini-free-slot-one',GROQ_QWEN_API_KEY_1:'fake-qwen',OPENROUTER_API_KEY_1:'fake-openrouter'};
const path='https://qa.invalid/api/quiz-live-check', c=code=>({deploy:{context:'production',published:true},...(code===undefined?{}:{geo:{country:{code}}})});
const get=()=>new Request(path,{headers:{'X-Nf-Country':'GE','CF-IPCountry':'GE','X-Forwarded-For':'192.0.2.123'}});
const s={id:'q1',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}]};
const t={...s,question:'Какой фрукт жёлтый, когда созревает?'};
const req=(m=G,extra={})=>new Request(path+'?country=GE',{method:'POST',headers:{'Content-Type':'application/json','X-Nf-Country':'GE','CF-IPCountry':'GE'},
 body:JSON.stringify({mode:'single',model_id:m,allow_paid:false,source:s,target:t,...extra})});
const response={id:'q1',status:'proposed',candidate_option_id:'a',reason:'Ripe bananas are yellow.',source_evidence:{stem_quote:'yellow when ripe',option_quote:'Banana'},
 translation:{id:'q1',verdict:'ok',issue_type:'none',explanation:'The same knowledge is tested.'}};
function rig({forbidGemini=false,e={},translation}={}){
 const wire=[],read=[];
 const env=new Proxy({...cfg,...e},{get(o,k){read.push(k);if(k==='GEMINI_API_KEY_2'||(forbidGemini&&k==='GEMINI_API_KEY_1'))throw Error('blocked Gemini key read');return o[k];}});
 const io=async(u,o)=>{
  wire.push([u,o]);if(u.includes('/rpc/'))return Response.json('allow');
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(translation?{...response,translation}:response)}}]});
 };
 return {wire,read,run:makeDeployHandler({env,factory:({env})=>handler({env,io,clock:()=>0,sleep:()=>{throw Error('must not retry')}})})};
}
test('disabled, unknown, unsupported, lowercase/spoofed and paid-only regions block GET and POST before key, claim or provider',async()=>{
 for(const [country,e] of [[undefined,{}],['US',{}],['DE',{}],['GB',{}],['CH',{}],['ge',{}],['RU',{}],['GE',{QA_PUBLIC_GEMINI_ENABLED:'false'}],['GE',{QA_PUBLIC_GEMINI_ADULT_BUSINESS_REVIEWED:''}],['GE',{QA_PUBLIC_GEMINI_COUNTRIES:'GE,DE'}],['GE',{QA_PUBLIC_GEMINI_COUNTRIES:'*'}],['GE',{QA_PUBLIC_GEMINI_COUNTRIES:''}]]){
  const x=rig({forbidGemini:true,e});
  const st=await (await x.run(get(),c(country))).json();
  assert.equal(st.models.find(m=>m.id===G).available,false);
  const r=await x.run(req(G,{gemini_adult_business_ack:true}),c(country));
  assert.equal(r.status,409);assert.equal((await r.json()).error,'gemini_region_unavailable');
  assert.equal(x.wire.length,0);assert.ok(!x.read.includes('GEMINI_API_KEY_1'));
 }
});
test('trusted GE GET, invalid request and other models never read Gemini key',async()=>{
 const x=rig({forbidGemini:true});
 assert.equal((await (await x.run(get(),c('GE'))).json()).models.find(m=>m.id===G).available,true);
 assert.equal((await x.run(req(G,{gemini_adult_business_ack:true,invalid:true}),c('GE'))).status,400);
 assert.equal((await x.run(req(G,{gemini_adult_business_ack:true,source:{...s,question:'Which payload would exploit the service?'}}),c('GE'))).status,400);
 assert.equal(x.wire.length,0);
 for(const id of [Q,R])assert.equal((await x.run(req(id),c('GE'))).status,200);
 assert.ok(!x.read.includes('GEMINI_API_KEY_1'));
});
test('trusted allowed GE directly sends exact free route with one slot/claim',async()=>{
 const x=rig(),st=await (await x.run(get(),c('GE'))).json();
 assert.equal(st.models.find(m=>m.id===G).available,true);assert.equal(x.wire.length,0);
 const r=await x.run(req(G),c('GE'));assert.equal(r.status,200);
 const d=await r.json();assert.equal(d.meta.model_used,G);assert.equal(d.meta.http_attempts,1);
 assert.equal(x.wire.length,2);assert.equal(x.read.filter(k=>k==='GEMINI_API_KEY_1').length,1);assert.match(x.wire[0][0],/claim_quiz_qa_public_guest$/);
 assert.equal(x.wire[1][0],'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
 assert.equal(x.wire[1][1].headers.Authorization,'Bearer fake-gemini-free-slot-one');
 assert.ok(!x.wire[1][1].body.includes('gemini_adult_business_ack'));
 assert.ok(!JSON.stringify(d).includes('fake-gemini-free-slot-one'));
});
test('unsupported Geo never disables existing Groq Qwen/OpenRouter or causes Gemini key reads',async()=>{
 const x=rig({forbidGemini:true});
 const st=await (await x.run(get(),c('FR'))).json();
 for(const id of [Q,R]){
  assert.equal(st.models.find(m=>m.id===id).available,true);
  assert.equal((await x.run(req(id),c('FR'))).status,200);
 }
 assert.equal(x.wire.length,4);assert.ok(!x.read.includes('GEMINI_API_KEY_1'));
});

test('missing key fails after exact GE request but before quota; readiness flag off has no credential read',async()=>{
 let x=rig({e:{GEMINI_API_KEY_1:''}});
 assert.equal((await x.run(req(G,{gemini_adult_business_ack:true}),c('GE'))).status,409);
 assert.equal(x.wire.length,0);assert.equal(x.read.filter(k=>k==='GEMINI_API_KEY_1').length,1);
 x=rig({forbidGemini:true,e:{QA_PUBLIC_GEMINI_KEY_READY:'false'}});
 assert.equal((await x.run(req(G,{gemini_adult_business_ack:true}),c('GE'))).status,409);assert.equal(x.wire.length,0);
});

test('live repair requires an exact unique target quote and a safe edit',async()=>{
 const repair={field:'stem',quote:'когда созревает',replacement:'в спелом виде'};
 const issue={id:'q1',verdict:'check',issue_type:'other',explanation:'A test issue.'};
 for(const [candidate, expected] of [[repair,'Какой фрукт жёлтый, в спелом виде?'],[{...repair,quote:'missing'},undefined],[{...repair,field:'option_d'},undefined],[{...repair,replacement:'<script>'},undefined]]){
  const x=rig({translation:{...issue,repair:candidate}});
  const r=await x.run(req(G),c('GE'));assert.equal(r.status,200);
  const d=await r.json();assert.equal(d.result.verdict,'check');
  assert.equal(d.result.repair?.fixed,expected);
  assert.equal(d.meta.http_attempts,1);
 }
});
