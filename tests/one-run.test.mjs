import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from '../lib/live.mjs';
const G='gemini-4-hydrogen',R='z-ai/glm-5.3:free',D='deepseek-flash';
const uid='12345678-1234-4234-8234-123456789012';
const env={QA_LIVE_ENABLED:'true', QA_LIVE_ALLOWED_USER_IDS:uid, QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_FAKE_FOR_LOCAL_TEST_ONLY',
 QA_CONFIRMED_FREE_MODELS:G+','+R+',deepseek-flash', GEMINI_API_KEY_1:'test_g1', GEMINI_API_KEY_2:'test_g2', OPENROUTER_API_KEY_1:'test_r1', DEEPSEEK_API_KEY_1:'test_d1'};
const stem={id:'q01',question:'Which fruit is yellow?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}],feedback_correct:'SOURCE_FEEDBACK_PRIVATE'};
const ru={...stem,question:'Какой фрукт жёлтый?',feedback_correct:'TARGET_FEEDBACK_PRIVATE'};
const body={mode:'single',model_id:G,allow_paid:false,source:stem,target:ru};
const req=(d=body,token='test.jwt.token')=>new Request('https://preview.invalid/api/quiz-live-check',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(d)});
const result={id:'q01',verdict:'ok',issue_type:'none',explanation:'The same option remains correct.'};
const proposal={id:'q01',status:'proposed',candidate_option_id:'a',reason:'A banana is yellow when ripe.'};
const response=j=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(j)}}]});
const payload=(x)=>JSON.parse(JSON.parse(x.opts.body).messages.at(-1).content);
function harness({responses=[],opts={},permit=true,identity={}}={}){
 const calls=[],mock=[];
 const io=async(url,o)=>{calls.push(url);if(url.endsWith('/auth/v1/user'))return Response.json({id:uid,role:'authenticated',is_anonymous:false,...identity});
 if(url.includes('/rpc/'))return Response.json(permit);
 mock.push({url,opts:o});return responses.shift()??response(result);};
 return {calls,mock,h:handler({env:{...env,...opts},io,clock:()=>0,sleep:()=>{throw Error('must not retry')}})};
}
test('missing key sends original only then applies proposal ephemerally to both items on selected model',async()=>{
 const x=harness({responses:[response(proposal),response(result)]});
 const r=await x.h(req());assert.equal(r.status,200);const j=await r.json();
 assert.equal(j.answer_basis,'provisional_model_answer');assert.equal(j.meta.http_attempts,2);assert.equal(j.meta.model_used,G);
 assert.equal(x.calls.filter(u=>u.includes('/rpc/')).length,1);
 const p=payload(x.mock[0]);assert.deepEqual(Object.keys(p),['id','source_language','source']);
 assert.deepEqual(Object.keys(p.source),['question','options']);assert.ok(!JSON.stringify(p).includes('FEEDBACK'));
 assert.ok(p.source.options.every(x=>Object.keys(x).join(',')==='id,text'));
 const c=payload(x.mock[1]);assert.equal(c.target.feedback_correct,'TARGET_FEEDBACK_PRIVATE');
 assert.equal(c.source.options[0].correct,true);assert.equal(c.target.options[0].correct,true);
 assert.ok(x.mock.every(y=>JSON.parse(y.opts.body).model===G));
 assert.ok(!stem.options[0].correct);
});
test('ambiguous / insufficient returns no result and never forwards target',async()=>{
 for(const status of ['ambiguous','insufficient']){
  const x=harness({responses:[response({...proposal,status,candidate_option_id:null})]});
  const r=await x.h(req());assert.equal(r.status,200);const j=await r.json();
  assert.equal(j.result,null);assert.equal(j.proposal.status,status);assert.equal(x.mock.length,1);
 }
});
test('invalid inferred option does not call QA, mismatched key rejected, author key one request',async()=>{
 let x=harness({responses:[response({...proposal,candidate_option_id:'d'})]});
 let r=await x.h(req());assert.equal(r.status,502);assert.equal(x.mock.length,1);
 const knownA={...stem,options:stem.options.map(o=>({...o,correct:o.id==='a'}))};
 const knownB={...ru,options:ru.options.map(o=>({...o,correct:o.id==='b'}))};
 x=harness();r=await x.h(req({...body,source:knownA}));assert.equal(r.status,400);assert.equal(x.mock.length,0);
 r=await x.h(req({...body,target:knownB,source:knownA}));assert.equal(r.status,400);
 r=await x.h(req({...body,source:knownA,target:{...knownA,question:ru.question}}));assert.equal(r.status,200);
 const j=await r.json();assert.equal(j.answer_basis,'supplied');assert.equal(x.mock.length,1);assert.ok(payload(x.mock[0]).target);
});
test('failed second request preserves provisional explanation but never marks a verdict',async()=>{
 const x=harness({responses:[response(proposal),Response.json({error:{message:'test_g1 secret'}},{status:429,headers:{'Retry-After':'47'}})]});
 const r=await x.h(req());assert.equal(r.status,429);const j=await r.json();
 assert.equal(j.step,'translation_check');assert.equal(j.proposal.candidate_option_id,'a');assert.equal(j.meta.http_attempts,2);
 assert.equal(r.headers.get('retry-after'),'47');assert.ok(!JSON.stringify(j).includes('test_g1'));
});
test('guest/auth scope/rate guard and risky operational text block all providers',async()=>{
 let x=harness();assert.equal((await x.h(req(body,'invalid'))).status,401);assert.equal(x.mock.length,0);
 x=harness({identity:{is_anonymous:true}});assert.equal((await x.h(req())).status,403);assert.equal(x.mock.length,0);
 x=harness({permit:false});assert.equal((await x.h(req())).status,429);assert.equal(x.mock.length,0);
 x=harness();assert.equal((await x.h(req({...body,source:{...stem,question:'Which payload provides an exploit?'}}))).status,400);
 assert.equal(x.mock.length,0);assert.equal(x.calls.length,1);
});
test('paid gate and Auto never picks DeepSeek or switches model mid-click',async()=>{
 let x=harness();assert.equal((await x.h(req({...body,model_id:D,allow_paid:true}))).status,409);assert.equal(x.mock.length,0);
 x=harness({opts:{QA_ALLOW_PAID_DEEPSEEK:'true'},responses:[response(proposal),response(result)]});
 assert.equal((await x.h(req({...body,model_id:D}))).status,403);assert.equal((await x.h(req({...body,model_id:D,allow_paid:true}))).status,200);
 assert.ok(x.mock.every(m=>m.url.startsWith('https://api.deepseek.com/')));
 x=harness({opts:{QA_ALLOW_PAID_DEEPSEEK:'true',QA_CONFIRMED_FREE_MODELS:R+',deepseek-flash'},responses:[response(proposal),Response.json({error:{message:'temporarily busy'}},{status:503})]});
 const r=await x.h(req({...body,mode:'auto',model_id:null}));assert.equal(r.status,502);assert.equal(x.mock.length,2);assert.ok(x.mock.every(m=>m.url.startsWith('https://openrouter.ai/')));
});
test('auth/429 never rotates a model or key inside this one-click route',async()=>{
 for(const status of [401,429]){
  const x=harness({responses:[Response.json({error:{code:'invalid_api_key'}},{status})]});
  const r=await x.h(req()); assert.equal(r.status,status===429?429:502);
  assert.equal(x.mock.length,1);assert.equal(x.mock[0].opts.headers.Authorization,'Bearer test_g1');
 }
});

test('isolated smoke reads only OpenRouter slot one; hides key and rejects all alternate routes',async()=>{
 const fake='synthetic_slot_one_only';
 const reads=[];
 const cfg={QA_LIVE_ENABLED:'true',QA_LIVE_ALLOWED_USER_IDS:uid,QA_SUPABASE_PUBLISHABLE_KEY:env.QA_SUPABASE_PUBLISHABLE_KEY,
   QA_CONFIRMED_FREE_MODELS:G+','+R+','+D,QA_FAST_KEYLESS_ENABLED:"false",QA_PUBLIC_GUEST_ENABLED:"false",QA_PREVIEW_SMOKE_MODEL:undefined,QA_OPENROUTER_SMOKE_ONLY:'true',OPENROUTER_API_KEY_1:fake};
 const guarded=new Proxy(cfg,{get(o,k){reads.push(k);if(!Object.hasOwn(o,k))throw Error('Forbidden environment read');return o[k];}});
 let provider=0,claims=0,permit=true;
 const io=async(url,init)=>{
   if(url.endsWith('/auth/v1/user'))return Response.json({id:uid,role:'authenticated',is_anonymous:false});
   if(url.includes('/rpc/')){claims++;return Response.json(permit);}
   assert.match(url,/^https:\/\/openrouter\.ai\//);
   assert.equal(init.headers.Authorization,'Bearer '+fake);
   provider++;return response(provider===1?proposal:{...result,explanation:'This contains '+fake});
 };
 const h=handler({env:guarded,io,clock:()=>0,sleep:()=>{throw Error('No retry')}});
 const g=await h(new Request('https://preview.invalid/api/quiz-live-check'));
 const status=await g.json();
 assert.equal(status.auto,false);
 assert.deepEqual(status.models.filter(x=>x.available).map(x=>x.id),[R]);
 assert.ok(!JSON.stringify(status).includes(fake));
 assert.equal((await h(req({...body,model_id:R},'invalid'))).status,401);
 assert.equal((await h(req(body))).status,409);
 assert.equal((await h(req({...body,mode:'auto',model_id:null}))).status,409);
 permit=false;
 assert.equal((await h(req({...body,model_id:R}))).status,429);
 assert.equal(provider,0);
 permit=true;
 const r=await h(req({...body,model_id:R}));
 assert.equal(r.status,502);
 assert.equal(provider,2);assert.equal(claims,2);
 assert.ok(!(await r.text()).includes(fake));
 assert.deepEqual([...new Set(reads.filter(k=>String(k).includes('API_KEY')))],['OPENROUTER_API_KEY_1']);
});
