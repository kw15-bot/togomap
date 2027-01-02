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

const DIR = 'd4';
const STATE = path.join(DIR, 's.json');
const META  = path.join(DIR, 'm.json');
const DURATION_MS = 5 * 3600 * 1000;   // ~5h continuous
const STEP_MS = 20 * 60 * 1000;        // ping/reload every 20 min

function fp(ss){const c=(ss.cookies||[]).find(x=>x.name===KA);return c?crypto.createHash('sha256').update(c.value).digest('hex').slice(0,8):'';}
function parse(t){const m={};for(const p of (t||'').split(';')){const i=p.indexOf('=');if(i<0)continue;const k=p.slice(0,i).trim(),v=p.slice(i+1).trim();if(k)m[k]=v;}return m;}
function seedCookies(map){
  const out=[]; const exp=Math.floor(Date.now()/1000)+400*86400;
  for(const [name,value] of Object.entries(map)){
    out.push({name,value,domain:C1,path:'/',expires:exp,httpOnly:false,secure:true,sameSite:'None'});
    out.push({name,value,domain:C2,path:'/',expires:exp,httpOnly:false,secure:true,sameSite:'None'});
  }
  return out;
}

(async()=>{
  fs.mkdirSync(DIR,{recursive:true});
  let meta={}; try{ meta=JSON.parse(fs.readFileSync(META,'utf8')); }catch(e){}
  if(!meta.since) meta.since=new Date().toISOString();
  const day=(Date.now()-Date.parse(meta.since))/86400000;

  const browser = await chromium.launch({ args:['--no-sandbox'] });
  const ctxOpts = {
    userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport:{width:1280,height:800}, locale:'zh-CN', timezoneId:'Asia/Shanghai',
  };
  let source;
  if (fs.existsSync(STATE)) { ctxOpts.storageState = STATE; source='c'; }
  const ctx = await browser.newContext(ctxOpts);
  if (source !== 'c') {
    const seed=parse((process.env.K7||'').trim());
    if(!seed[KA]){ console.log('[r4] no state/seed'); process.exit(1); }
    await ctx.addCookies(seedCookies(seed)); source='s';
  }
  const page = await ctx.newPage();
  let g1=false, g2=false;
  page.on('request',(r)=>{const u=r.url();
    if(/\/captcha\/|verifycenter|aqb\./i.test(u)) g1=true;
    if(/\/visitor\/(visitor|genvisitor)/i.test(u)) g2=true;
  });
  try{ await page.goto(`https://${H}/`,{waitUntil:'networkidle',timeout:60000}); }catch(e){}
  await page.waitForTimeout(4000);
  try{ await page.goto(`https://${H}/u/${U}`,{waitUntil:'networkidle',timeout:60000}); }catch(e){}

  const start=Date.now(), end=start+DURATION_MS;
  let fp0=null, changed=false, pings=0, lastLi=0, lastFp='';
  while (Date.now() < end) {
    let tl={status:0,ok:false,n:0};
    try{ tl=await page.evaluate(async(url)=>{const res=await fetch(url,{credentials:'include'});let ok=false,n=0;try{const j=await res.json();ok=!!(j&&j.ok);n=((j.data||{}).list||[]).length;}catch(e){}return {status:res.status,ok,n};}, EP); }catch(e){}
    const ss=await ctx.storageState();
    const sh=fp(ss); lastFp=sh;
    if(fp0===null) fp0=sh;
    if(sh && fp0 && sh!==fp0) changed=true;
    const li = (tl.ok && tl.n>0) ? 1 : 0; lastLi=li;
    if(li) fs.writeFileSync(STATE, JSON.stringify(ss));
    const el=((Date.now()-start)/3600000).toFixed(2);
    console.log(`[r4] t ${JSON.stringify({el:+el,li,st:tl.status,fp:sh,ch:changed?1:0,g1:g1?1:0,g2:g2?1:0})}`);
    pings++;
    await page.waitForTimeout(STEP_MS);
    try{ await page.reload({waitUntil:'networkidle',timeout:60000}); }catch(e){}
  }
  if(!meta.f0) meta.f0=fp0;
  fs.writeFileSync(META, JSON.stringify(meta));
  await browser.close();
  console.log(`[r4] S ${JSON.stringify({src:source,d:+day.toFixed(2),f0:fp0,fp:lastFp,ch:changed?1:0,li:lastLi,pings,durH:+(DURATION_MS/3600000).toFixed(1)})}`);
})().catch(e=>{console.log('[r4] ERR',String(e).slice(0,160));process.exit(1);});
