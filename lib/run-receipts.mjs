// Signed per-question receipts for the public run History.
// The live-check handler issues one receipt per successful Haiku verdict, bound to its Supabase budget hold.
// /api/quiz-runs accepts only receipts it can verify, so stored results come from the server, not the browser.
import {createHmac,timingSafeEqual} from 'node:crypto';

export const RECEIPT_MAX_AGE_MS=2*3600*1000;
const HOLD=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QID=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const VERDICTS=new Set(['ok','check']);
const ISSUES=new Set(['negation','two_correct','obvious_distractor','grammar_giveaway','word_repeat_giveaway','number_change','feedback_mismatch',
 'untranslated_accepted_answer','source_error','possible_intentional_localization','other','none']);
const key=secret=>createHmac('sha256',secret).update('quiz-qa-run-receipt-v1').digest();
const b64=s=>Buffer.from(s,'utf8').toString('base64url');
const clip=(s,n)=>typeof s==='string'?[...s.replace(/[\u0000-\u001f\u007f]/g,' ').trim()].slice(0,n).join(''):'';

export function receiptPayload({hold,model,result,iat}){
 const fix=result.repair?{field:result.repair.field,text:clip(result.repair.fixed,400)}:null;
 return {h:hold,m:model,q:result.id,v:result.verdict,t:result.issue_type,r:clip(result.explanation,400),f:fix,iat};
}
export function signReceipt(secret,payload){
 const body=b64(JSON.stringify(payload));
 return body+'.'+createHmac('sha256',key(secret)).update(body).digest('base64url');
}
// Returns the verified payload or null. Never throws on hostile input.
export function verifyReceipt(secret,token,now){
 if(typeof token!=='string'||token.length>4096)return null;
 const dot=token.indexOf('.');
 if(dot<1||dot!==token.lastIndexOf('.'))return null;
 const body=token.slice(0,dot),mac=Buffer.from(token.slice(dot+1),'base64url');
 const want=createHmac('sha256',key(secret)).update(body).digest();
 if(mac.length!==want.length||!timingSafeEqual(mac,want))return null;
 let p;try{p=JSON.parse(Buffer.from(body,'base64url').toString('utf8'))}catch{return null}
 if(!p||typeof p!=='object'||!HOLD.test(p.h??'')||typeof p.m!=='string'||!QID.test(p.q??'')||!VERDICTS.has(p.v)||!ISSUES.has(p.t)
    ||typeof p.r!=="string"||[...p.r].length>400||!Number.isSafeInteger(p.iat)||p.iat>now+60000||now-p.iat>RECEIPT_MAX_AGE_MS)return null;
 if(p.f!==null&&(typeof p.f!=='object'||typeof p.f.field!=='string'||typeof p.f.text!=="string"||[...p.f.text].length>400))return null;
 return p;
}
