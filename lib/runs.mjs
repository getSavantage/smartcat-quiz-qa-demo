// Public History of "Check all" runs.
//   GET  /api/quiz-runs          -> newest 50 runs (no results)
//   GET  /api/quiz-runs?id=UUID  -> one run with its stored results
//   POST /api/quiz-runs          -> {receipts:[...], source_label, duration_ms}
// Anti-spam: a run is accepted only with signed receipts from this server's own Haiku verdicts (see run-receipts.mjs).
// Each receipt is bound to a Supabase budget hold that Supabase lets back exactly one run, within 2 hours.
// So every stored row is backed by real, budget-capped checks, results text comes from the server, and
// cost is computed in Supabase. The browser controls only the file label (120 chars) and the duration.
import {limitedText} from './live.mjs';
import {verifyReceipt} from './run-receipts.mjs';
import {HAIKU_ID} from './haiku-budget.mjs';

const SB='https://htpcjdwaqzeegftujqdm.supabase.co';
const PUB=/^sb_publishable_[A-Za-z0-9_-]{20,180}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_RUN_BODY=458752, MAX_RECEIPTS=100, MAX_LABEL=120, LIST_LIMIT=50;
const LIST_FIELDS='id,created_at,model,source_label,question_count,flagged_count,duration_ms,cost_micro_usd';

class Fault extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}}
const must=(b,status,code)=>{if(!b)throw new Fault(status,code)};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});

export function cleanLabel(x){
 if(typeof x!=='string')return null;
 const s=x.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim();
 return s?[...s].slice(0,MAX_LABEL).join(''):null;
}
export function validateRun(body,secret,now){
 must(body&&typeof body==='object'&&!Array.isArray(body),400,'invalid_payload');
 must(Object.keys(body).every(k=>['receipts','source_label','duration_ms'].includes(k)),400,'invalid_payload');
 const {receipts,duration_ms}=body;
 must(Array.isArray(receipts)&&receipts.length>=1&&receipts.length<=MAX_RECEIPTS,400,'invalid_receipts');
 must(Number.isSafeInteger(duration_ms)&&duration_ms>=0&&duration_ms<=3600000,400,'invalid_duration');
 const label=cleanLabel(body.source_label)??'Uploaded quiz';
 const items=receipts.map(r=>verifyReceipt(secret,r,now));
 must(items.every(Boolean),400,'invalid_receipts');
 must(new Set(items.map(x=>x.h)).size===items.length,400,'duplicate_receipts');
 must(items.every(x=>x.m===HAIKU_ID),400,'invalid_receipts');
 const results=items.map(x=>({qid:x.q,issue_type:x.t,verdict:x.v,reason:x.r,fix:x.f}));
 return {receipt_ids:items.map(x=>x.h),run_model:HAIKU_ID,run_label:label,run_duration_ms:duration_ms,run_results:results};
}
function configured(env){
 return PUB.test(env.QA_SUPABASE_PUBLISHABLE_KEY??'')&&/^[0-9a-f]{64}$/.test(env.QA_PUBLIC_GUEST_RPC_SECRET??'')&&env.QA_RUNS_HISTORY_ENABLED!=='false';
}
async function sb(io,env,pathname,init={}){
 let r;
 try{
  r=await io(SB+pathname,{...init,headers:{apikey:env.QA_SUPABASE_PUBLISHABLE_KEY,Accept:'application/json',...(init.body?{'Content-Type':'application/json'}:{})},
   signal:AbortSignal.timeout(4000),redirect:'error',cache:'no-store'});
 }catch{throw new Fault(503,'history_unavailable')}
 must(r.ok,503,'history_unavailable');
 let raw;try{raw=await limitedText(r.body,4*1024*1024)}catch{throw new Fault(503,'history_unavailable')}
 try{return JSON.parse(raw)}catch{throw new Fault(503,'history_unavailable')}
}
export function runsHandler({env=process.env,io=fetch,now=Date.now}={}){
 return async req=>{
  try{
   const origin=req.headers.get('origin');
   must(!origin||origin===new URL(req.url).origin,403,'origin_rejected');
   const on=configured(env);
   if(req.method==='GET'){
    if(!on)return json({enabled:false,runs:[]});
    const id=new URL(req.url).searchParams.get('id');
    if(id!==null){
     must(UUID.test(id),400,'invalid_id');
     const rows=await sb(io,env,'/rest/v1/quiz_qa_runs?select=*&id=eq.'+id.toLowerCase());
     must(Array.isArray(rows)&&rows.length===1,404,'not_found');
     return json({enabled:true,run:rows[0]});
    }
    const rows=await sb(io,env,'/rest/v1/quiz_qa_runs?select='+LIST_FIELDS+'&order=created_at.desc&limit='+LIST_LIMIT);
    must(Array.isArray(rows),503,'history_unavailable');
    return json({enabled:true,runs:rows.slice(0,LIST_LIMIT)});
   }
   must(req.method==='POST',405,'method_not_allowed');
   must(on,503,'history_not_configured');
   must(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json',415,'content_type');
   const declared=req.headers.get('content-length');
   must(!declared||(/^\d+$/.test(declared)&&Number(declared)<=MAX_RUN_BODY),413,'payload_too_large');
   let body;
   try{body=JSON.parse(await limitedText(req.body,MAX_RUN_BODY))}catch(e){if(e?.code==='payload_too_large')throw new Fault(413,'payload_too_large');throw new Fault(400,'invalid_json')}
   const run=validateRun(body,env.QA_PUBLIC_GUEST_RPC_SECRET,now());
   const out=await sb(io,env,'/rest/v1/rpc/record_quiz_qa_run',{method:'POST',body:JSON.stringify({server_proof:env.QA_PUBLIC_GUEST_RPC_SECRET,...run})});
   if(out?.status==='stale')throw new Fault(409,'receipts_used_or_expired');
   must(out?.status==='recorded'&&UUID.test(out.id??''),503,'history_unavailable');
   return json({id:out.id},201);
  }catch(e){
   if(e instanceof Fault)return json({error:e.code},e.status);
   return json({error:'internal_error'},500);
  }
 };
}
// Netlify: only the published production deploy talks to Supabase; previews get a disabled history.
export function makeRunsDeployHandler({env=process.env,factory=runsHandler}={}){
 return (request,context)=>{
  const d=context?.deploy, prod=d?.context==='production'&&d.published===true;
  const scoped=prod&&env.QA_PUBLIC_GUEST_ENABLED==='true'?{QA_SUPABASE_PUBLISHABLE_KEY:env.QA_SUPABASE_PUBLISHABLE_KEY,
   QA_PUBLIC_GUEST_RPC_SECRET:env.QA_PUBLIC_GUEST_RPC_SECRET,QA_RUNS_HISTORY_ENABLED:env.QA_RUNS_HISTORY_ENABLED}:{};
  return factory({env:scoped})(request);
 };
}
