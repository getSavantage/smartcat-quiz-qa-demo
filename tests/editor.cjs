const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
class El{
 constructor(tag='div'){Object.assign(this,{tag,children:[],dataset:{},attrs:{},value:'',disabled:false,textContent:''})}
 append(...x){this.children.push(...x)} replaceChildren(...x){this.children=x}
 setAttribute(k,v){this.attrs[k]=v} click(){if(!this.disabled)this.onclick?.()}
}
const ids=Object.fromEntries('openlive liveDialog liveStatus liveModel livePaid liveRun liveRunAll logicChip stateChip dlsheet dlmenu liveItem liveConsent liveClose liveForm workspaceDialog workspaceMessage privateWorkspace workspaceOffline workspaceAuth workspaceSigned workspaceWrite workspaceScope workspaceList workspaceClose workspacePassword workspaceSignOut workspaceLabel workspaceEmail workspaceRefresh workspaceSave download issues source all search targetsearch statefilter filterdrawer addfilters collapse counter count segments review preview detail notice modehint sample openupload uploadDialog uploadForm uploadMessage closeupload loadfiles localStatus'.split(' ').map(k=>[k,new El()]));
const ctx={assert,console,Event:class{},window:{dispatchEvent(){},addEventListener(){}},Blob:class{constructor(x){this.raw=x.join('')}},URL:{createObjectURL(x){ctx.download=x.raw;return 'blob:demo'},revokeObjectURL(){}},setTimeout:f=>f(),document:{getElementById:k=>ids[k],createElement:t=>new El(t)}};
const src=fs.readFileSync('publish/index.html','utf8');
const js=[...src.matchAll(/<script id="(data|logic|session-client)">([\s\S]*?)<\/script>/g)].map(x=>x[2]).join('\n');
vm.runInNewContext(js+`
const flat=e=>[e,...e.children.filter(x=>x&&typeof x==='object').flatMap(flat)];
const click=(e,t)=>flat(e).find(x=>x.textContent===t).click();
assert.equal(DATA.rows.length,7);
assert.equal($('segments').children.length,7);
const item=DATA.rows.find(r=>r.uid==='Cybersecurity:q065');
$('segments').children.find(x=>x.dataset.uid===item.uid).click();
click($('detail'),'Accept fix');
$('download').click();assert.equal(JSON.parse(download).approved_edits.length,1);
$('source').click();assert.equal($('segments').children.length,1);assert.ok(!flat($('detail')).some(x=>x.tag==='textarea'));
const r={...item,uid:'Uploaded:q065',dataset:'Uploaded',checker:null};delete r.review;
const r2={...r,id:'p2',uid:'Uploaded:p2'};setDataset({rows:[r,r2]},true);
assert.ok(flat($('detail')).find(x=>x.textContent==='Run check').disabled);
let t=flat($('detail')).find(x=>x.tag==='textarea'), f=flat($('detail')).find(x=>x.tag==='select');
t.value='Новая редакция вопроса';t.oninput();
$('download').click();assert.equal(JSON.parse(download).approved_edits.length,0);
click($('detail'),'Accept edit');
f.value='option_a';f.onchange();t.value='Новая редакция ответа';t.oninput();click($('detail'),'Accept edit');
$('preview').click();assert.ok(flat($('detail')).some(x=>x.textContent==='Новая редакция ответа'));
$('download').click();
let got=JSON.parse(download);assert.equal(got.approved_edits.length,2);assert.equal(got.rows.length,2);assert.equal(got.rows[0].ru.option_a,'Новая редакция ответа');assert.equal(got.rows[0].ru.stem,'Новая редакция вопроса');
assert.equal(JSON.stringify(got.rows[0].en),JSON.stringify(r.en));
assert.equal(JSON.stringify(got.rows[1].ru),JSON.stringify(r2.ru));
assert.equal(got.rows[0].correct_option,r.correct_option);assert.equal(got.rows[0].ru.feedback,r.ru.feedback);
setDataset(SAMPLE,false);assert.equal($('segments').children.length,7);
console.log('PASS: sample acceptance/q06 source-only; upload stays unchecked; draft excluded, manual two-field accept/preview/download, source/feedback/key unchanged, sample switch.');
`,ctx);
