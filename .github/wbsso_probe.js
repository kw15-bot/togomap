// 使い捨て検証(v2): 自分のアカウント cookie(K7) をブラウザに食わせ、微博のSSOが
// 「SUBが期限切れ(=ブラウザは期限切れcookieを削除して送らない)」状態で、ALFから
// 新しいログイン用SUBを静かに再発行できるかを確かめる。公開ログに値は一切出さない。captchaは破らない。
const { chromium } = require('playwright');

const UID = '6189120710';
const TL  = `https://weibo.com/ajax/statuses/mymblog?uid=${UID}&page=1&feature=0`;

function parse(text){const m={};for(const p of (text||'').split(';')){const i=p.indexOf('=');if(i<0)continue;const k=p.slice(0,i).trim(),v=p.slice(i+1).trim();if(k)m[k]=v;}return m;}
function toCookies(map){const out=[];for(const [name,value] of Object.entries(map)){out.push({name,value,domain:'.weibo.com',path:'/'});out.push({name,value,domain:'.sina.com.cn',path:'/'});}return out;}

async function probe(label, map, before){
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({
    userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport:{width:1280,height:800},
  });
  await ctx.addCookies(toCookies(map));
  const page = await ctx.newPage();
  const seen = new Set();
  let captcha=false, visitorFlow=false, ssoLogin=false;
  page.on('request',(r)=>{const u=r.url();
    if(/geetest|\/captcha|verifycenter|aqb\.weibo/i.test(u)) captcha=true;
    if(/\/visitor\/(visitor|genvisitor)/i.test(u)) visitorFlow=true;
    if(/sso\/login\.php/i.test(u)) ssoLogin=true;
    if(/sso\/login|wbsso|\/visitor\//i.test(u)){try{const x=new URL(u);seen.add(x.host+x.pathname);}catch(e){}}
  });
  try{const resp=await page.goto('https://weibo.com/',{waitUntil:'networkidle',timeout:60000});console.log(`[${label}] goto status=${resp&&resp.status()}`);}
  catch(e){console.log(`[${label}] goto err: ${String(e).slice(0,100)}`);}
  await page.waitForTimeout(8000);
  const bodyTxt=(await page.evaluate(()=>document.body?document.body.innerText.slice(0,300):''))||'';
  if(/安全验证|拖动|滑块|请完成|verify to continue/i.test(bodyTxt)) captcha=true; // 誤検知を避け語を厳しめに

  const cur={};for(const c of await ctx.cookies()) if(!(c.name in cur)) cur[c.name]=c.value;
  let tl={status:0,ok:false,n:0};
  try{tl=await page.evaluate(async(url)=>{const res=await fetch(url,{credentials:'include'});let ok=false,n=0;try{const j=await res.json();ok=!!(j&&j.ok);n=((j.data||{}).list||[]).length;}catch(e){}return {status:res.status,ok,n};},TL);}
  catch(e){console.log(`[${label}] tl err: ${String(e).slice(0,80)}`);}

  const sb=before.SUB||'', sa=cur.SUB||'';
  const loggedIn = tl.ok && tl.n>0;
  console.log(`[${label}] SUB sent=${map.SUB?('len'+map.SUB.length):'無(削除)'}  after=${sa?('len'+sa.length):'—'}`);
  console.log(`[${label}] timeline status=${tl.status} ok=${tl.ok} count=${tl.n}  | ssoLogin=${ssoLogin} visitor=${visitorFlow} captcha=${captcha}`);
  console.log(`[${label}] SSO paths: ${[...seen].slice(0,8).join(' , ')||'(なし)'}`);
  console.log(`[${label}] >>> ${loggedIn?'ログイン成立 ★':'ログイン不成立'} ${loggedIn&&sa&&sa!==sb?'(SUB再発行あり)':''} ${captcha?'※captcha':''}`);
  await browser.close();
  return {label,loggedIn,captcha,visitorFlow,reissued:!!(loggedIn&&sa&&sa!==sb)};
}

(async()=>{
  const raw=(process.env.K7||'').trim();
  if(!raw){console.log('K7空');process.exit(1);}
  const base=parse(raw);
  if(!base.SUB||!base.ALF){console.log('SUB/ALF無し');process.exit(1);}

  const A=await probe('A:as-is',{...base},base);

  const c={...base}; delete c.SUB;                         // SUBを削除(ブラウザの自然失効と同じ)
  const C=await probe('C:no-SUB',c,base);

  const d={...base}; delete d.SUB; delete d.SSOLoginState; // より深い失効
  const D=await probe('D:no-SUB+no-SSOState',d,base);

  console.log('\n==== まとめ ====');
  for(const r of [A,C,D]) console.log(`${r.label.padEnd(20)}: loggedIn=${r.loggedIn} reissued=${r.reissued} captcha=${r.captcha} visitor=${r.visitorFlow}`);
  const renew = (C.loggedIn && !C.captcha) || (D.loggedIn && !D.captcha);
  console.log(renew
    ? '>>> SSO延命は有効: SUB失効状態からALFで新ログインSUBを無人・captcha無しで再発行できた ★'
    : (C.captcha||D.captcha ? '>>> 再ログインがcaptchaゲート(線の内側では不可)'
                            : '>>> ALF再ログインは不成立: guest格下げ等でログイン維持できない'));
})().catch((e)=>{console.log('FATAL',String(e).slice(0,200));process.exit(1);});
