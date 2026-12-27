// 使い捨て検証: 自分のアカウントの cookie(K7) をブラウザに食わせ、微博自身のSSOが
// (SUBが失効扱いのとき)ALFで新しい「ログイン用SUB」を静かに再発行できるかを確かめる。
// 公開ログに出るので cookie 値・新SUB・チケットは一切出さない(長さと真偽だけ)。captcha は破らない。
const { chromium } = require('playwright');

const UID = '6189120710'; // 央视军事(収集対象の公開アカウント)
const TL  = `https://weibo.com/ajax/statuses/mymblog?uid=${UID}&page=1&feature=0`;

function parse(text) {
  const m = {};
  for (const p of (text || '').split(';')) {
    const i = p.indexOf('=');
    if (i < 0) continue;
    const k = p.slice(0, i).trim(), v = p.slice(i + 1).trim();
    if (k) m[k] = v;
  }
  return m;
}
function toCookies(map) {
  const out = [];
  for (const [name, value] of Object.entries(map)) {
    out.push({ name, value, domain: '.weibo.com', path: '/' });
    out.push({ name, value, domain: '.sina.com.cn', path: '/' });
  }
  return out;
}

async function probe(label, map, before) {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 },
  });
  await ctx.addCookies(toCookies(map));
  const page = await ctx.newPage();
  const seen = new Set();
  let captcha = false, visitorFlow = false;
  page.on('request', (r) => {
    const u = r.url();
    if (/geetest|captcha|verifycenter/i.test(u)) captcha = true;
    if (/\/visitor\/(visitor|genvisitor)/i.test(u)) visitorFlow = true;
    if (/sso\/login|wbsso|\/visitor\//i.test(u)) {
      try { const x = new URL(u); seen.add(x.host + x.pathname); } catch (e) {}
    }
  });
  try {
    const resp = await page.goto('https://weibo.com/', { waitUntil: 'networkidle', timeout: 60000 });
    console.log(`[${label}] goto weibo.com status=${resp && resp.status()}`);
  } catch (e) { console.log(`[${label}] goto err: ${String(e).slice(0, 100)}`); }
  await page.waitForTimeout(7000);
  const bodyTxt = (await page.evaluate(() => document.body ? document.body.innerText.slice(0, 300) : '')) || '';
  if (/验证|安全验证|拖动|滑块|captcha/i.test(bodyTxt)) captcha = true;

  const cur = {}; for (const c of await ctx.cookies()) if (!(c.name in cur)) cur[c.name] = c.value;

  let tl = { status: 0, ok: false, n: 0 };
  try {
    tl = await page.evaluate(async (url) => {
      const res = await fetch(url, { credentials: 'include' });
      let ok = false, n = 0;
      try { const j = await res.json(); ok = !!(j && j.ok); n = ((j.data || {}).list || []).length; } catch (e) {}
      return { status: res.status, ok, n };
    }, TL);
  } catch (e) { console.log(`[${label}] timeline err: ${String(e).slice(0, 80)}`); }

  const subBefore = before.SUB || '';
  const subAfter = cur.SUB || '';
  const loggedIn = tl.ok && tl.n > 0;
  console.log(`[${label}] --- 結果(値は出さない) ---`);
  console.log(`[${label}] SUB  before=len${subBefore.length}  after=len${subAfter.length}  ${subAfter && subAfter !== subBefore ? '●更新' : (subAfter ? '同一' : '消失')}`);
  console.log(`[${label}] ALF  present=${!!cur.ALF}  SUBP after=len${(cur.SUBP || '').length}`);
  console.log(`[${label}] timeline  status=${tl.status}  ok=${tl.ok}  count=${tl.n}`);
  console.log(`[${label}] captcha=${captcha ? 'あり(突破しない)' : 'なし'}  visitorFlow=${visitorFlow ? 'あり(guest格下げ)' : 'なし'}`);
  console.log(`[${label}] SSO paths: ${[...seen].slice(0, 10).join(' , ') || '(なし)'}`);
  console.log(`[${label}] >>> 判定: ${loggedIn ? 'ログイン維持/再発行 成功 ★' : 'ログイン不成立(guest/失敗)'}  ${captcha ? '※captchaゲート' : ''}`);
  await browser.close();
  return { label, loggedIn, captcha, visitorFlow, subRotated: !!(subAfter && subAfter !== subBefore && loggedIn) };
}

(async () => {
  const raw = (process.env.K7 || '').trim();
  if (!raw) { console.log('K7 空'); process.exit(1); }
  const base = parse(raw);
  if (!base.SUB || !base.ALF) { console.log('cookie に SUB/ALF が無い'); process.exit(1); }

  // テストA: そのまま(基準) — 生きたセッションか・captcha出ないか
  const A = await probe('A:as-is', { ...base }, base);

  // テストB: SUB を server側で無効扱いにする(末尾を書き換え)＝「SUB失効・ALF有効」= 延命トリガを再現。
  //          ブラウザが ALF で新しいログインSUBを静かに作り直せるかを見る。
  const bad = { ...base };
  const s = base.SUB;
  bad.SUB = s.slice(0, Math.max(0, s.length - 8)) + 'ZZZZZZZZ';
  const B = await probe('B:expired-SUB', bad, base);

  console.log('\n==== まとめ ====');
  console.log(`A(as-is)      : loggedIn=${A.loggedIn} captcha=${A.captcha}`);
  console.log(`B(expired-SUB): loggedIn=${B.loggedIn} subRotated=${B.subRotated} captcha=${B.captcha} visitor=${B.visitorFlow}`);
  console.log(B.loggedIn && !B.captcha
    ? '>>> SSO延命は有効: ALFで新ログインSUBを無人・captcha無しで再発行できた'
    : (B.captcha ? '>>> SSO延命は線の内側では不可: 再ログインがcaptchaゲート'
                 : '>>> SSO延命は不成立: guest格下げ等でログインを維持できない'));
})().catch((e) => { console.log('FATAL', String(e).slice(0, 200)); process.exit(1); });
