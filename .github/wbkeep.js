// 観測ハーネス: 生きた微博cookieをヘッドレスブラウザに入れ、weibo自身のJSに「ログイン中のまま
// SUBを裏で巻き直す(=無人維持)」を任せ、巻き直されたcookieを専用キャッシュに引き継ぐ。
// 7日の壁(元SUBの寿命)を人手なし・captchaなしで越えられるかを数日かけて観測する。
// 公開ログには cookie 値・新SUB を一切出さない(長さ/真偽/日数のみ)。captcha は破らない。
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const DIR = 'wbstate';
const STATE = path.join(DIR, 'state.json');
const LOGIN_ISO = '2026-12-27T10:11:11Z'; // K7 ログイン時刻(cookie_since)。7日寿命の基準
const UID = '6189120710';
const TL = `https://weibo.com/ajax/statuses/mymblog?uid=${UID}&page=1&feature=0`;

function parse(t){const m={};for(const p of (t||'').split(';')){const i=p.indexOf('=');if(i<0)continue;const k=p.slice(0,i).trim(),v=p.slice(i+1).trim();if(k)m[k]=v;}return m;}
function toCookies(map){const o=[];for(const [name,value] of Object.entries(map)){o.push({name,value,domain:'.weibo.com',path:'/'});o.push({name,value,domain:'.sina.com.cn',path:'/'});}return o;}
function header(map){return Object.entries(map).map(([k,v])=>`${k}=${v}`).join('; ');}

(async()=>{
  fs.mkdirSync(DIR,{recursive:true});
  let st = {};
  try { st = JSON.parse(fs.readFileSync(STATE,'utf8')); } catch(e) {}
  const nowIso = new Date().toISOString();
  const dayFloat = (Date.now() - Date.parse(LOGIN_ISO)) / 86400000;

  // 引き継いだcookie(あれば) → 無ければ Secret K7 で種をまく
  const seed = (st.cookie || process.env.K7 || '').trim();
  if (!seed) { console.log('[wbkeep] cookie が無い(K7未設定)'); process.exit(1); }
  if (!st.since) st.since = nowIso;
  const map = parse(seed);
  const prevSub = st.prev_sub || map.SUB || '';

  const browser = await chromium.launch({ args:['--no-sandbox'] });
  const ctx = await browser.newContext({
    userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport:{width:1280,height:800},
  });
  await ctx.addCookies(toCookies(map));
  const page = await ctx.newPage();
  let captcha=false, visitor=false, sso=false;
  page.on('request',(r)=>{const u=r.url();
    if(/geetest|\/captcha|verifycenter/i.test(u)) captcha=true;
    if(/\/visitor\/(visitor|genvisitor)/i.test(u)) visitor=true;
    if(/sso\/login\.php/i.test(u)) sso=true;
  });
  try { await page.goto('https://weibo.com/',{waitUntil:'networkidle',timeout:60000}); } catch(e){ console.log('[wbkeep] goto1 err',String(e).slice(0,80)); }
  await page.waitForTimeout(5000);
  // ログイン中ユーザーらしい活動: 自分の見張り対象ページを開いて滞在(裏の維持処理を促す)
  try { await page.goto(`https://weibo.com/u/${UID}`,{waitUntil:'networkidle',timeout:60000}); } catch(e){}
  await page.waitForTimeout(8000);
  const body = (await page.evaluate(()=>document.body?document.body.innerText.slice(0,300):''))||'';
  if(/安全验证|拖动|滑块|请完成/i.test(body)) captcha=true;

  const cur={}; for(const c of await ctx.cookies()) if(!(c.name in cur)) cur[c.name]=c.value;
  let tl={status:0,ok:false,n:0};
  try{ tl = await page.evaluate(async(url)=>{const res=await fetch(url,{credentials:'include'});let ok=false,n=0;try{const j=await res.json();ok=!!(j&&j.ok);n=((j.data||{}).list||[]).length;}catch(e){}return {status:res.status,ok,n};}, TL); }catch(e){}
  await browser.close();

  const loggedIn = tl.ok && tl.n>0;
  const sub = cur.SUB || '';
  const rotated = !!(sub && sub !== prevSub);

  // 引き継ぎ: ログイン維持できている時だけ cookie を更新保存(guest混入でキャッシュを汚さない)
  if (loggedIn) {
    const merged = { ...map, ...cur };   // 更新された値で上書き
    st.cookie = header(merged);
    st.prev_sub = sub;
    st.last_ok = nowIso;
  }
  st.runs = (st.runs || []).concat([{ t: nowIso, day: +dayFloat.toFixed(2), loggedIn, rotated, captcha, visitor, status: tl.status }]).slice(-80);
  fs.writeFileSync(STATE, JSON.stringify(st));

  console.log(`[wbkeep] t=${nowIso}  day=${dayFloat.toFixed(2)} (login基準 12/27 10:11Z, 7日=失効目安)`);
  console.log(`[wbkeep] loggedIn=${loggedIn}  timeline=${tl.status}/ok=${tl.ok}/n=${tl.n}  subLen=${sub.length}  rotated=${rotated}  sso=${sso}  captcha=${captcha}  visitor=${visitor}`);
  let verdict;
  if (!loggedIn) verdict = `✗ day ${dayFloat.toFixed(2)} でログイン維持失敗(timeline ${tl.status})${visitor?' guest格下げ':''}${captcha?' captchaゲート':''}`;
  else if (dayFloat < 7) verdict = `維持中(まだ元SUB有効期間内 day<7。判定は7日超えで確定)`;
  else verdict = `★ day ${dayFloat.toFixed(2)}(7日超)でログイン維持成功＝ブラウザ無人延命 有効`;
  console.log(`[wbkeep] VERDICT: ${verdict}`);
  const first = (st.runs.find(r=>!r.loggedIn));
  if (first) console.log(`[wbkeep] 初回失敗: day ${first.day} (${first.t})`);
  const maxOk = st.runs.filter(r=>r.loggedIn).reduce((a,r)=>Math.max(a,r.day),0);
  console.log(`[wbkeep] 維持できた最大day = ${maxOk.toFixed(2)}`);
})().catch(e=>{ console.log('FATAL',String(e).slice(0,200)); process.exit(1); });
