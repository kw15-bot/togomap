// 観測ハーネス: 生きた微博cookieをブラウザに入れ、weibo自身のJSに「ログイン中のまま維持」させ、
// 状態を storageState(cookie=正確なスコープ + localStorage + origin)でまるごと引き継ぐ。
// MODE=chain : 1ジョブ内で hop0(K7で種まき)→hop1→hop2… と、種まき後はK7を使わず引き継ぎ状態だけで
//              ログイン維持できるかを連続検証(=ハーネス側の忠実度を7日待たずに確認)。
// MODE=single: 引き継ぎ状態(無ければK7)で1回起動し、滞在して維持を促し、状態を保存(本観測の1ステップ)。
// 公開ログに cookie 値・新SUB は一切出さない(件数/真偽/日数のみ)。captcha は破らない。
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
function subHash(ss){const c=(ss.cookies||[]).find(x=>x.name==='SUB');return c?crypto.createHash('sha256').update(c.value).digest('hex').slice(0,8):'';}
async function egressIp(){try{const r=await fetch('https://api.ipify.org?format=text');return (await r.text()).trim().slice(0,45);}catch(e){return 'n/a';}}

const DIR = 'wbstate';
const STATE = path.join(DIR, 'state.json');      // Playwright storageState(cookie+localStorage)
const META  = path.join(DIR, 'meta.json');       // 観測メタ(since, runs)
const LOGIN_ISO = '2026-12-27T10:11:11Z';
const UID = '6189120710';
const TL = `https://weibo.com/ajax/statuses/mymblog?uid=${UID}&page=1&feature=0`;

function parse(t){const m={};for(const p of (t||'').split(';')){const i=p.indexOf('=');if(i<0)continue;const k=p.slice(0,i).trim(),v=p.slice(i+1).trim();if(k)m[k]=v;}return m;}
function seedCookies(map){
  const out=[]; const exp=Math.floor(Date.now()/1000)+400*86400;
  for(const [name,value] of Object.entries(map)){
    out.push({name,value,domain:'.weibo.com',path:'/',expires:exp,httpOnly:false,secure:true,sameSite:'None'});
    out.push({name,value,domain:'.sina.com.cn',path:'/',expires:exp,httpOnly:false,secure:true,sameSite:'None'});
  }
  return out;
}
function counts(ss){
  const ck=(ss.cookies||[]).length;
  const ls=(ss.origins||[]).reduce((a,o)=>a+((o.localStorage||[]).length),0);
  const hasSub=(ss.cookies||[]).some(c=>c.name==='SUB');
  return {ck,ls,hasSub};
}

// 1 hop: storageState(あれば) or 種cookie でブラウザを起動 → weiboに滞在 → 状態を返す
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
  let captcha=false, visitor=false, sso=false;
  page.on('request',(r)=>{const u=r.url();
    if(/\/captcha\/|verifycenter|aqb\.weibo\.com/i.test(u)) captcha=true; // geetest素材の同梱は誤検知なので除外
    if(/\/visitor\/(visitor|genvisitor)/i.test(u)) visitor=true;
    if(/sso\/login\.php/i.test(u)) sso=true;
  });
  try{ await page.goto('https://weibo.com/',{waitUntil:'networkidle',timeout:60000}); }catch(e){}
  await page.waitForTimeout(4000);
  try{ await page.goto(`https://weibo.com/u/${UID}`,{waitUntil:'networkidle',timeout:60000}); }catch(e){}
  await page.waitForTimeout(4000);
  // single は長め滞在(タブ開きっぱなしに近づけ、裏の維持処理を促す)
  const dwell = opts.dwellMs || 0;
  const end = Date.now()+dwell;
  while (Date.now() < end) { await page.waitForTimeout(60000); try{ await page.reload({waitUntil:'networkidle',timeout:60000}); }catch(e){} }
  const body=(await page.evaluate(()=>document.body?document.body.innerText.slice(0,300):''))||'';
  if(/安全验证|拖动|滑块|请完成/i.test(body)) captcha=true;
  let tl={status:0,ok:false,n:0};
  try{ tl=await page.evaluate(async(url)=>{const res=await fetch(url,{credentials:'include'});let ok=false,n=0;try{const j=await res.json();ok=!!(j&&j.ok);n=((j.data||{}).list||[]).length;}catch(e){}return {status:res.status,ok,n};}, TL); }catch(e){}
  const ss = await ctx.storageState();
  await browser.close();
  const loggedIn = tl.ok && tl.n>0;
  const c = counts(ss);
  console.log(`[${label}] loggedIn=${loggedIn} timeline=${tl.status}/n=${tl.n} | cookies=${c.ck} localStorage=${c.ls} SUB=${c.hasSub} | sso=${sso} visitor=${visitor} captcha=${captcha}`);
  return { ss, loggedIn, captcha, visitor, tlStatus: tl.status };
}

(async()=>{
  fs.mkdirSync(DIR,{recursive:true});
  const MODE = (process.env.MODE||'single').trim();

  if (MODE === 'chain') {
    const hops = Math.max(2, parseInt(process.env.HOPS||'3',10));
    const seed = parse((process.env.K7||'').trim());
    if(!seed.SUB||!seed.ALF){console.log('K7 に SUB/ALF 無し');process.exit(1);}
    console.log(`[chain] hop0: K7で種まき → storageState化。以降はK7を使わず引き継ぎ状態だけで検証(全${hops}hop)`);
    let r = await hop('chain hop0(seed)', { seed, dwellMs:0 });
    let okAfterSeed = true, firstFail = -1;
    for (let i=1;i<hops;i++){
      r = await hop(`chain hop${i}(carry)`, { storageState: r.ss, dwellMs:0 });
      if(!r.loggedIn){ okAfterSeed=false; if(firstFail<0) firstFail=i; }
    }
    // 検証OKなら、この引き継ぎ状態を本観測用に保存(cacheへ)
    if (r.loggedIn) fs.writeFileSync(STATE, JSON.stringify(r.ss));
    console.log('\n==== chain 判定 ====');
    console.log(okAfterSeed
      ? '★ 引き継ぎ忠実: 種まき後もK7なしで全hopログイン維持 → ハーネスのcookie/状態の引き継ぎは正常(7日待ちの前提OK)'
      : `✗ 引き継ぎで脱落: hop${firstFail} で維持失敗 → ハーネス側の忠実度バグの疑い(開始前に要修正)`);
    return;
  }

  // single(本観測の1ステップ)
  let meta={}; try{ meta=JSON.parse(fs.readFileSync(META,'utf8')); }catch(e){}
  const nowIso=new Date().toISOString();
  const day=(Date.now()-Date.parse(LOGIN_ISO))/86400000;
  if(!meta.since) meta.since=nowIso;
  const ip = await egressIp();
  let opts, source;
  if (fs.existsSync(STATE)) { opts={ storageState: STATE, dwellMs: 180000 }; source='carry(引き継ぎ)'; }
  else { const seed=parse((process.env.K7||'').trim()); if(!seed.SUB){console.log('状態もK7も無い');process.exit(1);} opts={ seed, dwellMs: 180000 }; source='seed(K7再種まき)'; }
  console.log(`[single] source=${source}  egressIP=${ip}  stateExists=${fs.existsSync(STATE)}`);
  const r = await hop('single', opts);
  const sh = subHash(r.ss);
  if(!meta.sub0) meta.sub0 = sh;         // 開始時のSUB指紋(値は保存しない。変化検知用)
  const subChanged = !!(sh && meta.sub0 && sh!==meta.sub0);
  console.log(`[single] SUB指紋 開始=${meta.sub0||'?'} 今回=${sh||'無'}  開始から変化(=巻き直しの兆候)=${subChanged}`);
  if (r.loggedIn) fs.writeFileSync(STATE, JSON.stringify(r.ss)); // ログイン維持時だけ更新(guestで汚さない)
  meta.runs=(meta.runs||[]).concat([{t:nowIso,day:+day.toFixed(2),loggedIn:r.loggedIn,captcha:r.captcha,visitor:r.visitor,status:r.tlStatus,source,ip,subChanged}]).slice(-120);
  fs.writeFileSync(META, JSON.stringify(meta));
  const maxOk=meta.runs.filter(x=>x.loggedIn).reduce((a,x)=>Math.max(a,x.day),0);
  const firstFail=meta.runs.find(x=>!x.loggedIn);
  console.log(`[single] day=${day.toFixed(2)} (login基準12/27 10:11Z, 7日=失効目安)`);
  console.log(r.loggedIn
    ? (day<7?'維持中(day<7、判定は7日超で確定)':`★ day ${day.toFixed(2)}(7日超)でログイン維持＝ブラウザ無人延命 有効`)
    : `✗ day ${day.toFixed(2)} でログイン維持失敗(timeline ${r.tlStatus})${r.visitor?' guest格下げ':''}${r.captcha?' captcha':''}`);
  console.log(`[single] 維持できた最大day=${maxOk.toFixed(2)}${firstFail?` / 初回失敗 day ${firstFail.day}`:''}`);
})().catch(e=>{console.log('FATAL',String(e).slice(0,200));process.exit(1);});
