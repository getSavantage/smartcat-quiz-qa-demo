const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const file=fs.readFileSync('site/index.template.html','utf8').replaceAll('__PUBLIC_GUEST_MODE__','false').replace('__DASHBOARD_LIVE_PREVIEW__','true').replace('__PRIVATE_QA_PUBLIC_KEY__','"sb_publishable_fake_test_only_12345"');
class El{
 constructor(tag='div'){Object.assign(this,{tag,children:[],dataset:{},value:'',disabled:false,textContent:'',open:false,style:{},files:[]})}
 append(...x){this.children.push(...x)} replaceChildren(...x){this.children=x}
 setAttribute(k,v){this[k]=v} click(){if(!this.disabled)return this.onclick?.()}
 showModal(){this.open=true}close(){this.open=false}getBoundingClientRect(){return {height:600}}
}
const ids=Object.fromEntries([...file.matchAll(/<[a-z][^>]*\sid="([a-zA-Z][a-zA-Z0-9-]*)"/g)].map(m=>[m[1],new El()]));
ids.uploadForm.reset=()=>{for(const id of ['uploadEN','uploadRU','uploadKey'])ids[id].files=[];};
const env={assert,TextDecoder,console,Blob:class{},window:{addEventListener(){}},document:{getElementById:id=>ids[id],createElement:t=>new El(t)}};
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
 
 workspace.signedIn=()=>true;
 workspace.liveStatus=async()=>({auto:true,fast_keyless:true,models:[{id:'gemini-4-hydrogen',available:true}]});
 let checked=0;
 workspace.runLive=async data=>{
  checked++;
  assert.ok(data.source.options.every(x=>!x.correct)&&data.target.options.every(x=>!x.correct));
  assert.equal(data.model_id,null);assert.equal(data.mode,'auto');
  if(checked===1)assert.equal(data.fast_keyless,true);else assert.equal(data.fast_keyless,undefined);
  return {data:{result:{id:'q01',verdict:'ok',issue_type:'none',explanation:'Same assessment.'},proposal:{status:'proposed',candidate_option_id:'b',reason:'This is the strongest match.'},answer_basis:'provisional_joint_check',source_evidence:{stem_quote:'Which',option_quote:'A'},meta:{model_used:'gemini-4-hydrogen',http_attempts:1}}};
 };
 $('liveFastToggle').checked=true;await $('openlive').click();assert.equal($('liveRun').disabled,false);assert.equal($('liveFast').hidden,false);
 await $('liveForm').onsubmit(e);assert.equal(checked,1);assert.match($('liveStatus').textContent,/Provisional answer B/);
 assert.equal(exportQuiz(DATA,state).rows[0].correct_option,null);
 assert.equal(exportQuiz(DATA,state).rows[0].answer_provenance,'not_specified');
 assert.match($('liveStatus').textContent,/not an independent answer/);
 $('liveFastToggle').checked=false;await $('liveForm').onsubmit(e);assert.equal(checked,2);
 

 console.log('PASS: two required files, no key permitted, unknown export, explicit reviewer provenance and reset, one Run fast or strict without key, provisional UI, no key manufactured or exported.');
})()
`,env).catch(e=>{console.error(e);process.exit(1)});
