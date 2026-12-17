const fs=require('node:fs'),path=require('node:path');
const root=__dirname;
const context=process.env.CONTEXT;
const production=context==='production';
const allowProduction=production&&process.env.QA_PRODUCTION_LIVE_ENABLED==='true';
const allowPreview=context==='deploy-preview';
const key=(allowPreview||allowProduction)?(process.env.QA_SUPABASE_PUBLISHABLE_KEY||''):'';
if(key&&!/^sb_publishable_[A-Za-z0-9_-]{20,180}$/.test(key))throw Error('QA_SUPABASE_PUBLISHABLE_KEY must be a browser-publishable key (sb_publishable_…), never a secret key.');
const origin='https://htpcjdwaqzeegftujqdm.supabase.co';
const tpl=path.join(root,'site/index.template.html'), out=path.join(root,'publish');
const live=Boolean(key)&&(allowProduction||(allowPreview&&process.env.QA_DASHBOARD_LIVE_PREVIEW==='true'));
const rendered=fs.readFileSync(tpl,'utf8')
 .replace('__PRIVATE_QA_PUBLIC_KEY__',JSON.stringify(key))
 .replace('__PRIVATE_QA_CONNECT_SOURCE__',key?origin+(live?" 'self'":''):"'none'")
 .replace('__DASHBOARD_LIVE_PREVIEW__',String(live));
fs.mkdirSync(out,{recursive:true});fs.cpSync(path.join(root,'site/examples'),path.join(out,'examples'),{recursive:true});fs.writeFileSync(path.join(out,'index.html'),rendered);
