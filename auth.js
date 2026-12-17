// ==========================================================
//  auth.js  Google ログイン → 自分の家計簿を選ぶ → つながったら アプリ開始
//  ・ログインはページ全体の移動で行う（ホーム画面アプリでも動くように）
//  ・権限は「アプリで選んだファイルだけ」（drive.file）
// ==========================================================
(function (global) {
  'use strict';
  const 設定 = global.家計簿設定 || {};
  const SCOPE = 'https://www.googleapis.com/auth/drive.file email';
  const K = k => 'kakeibo-auth:' + k;
  const 取 = k => { try { return JSON.parse(localStorage.getItem(K(k))); } catch (e) { return null; } };
  const 置 = (k, v) => { try { v === null ? localStorage.removeItem(K(k)) : localStorage.setItem(K(k), JSON.stringify(v)); } catch (e) {} };
  const 戻り先 = () => location.origin + location.pathname;

  let 準備OK, 準備NG;
  const 準備 = new Promise((ok, ng) => { 準備OK = ok; 準備NG = ng; });
  let book = null;

  const トークン = () => { const t = 取('token'); return t && t.exp > Date.now() + 60000 ? t.v : null; };

  function ログインへ(静かに) {
    const state = Math.random().toString(36).slice(2);
    try { sessionStorage.setItem(K('state'), state); sessionStorage.setItem(K('silent'), 静かに ? '1' : ''); } catch (e) {}
    const q = {
      client_id: 設定.CLIENT_ID, redirect_uri: 戻り先(), response_type: 'token', scope: SCOPE,
      include_granted_scopes: 'true', state: state
    };
    const email = 取('email');
    if (email) q.login_hint = email;
    if (静かに) q.prompt = 'none';
    location.replace('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(q).toString());
  }

  // ログインから戻ってきたとき（#access_token=...）
  function 戻りを読む() {
    if (!location.hash || location.hash.length < 2) return null;
    const p = new URLSearchParams(location.hash.slice(1));
    if (!p.get('access_token') && !p.get('error')) return null;
    history.replaceState(null, '', 戻り先() + location.search);
    let state = '', silent = false;
    try { state = sessionStorage.getItem(K('state')); silent = sessionStorage.getItem(K('silent')) === '1'; } catch (e) {}
    if (p.get('state') !== state) return { error: 'state' };
    if (p.get('error')) return { error: p.get('error'), silent };
    置('token', { v: p.get('access_token'), exp: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000 });
    置('silentFail', null);
    return { ok: true };
  }

  async function メールを覚える() {
    if (取('email')) return;
    try {
      const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + トークン() } });
      if (r.ok) { const j = await r.json(); if (j.email) 置('email', j.email); }
    } catch (e) {}
  }

  // ---------- 画面 ----------
  const $ = id => document.getElementById(id);
  function 画面(step, note) {
    const box = $('つなぐ');
    if (!box) return;
    box.hidden = !step;
    if (!step) return;
    $('つなぐ1').hidden = step !== 'login';
    $('つなぐ2').hidden = step !== 'pick';
    $('つなぐ中').hidden = step !== 'wait';
    $('つなぐメモ').textContent = note || '';
  }

  // ---------- Google Picker（自分の家計簿を選ぶ） ----------
  let pickerの用意 = null;
  function pickerを読む() {
    if (pickerの用意) return pickerの用意;
    pickerの用意 = new Promise((ok, ng) => {
      const s = document.createElement('script');
      s.src = 'https://apis.google.com/js/api.js';
      s.onload = () => global.gapi.load('picker', { callback: ok, onerror: ng });
      s.onerror = () => ng(new Error('Google の読み込みに失敗しました'));
      document.head.appendChild(s);
    });
    return pickerの用意;
  }
  async function 家計簿を選ぶ() {
    if (!トークン()) return ログインへ(false);
    await pickerを読む();
    const G = global.google.picker;
    const view = new G.DocsView(G.ViewId.SPREADSHEETS).setMode(G.DocsViewMode.LIST).setIncludeFolders(true).setSelectFolderEnabled(false);
    const picker = new G.PickerBuilder()
      .addView(view)
      .setOAuthToken(トークン())
      .setDeveloperKey(設定.API_KEY)
      .setAppId(設定.APP_ID)
      .setOrigin(location.origin)
      .setLocale('ja')
      .setTitle('家計簿のスプレッドシートを選んでください')
      .setCallback(async d => {
        if (d[G.Response.ACTION] !== G.Action.PICKED) return;
        const doc = d[G.Response.DOCUMENTS][0];
        await つなぐ(doc[G.Document.ID]);
      })
      .build();
    picker.setVisible(true);
  }

  async function つなぐ(id) {
    画面('wait');
    const b = new global.家計簿API.家計簿(id, () => トークン());
    try {
      await b.目次();
    } catch (e) {
      if (e.status === 401) return ログインへ(true);
      return 画面('pick', e.message);
    }
    if (!b.名前.has('1月') || !b.名前.has('12月')) return 画面('pick', '「' + (b.題名 || 'このファイル') + '」には 1月〜12月 のシートがありません。購入した家計簿を選んでください');
    const 前 = 取('file');
    if (前 && 前.id !== id) {   // ちがう家計簿に変えたら、前の家計簿の控えを消す
      Object.keys(localStorage).filter(k => /^kakeibo:/.test(k)).forEach(k => localStorage.removeItem(k));
    }
    置('file', { id: id, name: b.題名 });
    if (前 && 前.id !== id) return location.reload();
    book = b;
    画面(null);
    準備OK(book);
  }

  // ---------- 始める ----------
  async function 始める() {
    if (!設定.CLIENT_ID) { 画面('login', 'アプリの設定（CLIENT_ID）がまだです'); return; }
    const r = 戻りを読む();
    if (r && r.error) {
      if (r.silent) 置('silentFail', Date.now());
      画面('login', r.error === 'access_denied' ? 'ログインがキャンセルされました' : '');
      return;
    }
    if (!トークン()) {
      const failed = 取('silentFail');
      if (取('file') && !(failed && Date.now() - failed < 30000)) return ログインへ(true);   // 前にもつないだ人：自動でつなぎなおす
      画面('login'); return;
    }
    メールを覚える();
    const f = 取('file');
    if (!f) { 画面('pick'); return; }
    await つなぐ(f.id);
  }

  // しばらく閉じていてログインが切れたら、開いたときにつなぎなおす
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && 取('file') && !トークン()) ログインへ(true);
  });

  global.認証 = {
    準備, 始める, ログイン: () => ログインへ(false), 家計簿を選ぶ,
    選びなおす: () => { 画面('pick'); },
    つなぎなおす: () => ログインへ(true),
    ファイル: () => 取('file'),
    家計簿: () => book
  };
})(window);
