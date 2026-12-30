const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const d = s => Buffer.from(s, 'base64').toString();
const H  = d('d2VpYm8uY29t');
const C1 = d('LndlaWJvLmNvbQ==');
const C2 = d('LnNpbmEuY29tLmNu');
const U  = d('NjE4OTEyMDcxMA==');
const KA = d('U1VC');
const KB = d('QUxG');
const EP = `https://${H}/ajax/statuses/mymblog?uid=${U}&page=1&feature=0`;

const DIR = 'd2';
const STATE = path.join(DIR, 's.json');
const META  = path.join(DIR, 'm.json');

function fp(ss){const c=(ss.cookies||[]).find(x=>x.name===KA);return c?crypto.createHash('sha256').update(c.value).digest('hex').slice(0,8):'';}
async function egressIp(){try{const r=await fetch('https://api.ipify.org?format=text');return (await r.text()).trim().slice(0,45);}catch(e){return 'n/a';}}
function parse(t){const m={};for(const p of (t||'').split(';')){const i=p.indexOf('=');if(i<0)continue;const k=p.slice(0,i).trim(),v=p.slice(i+1).trim();if(k)m[k]=v;}return m;}
function seedCookies(map){
  const out=[]; const exp=Math.floor(Date.now()/1000)+400*86400;
  for(const [name,value] of Object.entries(map)){
    out.push({name,value,domain:C1,path:'/',expires:exp,httpOnly:false,secure:true,sameSite:'None'});
    out.push({name,value,domain:C2,path:'/',expires:exp,httpOnly:false,secure:true,sameSite:'None'});
  }
  return out;
}
function counts(ss){
  const ck=(ss.cookies||[]).length;
  const ls=(ss.origins||[]).reduce((a,o)=>a+((o.localStorage||[]).length),0);
  const ix=(ss.origins||[]).reduce((a,o)=>a+((o.indexedDB||[]).length),0);
  const hasKey=(ss.cookies||[]).some(c=>c.name===KA);
  return {ck,ls,ix,hasKey};
}

async function hop(label, opts){
  const browser = await chromium.launch({ args:['--no-sandbox'] });
  const ctxOpts = {
    userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport:{width:1280,height:800},
    locale:'zh-CN', timezoneId:'Asia/Shanghai',
  };
  if (opts.storageState) ctxOpts.storageState = opts.storageState;
  const ctx = await browser.newContext(ctxOpts);
  if (opts.seed) await ctx.addCookies(seedCookies(opts.seed));
  const page = await ctx.newPage();
  let g1=false, g2=false, g3=false;
  page.on('request',(r)=>{const u=r.url();
    if(/\/captcha\/|verifycenter|aqb\./i.test(u)) g1=true;
    if(/\/visitor\/(visitor|genvisitor)/i.test(u)) g2=true;
    if(/sso\/login\.php/i.test(u)) g3=true;
  });
  try{ await page.goto(`https://${H}/`,{waitUntil:'networkidle',timeout:60000}); }catch(e){}
  await page.waitForTimeout(4000);
  try{ await page.goto(`https://${H}/u/${U}`,{waitUntil:'networkidle',timeout:60000}); }catch(e){}
  await page.waitForTimeout(4000);
  const dwell = opts.dwellMs || 0;
  const end = Date.now()+dwell;
  while (Date.now() < end) { await page.waitForTimeout(60000); try{ await page.reload({waitUntil:'networkidle',timeout:60000}); }catch(e){} }
  const body=(await page.evaluate(()=>document.body?document.body.innerText.slice(0,300):''))||'';
  if(/\u5b89\u5168\u9a8c\u8bc1|\u62d6\u52a8|\u6ed1\u5757|\u8bf7\u5b8c\u6210/i.test(body)) g1=true;
  let tl={status:0,ok:false,n:0};
  try{ tl=await page.evaluate(async(url)=>{const res=await fetch(url,{credentials:'include'});let ok=false,n=0;try{const j=await res.json();ok=!!(j&&j.ok);n=((j.data||{}).list||[]).length;}catch(e){}return {status:res.status,ok,n};}, EP); }catch(e){}
  let ss;
  try { ss = await ctx.storageState({ indexedDB: true }); }
  catch(e){ ss = await ctx.storageState(); }
  await browser.close();
  const ok = tl.ok && tl.n>0;
  const c = counts(ss);
  console.log(`[r] ${label} ${JSON.stringify({li:ok?1:0,st:tl.status,n:tl.n,ck:c.ck,ls:c.ls,ix:c.ix,k:c.hasKey?1:0,g2:g2?1:0,g1:g1?1:0,g3:g3?1:0})}`);
  return { ss, ok, g1, g2, tlStatus: tl.status };
}

(async()=>{
  fs.mkdirSync(DIR,{recursive:true});
  const MODE = (process.env.MODE||'single').trim();

  if (MODE === 'chain') {
    const hops = Math.max(2, parseInt(process.env.HOPS||'3',10));
    const seed = parse((process.env.K7||'').trim());
    if(!seed[KA]||!seed[KB]){console.log('[r] seed missing');process.exit(1);}
    let r = await hop('h0', { seed, dwellMs:0 });
    let allOk = true, firstFail = -1;
    for (let i=1;i<hops;i++){
      r = await hop('h'+i, { storageState: r.ss, dwellMs:0 });
      if(!r.ok){ allOk=false; if(firstFail<0) firstFail=i; }
    }
    if (r.ok) fs.writeFileSync(STATE, JSON.stringify(r.ss));
    console.log(`[r] chain ${JSON.stringify({ok:allOk?1:0,firstFail})}`);
    return;
  }

  let meta={}; try{ meta=JSON.parse(fs.readFileSync(META,'utf8')); }catch(e){}
  const nowIso=new Date().toISOString();
  if(!meta.since) meta.since=nowIso;
  const day=(Date.now()-Date.parse(meta.since))/86400000;
  const ip = await egressIp();
  let opts, source;
  if (fs.existsSync(STATE)) { opts={ storageState: STATE, dwellMs: 600000 }; source='c'; }
  else { const seed=parse((process.env.K7||'').trim()); if(!seed[KA]){console.log('[r] no state/seed');process.exit(1);} opts={ seed, dwellMs: 600000 }; source='s'; }
  const r = await hop('m', opts);
  const sh = fp(r.ss);
  if(!meta.f0) meta.f0 = sh;
  const changed = !!(sh && meta.f0 && sh!==meta.f0);
  if (r.ok) fs.writeFileSync(STATE, JSON.stringify(r.ss));
  meta.runs=(meta.runs||[]).concat([{t:nowIso,day:+day.toFixed(2),li:r.ok,g1:r.g1,g2:r.g2,st:r.tlStatus,src:source,ip,ch:changed}]).slice(-120);
  fs.writeFileSync(META, JSON.stringify(meta));
  const maxOk=meta.runs.filter(x=>x.li).reduce((a,x)=>Math.max(a,x.day),0);
  console.log(`[r] S ${JSON.stringify({src:source,ip,d:+day.toFixed(2),f0:meta.f0||'',fp:sh||'',ch:changed?1:0,li:r.ok?1:0,st:r.tlStatus,ix:counts(r.ss).ix,g2:r.g2?1:0,g1:r.g1?1:0,max:+maxOk.toFixed(2)})}`);
})().catch(e=>{console.log('[r] ERR',String(e).slice(0,160));process.exit(1);});
