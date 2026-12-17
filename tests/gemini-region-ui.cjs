const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const file=fs.readFileSync('publish/index.html','utf8');
assert.ok(file.includes('data-public-demo="true"'));
assert.ok(file.includes("connect-src 'self'"));
assert.ok(!file.includes('sb_publishable_TEST_SHOULD_NOT_APPEAR'));
const seen=[];
const fakeFetch=async(url,opts)=>{
 seen.push([url,opts]);
 assert.equal(url,'/api/quiz-live-check');
 assert.ok(!opts.headers?.Authorization);
 if(opts.method==='GET')return new Response(JSON.stringify({public_guest:true,auto:false,fast_keyless:true,models:[{id:'gemini-4-hydrogen',available:true}]}),{status:200});
 const p=JSON.parse(opts.body);
 assert.equal(p.mode,'single');assert.equal(p.model_id,'gemini-4-hydrogen');assert.equal(p.fast_keyless,true);assert.equal(p.gemini_adult_business_ack,true);
 assert.ok(p.source.options.every(x=>!x.correct)&&p.target.options.every(x=>!x.correct));
 return new Response(JSON.stringify({result:{id:'q01',verdict:'ok',issue_type:'none',explanation:'Same assessment.'},answer_basis:'provisional_joint_check', proposal:{status:'proposed',candidate_option_id:'b',reason:'Strongest source match.'},meta:{model_used:'gemini-4-hydrogen',http_attempts:1}}),{status:200});
};
class El{
 constructor(tag='div'){Object.assign(this,{tag,children:[],dataset:{},value:'',disabled:false,textContent:'',open:false,style:{},files:[]})}
 append(...x){this.children.push(...x)} replaceChildren(...x){this.children=x}
 setAttribute(k,v){this[k]=v} click(){if(!this.disabled)return this.onclick?.()}
 showModal(){this.open=true}close(){this.open=false}getBoundingClientRect(){return {height:600}}
}
const ids=Object.fromEntries([...file.matchAll(/<[a-z][^>]*\sid="([a-zA-Z][a-zA-Z0-9-]*)"/g)].map(m=>[m[1],new El()]));
ids.uploadForm.reset=()=>{for(const id of ['uploadEN','uploadRU','uploadKey'])ids[id].files=[];};
const env={assert,TextDecoder,AbortSignal,console,fetch:fakeFetch,seen,Blob:class{},window:{addEventListener(){}},document:{getElementById:id=>ids[id],createElement:t=>new El(t)}};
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
 groq.checked=true;groq.onchange();assert.equal($('geminiNotice').hidden,false);assert.equal($('liveRun').disabled,true);assert.match($('liveGate').textContent,/acknowledge/);
 await $('liveForm').onsubmit(e);assert.equal(seen.length,1);
 $('geminiAdultAck').checked=true;$('geminiAdultAck').onchange();assert.equal($('liveRun').disabled,false);
 await $('liveForm').onsubmit(e);assert.equal(seen.length,2);assert.match($('liveStatus').textContent,/Provisional answer B/);
 assert.equal(exportQuiz(DATA,state).rows[0].correct_option,null);
 assert.equal(exportQuiz(DATA,state).rows[0].answer_provenance,'not_specified');
 

 console.log('PASS: two required files, no key permitted, unknown export, explicit reviewer provenance and reset, public Gemini disclosure pre-run, checked acknowledgement gates one Run, no login or storage; no key manufactured.');
})()
`,env).catch(e=>{console.error(e);process.exit(1)});
