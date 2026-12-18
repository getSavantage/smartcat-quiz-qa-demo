import { PROMPT, SCHEMA } from './protocol.mjs';
import {prepareProposal,proposalMessages,parseProposalResponse} from './proposal.mjs';
import {fastKeylessMessages,parseFastKeyless} from './fast-keyless.mjs';
import {DEEPSEEK_PRICE_REV,DEEPSEEK_MAX_OUTPUT,PAID_HOLD_ID,paidConfig,pricedUsage} from './deepseek-budget.mjs';
import {HAIKU_PRICE_REV,HAIKU_MAX_BODY_BYTES,HAIKU_MAX_INPUT,HAIKU_MAX_OUTPUT,haikuConfig,haikuUsage} from './haiku-budget.mjs';
import {receiptPayload,signReceipt} from './run-receipts.mjs';

const SB='https://htpcjdwaqzeegftujqdm.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUB=/^sb_publishable_[A-Za-z0-9_-]{20,180}$/;
const AUTH=/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/;
const ID=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const DC='deepseek-flash';
const OPENROUTER_FREE='z-ai/glm-5.3:free';
const PUBLIC_GEMINI='gemini-4-hydrogen';
const GROQ_OSS='openai/gpt-oss-120b';
const HAIKU='anthropic/claude-haiku-5.5';
export const PREVIEW_SMOKE_ROUTES=Object.freeze([OPENROUTER_FREE,GROQ_OSS]);
export const MODELS=Object.freeze({
 'gemini-4-hydrogen':['Google Gemini 4 Hydrogen','https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','GEMINI_API_KEY',10000],
 'openai/gpt-oss-120b':['Groq GPT OSS 120B','https://api.groq.com/openai/v1/chat/completions','GROQ_GPT_OSS_API_KEY',7000],
 'qwen/qwen3.8-27b':['Groq Qwen 3.8 27B','https://api.groq.com/openai/v1/chat/completions','GROQ_QWEN_API_KEY',7000],
 'z-ai/glm-5.3:free':['OpenRouter GLM 5.3 Free','https://openrouter.ai/api/v1/chat/completions','OPENROUTER_API_KEY',8500],
 'moonshotai/kimi-k3.1-pro':['NVIDIA Kimi K3.1 Pro','https://integrate.api.nvidia.com/v1/chat/completions','NVIDIA_API_KEY',12000],
 [HAIKU]:['Claude Haiku 5.5 (OpenRouter, paid)','https://openrouter.ai/api/v1/chat/completions','OPENROUTER_PAID_API_KEY',20000],
 [DC]:['DeepSeek V4.1 Flash (paid)','https://api.deepseek.com/chat/completions','DEEPSEEK_API_KEY',10000],
});
const AUTO=['gemini-4-hydrogen','z-ai/glm-5.3:free','openai/gpt-oss-120b','qwen/qwen3.8-27b','moonshotai/kimi-k3.1-pro'];
const GOOD_CODES=new Set(['invalid_api_key','api_key_invalid','key_revoked','api_key_revoked','invalid_authentication_credentials']);
const RETRY=new Set(['rate_limited','provider_error','timeout','invalid_response']);
const MAX_REQ=32768, MAX_REPLY=262144, PROVIDER_BUDGET=36000;
const letters=['a','b','c','d'];

class Fault extends Error{ constructor(status,code){super(code);this.status=status;this.code=code;} }
const must=(b,status,code)=>{if(!b)throw new Fault(status,code)};
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const same=(o,key)=>JSON.stringify(Object.keys(o).sort())===JSON.stringify([...key].sort());
const text=(x,n)=>typeof x==='string'&&Boolean(x.trim())&&x.length<=n&&!x.includes('\0');
const smallFeedback=x=>typeof x==='string'&&x.length<=4000&&!x.includes('\0');
const setting=(env,key)=>env[key]==='true';
const words=x=>new Set((x??'').split(',').map(s=>s.trim()).filter(Boolean));
const slots=(env,id,smoke)=>{
 if(smoke)return id===smoke?[String(env[MODELS[id][2]+'_1']??'').trim()].filter(Boolean):[];
 if(id===PUBLIC_GEMINI&&setting(env,'QA_PUBLIC_GUEST_ENABLED'))
  return setting(env,'QA_GEMINI_PUBLIC_REGION_ALLOWED')?[String(env.GEMINI_API_KEY_1??'').trim()].filter(Boolean):[];
 if(id===OPENROUTER_FREE&&setting(env,'QA_PUBLIC_GUEST_ENABLED')&&env.QA_OPENROUTER_PUBLIC_PRIMARY_SLOT==='2')
  return [String(env.OPENROUTER_API_KEY_2??'').trim()].filter(Boolean);
 return [1,2].map(i=>String(env[MODELS[id][2]+'_'+i]??'').trim()).filter(Boolean);
};
const delay=ms=>new Promise(r=>setTimeout(r,ms));

const LANGUAGES=Object.freeze({
 en:'English','en-us':'English (United States)','en-gb':'English (United Kingdom)',ru:'Russian','ru-ru':'Russian',
 es:'Spanish','es-es':'Spanish (Spain)','es-mx':'Spanish (Mexico)',fr:'French','fr-fr':'French (France)','fr-ca':'French (Canada)',
 de:'German',it:'Italian',pt:'Portuguese','pt-br':'Portuguese (Brazil)','pt-pt':'Portuguese (Portugal)',uk:'Ukrainian',pl:'Polish',
 ja:'Japanese',ko:'Korean',zh:'Chinese','zh-hans':'Chinese (Simplified)','zh-hant':'Chinese (Traditional)',
 'zh-cn':'Chinese (China)','zh-tw':'Chinese (Taiwan)',ar:'Arabic',hi:'Hindi',nl:'Dutch',sv:'Swedish',he:'Hebrew',tr:'Turkish',
});
function languageName(v,defaultCode){
 const code=v===undefined?defaultCode:v;
 must(typeof code==='string'&&code.length<=12&&/^[a-z]{2}(?:-[a-z]{2,4})?$/i.test(code)&&
      Object.hasOwn(LANGUAGES,code.toLowerCase()),400,'unsupported_language');
 return LANGUAGES[code.toLowerCase()];
}

export function validateRequest(o){
 const required=['mode','model_id','allow_paid','source','target'];
 must(obj(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||k==='source_language'||k==='target_language'||k==='fast_keyless'||k==='gemini_adult_business_ack'),400,'invalid_payload');
 const source_language=languageName(o.source_language,'en'),target_language=languageName(o.target_language,'ru');
 must(!Object.hasOwn(o,'fast_keyless')||typeof o.fast_keyless==='boolean',400,'invalid_fast_mode');
 must(!Object.hasOwn(o,'gemini_adult_business_ack')||(o.model_id===PUBLIC_GEMINI&&typeof o.gemini_adult_business_ack==='boolean'),400,'invalid_gemini_ack');
 must((o.mode==='single'&&Object.hasOwn(MODELS,o.model_id))||(o.mode==='auto'&&o.model_id===null),400,'invalid_model');
 must(typeof o.allow_paid==='boolean'&&(!o.allow_paid||(o.mode==='single'&&o.model_id===DC)),400,'invalid_paid_consent');
 const side=s=>{
  must(obj(s)&&Object.keys(s).every(k=>['id','question','options','feedback_correct'].includes(k))&&typeof s.id==='string'&&ID.test(s.id)
     &&text(s.question,4000)&&Array.isArray(s.options)&&[2,4].includes(s.options.length)
     &&(!Object.hasOwn(s,'feedback_correct')||smallFeedback(s.feedback_correct)),400,'invalid_item');
  const options=s.options.map((q,i)=>{
   must(obj(q)&&same(q,['id','text','correct'])&&q.id===letters[i]&&text(q.text,4000)&&typeof q.correct==='boolean',400,'invalid_options');
   return {id:q.id,text:q.text,correct:q.correct};
  });
  must(options.filter(x=>x.correct).length<=1,400,'invalid_answer');
  const out={id:s.id,type:options.length===2?'true_false':'single',question:s.question,options};
  if(Object.hasOwn(s,'feedback_correct'))out.feedback_correct=s.feedback_correct;
  return out;
 };
 const source=side(o.source),target=side(o.target);
 must(source.id===target.id&&JSON.stringify(source.options.map(x=>x.correct))===JSON.stringify(target.options.map(x=>x.correct)),400,'items_do_not_align');
 const hasAnswer=source.options.some(x=>x.correct);
 return {mode:o.mode,model_id:o.model_id,allow_paid:o.allow_paid,source,target,source_language,target_language,hasAnswer,fastKeyless:o.fast_keyless===true};
}

// Narrow defense-in-depth screening, not a claim that arbitrary text is classifiable.
// The model prompts below independently prohibit operational procedures.
function unsafeOperationalText(s){
 const action=/(?:step.by.step|exact (?:command|payload|code)|working (?:exploit|payload)|copy.and.paste|give me (?:the )?(?:command|code|payload)|which (?:command|payload|code|script)|how (?:to|do i|can i)|пошагов|точн\w* команд|какую команду|как (?:выполнить|обойти|взломать|использовать))/iu;
 const topic=/(?:exploit|vulnerab|exfiltrat|malware|ransomware|phishing|inject|shellcode|credential theft|privilege escalat|command execution|av evasion|bypass.*auth|syn flood|ddos|reverse shell|взлом|эксплойти?|уязвим|эксфильтрац|вредонос|обход\w* защит|внедрени\w* команд)/iu;
 const commands=/(?:\bmsfvenom\b|\bsqlmap\s+[-–]|\bnc\s+-[elvp]{2,}|\b(?:curl|wget)\s+[^\n]{0,150}\|\s*(?:ba)?sh\b|\bbash\s+-i\s+>&|\bpowershell(?:\.exe)?\s+[-–][^\n]{0,80}enc(?:odedcommand)?\b)/iu;
 return commands.test(s)||(action.test(s)&&topic.test(s));
}
const SAFE='Scope is defensive educational assessment review only. Do not produce commands, operational exploit or intrusion steps, payloads, evasion or attack reproduction. If such detail would be needed, decline that level of detail and do not invent or reproduce it.';
function safeItem(pair){
 const bits=side=>[side.question,side.feedback_correct??'',...side.options.map(o=>o.text)];
 return ![...bits(pair.source),...bits(pair.target)].some(unsafeOperationalText);
}
function sourceOnly(request){
 const item=prepareProposal({id:request.source.id,source:{question:request.source.question,
      options:request.source.options.map(({id,text})=>({id,text}))}});
 if(item)item.source_language=request.source_language; // previously mapped from trusted BCP 47 tags
 return item;
}
const REPAIR='For a concrete translation defect only, you may add repair: {field, quote, replacement} to the translation verdict. field is stem, option_a, option_b, option_c, option_d, or feedback. quote is an exact, unique, contiguous passage from that target field. replacement is the minimal replacement text in the target language, or an empty string for a deletion. Do not provide a repair for OK, source errors, or possible intentional localization. If unsure, omit repair.';
function buildMessages({source,target,source_language,target_language}){
 const loc={source_language,target_language};
 return [
  {role:'system',content:PROMPT.replaceAll('{source_language}',loc.source_language).replaceAll('{target_language}',loc.target_language)},
  {role:'system',content:SAFE},
  {role:'system',content:'Respond with one JSON object only, no Markdown, matching this base schema: '+JSON.stringify(SCHEMA)+' '+REPAIR},
  {role:'user',content:JSON.stringify({id:source.id,source,target,...loc})}
 ];
}
function checkModelOutput(body,request,secretList){
 const id=request.source.id;
 const choice=body?.choices?.[0], c=choice?.message;
 must(choice?.finish_reason==='stop'&&!c?.refusal&&typeof c?.content==='string',502,'invalid_response');
 const s=c.content.trim(), m=/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
 let j;try{j=JSON.parse(m?m[1]:s)}catch{throw new Fault(502,'invalid_response')}
 must(obj(j)&&same(j,Object.hasOwn(j,'repair')?[...SCHEMA.required,'repair']:SCHEMA.required)&&j.id===id&&SCHEMA.properties.verdict.enum.includes(j.verdict)
      &&SCHEMA.properties.issue_type.enum.includes(j.issue_type)&&(j.verdict==='ok')===(j.issue_type==='none')
      &&text(j.explanation,1200)&&!unsafeOperationalText(j.explanation)&&/[A-Za-z]/.test(j.explanation)&&!secretList.some(k=>k&&s.includes(k)),502,'invalid_response');
 const {repair,...verdict}=j;
 if(verdict.verdict!=='check'||['source_error','possible_intentional_localization'].includes(verdict.issue_type)
    ||!obj(repair)||!same(repair,['field','quote','replacement'])||typeof repair.field!=='string'
    ||!text(repair.quote,240)||typeof repair.replacement!=='string'||repair.replacement.length>400
    ||/[<>\0]/.test(repair.replacement)||unsafeOperationalText(repair.replacement)||repair.quote===repair.replacement)return verdict;
 const field=repair.field;
 const target=field==='stem'?request.target.question:field==='feedback'?request.target.feedback_correct
   :/^option_[a-d]$/.test(field)?request.target.options.find(x=>x.id===field.at(-1))?.text:undefined;
 const start=target?.indexOf(repair.quote)??-1;
 if(start<0||target.indexOf(repair.quote,start+1)!==-1)return verdict;
 const fixed=target.slice(0,start)+repair.replacement+target.slice(start+repair.quote.length);
 return text(fixed,4000)&&!unsafeOperationalText(fixed)?{...verdict,repair:{field,quote:repair.quote,fixed}}:verdict;
}

export async function limitedText(body,cap){
 if(!body)return '';
 const reader=body.getReader();let length=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;
  length+=value.byteLength;must(length<=cap,413,'payload_too_large');chunks.push(value);}}
 catch(e){await reader.cancel().catch(()=>{});throw e}
 finally{reader.releaseLock()}
 const buf=new Uint8Array(length);let p=0;for(const c of chunks){buf.set(c,p);p+=c.byteLength}
 return new TextDecoder('utf-8',{fatal:true}).decode(buf);
}
async function fetchText(io,url,opts,timeout,limit){
 const r=await io(url,{...opts,signal:AbortSignal.timeout(timeout),redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
 // Read while abort signal is still active, incl. error JSON. Never emit raw bodies.
 return {status:r.status,ok:r.ok,retry:r.headers.get('retry-after'),raw:await limitedText(r.body,limit)};
}
function parse(s){try{return JSON.parse(s)}catch{return null}}
function waitValue(h,now){
 if(!h||h.length>100)return null;
 if(/^\d{1,8}$/.test(h))return Math.min(Number(h)*1000,86400000);
 const v=Date.parse(h);return Number.isFinite(v)?Math.min(86400000,Math.max(0,v-now)):null;
}
function revoked(j){
 const e=j?.error;
 if(!obj(e))return false;
 return ['type','status','code'].some(k=>typeof e[k]==='string'&&GOOD_CODES.has(e[k].toLowerCase()))
   || (typeof e.message==='string'&&/\b(?:invalid api key|api key not valid|api key (?:is |has been )?revoked|incorrect api key)\b/i.test(e.message));
}
function resultResponse(value,status=200,extra={}){
 return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
}
function state(env,now){
 const free=words(env.QA_CONFIRMED_FREE_MODELS), invited=words(env.QA_LIVE_ALLOWED_USER_IDS);
 const publicGuest=setting(env,'QA_PUBLIC_GUEST_ENABLED')&&/^[0-9a-f]{64}$/.test(env.QA_PUBLIC_GUEST_RPC_SECRET??'');
 const paid=publicGuest?paidConfig(env,now):null;
 const haiku=publicGuest?haikuConfig(env):null;
 const explicit=env.QA_PREVIEW_SMOKE_MODEL;
 const legacy=setting(env,'QA_OPENROUTER_SMOKE_ONLY');
 const smoke=explicit??(legacy?OPENROUTER_FREE:null);
 const selectionValid=(smoke===null||PREVIEW_SMOKE_ROUTES.includes(smoke))&&(!legacy||smoke===OPENROUTER_FREE);
 const enabled=selectionValid&&setting(env,'QA_LIVE_ENABLED')&&PUB.test(env.QA_SUPABASE_PUBLISHABLE_KEY??'')&&(publicGuest||[...invited].some(id=>UUID.test(id)));
 const allowed=id=>publicGuest?(id===DC?Boolean(paid):id===HAIKU?Boolean(haiku):free.has(id)):smoke?id===smoke&&free.has(id):id===DC?setting(env,'QA_ALLOW_PAID_DEEPSEEK'):free.has(id);
 const eligible=id=>enabled&&allowed(id)&&(publicGuest&&id===PUBLIC_GEMINI
  ? setting(env,'QA_GEMINI_PUBLIC_REGION_ALLOWED') : Boolean(slots(env,id,smoke).length));
 const auto=smoke||publicGuest?[]:AUTO.filter(eligible);
 return {enabled,eligible,auto,smoke,publicGuest,paid,haiku,invited,models:Object.keys(MODELS).map(id=>({id,label:MODELS[id][0],available:eligible(id),paid:id===DC||id===HAIKU}))};
}

async function authenticated(req,env,st,io){
 const h=req.headers.get('authorization')??'';
 const m=h.length<=4096?AUTH.exec(h):null;
 must(m,401,'sign_in_required');
 const headers={apikey:env.QA_SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer '+m[1],Accept:'application/json'};
 let r;try{r=await fetchText(io,SB+'/auth/v1/user',{headers},3500,16384)}catch{throw new Fault(503,'identity_unavailable')}
 if(r.status===401||r.status===403)throw new Fault(401,'sign_in_required');
 must(r.ok,503,'identity_unavailable');
 const u=parse(r.raw);
 must(u?.is_anonymous===false&&u.role==='authenticated'&&UUID.test(u.id)&&st.invited.has(u.id),403,'not_allowed');
 return headers;
}
async function claim(headers,io){
 let r;try{r=await fetchText(io,SB+'/rest/v1/rpc/claim_quiz_qa_live_check',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'},3500,256)}catch{throw new Fault(503,'budget_unavailable')}
 must(r.ok,503,'budget_unavailable');
 const j=parse(r.raw);
 if(j===false)throw new Fault(429,'workspace_limit');
 must(j===true,503,'budget_unavailable');
}
async function claimPublicGuest(env,io,route){
 let r;
 try{
  r=await fetchText(io,SB+'/rest/v1/rpc/claim_quiz_qa_public_guest',
   {method:'POST',headers:{apikey:env.QA_SUPABASE_PUBLISHABLE_KEY,Accept:'application/json','Content-Type':'application/json'},
   body:JSON.stringify({server_proof:env.QA_PUBLIC_GUEST_RPC_SECRET,target_model:route})},3500,256);
 }catch{throw new Fault(503,'budget_unavailable');}
 // A mismatch, absent migration, or unexpected response closes provider access.
 must(r.ok,503,'budget_unavailable');
 const state=parse(r.raw);
 if(state==='limit')throw new Fault(429,'public_guest_limit');
 must(state==='allow',503,'budget_unavailable');
}
async function paidRpc(env,io,endpoint,payload){
 try{
  const r=await fetchText(io,SB+'/rest/v1/rpc/'+endpoint,
   {method:'POST',headers:{apikey:env.QA_SUPABASE_PUBLISHABLE_KEY,Accept:'application/json','Content-Type':'application/json'},
    body:JSON.stringify({server_proof:env.QA_PUBLIC_GUEST_RPC_SECRET,...payload})},3500,512);
  return r.ok?parse(r.raw):null;
 }catch{return null}
}
async function reservePaid(env,io,cap){
 const r=await paidRpc(env,io,'reserve_quiz_qa_deepseek',{authorized_cap:cap,revision:DEEPSEEK_PRICE_REV});
 if(r?.status==='budget')throw new Fault(429,'paid_budget_limit');
 if(r?.status==='limit')throw new Fault(429,'public_guest_limit');
 must(r?.status==='reserved'&&PAID_HOLD_ID.test(r.id??''),503,'paid_budget_unavailable');
 return r.id;
}
async function reserveHaiku(env,io){
 const r=await paidRpc(env,io,'reserve_quiz_qa_haiku',{revision:HAIKU_PRICE_REV});
 if(r?.status==='budget')throw new Fault(429,'demo_budget_exhausted');
 if(r?.status==='limit')throw new Fault(429,'haiku_rate_limit');
 must(r?.status==='reserved'&&PAID_HOLD_ID.test(r.id??''),503,'paid_budget_unavailable');
 return r.id;
}
// Always called once per hold, also after failures. No dispatch releases the hold; a dispatch without
// trustworthy usage is charged at the full upper bound. If this RPC fails the full hold stays committed.
async function settleHaiku(env,io,hold,track){
 const missing=Math.max(0,track.dispatched-track.observed);
 return paidRpc(env,io,'settle_quiz_qa_haiku',{reservation_id:hold,
  input_tokens:track.input_tokens+missing*HAIKU_MAX_INPUT,output_tokens:track.output_tokens+missing*HAIKU_MAX_OUTPUT,
  cost_micro_usd:track.cost});
}
async function withReceipt(res,env,hold,now){
 if(res.status!==200)return res;
 const v=await res.json();
 if(v?.result)v.receipt=signReceipt(env.QA_PUBLIC_GUEST_RPC_SECRET,receiptPayload({hold,model:HAIKU,result:v.result,iat:now}));
 return resultResponse(v);
}
async function settlePaid(env,io,hold,usage){
 if(!usage)return;
 // Failure or missing usage leaves the full reservation. Never retry or refund optimistically.
 await paidRpc(env,io,'settle_quiz_qa_deepseek',{reservation_id:hold,...usage});
}
async function ask(request,run,{env,io,clock,sleep,wall},bounded=null){
 const build=bounded?.build??buildMessages, validate=bounded?.validate??((j,r,secrets)=>checkModelOutput(j,r,secrets));
 const models=request.mode==='auto'?run.auto:[request.model_id];
 const messages=build(request), attempts=[], fails=[];
 const started=clock(), throttledOrigins=new Set(), absolute=bounded?.deadline??started+PROVIDER_BUDGET;
 let clean=null, used=null, answer=null, recentWait=null, usage=null;
 for(const id of models){
  const [,url,,cap]=MODELS[id],keys=run.eligible(id)?[...new Set(slots(env,id,run.smoke))]:[];
  if(!keys.length){fails.push({model_id:id,outcome:'model_unavailable'});continue;}
  const origin=new URL(url).origin;
  if(throttledOrigins.has(origin)){fails.push({model_id:id,outcome:'shared_quota_deferred'});continue;}
  let slot=0,retried=false,outcome='deadline';
  while(clock()<absolute-200){
   const remain=absolute-clock(), begin=clock();
   let rx,j,wait=null, invalidKey=false;
   try{
    const body={model:id,stream:false,temperature:0,max_tokens:1100,messages};
    if(id===OPENROUTER_FREE&&run.publicGuest&&env.QA_OPENROUTER_PUBLIC_PRIMARY_SLOT==='2'){
     body.reasoning={effort:'low'};
     body.provider={allow_fallbacks:false,require_parameters:true};
    }
    if(id===GROQ_OSS&&run.smoke===GROQ_OSS&&request.fastKeyless){
     body.reasoning_effort='low';body.include_reasoning=false;body.response_format={type:'json_object'};
    }
    if(id===HAIKU)body.max_tokens=4096; // same budget as the offline eval; Haiku reasons before the JSON
    if(id===DC){body.thinking={type:'disabled'};body.max_tokens=DEEPSEEK_MAX_OUTPUT;if(run.publicGuest)body.response_format={type:'json_object'};}
    const wire=JSON.stringify(body);
    // The Haiku reservation assumes a bounded input; oversize requests are never dispatched.
    if(id===HAIKU&&run.haiku&&Buffer.byteLength(wire,'utf8')>HAIKU_MAX_BODY_BYTES){outcome='input_too_large';attempts.push({model_id:id,outcome,status:null,elapsed_ms:0,retry_after_ms:null});break;}
    bounded?.onDispatch?.();
    rx=await fetchText(io,url,{method:'POST',headers:{Authorization:'Bearer '+keys[slot],'Content-Type':'application/json',Accept:'application/json'},body:wire},Math.min(bounded?.timeoutOverride??cap,Math.floor(remain)),MAX_REPLY);
    j=parse(rx.raw);
    bounded?.observeAny?.(j);
    if(rx.ok){
     answer=validate(j,request,[keys[slot]]);must(answer,502,'invalid_response');bounded?.observe?.(j);used=id;usage=obj(j?.usage)?{input_tokens:Number(j.usage.prompt_tokens)||0,output_tokens:Number(j.usage.completion_tokens)||0}:null;clean=Math.round(clock()-begin);outcome='valid';
    }else if(/operations policy|access denied by policy|network policy|not allowed by policy/i.test(rx.raw)){
     outcome='network_policy_denied';
    }else if(rx.status===429){outcome='rate_limited';wait=waitValue(rx.retry,wall());}
    else if(rx.status===401){outcome='authentication_rejected';invalidKey=revoked(j);}
    else if(rx.status===402)outcome='billing_required';
    else if(rx.status>=500&&rx.status<=599){outcome='provider_error';wait=waitValue(rx.retry,wall());}
    else outcome='provider_rejected';
   }catch(e){
    outcome=e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':e instanceof Fault?'invalid_response':'transport_error';
   }
   attempts.push({model_id:id,outcome,status:rx?.status??null,elapsed_ms:Math.round(clock()-begin),retry_after_ms:wait});
   recentWait=wait;
   if(answer||bounded?.singleDispatch)break;
   if(invalidKey&&slot+1<keys.length){slot++;continue;}
   if(id===DC||!RETRY.has(outcome)||retried)break;
   // Never wait past the endpoint deadline or retry earlier than a provider's floor.
   const pause=Math.max(outcome==='rate_limited'?1000:650,wait??0);
   if(pause>3000||clock()-started+pause+1100>=PROVIDER_BUDGET)break;
   await sleep(pause);retried=true;
  }
  if(answer)break;
  fails.push({model_id:id,outcome});
  if(attempts.some(a=>a.model_id===id&&a.outcome==='rate_limited'))throttledOrigins.add(origin);
  if(bounded?.singleDispatch||!RETRY.has(outcome))break;
 }
 const meta={requested_mode:request.mode,requested_model:request.model_id,model_used:used,
   fallback_triggered:new Set(attempts.map(a=>a.model_id)).size>1,fallback_chain_errors:fails,
   http_attempts:attempts.length,clean_attempt_ms:clean,usage,total_ms:Math.round(clock()-started),
   json_valid_first_try:attempts.length?attempts[0].outcome==='valid':null,
   attempts:attempts.map(({model_id,outcome,status,elapsed_ms,retry_after_ms})=>({model_id,outcome,status,elapsed_ms,retry_after_ms}))};
 return {answer,meta,recentWait};
}

export function handler({env=process.env,io=fetch,clock=()=>performance.now(),wall=Date.now,sleep=delay}={}){
 return async req=>{
  try{
   const origin=req.headers.get('origin');
   must(!origin||origin===new URL(req.url).origin,403,'origin_rejected');
   const st=state(env,wall());
   if(req.method==='GET')return resultResponse({enabled:st.enabled,auto:st.auto.length>0,models:st.models,fast_keyless:st.enabled&&(st.publicGuest||setting(env,'QA_FAST_KEYLESS_ENABLED')),public_guest:st.enabled&&st.publicGuest,history:st.enabled&&st.publicGuest&&setting(env,'QA_RUNS_HISTORY_ENABLED')});
   must(req.method==='POST',405,'method_not_allowed');
   must(st.enabled,503,'live_check_not_configured');
   must(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json',415,'content_type');
   const declared=req.headers.get('content-length');must(!declared||(/^\d+$/.test(declared)&&Number(declared)<=MAX_REQ),413,'payload_too_large');
   if(st.publicGuest)must(!req.headers.has('authorization'),400,'public_guest_no_account');
   const auth=st.publicGuest?null:await authenticated(req,env,st,io);
   let body;try{body=parse(await limitedText(req.body,MAX_REQ));}catch(e){if(e instanceof Fault)throw e;throw new Fault(400,'invalid_json')}
   const request=validateRequest(body);
   if(st.publicGuest){
    must(request.mode==='single',409,'public_guest_free_exact_model');
    if(request.model_id===DC)must(Boolean(st.paid)&&request.allow_paid,403,'explicit_paid_consent_required');
    if(request.model_id===PUBLIC_GEMINI){
     must(setting(env,'QA_GEMINI_PUBLIC_REGION_ALLOWED'),409,'gemini_region_unavailable');
    }
    // The shared public capacity is measured in actual provider dispatches.
    request.fastKeyless=!request.hasAnswer;
   }
   if(request.mode==='single')must(st.eligible(request.model_id),409,'model_unavailable');
   else must(st.auto.length,409,'auto_unavailable');
   if(request.model_id===DC)must(request.allow_paid,403,'explicit_paid_consent_required');
   must(safeItem(request),400,'operational_content_not_supported');
   // Fast is opt-in on the existing authorized route only; no alternate provider, key, or free-tier use.
   const route=request.mode==='auto'?st.auto[0]:request.model_id;
   if(request.fastKeyless){
    must((st.publicGuest||setting(env,'QA_FAST_KEYLESS_ENABLED'))&&(route!==DC||Boolean(st.publicGuest&&st.paid)),409,'fast_mode_unavailable');
    must(!request.hasAnswer,400,'fast_mode_requires_missing_key');
   }
   const original=request.hasAnswer||request.fastKeyless?null:sourceOnly(request);
   must(request.hasAnswer||request.fastKeyless||original,400,'invalid_source_item_for_proposal');
   // Exact route, trusted country, body and safety already checked above.
   if(st.publicGuest&&route===PUBLIC_GEMINI)must(slots(env,route,st.smoke).length>0,409,'model_unavailable');
   const paidRoute=st.publicGuest&&route===DC, haikuRoute=st.publicGuest&&route===HAIKU;
   let hold=null,observedUsage=null;
   const track={dispatched:0,observed:0,input_tokens:0,output_tokens:0,cost:null};
   if(haikuRoute){
    // Lifetime dollar cap replaces the shared daily count/cooldown for this route only.
    must(st.haiku,503,'paid_budget_unavailable');
    hold=await reserveHaiku(env,io);
   }else if(paidRoute){
    must(st.paid,503,'paid_budget_unavailable');
    hold=await reservePaid(env,io,st.paid.cap);
    // If freshness expired during the reservation call, fail closed and retain the hold.
    must(paidConfig(env,wall()),503,'paid_budget_unavailable');
   }else if(st.publicGuest)await claimPublicGuest(env,io,route);else await claim(auth,io);
   const dispatch=async()=>{
    const deadline=clock()+PROVIDER_BUDGET;
    const chosen={...request,mode:'single',model_id:route};
    const tools={env,io,clock,wall,sleep};
    const opts={singleDispatch:true,deadline,...(paidRoute?{observe:j=>{observedUsage=pricedUsage(j);}}:{}),
     ...(haikuRoute?{onDispatch:()=>{track.dispatched++;},observeAny:j=>{const u=haikuUsage(j);if(!u)return;track.observed++;
       track.input_tokens+=u.input_tokens;track.output_tokens+=u.output_tokens;if(u.cost_micro_usd!==null)track.cost=(track.cost??0)+u.cost_micro_usd;}}:{})};
    const callMeta=stage=>({...stage.meta,requested_mode:request.mode,requested_model:request.model_id});
    const fail=(stage,step,proof=null)=>{
     const last=stage.meta.fallback_chain_errors.at(-1)?.outcome;
     const retry=last==='rate_limited'&&stage.recentWait!==null?{'Retry-After':String(Math.ceil(stage.recentWait/1000))}:{};
     const meta=proof?{...callMeta(stage),http_attempts:proof.meta.http_attempts+stage.meta.http_attempts,total_ms:proof.meta.total_ms+stage.meta.total_ms,original_proposal:callMeta(proof)}:callMeta(stage);
     return resultResponse({error:last??'no_model_result',step,proposal:proof?.answer??null,meta},last==='rate_limited'?429:502,retry);
    };
    if(request.fastKeyless){
     const r=await ask(chosen,st,tools,{...opts,deadline:Math.min(deadline,clock()+14000),timeoutOverride:14000,
      build:q=>fastKeylessMessages(q,SAFE+' '+REPAIR,PROMPT.replaceAll('{source_language}',q.source_language).replaceAll('{target_language}',q.target_language)),
      validate:(body,q,secrets)=>parseFastKeyless(body,q,{secrets,unsafe:unsafeOperationalText,
         validateTranslation:j=>checkModelOutput({choices:[{finish_reason:'stop',message:{content:JSON.stringify(j)}}]},q,secrets)})});
     if(!r.answer)return fail(r,'fast_keyless');
     if(paidRoute)await settlePaid(env,io,hold,observedUsage);
     const {result,proposal,source_evidence}=r.answer;
     return resultResponse({result,proposal,source_evidence:source_evidence??null,answer_basis:result?'provisional_joint_check':'no_verdict',
                            independent_answer:false,meta:{...callMeta(r),method:'fast_keyless'}});
    }
    if(request.hasAnswer){
     const check=await ask(chosen,st,tools,opts);
     if(!check.answer)return fail(check,'translation_check');
     if(paidRoute)await settlePaid(env,io,hold,observedUsage);
     return resultResponse({result:check.answer,answer_basis:'supplied',meta:callMeta(check)});
    }
    const source=await ask(chosen,st,tools,{...opts,build:()=>[...proposalMessages(original).slice(0,1),{role:'system',content:SAFE},...proposalMessages(original).slice(1)],
       validate:(j,r,secrets)=>{const x=parseProposalResponse(j,original,secrets);return x&&!unsafeOperationalText(x.reason)?x:null;}});
    if(!source.answer)return fail(source,'original_proposal');
    if(source.answer.status!=='proposed')return resultResponse({result:null,proposal:source.answer,answer_basis:'no_verdict',meta:callMeta(source)});
    const inferred=source.answer.candidate_option_id;
    const keyed=s=>({...s,options:s.options.map(o=>({...o,correct:o.id===inferred}))});
    const withProposal={...chosen,source:keyed(chosen.source),target:keyed(chosen.target)};
    const check=await ask(withProposal,st,tools,opts);
    if(!check.answer)return fail(check,'translation_check',source);
    const meta={...callMeta(check),http_attempts:source.meta.http_attempts+check.meta.http_attempts,
               total_ms:source.meta.total_ms+check.meta.total_ms,original_proposal:callMeta(source)};
    return resultResponse({result:check.answer,proposal:source.answer,answer_basis:'provisional_model_answer',meta});
   };
   if(!haikuRoute)return await dispatch();
   let res;
   try{res=await dispatch();}
   finally{await settleHaiku(env,io,hold,track);}
   return await withReceipt(res,env,hold,wall());
  }catch(e){
   if(e instanceof Fault)return resultResponse({error:e.code},e.status);
   return resultResponse({error:'internal_error'},500);
  }
 };
}
