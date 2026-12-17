import { handler, MODELS, PREVIEW_SMOKE_ROUTES } from './live.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLIC=/^sb_publishable_[A-Za-z0-9_-]{20,180}$/;
const noLive=Object.freeze({QA_LIVE_ENABLED:'false'});
const csv=v=>typeof v==='string'?v.split(',').map(x=>x.trim()).filter(Boolean):[];
const owns=(k)=>Object.hasOwn(MODELS,k);
function scopedProduction(env){
 const confirmed=csv(env.QA_CONFIRMED_FREE_MODELS), publicGuest=env.QA_PUBLIC_GUEST_ENABLED==='true';
 const invited=publicGuest?[]:csv(env.QA_LIVE_ALLOWED_USER_IDS);
 if(env.QA_PRODUCTION_LIVE_ENABLED!=='true'||env.QA_LIVE_ENABLED!=='true'||(env.QA_OPENROUTER_SMOKE_ONLY==='true'||Boolean(env.QA_PREVIEW_SMOKE_MODEL))||
      !PUBLIC.test(env.QA_SUPABASE_PUBLISHABLE_KEY??'')||
      (!publicGuest&&(!invited.length||invited.some(x=>!UUID.test(x))))||
      !confirmed.length||confirmed.some(x=>!owns(x)||x==='deepseek-flash'))return noLive;
 const safe={
  QA_LIVE_ENABLED:'true',QA_OPENROUTER_SMOKE_ONLY:'false',QA_ALLOW_PAID_DEEPSEEK:'false',
  QA_PUBLIC_GUEST_ENABLED:publicGuest?'true':'false',
  QA_SUPABASE_PUBLISHABLE_KEY:env.QA_SUPABASE_PUBLISHABLE_KEY,
  QA_LIVE_ALLOWED_USER_IDS:[...new Set(invited)].join(','),
  QA_CONFIRMED_FREE_MODELS:[...new Set(confirmed)].join(','),
  QA_FAST_KEYLESS_ENABLED:publicGuest||env.QA_FAST_KEYLESS_ENABLED==='true'?'true':'false',
 };
 if(publicGuest){
  const proof=env.QA_PUBLIC_GUEST_RPC_SECRET;
  if(typeof proof!=='string'||!/^[0-9a-f]{64}$/.test(proof))return noLive;
  safe.QA_PUBLIC_GUEST_RPC_SECRET=proof;
 }
 // Choose an explicit single primary for public GLM only; never fall back to the other slot.
 const glmSlot=publicGuest&&confirmed.includes('z-ai/glm-5.3:free')?env.QA_OPENROUTER_PUBLIC_PRIMARY_SLOT:undefined;
 for(const id of new Set(confirmed)){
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
export function makeDeployHandler({env=process.env, factory=handler}={}){
 return (request,context)=>{
  const deploy=context?.deploy;
  // Use trusted Netlify metadata, never Host / forwarded headers or query parameters.
  const scoped=deploy?.context==='production'&&deploy.published===true?scopedProduction(env):
   deploy?.context==='deploy-preview'?scopedPreview(env):noLive;
  return factory({env:scoped})(request);
 };
}
