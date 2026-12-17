export const DEEPSEEK_ID='deepseek-flash';
export const DEEPSEEK_PRICE_REV='deepseek-flash-1214-peak-030-120';
export const DEEPSEEK_INPUT_CEILING=1048576;
export const DEEPSEEK_MAX_OUTPUT=1100;
export const DEEPSEEK_MAX_OWNER_CAP=650000;
export const DEEPSEEK_RESERVE=Math.ceil((DEEPSEEK_INPUT_CEILING*3+DEEPSEEK_MAX_OUTPUT*12)/10);
export const PAID_HOLD_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY=86400000;
export function paidConfig(env,now){
 if(env.QA_DEEPSEEK_PAID_ENABLED!=='true'||env.QA_DEEPSEEK_PRICE_REV!==DEEPSEEK_PRICE_REV)return null;
 const cap=env.QA_DEEPSEEK_LIFETIME_MICRO_USD, until=env.QA_DEEPSEEK_PRICE_VALID_UNTIL;
 if(typeof cap!=='string'||!/^\d{1,6}$/.test(cap)||Number(cap)<DEEPSEEK_RESERVE||Number(cap)>DEEPSEEK_MAX_OWNER_CAP||
    typeof until!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(until))return null;
 const expiry=Date.parse(until);
 if(!Number.isFinite(expiry)||expiry<=now||expiry>now+DAY||new Date(expiry).toISOString().replace('.000Z','Z')!==until)return null;
 return {cap:Number(cap),expiry};
}
export function pricedUsage(body){
 // Do not settle on reported cost, estimates, reasoning-token details or cache discounts.
 // Require the official route and a complete counted total from the HTTPS response.
 const m=body?.choices?.[0]?.message,u=body?.usage;
 if(body?.model!==DEEPSEEK_ID||!m||m.tool_calls?.length||m.server_tool_calls?.length||m.function_call||!u)return null;
 const {prompt_tokens:p,completion_tokens:c,total_tokens:t}=u;
 if(!Number.isSafeInteger(p)||!Number.isSafeInteger(c)||!Number.isSafeInteger(t)||
    p<1||p>DEEPSEEK_INPUT_CEILING||c<1||c>DEEPSEEK_MAX_OUTPUT||t!==p+c)return null;
 return {input_tokens:p,output_tokens:c};
}
