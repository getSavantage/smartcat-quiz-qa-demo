import { handler, MODELS, PREVIEW_SMOKE_ROUTES } from './live.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PUBLIC=/^sb_publishable_[A-Za-z0-9_-]{20,180}$/;
const noLive=Object.freeze({QA_LIVE_ENABLED:'false'});
const csv=v=>typeof v==='string'?v.split(',').map(x=>x.trim()).filter(Boolean):[];
const owns=(k)=>Object.hasOwn(MODELS,k);
function scopedProduction(env){
 const confirmed=csv(env.QA_CONFIRMED_FREE_MODELS), invited=csv(env.QA_LIVE_ALLOWED_USER_IDS);
 if(env.QA_PRODUCTION_LIVE_ENABLED!=='true'||env.QA_LIVE_ENABLED!=='true'||(env.QA_OPENROUTER_SMOKE_ONLY==='true'||Boolean(env.QA_PREVIEW_SMOKE_MODEL))||
      !PUBLIC.test(env.QA_SUPABASE_PUBLISHABLE_KEY??'')||
      !invited.length||invited.some(x=>!UUID.test(x))||
      !confirmed.length||confirmed.some(x=>!owns(x)||x==='deepseek-flash'))return noLive;
 const safe={
  QA_LIVE_ENABLED:'true',QA_OPENROUTER_SMOKE_ONLY:'false',QA_ALLOW_PAID_DEEPSEEK:'false',
  QA_SUPABASE_PUBLISHABLE_KEY:env.QA_SUPABASE_PUBLISHABLE_KEY,
  QA_LIVE_ALLOWED_USER_IDS:[...new Set(invited)].join(','),
  QA_CONFIRMED_FREE_MODELS:[...new Set(confirmed)].join(','),
  QA_FAST_KEYLESS_ENABLED:env.QA_FAST_KEYLESS_ENABLED==='true'?'true':'false',
 };
 // Do not even read a key for routes outside the confirmed-free list. One credential
 // per enabled route; no secondary free-account key rotation in production.
 for(const id of new Set(confirmed)){
  const k=MODELS[id][2]+'_1';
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
