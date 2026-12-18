// Public build: Check all with Claude Haiku posts signed receipts to History; budget exhaustion is shown clearly.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const file=fs.readFileSync('site/index.template.html','utf8').replaceAll('__PUBLIC_GUEST_MODE__','true').replace('__DASHBOARD_LIVE_PREVIEW__','true').replace('__PRIVATE_QA_PUBLIC_KEY__','""');
const H='anthropic/claude-haiku-5.5';
class El{
 constructor(tag='div'){Object.assign(this,{tag,children:[],dataset:{},value:'',disabled:false,textContent:'',open:false,style:{},files:[],hidden:false})}
 append(...x){this.children.push(...x)} replaceChildren(...x){this.children=x}
 setAttribute(k,v){this[k]=v} click(){if(!this.disabled)return this.onclick?.()}
 showModal(){this.open=true}close(){this.open=false}getBoundingClientRect(){return {height:600}}
}
function harness({budgetAfter=Infinity}={}){
 const ids=Object.fromEntries([...file.matchAll(/<[a-z][^>]*\sid="([a-zA-Z][a-zA-Z0-9-]*)"/g)].map(m=>[m[1],new El()]));
 for(const m of file.matchAll(/<[a-z][^>]*\sid="([a-zA-Z][a-zA-Z0-9-]*)"[^>]*\shidden[\s>]/g))ids[m[1]].hidden=true;
 const posted=[],live=[];
 const run={id:'aaaaaaaa-1234-4234-a234-123456789012',created_at:'2026-12-18T12:00:00Z',model:H,source_label:'Sample · 7 worked examples',question_count:2,flagged_count:1,duration_ms:15300,cost_micro_usd:2000};
 const fetch=async(url,opts)=>{
  if(url==='/api/quiz-live-check'&&opts.method==='GET')return new Response(JSON.stringify({public_guest:true,auto:false,fast_keyless:true,history:true,models:[{id:H,available:true,paid:true}]}),{status:200});
  if(url==='/api/quiz-live-check'){
   const p=JSON.parse(opts.body);live.push(p);assert.equal(p.model_id,H);
   if(live.length>budgetAfter)return new Response(JSON.stringify({error:'demo_budget_exhausted'}),{status:429});
   return new Response(JSON.stringify({result:{id:p.source.id,verdict:'ok',issue_type:'none',explanation:'Same.'},answer_basis:'supplied',receipt:'r'+live.length+'.sig',meta:{model_used:H,http_attempts:1,usage:{input_tokens:6000,output_tokens:800}}}),{status:200});
  }
  if(url==='/api/quiz-runs'&&opts.method==='POST'){posted.push(JSON.parse(opts.body));return new Response('{"id":"x"}',{status:201});}
  if(url==='/api/quiz-runs')return new Response(JSON.stringify({enabled:true,runs:[run]}),{status:200});
  if(url.startsWith('/api/quiz-runs?id='))return new Response(JSON.stringify({enabled:true,run:{...run,results:[{qid:'q01',issue_type:'word_repeat_giveaway',verdict:'check',reason:'Echo.',fix:{field:'stem',text:'Fixed stem'}},{qid:'q06',issue_type:'none',verdict:'ok',reason:'Same.',fix:null}]}}),{status:200});
  throw Error('unexpected fetch '+url);
 };
 const env={assert,TextDecoder,AbortSignal,console,fetch,performance,Response,Blob:class{},window:{addEventListener(){},dispatchEvent(){}},Event:class{},
  document:{getElementById:id=>ids[id],createElement:t=>new El(t),querySelector:()=>null}};
 const js=[...file.matchAll(/<script id="(data|import|logic|session-client)">([\s\S]*?)<\/script>/g)].map(m=>m[2]).join('\n');
 vm.createContext(env);vm.runInContext(js+';globalThis.__t={runChecks,get qa(){return qaSummary},get DATA(){return DATA}};',env);
 return {ids,posted,live,t:env.__t};
}
const tick=()=>new Promise(r=>setTimeout(r,0));
(async()=>{
 const a=harness();await tick();
 assert.equal(a.ids.openhistory.hidden,false,'History button shown when the server enables history');
 await a.t.runChecks(a.t.DATA.rows);
 assert.equal(a.live.length,7);await tick();
 assert.equal(a.posted.length,1);
 assert.deepEqual(Object.keys(a.posted[0]).sort(),['duration_ms','receipts','source_label']);
 assert.equal(a.posted[0].receipts.length,7);assert.equal(a.posted[0].source_label,'Sample · 7 worked examples');
 assert.match(a.t.qa,/Saved to History/);
 // History list and one run
 await a.ids.openhistory.click();await tick();
 assert.equal(a.ids.historyDialog.open,true);
 const table=a.ids.historyList.children[0];assert.equal(table.tag,'table');
 const row=table.children[1];assert.deepEqual(row.children.map(c=>c.textContent).slice(1),['Claude Haiku 5.5','Sample · 7 worked examples','2','1','15.3 s','$0.0020']);
 await row.onclick();await tick();
 assert.equal(a.ids.historyRun.hidden,false);assert.equal(a.ids.historyList.hidden,true);
 const text=JSON.stringify(a.ids.historyRun.children.map(c=>[c.textContent,...c.children.map(x=>x.textContent)]));
 assert.match(text,/q01 · CHECK · word_repeat_giveaway/);assert.match(text,/Suggested fix \(stem\): Fixed stem/);
 // Budget exhausted mid-run: stop, clear message, still record what was checked.
 const b=harness({budgetAfter:3});await tick();
 await b.t.runChecks(b.t.DATA.rows);await tick();
 assert.equal(b.live.length,7,'budget denials are not retried (all 7 were already in flight in parallel)');
 assert.match(b.t.qa,/^Demo budget used up/);assert.match(b.ids.liveStatus.textContent,/Demo budget used up\. The shared \$0\.20 Claude Haiku budget/);
 assert.equal(b.posted.length,1);assert.equal(b.posted[0].receipts.length,3);
 console.log('PASS: History button, Check all posts only signed receipts + label + duration, list and run detail render, budget-exhausted stop and message.');
})().catch(e=>{console.error(e);process.exit(1)});
