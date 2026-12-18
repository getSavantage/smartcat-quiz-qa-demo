import {paidConfig} from './deepseek-budget.mjs';
import {HAIKU_ID,haikuConfig} from './haiku-budget.mjs';
import { handler, MODELS, PREVIEW_SMOKE_ROUTES } from './live.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLIC=/^sb_publishable_[A-Za-z0-9_-]{20,180}$/;
const PUBLIC_GEMINI='gemini-4-hydrogen';
const REVIEWED_GEMINI_COUNTRIES=new Set(['GE']);
function publicGeminiAllowed(env,country){
 if(env.QA_PUBLIC_GEMINI_ENABLED!=='true'||env.QA_PUBLIC_GEMINI_ADULT_BUSINESS_REVIEWED!=='true'||env.QA_PUBLIC_GEMINI_KEY_READY!=='true')return false;
 const countries=csv(env.QA_PUBLIC_GEMINI_COUNTRIES);
 return countries.length>0&&countries.every(c=>REVIEWED_GEMINI_COUNTRIES.has(c))&&
  typeof country==='string'&&REVIEWED_GEMINI_COUNTRIES.has(country)&&countries.includes(country);
}
const noLive=Object.freeze({QA_LIVE_ENABLED:'false'});
const csv=v=>typeof v==='string'?v.split(',').map(x=>x.trim()).filter(Boolean):[];
const owns=(k)=>Object.hasOwn(MODELS,k);
function scopedProduction(env,now,country){
 const publicGuest=env.QA_PUBLIC_GUEST_ENABLED==='true';
 // Public Haiku is paid and budget-gated; it never rides on the free-model list.
 const confirmed=csv(env.QA_CONFIRMED_FREE_MODELS).filter(x=>!(publicGuest&&x===HAIKU_ID));
 const haikuOn=publicGuest&&Boolean(haikuConfig(env));
 const invited=publicGuest?[]:csv(env.QA_LIVE_ALLOWED_USER_IDS);
 if(env.QA_PRODUCTION_LIVE_ENABLED!=='true'||env.QA_LIVE_ENABLED!=='true'||(env.QA_OPENROUTER_SMOKE_ONLY==='true'||Boolean(env.QA_PREVIEW_SMOKE_MODEL))||
      !PUBLIC.test(env.QA_SUPABASE_PUBLISHABLE_KEY??'')||
      (!publicGuest&&(!invited.length||invited.some(x=>!UUID.test(x))))||
      (!confirmed.length&&!haikuOn)||confirmed.some(x=>!owns(x)||x==='deepseek-flash'))return noLive;
 const geminiOk=!publicGuest||!confirmed.includes(PUBLIC_GEMINI)||publicGeminiAllowed(env,country);
 const selected=geminiOk?confirmed:confirmed.filter(id=>id!==PUBLIC_GEMINI);
 const safe={
  QA_GEMINI_PUBLIC_REGION_ALLOWED:publicGuest&&geminiOk&&selected.includes(PUBLIC_GEMINI)?'true':'false',
  QA_LIVE_ENABLED:'true',QA_OPENROUTER_SMOKE_ONLY:'false',QA_ALLOW_PAID_DEEPSEEK:'false',
  QA_PUBLIC_GUEST_ENABLED:publicGuest?'true':'false',
  QA_SUPABASE_PUBLISHABLE_KEY:env.QA_SUPABASE_PUBLISHABLE_KEY,
  QA_LIVE_ALLOWED_USER_IDS:[...new Set(invited)].join(','),
  QA_CONFIRMED_FREE_MODELS:[...new Set(selected)].join(','),
  QA_FAST_KEYLESS_ENABLED:publicGuest||env.QA_FAST_KEYLESS_ENABLED==='true'?'true':'false',
 };
 if(publicGuest){
  const proof=env.QA_PUBLIC_GUEST_RPC_SECRET;
  if(typeof proof!=='string'||!/^[0-9a-f]{64}$/.test(proof))return noLive;
  safe.QA_PUBLIC_GUEST_RPC_SECRET=proof;
  if(paidConfig(env,now)&&typeof env.DEEPSEEK_API_KEY_1==='string'&&env.DEEPSEEK_API_KEY_1.trim()){
   for(const k of ['QA_DEEPSEEK_PAID_ENABLED','QA_DEEPSEEK_LIFETIME_MICRO_USD','QA_DEEPSEEK_PRICE_REV','QA_DEEPSEEK_PRICE_VALID_UNTIL','DEEPSEEK_API_KEY_1'])safe[k]=env[k];
  }
  // On when the slot-one key is present (QA_HAIKU_PAID_ENABLED=false turns it off); the cap itself is enforced in Supabase (009).
  if(haikuOn){safe.QA_HAIKU_PAID_ENABLED='true';safe.OPENROUTER_PAID_API_KEY_1=env.OPENROUTER_PAID_API_KEY_1;}
  safe.QA_RUNS_HISTORY_ENABLED=env.QA_RUNS_HISTORY_ENABLED==='false'?'false':'true';
 }
 // Choose an explicit single primary for public GLM only; never fall back to the other slot.
 const glmSlot=publicGuest&&selected.includes('z-ai/glm-5.3:free')?env.QA_OPENROUTER_PUBLIC_PRIMARY_SLOT:undefined;
 for(const id of new Set(selected)){
  // Public availability uses the operator readiness flag; never read the key here.
  if(publicGuest&&id===PUBLIC_GEMINI){
   let loaded=false, key;
   Object.defineProperty(safe,'GEMINI_API_KEY_1',{get(){
    if(!loaded){key=env.GEMINI_API_KEY_1;loaded=true;}
    return key;
   }});
   continue;
  }
  if(id==='z-ai/glm-5.3:free'&&glmSlot!==undefined&&glmSlot!=='2')continue;
  const k=id==='z-ai/glm-5.3:free'&&glmSlot==='2'?'OPENROUTER_API_KEY_2':MODELS[id][2]+'_1';
  if(id==='z-ai/glm-5.3:free'&&glmSlot==='2')safe.QA_OPENROUTER_PUBLIC_PRIMARY_SLOT='2';
  if(typeof env[k]==='string'&&env[k].trim())safe[k]=env[k];
 }
 return safe;
}
function scopedPreview(env){
 const route=env.QA_PREVIEW_SMOKE_MODEL;
 if(!PREVIEW_SMOKE_ROUTES.includes(route)||env.QA_LIVE_ENABLED!=='true'||
      (env.QA_OPENROUTER_SMOKE_ONLY==='true'&&route!=='z-ai/glm-5.3:free')||
      !csv(env.QA_CONFIRMED_FREE_MODELS).includes(route))return noLive;
 // Exactly one supported route and one credential. The real runtime environment is not spread.
 const key=MODELS[route][2]+'_1';
 return {QA_LIVE_ENABLED:'true',QA_PREVIEW_SMOKE_MODEL:route,QA_ALLOW_PAID_DEEPSEEK:'false',
  QA_SUPABASE_PUBLISHABLE_KEY:env.QA_SUPABASE_PUBLISHABLE_KEY,
  QA_LIVE_ALLOWED_USER_IDS:env.QA_LIVE_ALLOWED_USER_IDS,
  QA_CONFIRMED_FREE_MODELS:route,
  QA_FAST_KEYLESS_ENABLED:env.QA_FAST_KEYLESS_ENABLED,
  [key]:env[key]};
}
export function makeDeployHandler({env=process.env, factory=handler, now=Date.now}={}){
 return (request,context)=>{
  const deploy=context?.deploy;
  // Use trusted Netlify metadata, never Host / forwarded headers or query parameters.
  const scoped=deploy?.context==='production'&&deploy.published===true?scopedProduction(env,now(),context?.geo?.country?.code):
   deploy?.context==='deploy-preview'?scopedPreview(env):noLive;
  return factory({env:scoped})(request);
 };
}
