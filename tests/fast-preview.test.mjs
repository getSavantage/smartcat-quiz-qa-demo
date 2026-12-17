import assert from 'node:assert/strict';
import test from 'node:test';
import {handler} from '../lib/live.mjs';

const id='12345678-1234-4234-8234-123456789012',R='z-ai/glm-5.3:free';
const env={QA_LIVE_ENABLED:'true',QA_OPENROUTER_SMOKE_ONLY:'true',QA_FAST_KEYLESS_ENABLED:'true',
 QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_FAKE_FOR_LOCAL_TEST_ONLY',QA_LIVE_ALLOWED_USER_IDS:id,
 QA_CONFIRMED_FREE_MODELS:R+',gemini-4-hydrogen',OPENROUTER_API_KEY_1:'mock_slot1',OPENROUTER_API_KEY_2:'mock_slot2',GEMINI_API_KEY_1:'mock_gemini',
 DEEPSEEK_API_KEY_1:'mock_paid',QA_ALLOW_PAID_DEEPSEEK:'true'};
const source={id:'q01',question:'Which fruit is yellow when ripe?',options:[{id:'a',text:'Banana',correct:false},{id:'b',text:'Blueberry',correct:false}]};
const target={...source,question:'Какой фрукт жёлтый, когда созреет?'};
const body={mode:'single',model_id:R,allow_paid:false,fast_keyless:true,source,target};
const request=(p=body)=>new Request('https://preview.invalid/api/quiz-live-check',{method:'POST',headers:{authorization:'Bearer fake.jwt.test','content-type':'application/json'},body:JSON.stringify(p)});
const res={id:'q01',status:'proposed',candidate_option_id:'a',reason:'A banana is commonly yellow when ripe.',
 source_evidence:{stem_quote:'yellow when ripe',option_quote:'Banana'},
 translation:{id:'q01',verdict:'ok',issue_type:'none',explanation:'Both versions ask the same question.'}};
const result=j=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(j)}}]});
function setup({outcomes=[],opts={},quota=true}={}){
 const endpoints=[],provider=[];
 const mock=async(url,opts)=>{
  endpoints.push(url);
  if(url.endsWith('/auth/v1/user'))return Response.json({id,role:'authenticated',is_anonymous:false});
  if(url.endsWith('/rpc/claim_quiz_qa_live_check'))return Response.json(quota);
  provider.push({url,opts});const out=outcomes.shift();if(out instanceof Error)throw out;
  return out??result(res);
 };
 return {endpoints,provider,h:handler({env:{...env,...opts},io:mock,clock:()=>0,sleep:()=>{throw Error('Retry is prohibited')}})};
}
test('fast has exactly one nominated-route dispatch and one claim, no stored true answer',async()=>{
 const x=setup(),r=await x.h(request());assert.equal(r.status,200);const j=await r.json();
 assert.equal(j.result.verdict,'ok');assert.equal(j.independent_answer,false);
 assert.equal(j.answer_basis,'provisional_joint_check');assert.equal(j.meta.http_attempts,1);
 assert.deepEqual(j.source_evidence,res.source_evidence);
 assert.equal(x.provider.length,1);assert.equal(x.endpoints.filter(x=>x.endsWith('/rpc/claim_quiz_qa_live_check')).length,1);
 assert.equal(x.provider[0].opts.headers.Authorization,'Bearer mock_slot1');
 const p=JSON.parse(JSON.parse(x.provider[0].opts.body).messages.at(-1).content);
 assert.ok(p.source.question&&p.target.question);
 assert.ok(!p.source.options.some(o=>Object.hasOwn(o,'correct')));
 assert.equal(source.options[0].correct,false);
});
test('invalid evidence, wrong option, or malformed schema return no verdict',async()=>{
 for(const o of [
  {...res,source_evidence:null},
  {...res,source_evidence:{stem_quote:'жёлтый',option_quote:'Banana'}},
  {...res,source_evidence:{stem_quote:'yellow when ripe',option_quote:'Blueberry'}},
  {...res,translation:{...res.translation,id:'q02'}},
  {...res,status:'ambiguous',candidate_option_id:null,source_evidence:null}
 ]){
  const x=setup({outcomes:[result(o)]});const r=await x.h(request());assert.equal(r.status,502);
  const j=await r.json();assert.equal(j.error,'invalid_response');assert.equal(j.result,undefined);assert.equal(x.provider.length,1);
 }
});
test('ambiguous and insufficient stop with no verdict or second call',async()=>{
 for(const status of ['ambiguous','insufficient']){
  const x=setup({outcomes:[result({...res,status,candidate_option_id:null,source_evidence:null,translation:null})]});
  const r=await x.h(request());assert.equal(r.status,200);const j=await r.json();assert.equal(j.result,null);assert.equal(j.proposal.status,status);assert.equal(x.provider.length,1);
 }
});
test('timeout is bounded, no retry or provider fallback',async()=>{
 const x=setup({outcomes:[new DOMException('do not repeat raw content','TimeoutError')]});
 const r=await x.h(request());assert.equal(r.status,502);const j=await r.json();
 assert.equal(j.error,'timeout');assert.equal(x.provider.length,1);
 assert.ok(!JSON.stringify(j).includes('raw content'));
});
test('429 carries safe Retry-After and never rotates slot or activates another model',async()=>{
 const x=setup({outcomes:[Response.json({error:{code:'quota',message:'private provider body'}},{status:429,headers:{'retry-after':'70'}})]});
 const r=await x.h(request());assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'70');assert.equal(x.provider.length,1);
 const j=await r.json();assert.ok(!JSON.stringify(j).includes('private provider body'));
});
test('rate and one-key Preview isolation enforced; disabled path/no key makes no provider call',async()=>{
 let x=setup({quota:false});assert.equal((await x.h(request())).status,429);assert.equal(x.provider.length,0);
 x=setup();for(const m of ['gemini-4-hydrogen','deepseek-flash']){assert.equal((await x.h(request({...body,model_id:m,allow_paid:m==='deepseek-flash'}))).status,409)}
 assert.equal((await x.h(request({...body,model_id:null,mode:'auto'}))).status,409);assert.equal(x.provider.length,0);
 x=setup({opts:{OPENROUTER_API_KEY_1:''}});assert.equal((await x.h(request())).status,409);assert.equal(x.provider.length,0);
 x=setup({opts:{QA_FAST_KEYLESS_ENABLED:'false'}});assert.equal((await x.h(request())).status,409);assert.equal(x.provider.length,0);
});
