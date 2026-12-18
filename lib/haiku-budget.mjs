// Lifetime-capped public Claude Haiku route (OpenRouter). The cap and price are enforced in Supabase
// (supabase/009_haiku_lifetime_budget.sql); these constants must match that migration exactly.
//
// Price source: https://openrouter.ai/api/v1/models, model anthropic/claude-haiku-5.5, checked 2026-12-18:
//   prompt 0.0000001 USD/token ($0.10 / 1M), completion 0.0000005 USD/token ($0.50 / 1M).
//   The 5x long-context override starts at 100000 prompt tokens; requests here are bounded far below that.
export const HAIKU_ID='anthropic/claude-haiku-5.5';
export const HAIKU_PRICE_REV='haiku-5.5-or-1218-in010-out050';
export const HAIKU_CAP_MICRO_USD=200000;
// Upper bound on billed input: the outgoing provider JSON body is capped at HAIKU_MAX_BODY_BYTES UTF-8 bytes.
// Assumption (not provider-guaranteed): one token covers at least one byte, so input tokens <= body bytes;
// the 1384-token gap covers chat framing tokens.
export const HAIKU_MAX_BODY_BYTES=15000;
export const HAIKU_MAX_INPUT=16384;
export const HAIKU_MAX_OUTPUT=4096;
// Integer micro-USD, rounded up: input 1/10 micro-USD per token, output 5/10 micro-USD per token.
export const haikuMicroUsd=(input,output)=>Math.ceil((input*1+output*5)/10);
export const HAIKU_RESERVE=haikuMicroUsd(HAIKU_MAX_INPUT,HAIKU_MAX_OUTPUT); // 3687

export function haikuConfig(env){
 if(env.QA_HAIKU_PAID_ENABLED==='false')return null; // on by default; 'false' is the kill switch
 const key=env.OPENROUTER_PAID_API_KEY_1;
 if(typeof key!=='string'||!key.trim())return null;
 return {cap:HAIKU_CAP_MICRO_USD,revision:HAIKU_PRICE_REV};
}

// Usage from any parsed provider body (valid or not). Returns null when counts are missing or malformed,
// in which case the caller settles at the full reservation.
export function haikuUsage(body){
 const u=body?.usage;
 if(!u||typeof u!=='object')return null;
 const {prompt_tokens:p,completion_tokens:c}=u;
 if(!Number.isSafeInteger(p)||!Number.isSafeInteger(c)||p<0||c<0||p>2000000||c>2000000)return null;
 // OpenRouter may report the billed cost in USD; never settle below it.
 const cost=typeof u.cost==='number'&&Number.isFinite(u.cost)&&u.cost>=0&&u.cost<1?Math.ceil(u.cost*1e6):null;
 return {input_tokens:p,output_tokens:c,cost_micro_usd:cost};
}
