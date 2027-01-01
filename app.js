// ==========================================================
//  家計が整う家計簿　スマホアプリ（ver.2）
// ----------------------------------------------------------
//  ・ブラウザで動く版：スプシの読み書きは sheets.js（Google の公式 API）経由
//    もとは Apps Script 版（app/v2/アプリ.gs）と同じ中身です
//  ・シートの行や列の位置は、見出しの文字で探します
//    （行を増やしたり、項目名を変えたりしても動きます）
//  ・ほかのスクリプト（日付順ボタンなど）とぶつからないよう、
//    このファイルの関数は全部「アプリ_」か、最後に「_」が付いた名前です
// ==========================================================

const アプリ設定_ = {
  入力後に日付順にする: true,   // 記録したあと、明細を日付順に並べる
  足りない時に増やす行数: 5      // 明細がいっぱいの時、自動で増やす行数
};



// ==========================================================
//  画面から呼ぶ関数（アプリ_ で始まるもの）
// ==========================================================

// 起動時：選択肢（list シートの項目など）
function アプリ_起動() {
  const sheet = 月シート_(new Date().getMonth() + 1);
  const b = 明細ブロック_(sheet)[0];
  if (!b) throw new Error(sheet.getName() + 'シートに「変動費（やりくり費）明細」の見出しが見つかりませんでした');
  const inc = 収入の表_(sheet);
  return {
    項目: 選択肢_(sheet, b.firstRow, b.firstCol + b.headers.indexOf('項目')),
    支払い方法: 選択肢_(sheet, b.firstRow, b.firstCol + b.headers.indexOf('支払い方法')),
    評価: 選択肢_(sheet, b.firstRow, b.firstCol + b.headers.indexOf('評価')),
    収入項目: inc ? 選択肢_(sheet, inc.firstRow, inc.col.項目) : [],
    入金方法: inc ? 選択肢_(sheet, inc.firstRow, inc.col.入金方法) : [],
    年: 年_(sheet),
    日始まり: 日始まり_(sheet),
    今の月: (() => { try { const t = new Date(); return 期間の月_(new Date(t.getFullYear(), t.getMonth(), t.getDate())); } catch (e) { if (e instanceof Error) return null; throw e; } })()   // シート読み込み待ちの合図は外へ
  };
}

// 1か月分（明細・残高・週予算・収入）
function アプリ_月(month) {
  const sheet = 月シート_(month);
  const p = 期間_(sheet);
  return {
    月: Number(month),
    期間: p ? { 開始: 日付文字_(p.開始), 終了: 日付文字_(p.終了) } : null,
    一覧: 明細を読む_(sheet),
    今月: 今月の様子_(sheet),
    収入: 収入を読む_(sheet),
    固定費: (() => { try { return 月の固定費_(sheet); } catch (e) { return null; } })()
  };
}

// 支出を1件記録  rec = {日付:'2027-01-05', 項目, 金額, 内容, 支払い方法, 評価}
function アプリ_支出を記録(rec) {
  const d = 日付_(rec.日付);
  チェック_(rec);
  return ロック_(() => {
    const month = 期間の月_(d);
    const sheet = 月シート_(month);
    let hit = 空き行_(sheet);
    if (!hit) {
      明細を増やす_(sheet);
      hit = 空き行_(sheet);
      if (!hit) throw new Error(sheet.getName() + 'の明細に空きがありません。スプシで行を増やしてください');
    }
    明細に書く_(sheet, hit.b, hit.row, Object.assign({}, rec, { 日付: d }));
    if (アプリ設定_.入力後に日付順にする) 明細を日付順_(sheet);
    return 書いた後_(() => アプリ_月(month));
  });
}

// 記録を直す  old = 元の内容（一覧で受け取ったもの）, rec = 新しい内容
function アプリ_支出を直す(old, rec) {
  const d = 日付_(rec.日付);
  チェック_(rec);
  return ロック_(() => {
    const oldSheet = 月シート_(old.月);
    const hit = 同じ明細_(oldSheet, old);
    if (!hit) throw new Error('元の記録が見つかりませんでした（スプシ側で変わったかもしれません）。画面を更新してください');
    const newMonth = 期間の月_(d);
    if (newMonth === Number(old.月)) {
      明細に書く_(oldSheet, hit.b, hit.row, Object.assign({}, rec, { 日付: d }));
    } else {
      // 別の月に移す：新しい月に書いてから、元を消す
      const sheet = 月シート_(newMonth);
      let to = 空き行_(sheet);
      if (!to) { 明細を増やす_(sheet); to = 空き行_(sheet); }
      if (!to) throw new Error(sheet.getName() + 'の明細に空きがありません');
      明細に書く_(sheet, to.b, to.row, Object.assign({}, rec, { 日付: d }));
      if (アプリ設定_.入力後に日付順にする) 明細を日付順_(sheet);
      明細を消す_(oldSheet, hit.b, hit.row);
    }
    if (アプリ設定_.入力後に日付順にする) 明細を日付順_(oldSheet);
    return 書いた後_(() => Object.assign(アプリ_月(old.月), { 移した月: newMonth }));
  });
}

// 記録を消す
function アプリ_支出を消す(old) {
  return ロック_(() => {
    const sheet = 月シート_(old.月);
    const hit = 同じ明細_(sheet, old);
    if (!hit) throw new Error('消す記録が見つかりませんでした。画面を更新してください');
    明細を消す_(sheet, hit.b, hit.row);
    if (アプリ設定_.入力後に日付順にする) 明細を日付順_(sheet);
    return 書いた後_(() => アプリ_月(old.月));
  });
}

// 収入を記録  rec = {月, 項目, 入金方法, 金額}
function アプリ_収入を記録(rec) {
  if (!rec.項目) throw new Error('項目を選んでください');
  if (!(Number(rec.金額) > 0)) throw new Error('金額を入れてください');
  return ロック_(() => {
    const sheet = 月シート_(rec.月);
    const t = 収入の表_(sheet);
    if (!t) throw new Error(sheet.getName() + 'シートに収入の表が見つかりませんでした');
    const vals = sheet.getRange(t.firstRow, 1, t.numRows, sheet.getLastColumn()).getValues();
    const r = vals.findIndex(row => row[t.col.項目 - 1] === '' && row[t.col.金額 - 1] === '');
    if (r === -1) throw new Error(sheet.getName() + 'の収入の表がいっぱいです');
    const row = t.firstRow + r;
    sheet.getRange(row, t.col.項目).setValue(rec.項目);
    if (t.col.入金方法 && rec.入金方法) sheet.getRange(row, t.col.入金方法).setValue(rec.入金方法);
    sheet.getRange(row, t.col.金額).setValue(Number(rec.金額));
    return 書いた後_(() => アプリ_月(rec.月));
  });
}

// 収入を直す・消す（old = {月, 行, 項目, 金額}、rec が null なら消す）
function アプリ_収入を直す(old, rec) {
  return ロック_(() => {
    const sheet = 月シート_(old.月);
    const t = 収入の表_(sheet);
    if (!t) throw new Error('収入の表が見つかりませんでした');
    const row = Number(old.行);
    const now = { 項目: sheet.getRange(row, t.col.項目).getValue(), 金額: sheet.getRange(row, t.col.金額).getValue() };
    if (String(now.項目) !== String(old.項目) || Number(now.金額) !== Number(old.金額))
      throw new Error('スプシ側で変わったようです。画面を更新してください');
    if (!rec) {
      sheet.getRange(row, t.col.項目).setValue('');
      if (t.col.入金方法) sheet.getRange(row, t.col.入金方法).setValue('');
      sheet.getRange(row, t.col.金額).setValue('');
    } else {
      if (!(Number(rec.金額) > 0)) throw new Error('金額を入れてください');
      sheet.getRange(row, t.col.項目).setValue(rec.項目);
      if (t.col.入金方法) sheet.getRange(row, t.col.入金方法).setValue(rec.入金方法 || '');
      sheet.getRange(row, t.col.金額).setValue(Number(rec.金額));
    }
    return 書いた後_(() => アプリ_月(old.月));
  });
}

// 週予算をスプシに書き込む  values = [20000, 20000, ...]（空欄は ''）
function アプリ_週予算を保存(month, values) {
  return ロック_(() => {
    const sheet = 月シート_(month);
    const t = 週予算の表_(sheet);
    if (!t) throw new Error('このシートには週予算の表がありません');
    t.cols.forEach((c, i) => {
      if (i >= values.length) return;
      const v = values[i];
      sheet.getRange(t.budgetRow + 1, c + 1).setValue(v === '' || v === null ? '' : Number(v));
    });
    return 書いた後_(() => アプリ_月(month));
  });
}

// スプシの明細を日付順に並べる
function アプリ_日付順(month) {
  return ロック_(() => {
    明細を日付順_(月シート_(month));
    return 書いた後_(() => アプリ_月(month));
  });
}

// 見るだけのページ（固定費・特別費・年間収支・積立・総資産・クレカ請求額）
function アプリ_まとめ() {
  const ss = SpreadsheetApp.getActive();
  const safe = f => { try { return f(); } catch (e) { return { エラー: String(e.message || e) }; } };
  return {
    固定費: safe(() => 固定費を読む_(ss.getSheetByName('固定費内訳表'))),
    特別費: safe(() => 特別費を読む_(ss.getSheetByName('特別費'))),
    年間: safe(() => 年間収支を読む_(ss.getSheetByName('年間収支'))),
    積立: safe(() => 積立を読む_(ss)),
    資産: safe(() => 総資産を読む_(ss.getSheetByName('総資産'))),
    クレカ: safe(() => クレカを読む_(ss.getSheetByName('クレカ請求額')))
  };
}


// ==========================================================
//  リストのページ（医療費・頂き物・贈り物・日用品・ふるさと納税）
//  見出しの文字で表を探して、読む・足す・直す・消す・チェックする
// ==========================================================

const リスト定義_ = {
  医療費:   { シート: '医療費', 見出し: '日付', 何番目: 1, 最大: 200 },
  頂いた物: { シート: '頂き物・贈り物', 見出し: '日付', 何番目: 1, 最大: 200 },
  贈った物: { シート: '頂き物・贈り物', 見出し: '日付', 何番目: 2, 最大: 200 },
  日用品:   { シート: '日用品・値段くらべ', 見出し: '買う', 何番目: 1, 最大: 300 },
  ふるさと: { シート: 'ふるさと納税', 見出し: '申込日', 何番目: 1, 最大: 200 }
};

function アプリ_リスト(name) {
  const t = リストの表_(name);
  const sheet = t.sheet;
  const rng = sheet.getRange(t.firstRow, t.firstCol, t.numRows, t.width);
  const v = rng.getValues(), d = rng.getDisplayValues();
  const rows = [];
  v.forEach((row, r) => {
    if (!行に中身_(t, row)) return;
    const o = { 行: t.firstRow + r };
    t.headers.forEach((h, i) => {
      if (!h) return;
      const x = row[i];
      o[h] = x instanceof Date ? 日付文字_(x) : (t.kinds[i] === 'check' ? x === true : (typeof x === 'number' ? x : d[r][i]));
    });
    rows.push(o);
  });
  // 上のまとめ（「合計」など見出しの上にある、ラベル → 数字）
  const top = sheet.getRange(1, 1, Math.max(1, t.headerRow - 1), Math.min(sheet.getLastColumn(), t.firstCol + t.width + 2)).getDisplayValues();
  const sum = [];
  const 値っぽい = y => /^[-¥￥\d,.\s円品件%]+$/.test(y);
  const 積立 = !!リストの定義_(name).積立;
  if (リストの定義_(name).特別) top.length = 0;
  const area = 積立 ? sheet.getRange(1, 1, sheet.getLastRow(), Math.min(sheet.getLastColumn(), t.firstCol + t.width + 2)).getDisplayValues() : top;
  area.forEach(row => row.forEach((x, c) => {
    const label = String(x).trim();
    if (積立 && ['目標額', '現在積立額', '支出合計', '残高'].indexOf(見出し名_(label)) === -1) return;
    if (c < t.firstCol - 1 || c >= t.firstCol - 1 + t.width) return;   // この表の幅の中だけ
    if (!label || label.length > 14 || 値っぽい(label) || /[📝🛒⚙️]/.test(label)) return;
    for (let k = c + 1; k < Math.min(row.length, c + 4); k++) {
      const y = String(row[k]).trim();
      if (y === '') continue;
      if (値っぽい(y)) sum.push({ ラベル: label, 値: y });
      break;
    }
  }));
  return {
    名前: name, シート: sheet.getName(),
    見出し: t.headers, 種類: t.kinds,
    選択肢: t.headers.map((h, i) => t.kinds[i] === 'list' ? 選択肢_(sheet, t.firstRow, t.firstCol + i) : null),
    行: rows, まとめ: sum
  };
}

// 特別費だけ読み直す（アプリで特別費を書いたあと）
function アプリ_特別費() { return 特別費を読む_(SpreadsheetApp.getActive().getSheetByName('特別費')); }

// 追加  rec = {見出し名: 値}
function アプリ_リストに追加(name, rec) {
  return ロック_(() => {
    const t = リストの表_(name);
    const v = t.sheet.getRange(t.firstRow, t.firstCol, t.numRows, t.width).getValues();
    const r = v.findIndex(row => !行に中身_(t, row));
    if (r === -1) throw new Error(t.sheet.getName() + 'の表がいっぱいです。スプシで行を増やしてください');
    リストに書く_(t, t.firstRow + r, rec);
    return 書いた後_(() => アプリ_リスト(name));
  });
}

// 直す（rec が null なら消す）  old = 一覧で受け取った行
function アプリ_リストを直す(name, old, rec) {
  return ロック_(() => {
    const t = リストの表_(name);
    const row = Number(old.行);
    if (!リストの行が同じ_(t, row, old)) throw new Error('スプシ側で変わったようです。画面を更新してください');
    if (rec) リストに書く_(t, row, rec);
    else {
      t.headers.forEach((h, i) => {
        if (!h || t.kinds[i] === 'formula') return;
        const cell = t.sheet.getRange(row, t.firstCol + i);
        if (t.kinds[i] === 'check') cell.setValue(false); else cell.setValue('');
      });
    }
    return 書いた後_(() => アプリ_リスト(name));
  });
}

// チェックボックスだけ切り替える
function アプリ_チェック(name, old, field, on) {
  return ロック_(() => {
    const t = リストの表_(name);
    const row = Number(old.行);
    if (!リストの行が同じ_(t, row, old)) throw new Error('スプシ側で変わったようです。画面を更新してください');
    const i = t.headers.indexOf(field);
    if (i === -1 || t.kinds[i] !== 'check') throw new Error(field + 'の欄がありません');
    t.sheet.getRange(row, t.firstCol + i).setValue(on === true);
    return 書いた後_(() => アプリ_リスト(name));
  });
}


// ==========================================================
//  ここから下は中で使う関数
// ==========================================================

function ロック_(fn) { return fn(); }

function 月シート_(month) {
  const name = Number(month) + '月';
  const sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) throw new Error('「' + name + '」シートがありません');
  return sheet;
}

function 年_(sheet) {
  const y = sheet.getRange('B2').getValue();
  return Number(y) > 2000 ? Number(y) : new Date().getFullYear();
}

function 年の確認_(sheet, d) {
  const y = sheet.getRange('B2').getValue();
  if (Number(y) > 2000 && Number(y) !== d.getFullYear())
    throw new Error('このスプシは' + y + '年用です（' + d.getFullYear() + '年の日付は入れられません）');
}

// 月シートの期間（「から」の左右の日付）。「何日始まり」が1日以外だと月をまたぐ
// 例：1月シートで25日始まり → 1/25〜2/24
function 期間_(sheet) {
  const v = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 20), Math.min(sheet.getLastColumn(), 20)).getValues();
  for (const row of v) {
    const i = row.findIndex(x => typeof x === 'string' && x.trim() === 'から');
    if (i < 1) continue;
    let s = null, e = null;
    for (let k = i - 1; k >= 0 && !s; k--) if (row[k] instanceof Date && !isNaN(row[k].getTime())) s = row[k];
    for (let k = i + 1; k < row.length && !e; k++) if (row[k] instanceof Date && !isNaN(row[k].getTime())) e = row[k];
    if (!s || !e) return null;
    return { 開始: new Date(s.getFullYear(), s.getMonth(), s.getDate()), 終了: new Date(e.getFullYear(), e.getMonth(), e.getDate()) };
  }
  return null;
}

// 設定の「何日始まり」（見つからなければ 1）
function 日始まり_(sheet) {
  const v = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 20), Math.min(sheet.getLastColumn(), 20)).getValues();
  for (const row of v) {
    const i = row.findIndex(x => 見出し名_(x) === '何日始まり');
    if (i === -1) continue;
    for (let k = i + 1; k < row.length && k < i + 5; k++) { const n = Number(row[k]); if (row[k] !== '' && n >= 1 && n <= 31) return Math.floor(n); }
    return 1;
  }
  return 1;
}

// 日付が入る月シート（1〜12）。シートの期間（何日始まり）で決める
function 期間の月_(d) {
  const cm = d.getMonth() + 1;
  const y = 年_(月シート_(cm));
  let m = Math.max(1, Math.min(12, (d.getFullYear() - y) * 12 + cm));
  for (let n = 0; n < 4; n++) {
    const sheet = 月シート_(m);
    const p = 期間_(sheet);
    if (!p) { 年の確認_(sheet, d); return m; }   // 期間のセルが無い古い形：今まで通り日付の月
    if (d >= p.開始 && d <= p.終了) return m;
    const next = d < p.開始 ? m - 1 : m + 1;
    if (next < 1 || next > 12) break;
    m = next;
  }
  // どの期間にも入らない日付：前の版と同じく、日付の月のシートに入れる（同じ年なら）
  if (d.getFullYear() !== y) throw new Error('このスプシは' + y + '年用です（' + d.getFullYear() + '年の日付は入れられません）');
  return cm;
}

// ---------- 始まりの設定（何日始まり・1月分を前の月からにするか・何曜始まり） ----------
const 曜日の選択肢_ = ['月曜始まり', '土曜始まり', '日曜始まり'];

// 月シートの設定セルの場所を探して、形が想定どおりか確かめる（違えば止める）
function 始まりのセル_(sheet) {
  const name = sheet.getName();
  const nr = Math.min(sheet.getLastRow(), 20), nc = Math.min(sheet.getLastColumn(), 20);
  const v = sheet.getRange(1, 1, nr, nc).getValues(), f = sheet.getRange(1, 1, nr, nc).getFormulas();
  const find = t => { for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) if (見出し名_(v[r][c]) === t) return { r: r, c: c }; return null; };
  const 止める = why => { throw new Error(name + 'シートの形がアプリの想定と違うので、保存をやめました（' + why + '）。スプシで直接設定してください'); };
  const 日 = find('何日始まり'), 曜 = find('何曜始まり'), から = find('から');
  if (!日) 止める('「何日始まり」が見つかりません');
  if (!曜) 止める('「何曜始まり」が見つかりません');
  if (!から) 止める('期間の「から」が見つかりません');
  const 右 = p => { for (let c = p.c + 1; c < nc && c <= p.c + 4; c++) if (v[p.r][c] !== '' || f[p.r][c] !== '') return c; return -1; };
  const 日c = 右(日), 曜c = 右(曜);
  if (日c === -1 || f[日.r][日c] !== '' || typeof v[日.r][日c] !== 'number') 止める('何日始まりの数字が見つかりません');
  if (曜c === -1 || f[曜.r][曜c] !== '' || 曜日の選択肢_.indexOf(String(v[曜.r][曜c]).trim()) === -1) 止める('何曜始まりの選択が見つかりません');
  let 開始c = -1;
  for (let c = から.c - 1; c >= 0; c--) if (f[から.r][c] !== '') { 開始c = c; break; }
  if (開始c === -1) 止める('期間の開始日の式が見つかりません');
  const m = f[から.r][開始c].replace(/\s+/g, '').match(/^=DATE\(([^,()]+),([^,()]+),([^,()]+)\)$/i);
  if (!m) 止める('期間の開始日の式が DATE(年,月,日) ではありません');
  const 日セル = 列記号_(日c + 1) + (日.r + 1);
  if (m[3].replace(/\$/g, '').toUpperCase() !== 日セル) 止める('開始日の式が「何日始まり」のセルを見ていません');
  const 月式 = m[2].replace(/-1$/, '');
  if (!/^\$?[A-Z]+\$?\d+$/i.test(月式)) 止める('開始日の式の月の部分が想定と違います');
  let 終了ok = false;
  for (let c = から.c + 1; c < nc && c <= から.c + 4; c++) if (/EDATE/i.test(f[から.r][c]) && f[から.r][c].replace(/\$/g, '').toUpperCase().indexOf(列記号_(開始c + 1) + (から.r + 1)) !== -1) 終了ok = true;
  if (!終了ok) 止める('期間の終了日の式が想定と違います');
  return {
    日: { r: 日.r + 1, c: 日c + 1, 値: v[日.r][日c] },
    曜: { r: 曜.r + 1, c: 曜c + 1, 値: String(v[曜.r][曜c]).trim() },
    開始: { r: から.r + 1, c: 開始c + 1, 年式: m[1], 月式: 月式, 日式: m[3], 前の月: m[2] !== 月式 }
  };
}
function 列記号_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

// 今の設定（1月シートの設定。12か月でそろっているかも返す）
function アプリ_始まりの設定() {
  const list = [];
  for (let m = 1; m <= 12; m++) {
    const x = 始まりのセル_(月シート_(m));
    list.push({ 月: m, 日: x.日.値, 曜: x.曜.値, 前の月: x.開始.前の月 });
  }
  const a = list[0];
  return { 日: a.日, 曜: a.曜, 前の月: a.前の月, 年: 年_(月シート_(1)),
    そろっている: list.every(x => x.日 === a.日 && x.曜 === a.曜 && x.前の月 === a.前の月) };
}

// 12か月分に保存  set = {日: 1〜28, 曜: '月曜始まり' など, 前の月: true/false}
// 先に12枚ぜんぶの形を確かめてから書く（途中で止まって半分だけ変わることがないように）。記録・週予算の金額は触らない
function アプリ_始まりを保存(set) {
  const n = Number(set && set.日);
  if (!(n >= 1 && n <= 28 && Math.floor(n) === n)) throw new Error('何日始まりは 1〜28 の中で選んでください');
  if (曜日の選択肢_.indexOf(set.曜) === -1) throw new Error('何曜始まりを選んでください');
  const 前 = set.前の月 === true;
  const all = [];
  for (let m = 1; m <= 12; m++) { const sheet = 月シート_(m); all.push({ sheet: sheet, x: 始まりのセル_(sheet) }); }
  const 変わる = all.some(({ x }) => x.日.値 !== n || x.曜.値 !== set.曜 || x.開始.前の月 !== 前);
  // 開始日の式も毎回書く：式がまざると sheets.js が1回のまとめた更新で送るので、全部入るか、何も変わらないかのどちらかになる
  if (変わる) all.forEach(({ sheet, x }) => {
    if (x.日.値 !== n) sheet.getRange(x.日.r, x.日.c).setValue(n);
    if (x.曜.値 !== set.曜) sheet.getRange(x.曜.r, x.曜.c).setValue(set.曜);
    sheet.getRange(x.開始.r, x.開始.c).setFormula('=DATE(' + x.開始.年式 + ',' + x.開始.月式 + (前 ? '-1' : '') + ',' + x.開始.日式 + ')');
  });
  return 書いた後_(() => アプリ_始まりの設定());
}

function 日付_(s) {
  const p = String(s).split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  if (!p[0] || isNaN(d.getTime())) throw new Error('日付が正しくありません');
  return d;
}

function 日付文字_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); }

function チェック_(rec) {
  if (!(Number(rec.金額) > 0)) throw new Error('金額を入れてください');
  if (!rec.項目) throw new Error('項目を選んでください');
}

function 見出し名_(s) { return String(s).replace(/[\s　]/g, ''); }

// プルダウンの選択肢（入力規則のリスト or 範囲）
function 選択肢_(sheet, row, col) {
  if (!col || col < 1) return [];
  const rule = sheet.getRange(row, col).getDataValidation();
  if (!rule) return [];
  const type = rule.getCriteriaType(), args = rule.getCriteriaValues();
  let list = [];
  if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) list = args[0];
  if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) list = args[0].getDisplayValues().flat();
  const seen = {};
  return list.map(x => String(x).trim()).filter(x => x !== '' && x.indexOf('ここまで') === -1 && !seen[x] && (seen[x] = true));
}


// ---------- 変動費（やりくり費）明細 ----------

// 見出し行（日付・週数・項目・金額…）と、明細の範囲を探す
function 明細ブロック_(sheet) {
  const lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn();
  const top = sheet.getRange(1, 1, Math.min(lastRow, 30), lastCol).getDisplayValues();
  for (let r = 0; r < top.length; r++) {
    const row = top[r].map(v => 見出し名_(v));
    const blocks = [];
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== '日付') continue;
      const headers = [];
      for (let k = c; k < row.length; k++) {
        if (k > c && (row[k] === '' || row[k] === '日付')) break;
        headers.push(row[k]);
      }
      if (headers.indexOf('項目') === -1 || headers.indexOf('金額') === -1) continue;
      blocks.push({ headerRow: r + 1, firstRow: r + 2, firstCol: c + 1, width: headers.length, headers: headers });
      c += headers.length - 1;
    }
    if (blocks.length) {
      blocks.forEach(b => b.numRows = 明細の行数_(sheet, b));
      return blocks.filter(b => b.numRows > 0);
    }
  }
  return [];
}

// 見出しの下から、明細の行（日付の入力規則／週数の式／チェックボックス）が続くところまで
function 明細の行数_(sheet, b) {
  const max = sheet.getMaxRows() - b.headerRow;
  if (max <= 0) return 0;
  const rng = sheet.getRange(b.firstRow, b.firstCol, max, b.width);
  const values = rng.getValues(), formulas = rng.getFormulas(), rules = rng.getDataValidations();
  const iDate = b.headers.indexOf('日付'), iWeek = b.headers.indexOf('週数'), iPaid = b.headers.indexOf('入金済');
  let n = 0, gap = 0;
  for (let r = 0; r < max; r++) {
    const isRow = rules[r][iDate] !== null || (iWeek !== -1 && formulas[r][iWeek] !== '') ||
      (iPaid !== -1 && rules[r][iPaid] !== null) || values[r].some(v => v !== '' && v !== false);
    if (isRow) { n = r + 1; gap = 0; } else if (++gap >= 10) break;
  }
  return n;
}

function 明細を読む_(sheet) {
  const list = [];
  const tz = Session.getScriptTimeZone();
  明細ブロック_(sheet).forEach(b => {
    const vals = sheet.getRange(b.firstRow, b.firstCol, b.numRows, b.width).getValues();
    const h = n => b.headers.indexOf(n);
    const v = (row, n) => h(n) === -1 ? '' : row[h(n)];
    vals.forEach(row => {
      if (v(row, '項目') === '' && v(row, '金額') === '') return;
      const d = v(row, '日付');
      const ok = d instanceof Date && !isNaN(d.getTime());
      list.push({
        日付: ok ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : '',
        t: ok ? d.getTime() : 0,
        日: ok ? d.getDate() : 0,
        項目: String(v(row, '項目')), 金額: typeof v(row, '金額') === 'number' ? v(row, '金額') : Number(v(row, '金額')) || 0,
        内容: String(v(row, '内容')), 支払い方法: String(v(row, '支払い方法')), 評価: String(v(row, '評価'))
      });
    });
  });
  return list;
}

// 項目・金額・内容が空の行（日付だけ入っている行もOK）
function 空き行_(sheet) {
  for (const b of 明細ブロック_(sheet)) {
    const vals = sheet.getRange(b.firstRow, b.firstCol, b.numRows, b.width).getValues();
    const iI = b.headers.indexOf('項目'), iA = b.headers.indexOf('金額'), iM = b.headers.indexOf('内容');
    const r = vals.findIndex(row => row[iI] === '' && row[iA] === '' && (iM === -1 || row[iM] === ''));
    if (r !== -1) return { b: b, row: b.firstRow + r };
  }
  return null;
}

function 明細に書く_(sheet, b, row, rec) {
  const vals = b.headers.map(h => {
    if (h === '日付') return rec.日付;
    if (h === '金額') return Number(rec.金額);
    if (['項目', '内容', '支払い方法', '評価'].indexOf(h) !== -1) return rec[h] === undefined || rec[h] === null ? '' : rec[h];
    return undefined;   // 週数・入金済などはそのまま
  });
  vals.forEach((v, i) => { if (v !== undefined) sheet.getRange(row, b.firstCol + i).setValue(v); });
}

function 明細を消す_(sheet, b, row) {
  b.headers.forEach((h, i) => {
    if (h === '週数' || h === '') return;
    const cell = sheet.getRange(row, b.firstCol + i);
    if (cell.getFormula()) return;
    cell.setValue(h === '入金済' ? false : '');
  });
}

// 一覧で見ていた記録と同じ行を探す（並べ替えで場所が変わっていても見つかる）
function 同じ明細_(sheet, old) {
  const blocks = 明細ブロック_(sheet);
  for (const b of blocks) {
    const vals = sheet.getRange(b.firstRow, b.firstCol, b.numRows, b.width).getValues();
    const h = n => b.headers.indexOf(n);
    for (let r = vals.length - 1; r >= 0; r--) {
      const row = vals[r];
      const d = row[h('日付')];
      const ds = d instanceof Date ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd') : '';
      if (ds !== String(old.日付 || '')) continue;
      if (String(row[h('項目')]) !== String(old.項目)) continue;
      if (Number(row[h('金額')]) !== Number(old.金額)) continue;
      if (h('内容') !== -1 && String(row[h('内容')]) !== String(old.内容 || '')) continue;
      if (h('支払い方法') !== -1 && String(row[h('支払い方法')]) !== String(old.支払い方法 || '')) continue;
      return { b: b, row: b.firstRow + r };
    }
  }
  return null;
}

// 明細を日付順に（左の表 → 右の表の順。週数の式は触らない）
function 明細を日付順_(sheet) {
  const blocks = 明細ブロック_(sheet);
  if (!blocks.length) return;
  const fields = blocks[0].headers.filter(h => h && h !== '週数');
  const dated = [], undated = [];
  blocks.forEach(b => {
    const vals = sheet.getRange(b.firstRow, b.firstCol, b.numRows, b.width).getValues();
    vals.forEach(row => {
      const rec = {};
      fields.forEach(f => { const i = b.headers.indexOf(f); rec[f] = i === -1 ? '' : row[i]; });
      const has = Object.keys(rec).some(k => k !== '日付' && rec[k] !== '' && rec[k] !== false && rec[k] !== null);
      if (!has) return;
      if (rec.日付 instanceof Date && !isNaN(rec.日付.getTime())) dated.push(rec); else undated.push(rec);
    });
  });
  dated.sort((a, b) => a.日付.getTime() - b.日付.getTime());
  const data = dated.concat(undated);
  // 1行目の日付だけ入っている行（その月の1日）は、データが無ければ残す
  const first = blocks[0], iDate = first.headers.indexOf('日付');
  const keepDate = data.length === 0 ? sheet.getRange(first.firstRow, first.firstCol + iDate).getValue() : '';
  let p = 0;
  blocks.forEach(b => {
    b.headers.forEach((h, i) => {
      if (!h || h === '週数') return;
      const col = [];
      for (let r = 0; r < b.numRows; r++) {
        const rec = data[p + r];
        if (h === '入金済') col.push([rec ? rec[h] === true : false]);
        else col.push([rec && rec[h] !== undefined ? rec[h] : '']);
      }
      if (b === first && h === '日付' && keepDate) col[0] = [keepDate];
      sheet.getRange(b.firstRow, b.firstCol + i, b.numRows, 1).setValues(col);
    });
    p += b.numRows;
  });
}

// 明細がいっぱいの時：一番下の行の上に、明細の列だけ行を足す（合計の式の範囲も一緒に広がる）
function 明細を増やす_(sheet) {
  const blocks = 明細ブロック_(sheet);
  if (!blocks.length) return;
  const n = アプリ設定_.足りない時に増やす行数;
  const c1 = Math.min.apply(null, blocks.map(b => b.firstCol));
  const c2 = Math.max.apply(null, blocks.map(b => b.firstCol + b.width - 1));
  const last = Math.max.apply(null, blocks.map(b => b.firstRow + b.numRows - 1));
  // 行の挿入はスプシに直接お願いして、読み直してからやり直す
  const checks = [];
  blocks.forEach(b => b.headers.forEach((h, i) => { if (h === '入金済') checks.push(b.firstCol + i); }));
  行を挿入してやり直す_(sheet, last, c1, c2, n, checks);
}


// ---------- 残高・項目ごとの予算 ----------

function 今月の様子_(sheet) {
  const top = sheet.getRange(1, 1, 12, sheet.getLastColumn()).getValues();
  const pick = label => {
    for (const row of top) {
      const c = row.findIndex(v => 見出し名_(v) === label);
      if (c !== -1 && typeof row[c + 1] === 'number') return row[c + 1];
    }
    return null;
  };
  return {
    月: sheet.getName(),
    予算: pick('予算'), 実績: pick('実績'), 残高: pick('残高'),
    年: 年_(sheet),
    週の始まり: 週の始まり_(sheet),
    袋: 項目ごとの予算_(sheet),
    週: 週ごとの予算_(sheet)
  };
}

// 「支出（変動費）」の 項目／予算／実績 の表
function 項目ごとの予算_(sheet) {
  const nr = Math.min(sheet.getLastRow(), 80), nc = Math.min(sheet.getLastColumn(), 20);
  const vals = sheet.getRange(1, 1, nr, nc).getValues();
  let hr = -1, hc = -1;
  for (let r = 0; r < vals.length && hr === -1; r++) {
    for (let c = 0; c < vals[r].length - 2; c++) {
      if (見出し名_(vals[r][c]) === '項目' && 見出し名_(vals[r][c + 1]) === '予算' && 見出し名_(vals[r][c + 2]) === '実績') { hr = r; hc = c; break; }
    }
  }
  const items = [];
  if (hr !== -1) {
    for (let r = hr + 1; r < vals.length; r++) {
      const name = String(vals[r][hc]).trim();
      if (見出し名_(name) === '合計') break;
      if (name === '') continue;
      const 予算 = Number(vals[r][hc + 1]) || 0, 実績 = Number(vals[r][hc + 2]) || 0;
      items.push({ 項目: name, 予算: 予算, 実績: 実績, 残り: 予算 - 実績 });
    }
  }
  // まだ何も入っていないとき：プルダウンの項目を 0円 で並べて、空の形を見せる
  let 空 = false;
  if (hr !== -1 && items.length === 0) {
    選択肢_(sheet, hr + 2, hc + 1).forEach(name => items.push({ 項目: name, 予算: 0, 実績: 0, 残り: 0 }));
    空 = items.length > 0;
  }
  const known = items.map(x => x.項目), extra = {};
  明細を読む_(sheet).forEach(r => {
    if (r.項目 && known.indexOf(r.項目) === -1) extra[r.項目] = (extra[r.項目] || 0) + (Number(r.金額) || 0);
  });
  return { 項目: items, 空: 空, 予算なし: Object.keys(extra).map(k => ({ 項目: k, 実績: extra[k] })) };
}

// 週予算の表：「週予算 ▶︎」の行と week1〜 の列
function 週予算の表_(sheet) {
  const nr = Math.min(sheet.getLastRow(), 80), nc = Math.min(sheet.getLastColumn(), 20);
  const disp = sheet.getRange(1, 1, nr, nc).getDisplayValues();
  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      if (String(disp[r][c]).trim().indexOf('週予算') !== 0) continue;
      for (let h = r - 1; h >= Math.max(0, r - 4); h--) {
        const cols = [];
        disp[h].forEach((v, k) => { if (/^week\s*\d/i.test(String(v).trim())) cols.push(k); });
        if (!cols.length) continue;
        let sumRow = -1, restRow = -1, cardRow = -1;
        for (let k = r + 1; k < nr; k++) {
          const v = 見出し名_(disp[k][c]);
          if (v === '合計' && sumRow === -1) sumRow = k;
          if (v === '週の残り' && restRow === -1) restRow = k;
          if (disp[k].some(x => /^(使用クレカ|クレカ支払い)/.test(見出し名_(x))) && cardRow === -1) cardRow = k;
        }
        return { headRow: h, budgetRow: r, sumRow: sumRow, cardRow: cardRow, labelCol: c, cols: cols, disp: disp };
      }
    }
  }
  return null;
}

function 週ごとの予算_(sheet) {
  const t = 週予算の表_(sheet);
  if (!t || t.sumRow === -1) return null;
  const nc = Math.min(sheet.getLastColumn(), 20);
  const vals = sheet.getRange(1, 1, Math.max(t.sumRow, t.cardRow) + 4, nc).getValues();
  // 期間の始まり（「から」の左の日付）
  let start = null;
  for (const row of vals) {
    const i = row.findIndex(v => String(v).trim() === 'から');
    if (i > 0) { for (let k = i - 1; k >= 0; k--) if (row[k] instanceof Date) { start = row[k]; break; } break; }
  }
  let cursor = start ? new Date(start.getTime()) : null;
  const weeks = t.cols.map(c => {
    const 期間 = String(t.disp[t.headRow + 1][c]).trim();
    const b = vals[t.budgetRow][c], u = Number(vals[t.sumRow][c]) || 0;
    const 予算 = b === '' || b === null ? null : Number(b) || 0;
    let 開始 = null, 終了 = null;
    const m = 期間.match(/(\d+)\D+(\d+)/);
    if (m && cursor) {
      開始 = new Date(cursor.getTime());
      const end = Number(m[2]);
      let d = new Date(cursor.getTime()), guard = 0;
      while (d.getDate() !== end && guard++ < 10) d.setDate(d.getDate() + 1);
      終了 = d; cursor = new Date(d.getTime()); cursor.setDate(cursor.getDate() + 1);
    }
    return {
      名前: String(t.disp[t.headRow][c]).trim(), 期間: 期間,
      予算: 予算, 使った: u, 残り: 予算 === null ? null : 予算 - u,
      開始: 開始 ? 開始.getTime() : 0, 終了: 終了 ? 終了.getTime() + 86399999 : 0
    };
  });
  const keep = weeks.map((w, i) => w.期間 !== '' || w.予算 !== null || w.使った ? i : -1).filter(i => i !== -1);
  // 使用クレカ（週ごとのカード別の合計）
  const cards = [];
  if (t.cardRow !== -1) {
    for (let k = t.cardRow; k < t.cardRow + 6 && k < vals.length; k++) {
      const name = String(vals[k][t.labelCol]).trim();
      if (!name) { if (k > t.cardRow + 2) break; continue; }
      if (k > t.cardRow && t.disp[k] && t.disp[k].some(x => 見出し名_(x) === '合計')) break;
      cards.push({ 名前: name, 週: keep.map(i => Number(vals[k][t.cols[i]]) || 0) });
    }
  }
  return { 週: keep.map(i => weeks[i]), カード: cards };
}

// 週の始まり（設定の「月曜始まり／土曜始まり／日曜始まり」）0=日 1=月 6=土
function 週の始まり_(sheet) {
  const top = sheet.getRange(1, 1, 15, Math.min(sheet.getLastColumn(), 20)).getDisplayValues().flat();
  const v = top.find(x => /^(月|土|日)曜始まり$/.test(String(x).trim()));
  return v ? { 月: 1, 土: 6, 日: 0 }[String(v).trim()[0]] : 1;
}


// ---------- 収入（月シートの「収入」の表：項目／入金方法／金額） ----------

function 収入の表_(sheet) {
  const nr = Math.min(sheet.getLastRow(), 40), nc = Math.min(sheet.getLastColumn(), 12);
  const d = sheet.getRange(1, 1, nr, nc).getDisplayValues();
  for (let r = 1; r < nr; r++) {
    for (let c = 0; c < nc - 2; c++) {
      if (見出し名_(d[r][c]) !== '項目' || 見出し名_(d[r][c + 1]) !== '入金方法' || 見出し名_(d[r][c + 2]) !== '金額') continue;
      // すぐ上に「収入」と書いてある表だけ
      if (見出し名_(d[r - 1][c]) !== '収入') continue;
      let end = r + 1;
      while (end < nr && 見出し名_(d[end][c]) !== '合計') end++;
      return { headerRow: r + 1, firstRow: r + 2, numRows: end - r - 1, col: { 項目: c + 1, 入金方法: c + 2, 金額: c + 3 } };
    }
  }
  return null;
}

function 収入を読む_(sheet) {
  const t = 収入の表_(sheet);
  if (!t || t.numRows <= 0) return null;
  const v = sheet.getRange(t.firstRow, 1, t.numRows, t.col.金額).getValues();
  const list = [];
  v.forEach((row, r) => {
    const name = String(row[t.col.項目 - 1]).trim(), amt = row[t.col.金額 - 1];
    if (name === '' && amt === '') return;
    list.push({ 行: t.firstRow + r, 項目: name, 入金方法: String(row[t.col.入金方法 - 1]), 金額: Number(amt) || 0 });
  });
  return { 一覧: list, 合計: list.reduce((s, x) => s + x.金額, 0), 空き: t.numRows - list.length };
}

// 月シートの「支出（固定費）」の表（項目／支払い方法／金額）
function 月の固定費_(sheet) {
  const nr = Math.min(sheet.getLastRow(), 60), nc = Math.min(sheet.getLastColumn(), 12);
  const d = sheet.getRange(1, 1, nr, nc).getDisplayValues(), v = sheet.getRange(1, 1, nr, nc).getValues();
  for (let r = 1; r < nr; r++) {
    for (let c = 0; c < nc - 2; c++) {
      if (見出し名_(d[r][c]) !== '項目' || 見出し名_(d[r][c + 1]) !== '支払い方法' || 見出し名_(d[r][c + 2]) !== '金額') continue;
      if (!/固定費/.test(d[r - 1][c])) continue;
      const list = [];
      let 合計 = null;
      for (let k = r + 1; k < nr; k++) {
        const name = String(d[k][c]).trim();
        if (/^合計/.test(name)) { 合計 = typeof v[k][c + 2] === 'number' ? v[k][c + 2] : null; break; }
        const amt = v[k][c + 2];
        if (name === '' && (amt === '' || amt === null)) continue;
        list.push({ 項目: name, 支払い方法: String(d[k][c + 1]).trim(), 金額: Number(amt) || 0 });
      }
      return { 一覧: list, 合計: 合計 !== null ? 合計 : list.reduce((a, x) => a + x.金額, 0) };
    }
  }
  return null;
}


// ---------- リストの表 ----------

// 積立の支出の表は「積立|シート名|何番目」という名前で呼ぶ（例：積立|①積立|1）
// 特別費の月の表は「特別|月」（例：特別|7）
function リストの定義_(name) {
  const m = String(name).match(/^積立\|(.+)\|(\d+)$/);
  if (m) return { シート: m[1], 見出し: '日付', 何番目: Number(m[2]), 最大: 60, 積立: true };
  const t = String(name).match(/^特別\|(\d{1,2})$/);
  if (t) return { シート: '特別費', 見出し: '内容', 上: t[1] + '月', 何番目: 1, 最大: 30, 探す行: 80, 特別: true, 種類: { 予算: 'number', 実績: 'number' } };
  return リスト定義_[name];
}
function リストの表_(name) {
  const def = リストの定義_(name);
  if (!def) throw new Error('「' + name + '」のページはありません');
  const sheet = SpreadsheetApp.getActive().getSheetByName(def.シート);
  if (!sheet) throw new Error('「' + def.シート + '」シートがありません');
  const nr = Math.min(sheet.getLastRow(), def.探す行 || 30), nc = sheet.getLastColumn();
  const d = sheet.getRange(1, 1, nr, nc).getDisplayValues();
  let hit = 0;
  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      if (見出し名_(d[r][c]) !== def.見出し) continue;
      if (def.上 && (r === 0 || 見出し名_(d[r - 1][c]) !== def.上)) continue;   // 例：すぐ上が「1月」の表
      if (++hit < def.何番目) continue;
      const headers = [];
      for (let k = c; k < nc; k++) {
        const h = 見出し名_(d[r][k]);
        if (k > c && (h === '' || h === def.見出し)) break;
        headers.push(h);
      }
      const t = { sheet: sheet, headerRow: r + 1, firstRow: r + 2, firstCol: c + 1, width: headers.length, headers: headers };
      const max = Math.min(def.最大, sheet.getMaxRows() - t.headerRow);
      const rng = sheet.getRange(t.firstRow, t.firstCol, max, t.width);
      const f = rng.getFormulas(), rules = rng.getDataValidations(), v = rng.getValues();
      // 列の種類（1行目で判断）：check / list / date / formula / number / text
      t.kinds = headers.map((h, i) => {
        if (f[0][i]) return 'formula';
        const rule = rules[0][i];
        if (rule) {
          const type = rule.getCriteriaType();
          if (type === SpreadsheetApp.DataValidationCriteria.CHECKBOX) return 'check';
          if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST || type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) return 'list';
          if (type === SpreadsheetApp.DataValidationCriteria.DATE_IS_VALID_DATE || /日$/.test(h) || h === '日付') return 'date';
        }
        if (typeof v[0][i] === 'boolean') return 'check';
        if (h === '日付' || /日$/.test(h)) return 'date';
        if (/(額|値段|金額|店|最安値)$/.test(h)) return 'number';
        return 'text';
      });
      if (def.種類) headers.forEach((h, i) => { if (def.種類[h] && t.kinds[i] !== 'formula') t.kinds[i] = def.種類[h]; });
      // 表の行数：入力規則・式・チェックボックス・中身のどれかがある行が続くところまで
      let n = 0, gap = 0;
      for (let k = 0; k < max; k++) {
        const isRow = f[k].some(x => x) || rules[k].some(x => x !== null) || v[k].some(x => x !== '' && x !== false);
        const first = 見出し名_(v[k][0]);
        if (first === '合計' || /合計$/.test(first)) break;
        if (isRow) { n = k + 1; gap = 0; } else if (++gap >= 5) break;
      }
      t.numRows = n;
      return t;
    }
  }
  throw new Error(def.シート + 'シートに「' + def.見出し + '」の見出しが見つかりませんでした');
}

function 行に中身_(t, row) {
  return t.headers.some((h, i) => h && t.kinds[i] !== 'formula' && t.kinds[i] !== 'check' && row[i] !== '' && row[i] !== null);
}

function リストの行が同じ_(t, row, old) {
  if (row < t.firstRow || row >= t.firstRow + t.numRows) return false;
  const v = t.sheet.getRange(row, t.firstCol, 1, t.width).getValues()[0];
  const d = t.sheet.getRange(row, t.firstCol, 1, t.width).getDisplayValues()[0];
  return t.headers.every((h, i) => {
    if (!h || t.kinds[i] === 'formula' || t.kinds[i] === 'check' || !(h in old)) return true;
    const x = v[i];
    const now = x instanceof Date ? 日付文字_(x) : (typeof x === 'number' ? x : d[i]);
    return String(now) === String(old[h]);
  });
}

function リストに書く_(t, row, rec) {
  t.headers.forEach((h, i) => {
    if (!h || t.kinds[i] === 'formula' || !(h in rec)) return;
    let x = rec[h];
    const cell = t.sheet.getRange(row, t.firstCol + i);
    if (t.kinds[i] === 'check') x = x === true || x === 'true';
    else if (t.kinds[i] === 'date' && x) x = 日付_(x);
    else if (t.kinds[i] === 'month' && x) { const m = String(x).match(/^(\d{4})-(\d{1,2})/); x = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : x; }
    else if (t.kinds[i] === 'rate' && x !== '' && x !== null) { x = Number(String(x).replace(/[^0-9.]/g, '')); if (isNaN(x)) throw new Error('年利は数字で入れてください'); }
    else if (t.kinds[i] === 'number' && x !== '' && x !== null) x = Number(String(x).replace(/[^0-9.-]/g, ''));
    else if (x === null || x === undefined) x = '';
    cell.setValue(x);
  });
}


// ---------- 見るだけのページ ----------

function 表の値_(sheet) {
  const r = sheet.getDataRange();
  return { v: r.getValues(), d: r.getDisplayValues() };
}
function セルを探す_(d, text, from) {
  for (let r = (from || 0); r < d.length; r++)
    for (let c = 0; c < d[r].length; c++)
      if (String(d[r][c]).trim() === text) return { r: r, c: c };
  return null;
}
function 数_(v) { return typeof v === 'number' ? v : (v === '' || v === null ? null : (isNaN(Number(v)) ? null : Number(v))); }
function 右の数_(v, r, c) { for (let k = c + 1; k < v[r].length && k < c + 6; k++) if (typeof v[r][k] === 'number') return v[r][k]; return null; }

function 固定費を読む_(sheet) {
  if (!sheet) return null;
  const { v, d } = 表の値_(sheet);
  const h = セルを探す_(d, '固定費項目');
  if (!h) return null;
  const col = name => d[h.r].findIndex(x => String(x).trim() === name);
  const ci = { 項目: h.c, 内訳: col('内訳'), 契約先: col('契約先'), 月額: col('月額'), 支払い方法: col('支払い方法'), 状態: col('利用状態'), メモ: col('メモ') };
  const list = [];
  for (let r = h.r + 1; r < v.length; r++) {
    const name = String(d[r][ci.項目]).trim(), amt = ci.月額 === -1 ? null : 数_(v[r][ci.月額]);
    if (name === '' && amt === null) continue;
    const g = k => ci[k] === -1 ? '' : String(d[r][ci[k]]).trim();
    list.push({ 項目: name, 内訳: g('内訳'), 契約先: g('契約先'), 月額: amt, 支払い方法: g('支払い方法'), 状態: g('状態'), メモ: g('メモ') });
  }
  return list;
}

function 特別費を読む_(sheet) {
  if (!sheet) return null;
  const { v, d } = 表の値_(sheet);
  const months = {};
  for (let r = 0; r < d.length - 1; r++) {
    for (let c = 0; c < d[r].length; c++) {
      const m = String(d[r][c]).trim().match(/^(\d{1,2})月$/);
      if (!m || String(d[r + 1][c]).trim() !== '内容') continue;
      const hr = r + 1, col = name => { for (let k = c; k < c + 9 && k < d[hr].length; k++) if (String(d[hr][k]).trim() === name) return k; return -1; };
      const ci = { 項目: col('項目'), 予算: col('予算'), 実績: col('実績'), 残高: col('残高'), 支払い方法: col('支払い方法'), 済: col('済') };
      const rows = []; let total = null;
      for (let k = hr + 1; k < d.length; k++) {
        if (String(d[k][c]).trim() === '合計') { total = { 予算: 数_(v[k][ci.予算]) || 0, 実績: 数_(v[k][ci.実績]) || 0 }; break; }
        const 予算 = 数_(v[k][ci.予算]), 実績 = 数_(v[k][ci.実績]);
        const name = String(d[k][c]).trim(), item = ci.項目 === -1 ? '' : String(d[k][ci.項目]).trim();
        if (name === '' && item === '' && 予算 === null && 実績 === null) continue;
        rows.push({ 行: k + 1, 内容: name, 項目: item, 予算: 予算, 実績: 実績, 残高: (予算 || 0) - (実績 || 0),
          支払い方法: ci.支払い方法 === -1 ? '' : String(d[k][ci.支払い方法]).trim(), 済: ci.済 !== -1 && v[k][ci.済] === true });
      }
      if (!total) total = { 予算: rows.reduce((s, x) => s + (x.予算 || 0), 0), 実績: rows.reduce((s, x) => s + (x.実績 || 0), 0) };
      months[Number(m[1])] = { 明細: rows, 予算: total.予算, 実績: total.実績, 残高: total.予算 - total.実績 };
    }
  }
  let 年間 = null;
  for (let r = 0; r < d.length && !年間; r++) for (let c = 0; c < d[r].length; c++) {
    if (String(d[r][c]).trim().indexOf('年間') !== 0) continue;
    const pick = label => { for (let k = r + 1; k < r + 6 && k < d.length; k++) if (String(d[k][c]).trim() === label) return 右の数_(v, k, c); return null; };
    年間 = { 予算: pick('予算合計'), 実績: pick('実績合計'), 残高: pick('残高') }; break;
  }
  return { 月: months, 年間: 年間 };
}

function 年間収支を読む_(sheet) {
  if (!sheet) return null;
  const { v, d } = 表の値_(sheet);
  const h = セルを探す_(d, '1月');
  if (!h) return null;
  const cols = []; for (let k = 0; k < 12; k++) cols.push(h.c + k);
  const ave = d[h.r].findIndex(x => String(x).trim() === '平均'), sum = d[h.r].findIndex(x => String(x).trim() === '合計');
  const want = { 収入: '収入合計', 固定費: '固定費合計', 変動費: '変動費合計', 支出: '支出合計', 特別費: '特別費合計', 先取り: '先取り貯蓄・投資合計', 余り: '余り貯金', 貯蓄: '貯蓄合計', 貯蓄率: '貯蓄率', 支出率: '支出率' };
  const out = {};
  Object.keys(want).forEach(key => {
    for (let r = h.r + 1; r < d.length; r++) {
      const hit = d[r].slice(0, h.c).some(x => String(x).trim().replace(/\n/g, '').indexOf(want[key]) === 0);
      if (!hit) continue;
      out[key] = { 月: cols.map(c => 数_(v[r][c])), 平均: ave === -1 ? null : 数_(v[r][ave]), 合計: sum === -1 ? null : 数_(v[r][sum]) };
      break;
    }
  });
  return out;
}

function 積立を読む_(ss) {
  const out = { 計画: [], 管理: [] };
  const plan = ss.getSheetByName('積立計画表');
  if (plan) {
    const { v, d } = 表の値_(plan);
    const h = セルを探す_(d, '❶ 項目');
    if (h) {
      const col = re => d[h.r].findIndex(x => re.test(String(x)));
      const ci = { 目標額: col(/目標額/), 現在: col(/現在の積立額/), 目標日: col(/目標日/), あと月: col(/あと何ヶ月/), あと: col(/あといくら/), 毎月: col(/毎月の積立額/) };
      for (let r = h.r + 1; r < d.length; r++) {
        const name = String(d[r][h.c]).trim();
        if (name === '') continue;
        out.計画.push({ 項目: name, 目標額: 数_(v[r][ci.目標額]), 現在: 数_(v[r][ci.現在]), 目標日: ci.目標日 === -1 ? '' : d[r][ci.目標日],
          あと月: ci.あと月 === -1 ? '' : d[r][ci.あと月], あと: 数_(v[r][ci.あと]), 毎月: 数_(v[r][ci.毎月]) });
      }
    }
  }
  ['①積立', '②積立'].forEach(n => {
    const sh = ss.getSheetByName(n);
    if (!sh) return;
    const { v, d } = 表の値_(sh);
    let 番号 = 0;
    for (let r = 0; r < d.length; r++) for (let c = 0; c < d[r].length; c++) {
      if (String(d[r][c]).trim() !== '現在積立額') continue;
      番号++;
      const name = r >= 2 ? String(d[r - 2][c]).trim() || String(d[r - 2][c + 1] || '').trim() : '';
      if (name === '' || name === '項目名') continue;
      const 目標 = r >= 1 ? 右の数_(v, r - 1, c) : null, 現在 = 右の数_(v, r, c);
      out.管理.push({ シート: n, 番号: 番号, 項目: name, 目標額: 目標, 現在: 現在, あと: 目標 === null || 現在 === null ? null : Math.max(目標 - 現在, 0) });
    }
  });
  return out;
}

function 総資産を読む_(sheet) {
  if (!sheet) return null;
  const { v, d } = 表の値_(sheet);
  const h = セルを探す_(d, '項目');
  if (!h) return null;
  const m1 = d[h.r].findIndex(x => String(x).trim() === '1月');
  if (m1 === -1) return null;
  const cols = []; for (let k = 0; k < 12; k++) cols.push(m1 + k);
  const kc = m1 - 1 > h.c && /繰越/.test(見出し名_(d[h.r][m1 - 1])) ? m1 - 1 : -1; // 「前年繰越」の列
  const items = []; let total = null, 繰越 = null;
  for (let r = h.r + 1; r < d.length; r++) {
    const name = String(d[r][h.c]).trim();
    if (name === '総資産') { total = cols.map(c => 数_(v[r][c])); 繰越 = kc === -1 ? null : 数_(v[r][kc]); break; }
    const vals = cols.map(c => 数_(v[r][c]));
    if (name === '') continue;
    items.push({ 項目: name, 月: vals, 繰越: kc === -1 ? null : 数_(v[r][kc]) });
  }
  const top = label => { const p = セルを探す_(d, label); return p && p.r + 1 < v.length ? 数_(v[p.r + 1][p.c]) : null; };
  return { 項目: items, 総資産: total, 繰越: 繰越, 目標: top('今年の目標資産'), 現在: top('現在の総資産'), あと: top('目標まであと‥') };
}

// クレカ請求額：「月」の見出し行（右にカード名・月合計・前月比）× 1月〜12月、年間合計・月平均
function クレカを読む_(sheet) {
  if (!sheet) return null;
  const { v, d } = 表の値_(sheet);
  const h = セルを探す_(d, '月');
  if (!h) return null;
  const head = d[h.r];
  const iSum = head.findIndex(x => 見出し名_(x) === '月合計');
  const end = iSum === -1 ? Math.min(head.length, h.c + 7) : iSum;
  const cards = [];
  for (let c = h.c + 1; c < end; c++) cards.push({ 名前: String(head[c]).trim(), 列: c });
  const months = [];
  let 年間 = null, 平均 = null;
  for (let r = h.r + 1; r < d.length && r < h.r + 20; r++) {
    const lb = 見出し名_(d[r][h.c]);
    const row = { 月: lb, カード: cards.map(x => 数_(v[r][x.列])), 合計: iSum === -1 ? null : 数_(v[r][iSum]) };
    if (/^\d{1,2}月$/.test(lb)) months.push(row);
    else if (lb.indexOf('年間') === 0) 年間 = row;
    else if (lb.indexOf('平均') !== -1) 平均 = row;
  }
  return { カード: cards.map(x => x.名前), 月: months, 年間: 年間, 平均: 平均 };
}
