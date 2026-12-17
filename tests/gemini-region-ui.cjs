const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const file=fs.readFileSync('publish/index.html','utf8');
assert.ok(file.includes('data-public-demo="true"'));
assert.ok(file.includes("connect-src 'self'"));
assert.ok(!file.includes('sb_publishable_TEST_SHOULD_NOT_APPEAR'));
const seen=[];let answer;let fail=false;let repair=false;let releaseResponse;
const fakeFetch=async(url,opts)=>{
 seen.push([url,opts]);
 assert.equal(url,'/api/quiz-live-check');
 assert.ok(!opts.headers?.Authorization);
 if(opts.method==='GET')return new Response(JSON.stringify({public_guest:true,auto:false,fast_keyless:true,models:[{id:'gemini-4-hydrogen',available:true}]}),{status:200});
 const p=JSON.parse(opts.body);
 assert.equal(p.mode,'single');assert.equal(p.model_id,'gemini-4-hydrogen');assert.equal(p.fast_keyless,true);assert.equal(Object.hasOwn(p,'gemini_adult_business_ack'),false);
 assert.ok(p.source.options.every(x=>!x.correct)&&p.target.options.every(x=>!x.correct));
 await new Promise(resolve=>releaseResponse=resolve);
 if(fail)return new Response(JSON.stringify({error:'provider_error'}),{status:502});
 return new Response(JSON.stringify({result:{id:'q01',verdict:repair?'check':'ok',issue_type:repair?'word_repeat_giveaway':'none',explanation:'Same assessment.',...(repair?{repair:{field:'stem',quote:p.target.question.slice(0,8),fixed:'Исправленный вопрос?'}}:{})},answer_basis:'provisional_joint_check', proposal:{status:'proposed',candidate_option_id:'b',reason:'Strongest source match.'},meta:{model_used:'gemini-4-hydrogen',http_attempts:1}}),{status:200});
};
class El{
 constructor(tag='div'){Object.assign(this,{tag,children:[],dataset:{},value:'',disabled:false,textContent:'',open:false,style:{},files:[]})}
 append(...x){this.children.push(...x)} replaceChildren(...x){this.children=x}
 setAttribute(k,v){this[k]=v} click(){if(!this.disabled)return this.onclick?.()}
 showModal(){this.open=true}close(){this.open=false}getBoundingClientRect(){return {height:600}}
}
const ids=Object.fromEntries([...file.matchAll(/<[a-z][^>]*\sid="([a-zA-Z][a-zA-Z0-9-]*)"/g)].map(m=>[m[1],new El()]));
ids.uploadForm.reset=()=>{for(const id of ['uploadEN','uploadRU','uploadKey'])ids[id].files=[];};
const env={assert,TextDecoder,AbortSignal,console,fetch:fakeFetch,seen,release:()=>releaseResponse(),setFail:()=>fail=true,setRepair:()=>{fail=false;repair=true},Blob:class{},window:{addEventListener(){}},document:{getElementById:id=>ids[id],createElement:t=>new El(t)}};
const js=[...file.matchAll(/<script id="(data|import|logic|session-client)">([\s\S]*?)<\/script>/g)].map(m=>m[2]).join('\n');
vm.runInNewContext(js+`
(async()=>{
 let reads=0,resolve;
 QuizImport.importFiles=async(...files)=>{
  reads++;assert.equal(files.slice(0,2).map(f=>f.name).join(','),'original.xlsx,translated.xlsx');assert.equal(files[2],undefined);
  await new Promise(r=>resolve=r);
  const out={...DATA.rows[0],uid:'Uploaded:q01',dataset:'Uploaded',checker:null,correct_option:null,answer_provenance:'not_specified'};delete out.review;
  return [out];
 };
 $('openupload').click();
 assert.equal($('uploadDialog').open,true);assert.equal($('uploadCount').textContent,'0/2 required files selected');assert.ok($('loadfiles').disabled);
 $('uploadEN').files=[{name:'original.xlsx'}];$('uploadEN').onchange();
 assert.equal($('uploadCount').textContent,'1/2 required files selected');assert.equal($('uploadENname').textContent,'original.xlsx');assert.ok($('loadfiles').disabled);
 $('uploadRU').files=[{name:'translated.xlsx'}];$('uploadRU').onchange();
 assert.equal($('uploadCount').textContent,'2/2 required files selected');assert.equal($('loadfiles').disabled,false);
 const e={preventDefault(){}};
 const done=$('uploadForm').onsubmit(e);assert.equal(reads,1);assert.ok($('loadfiles').disabled&&$('closeupload').disabled);
 let blocked=false;$('uploadDialog').oncancel({preventDefault:()=>blocked=true});assert.equal(blocked,true);
 await $('uploadForm').onsubmit(e);assert.equal(reads,1);
 resolve();await done;
 assert.equal($('uploadDialog').open,false);assert.equal($('uploadCount').textContent,'0/2 required files selected');
 assert.equal(DATA.rows.length,1);assert.equal(DATA.rows[0].checker,null);assert.ok($('loadfiles').disabled);
 let out=exportQuiz(DATA,state).rows[0];
 assert.equal(out.correct_option,null);assert.equal(out.answer_provenance,'not_specified');
 const flat=el=>[el,...el.children.filter(x=>x&&typeof x==='object').flatMap(flat)];
 let f=flat($('detail')).find(x=>x.tag==='select'&&x['aria-label']==='Correct answer option');
 f.value='a';f.onchange();
 flat($('detail')).find(x=>x.textContent==='Confirm answer').click();
 out=exportQuiz(DATA,state).rows[0];assert.equal(out.correct_option,'a');assert.equal(out.answer_provenance,'reviewer');
 assert.equal(out.en.stem,DATA.rows[0].en.stem);assert.equal(out.ru.stem,DATA.rows[0].ru.stem);
 flat($('detail')).find(x=>x.textContent==='Reset answer').click();
 assert.equal(exportQuiz(DATA,state).rows[0].correct_option,null);
 
 workspace.signedIn=()=>false;
 await $('openlive').click();assert.equal($('liveRun').disabled,true);assert.match($('liveGate').textContent,/Choose an available model/);
 const groq=$('liveModel').children.map(x=>x.children[0]).find(i=>i.value==='gemini-4-hydrogen');
 groq.checked=true;groq.onchange();assert.equal($('liveRun').disabled,false);assert.match($('liveSharing').textContent,/Do not send personal or confidential text/);
 assert.equal(seen.length,1);
 const pending=$('liveForm').onsubmit(e);
 assert.equal(seen.length,2);
 assert.equal($('liveProgress').hidden,false);assert.equal($('liveRun').textContent,'Checking…');
 assert.match($('liveStatus').textContent,/1 selected question/);
 assert.equal($('modehint').textContent,'0 of 1 checked');
 assert.equal(flat($('segments')).find(n=>n.className==='status').textContent,'Checking…');
 release();await pending;
 assert.equal($('liveDialog').open,false);
 assert.equal($('liveProgress').hidden,true);
 assert.equal($('modehint').textContent,'1 of 1 checked');
 assert.equal(flat($('segments')).find(n=>n.className==='status').textContent,'OK');
 assert.ok(flat($('detail')).some(n=>n.textContent==='Live check · OK · none'));
 setFail();await $('openlive').click();
 const failed=$('liveForm').onsubmit(e);release();await failed;
 assert.equal($('liveDialog').open,true);
 assert.match($('liveStatus').textContent,/temporarily unavailable/);
 assert.equal($('modehint').textContent,'1 of 1 checked');
 setRepair();
 const flagged=$('liveForm').onsubmit(e);release();await flagged;
 assert.equal($('liveDialog').open,false);
 assert.equal(flat($('segments')).find(n=>n.className==='status').textContent,'Needs review');
 assert.ok(flat($('detail')).some(n=>n.tag==='mark'));
 flat($('detail')).find(n=>n.textContent==='Use as draft').click();
 assert.equal(flat($('detail')).find(n=>n.tag==='textarea').value,'Исправленный вопрос?');
 assert.equal(exportQuiz(DATA,state).approved_edits.length,0);

 assert.equal(exportQuiz(DATA,state).rows[0].correct_option,null);
 assert.equal(exportQuiz(DATA,state).rows[0].answer_provenance,'not_specified');
 

 console.log('PASS: two required files, no key permitted, unknown export, explicit reviewer provenance and reset, inline Gemini disclosure, one click to Run, no login or storage; no key manufactured.');
})()
`,env).catch(e=>{console.error(e);process.exit(1)});
