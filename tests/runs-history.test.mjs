import test from 'node:test';
import assert from 'node:assert/strict';
import {runsHandler,makeRunsDeployHandler,validateRun,cleanLabel,MAX_RUN_BODY} from '../lib/runs.mjs';
import {signReceipt,receiptPayload} from '../lib/run-receipts.mjs';
import {HAIKU_ID as H} from '../lib/haiku-budget.mjs';

const proof='f'.repeat(64),now=()=>Date.UTC(2026,11,18,12),url='https://prod.invalid/api/quiz-runs';
const env={QA_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_FOR_LOCAL_ONLY_69',QA_PUBLIC_GUEST_RPC_SECRET:proof,QA_RUNS_HISTORY_ENABLED:'true'};
const runId='aaaaaaaa-1234-4234-a234-123456789012';
const holdId=i=>'12345678-1234-4234-a234-'+String(i).padStart(12,'0');
const receipt=(i,{secret=proof,iat=now(),model=H,verdict='check'}={})=>signReceipt(secret,receiptPayload({hold:holdId(i),model,iat,
 result:{id:'q'+i,verdict,issue_type:verdict==='ok'?'none':'word_repeat_giveaway',explanation:'Reason '+i,...(verdict==='ok'?{}:{repair:{field:'stem',quote:'x',fixed:'Fixed '+i}})}}));
function rig({rpc={status:'recorded',id:runId},rpcStatus=200,rows=[]}={}){
 const wire=[];
 const io=async(u,o={})=>{
  wire.push([u,o]);
  if(u.endsWith('/rpc/record_quiz_qa_run'))return Response.json(rpc,{status:rpcStatus});
  if(u.includes('/rest/v1/quiz_qa_runs?'))return Response.json(rows);
  return new Response('null',{status:404});
 };
 return {wire,run:runsHandler({env,io,now})};
}
const post=(b,headers={})=>new Request(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof b==='string'?b:JSON.stringify(b)});

test('valid run: server-built results, only file label and duration from the browser',async()=>{
 const x=rig(),r=await x.run(post({receipts:[receipt(1),receipt(2,{verdict:'ok'})],source_label:'quiz.xlsx + quiz_ru.xlsx',duration_ms:15300}));
 assert.equal(r.status,201);assert.deepEqual(await r.json(),{id:runId});
 assert.equal(x.wire.length,1);assert.match(x.wire[0][0],/\/rest\/v1\/rpc\/record_quiz_qa_run$/);
 const b=JSON.parse(x.wire[0][1].body);
 assert.deepEqual(b,{server_proof:proof,receipt_ids:[holdId(1),holdId(2)],run_model:H,run_label:'quiz.xlsx + quiz_ru.xlsx',run_duration_ms:15300,
  run_results:[{qid:'q1',issue_type:'word_repeat_giveaway',verdict:'check',reason:'Reason 1',fix:{field:'stem',text:'Fixed 1'}},
               {qid:'q2',issue_type:'none',verdict:'ok',reason:'Reason 2',fix:null}]});
 assert.equal(x.wire[0][1].headers.apikey,env.QA_SUPABASE_PUBLISHABLE_KEY);
});

test('rejects forged, foreign, expired, duplicate, oversized or malformed submissions without calling Supabase',async()=>{
 const tampered=receipt(1).replace(/^./,c=>c==='e'?'f':'e');
 const cases=[
  [{receipts:[receipt(1,{secret:'0'.repeat(64)})],source_label:'a',duration_ms:1},400],
  [{receipts:[tampered],source_label:'a',duration_ms:1},400],
  [{receipts:[receipt(1,{iat:now()-3*3600*1000})],source_label:'a',duration_ms:1},400],
  [{receipts:[receipt(1,{model:'openai/gpt-oss-120b'})],source_label:'a',duration_ms:1},400],
  [{receipts:[receipt(1),receipt(1)],source_label:'a',duration_ms:1},400],
  [{receipts:[],source_label:'a',duration_ms:1},400],
  [{receipts:Array.from({length:101},(_,i)=>receipt(i)),source_label:'a',duration_ms:1},400],
  [{receipts:[receipt(1)],source_label:'a',duration_ms:-1},400],
  [{receipts:[receipt(1)],source_label:'a',duration_ms:1,cost_micro_usd:0},400],
  [{receipts:'x',source_label:'a',duration_ms:1},400],
  ['{not json',400],
 ];
 for(const [b,status] of cases){const x=rig(),r=await x.run(post(b));assert.equal(r.status,status,JSON.stringify(b).slice(0,80));assert.equal(x.wire.length,0);}
 const x=rig();
 assert.equal((await x.run(post('{"receipts":[]}',{'Content-Length':String(MAX_RUN_BODY+1)}))).status,413);
 assert.equal((await x.run(post('{"a":"'+'x'.repeat(MAX_RUN_BODY)+'"}'))).status,413);
 assert.equal((await x.run(new Request(url,{method:'POST',headers:{'Content-Type':'text/plain'},body:'{}'}))).status,415);
 assert.equal((await x.run(post({receipts:[receipt(1)],source_label:'a',duration_ms:1},{Origin:'https://evil.invalid'}))).status,403);
 assert.equal((await x.run(new Request(url,{method:'DELETE'}))).status,405);
 assert.equal(x.wire.length,0);
});

test('reused or stale holds map to 409; Supabase errors fail closed',async()=>{
 assert.equal((await rig({rpc:{status:'stale'}}).run(post({receipts:[receipt(1)],source_label:'a',duration_ms:1}))).status,409);
 for(const o of [{rpc:{status:'deny'}},{rpc:{status:'invalid'}},{rpcStatus:500},{rpc:{status:'recorded',id:'x'}}])
  assert.equal((await rig(o).run(post({receipts:[receipt(1)],source_label:'a',duration_ms:1}))).status,503);
});

test('labels are cleaned and capped; empty label falls back',()=>{
 assert.equal(cleanLabel(' a\n<b>\tc '),'a b c');assert.equal([...cleanLabel('я'.repeat(300))].length,120);assert.equal(cleanLabel(''),null);
 assert.equal(validateRun({receipts:[receipt(1)],duration_ms:5},proof,now()).run_label,'Uploaded quiz');
});

test('GET list and single run read through the publishable key only',async()=>{
 const x=rig({rows:[{id:runId,created_at:'2026-12-18T12:00:00Z',model:H,source_label:'a',question_count:2,flagged_count:1,duration_ms:1,cost_micro_usd:2000}]});
 const l=await (await x.run(new Request(url))).json();
 assert.equal(l.enabled,true);assert.equal(l.runs.length,1);
 assert.match(x.wire[0][0],/quiz_qa_runs\?select=id,created_at,model,source_label,question_count,flagged_count,duration_ms,cost_micro_usd&order=created_at\.desc&limit=50$/);
 assert.ok(!x.wire[0][0].includes('results'));
 const one=await x.run(new Request(url+'?id='+runId));assert.equal(one.status,200);assert.match(x.wire[1][0],/id=eq\.aaaaaaaa-/);
 assert.equal((await x.run(new Request(url+'?id=1;drop'))).status,400);
 assert.equal((await rig({rows:[]}).run(new Request(url+'?id='+runId))).status,404);
});

test('Netlify wrapper: only published production with public guest mode is enabled',async()=>{
 const seen=[];const factory=({env})=>{seen.push(env);return runsHandler({env,io:async()=>Response.json([]),now})};
 const full={...env,QA_PUBLIC_GUEST_ENABLED:'true',OPENROUTER_PAID_API_KEY_1:'secret_should_not_pass'};
 const h=makeRunsDeployHandler({env:full,factory});
 assert.equal((await (await h(new Request(url),{deploy:{context:'production',published:true}})).json()).enabled,true);
 assert.ok(!('OPENROUTER_PAID_API_KEY_1' in seen[0]));
 assert.equal((await (await h(new Request(url),{deploy:{context:'deploy-preview'}})).json()).enabled,false);
 assert.equal((await h(post({receipts:[receipt(1)],source_label:'a',duration_ms:1}),{deploy:{context:'deploy-preview'}})).status,503);
 const off=makeRunsDeployHandler({env:{...full,QA_RUNS_HISTORY_ENABLED:'false'},factory});
 assert.equal((await (await off(new Request(url),{deploy:{context:'production',published:true}})).json()).enabled,false);
});
