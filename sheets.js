// ==========================================================
//  sheets.js
//  app.js（Apps Script 版と同じ中身）を、ブラウザから
//  Google Sheets API で動かすための土台。
//  ・SpreadsheetApp / Utilities / Session のうち、app.js が使う分だけを用意
//  ・読み込みはシート単位。足りないシートがあれば読み込んでやり直す
//  ・書き込みはためておいて、最後にまとめて送る
// ==========================================================
(function (global) {
  'use strict';

  // ---------- 合図（例外として投げて、外側で処理する） ----------
  class シートが要る { constructor(name) { this.name = name; } }
  class 書いたあと { constructor(fn) { this.fn = fn; } }
  class 行を挿入 { constructor(op) { this.op = op; } }

  // ---------- 文字・日付 ----------
  const 列記号 = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const 列番号 = s => s.toUpperCase().split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
  const 引用 = t => "'" + String(t).replace(/'/g, "''") + "'";
  const 二桁 = n => (n < 10 ? '0' : '') + n;
  const 連番から日付 = x => {
    const days = Math.floor(x), ms = Math.round((x - days) * 86400000);
    const d = new Date(1899, 11, 30 + days);
    if (ms) d.setTime(d.getTime() + ms);
    return d;
  };
  const 日付の表示 = d => d.getFullYear() + '/' + 二桁(d.getMonth() + 1) + '/' + 二桁(d.getDate());

  // ---------- 入力規則 ----------
  const 規則の種類 = { ONE_OF_LIST: 'VALUE_IN_LIST', ONE_OF_RANGE: 'VALUE_IN_RANGE', BOOLEAN: 'CHECKBOX', DATE_IS_VALID: 'DATE_IS_VALID_DATE' };
  class 入力規則 {
    constructor(ctx, raw) { this.ctx = ctx; this.raw = raw; }
    getCriteriaType() { const t = this.raw.condition && this.raw.condition.type; return 規則の種類[t] || t || null; }
    getCriteriaValues() {
      const c = this.raw.condition || {}, vals = (c.values || []).map(x => x.userEnteredValue);
      if (c.type === 'ONE_OF_LIST') return [vals];
      if (c.type === 'ONE_OF_RANGE') return [this.ctx.範囲を式から(vals[0])];
      return vals;
    }
  }

  // ---------- シート（読み込んだ1枚分） ----------
  // data: { id, title, rows, cols, V[][], D[][], F[][], R[][] }
  function シートを作る(json) {
    const p = json.properties, g = p.gridProperties || {};
    const rows = g.rowCount || 0, cols = g.columnCount || 0;
    const mk = x => Array.from({ length: rows }, () => new Array(cols).fill(x));
    const V = mk(''), D = mk(''), F = mk(''), R = mk(null);
    (json.data || []).forEach(block => {
      const r0 = block.startRow || 0, c0 = block.startColumn || 0;
      (block.rowData || []).forEach((rd, i) => {
        const r = r0 + i; if (r >= rows) return;
        (rd.values || []).forEach((cell, j) => {
          const c = c0 + j; if (c >= cols || !cell) return;
          const ev = cell.effectiveValue, nf = cell.effectiveFormat && cell.effectiveFormat.numberFormat;
          let v = '';
          if (ev) {
            if ('numberValue' in ev) v = nf && /DATE/.test(nf.type || '') ? 連番から日付(ev.numberValue) : ev.numberValue;
            else if ('stringValue' in ev) v = ev.stringValue;
            else if ('boolValue' in ev) v = ev.boolValue;
            else if ('errorValue' in ev) v = cell.formattedValue || '#ERROR!';
          }
          V[r][c] = v;
          D[r][c] = cell.formattedValue !== undefined ? cell.formattedValue : (v === '' ? '' : String(v));
          const uv = cell.userEnteredValue;
          F[r][c] = uv && uv.formulaValue ? uv.formulaValue : '';
          R[r][c] = cell.dataValidation || null;
        });
      });
    });
    return { id: p.sheetId, title: p.title, rows, cols, V, D, F, R };
  }
  const 写す = s => ({ id: s.id, title: s.title, rows: s.rows, cols: s.cols,
    V: s.V.map(r => r.slice()), D: s.D.map(r => r.slice()), F: s.F.map(r => r.slice()), R: s.R.map(r => r.slice()) });

  class Sheet {
    constructor(ctx, s) { this.ctx = ctx; this.s = s; }
    getName() { return this.s.title; }
    getSheetId() { return this.s.id; }
    getMaxRows() { return this.s.rows; }
    getMaxColumns() { return this.s.cols; }
    getLastRow() {
      const s = this.s;
      for (let r = s.rows - 1; r >= 0; r--) for (let c = 0; c < s.cols; c++) if (s.V[r][c] !== '' || s.F[r][c] !== '') return r + 1;
      return 0;
    }
    getLastColumn() {
      const s = this.s; let m = 0;
      for (let r = 0; r < s.rows; r++) for (let c = s.cols - 1; c >= m; c--) if (s.V[r][c] !== '' || s.F[r][c] !== '') { m = c + 1; break; }
      return m;
    }
    getRange(a, b, c, d) {
      if (typeof a === 'string') {
        const m = a.replace(/\$/g, '').match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
        if (!m) throw new Error('範囲が読めません: ' + a);
        const r1 = Number(m[2]), c1 = 列番号(m[1]);
        const r2 = m[4] ? Number(m[4]) : r1, c2 = m[3] ? 列番号(m[3]) : c1;
        return new Range(this, Math.min(r1, r2), Math.min(c1, c2), Math.abs(r2 - r1) + 1, Math.abs(c2 - c1) + 1);
      }
      return new Range(this, a, b, c === undefined ? 1 : c, d === undefined ? 1 : d);
    }
    getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  }

  class Range {
    constructor(sheet, row, col, nr, nc) {
      if (!(row >= 1) || !(col >= 1) || !(nr >= 1) || !(nc >= 1)) throw new Error('範囲が正しくありません (' + [row, col, nr, nc] + ')');
      this.sheet = sheet; this.row = row; this.col = col; this.nr = nr; this.nc = nc;
    }
    getRow() { return this.row; } getColumn() { return this.col; }
    getNumRows() { return this.nr; } getNumColumns() { return this.nc; }
    getSheet() { return this.sheet; }
    _grid(key, empty) {
      const s = this.sheet.s, out = [];
      for (let i = 0; i < this.nr; i++) {
        const r = this.row - 1 + i, line = [];
        for (let j = 0; j < this.nc; j++) {
          const c = this.col - 1 + j;
          line.push(r < s.rows && c < s.cols ? s[key][r][c] : empty);
        }
        out.push(line);
      }
      return out;
    }
    getValues() { return this._grid('V', '').map(r => r.map(v => v instanceof Date ? new Date(v.getTime()) : v)); }
    getValue() { return this.getValues()[0][0]; }
    getDisplayValues() { return this._grid('D', ''); }
    getDisplayValue() { return this.getDisplayValues()[0][0]; }
    getFormulas() { return this._grid('F', ''); }
    getFormula() { return this.getFormulas()[0][0]; }
    getDataValidations() { const ctx = this.sheet.ctx; return this._grid('R', null).map(r => r.map(x => x ? new 入力規則(ctx, x) : null)); }
    getDataValidation() { return this.getDataValidations()[0][0]; }
    setValue(v) {
      for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet.ctx.書く(this.sheet, this.row + i, this.col + j, v);
      return this;
    }
    // 式を入れる（送るときはスプシに式として入る）
    setFormula(f) { this.sheet.ctx.書く(this.sheet, this.row, this.col, { 式: String(f) }); return this; }
    setValues(vals) {
      if (vals.length !== this.nr || vals.some(r => r.length !== this.nc)) throw new Error('setValues の大きさが範囲と合いません');
      vals.forEach((r, i) => r.forEach((v, j) => this.sheet.ctx.書く(this.sheet, this.row + i, this.col + j, v)));
      return this;
    }
  }

  // ---------- 1回の呼び出しの作業場 ----------
  class 作業場 {
    constructor(book) { this.book = book; this.使う = new Map(); this.待ち = new Map(); }
    シート(title) {
      if (this.使う.has(title)) return this.使う.get(title);
      if (!this.book.名前.has(title)) return null;
      const raw = this.book.読んだ.get(title);
      if (!raw) throw new シートが要る(title);
      const sh = new Sheet(this, 写す(raw));
      this.使う.set(title, sh);
      return sh;
    }
    範囲を式から(f) {
      const m = String(f || '').replace(/^=/, '').match(/^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/);
      if (!m) throw new Error('入力規則の範囲が読めません: ' + f);
      const title = m[1] ? m[1].replace(/''/g, "'") : m[2];
      const sh = this.シート(title);
      if (!sh) throw new Error('「' + title + '」シートがありません');
      const a1 = m[3].replace(/\$/g, '');
      // 列だけ（F:F）・行の終わりなし（F8:F）にも対応
      const mm = a1.match(/^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i);
      if (!mm) throw new Error('入力規則の範囲が読めません: ' + f);
      const r1 = mm[2] ? Number(mm[2]) : 1, c1 = 列番号(mm[1]);
      const c2 = mm[3] ? 列番号(mm[3]) : c1, r2 = mm[4] ? Number(mm[4]) : (mm[3] ? sh.getMaxRows() : r1);
      return new Range(sh, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    書く(sheet, r, c, v) {
      const s = sheet.s;
      if (r > s.rows || c > s.cols) throw new Error(s.title + 'の表の外には書けません');
      if (v === null || v === undefined) v = '';
      if (v && typeof v === 'object' && v.式 !== undefined) {
        s.V[r - 1][c - 1] = ''; s.D[r - 1][c - 1] = ''; s.F[r - 1][c - 1] = v.式;
        if (!this.待ち.has(s.title)) this.待ち.set(s.title, new Map());
        this.待ち.get(s.title).set(r + ',' + c, v);
        return;
      }
      s.V[r - 1][c - 1] = v instanceof Date ? new Date(v.getTime()) : v;
      s.D[r - 1][c - 1] = v instanceof Date ? 日付の表示(v) : (typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
      s.F[r - 1][c - 1] = '';
      if (!this.待ち.has(s.title)) this.待ち.set(s.title, new Map());
      this.待ち.get(s.title).set(r + ',' + c, v);
    }
  }

  // ---------- 家計簿ファイル（API とのやりとり） ----------
  class 家計簿 {
    constructor(id, トークン) {
      this.id = id; this.トークン = トークン;
      this.名前 = new Map();   // title -> sheetId
      this.読んだ = new Map(); // title -> シートデータ
      this.tz = 'Asia/Tokyo';
    }
    async api(path, opt) {
      opt = opt || {};
      const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(this.id) + path;
      const res = await fetch(url, {
        method: opt.method || 'GET',
        headers: Object.assign({ Authorization: 'Bearer ' + this.トークン() }, opt.body ? { 'Content-Type': 'application/json' } : {}),
        body: opt.body ? JSON.stringify(opt.body) : undefined
      });
      if (!res.ok) {
        let m = ''; try { m = (await res.json()).error.message; } catch (e) {}
        const err = new Error(res.status === 401 ? 'Google のログインが切れました。もう一度つないでください' :
          res.status === 403 || res.status === 404 ? '家計簿を開けませんでした。設定から家計簿を選びなおしてください' :
          '家計簿との通信に失敗しました（' + res.status + (m ? '：' + m : '') + '）');
        err.status = res.status;
        throw err;
      }
      return res.json();
    }
    async 目次() {
      const j = await this.api('?fields=' + encodeURIComponent('properties(title,timeZone),sheets(properties(sheetId,title))'));
      this.名前 = new Map(j.sheets.map(s => [s.properties.title, s.properties.sheetId]));
      this.題名 = j.properties.title;
      this.tz = j.properties.timeZone || 'Asia/Tokyo';
      return j;
    }
    async 読む(titles) {
      titles = titles.filter(t => this.名前.has(t) && !this.読んだ.has(t));
      if (!titles.length) return;
      const fields = 'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),' +
        'data(startRow,startColumn,rowData(values(userEnteredValue/formulaValue,effectiveValue,formattedValue,dataValidation,effectiveFormat/numberFormat/type))))';
      const q = titles.map(t => 'ranges=' + encodeURIComponent(引用(t))).join('&');
      const j = await this.api('?includeGridData=true&' + q + '&fields=' + encodeURIComponent(fields));
      j.sheets.forEach(s => this.読んだ.set(s.properties.title, シートを作る(s)));
    }
    忘れる() { this.読んだ.clear(); }
    async 送る(待ち) {
      // 式がまざる書き込み（始まりの設定など）は、1回のまとめた更新で送る：どこかで失敗したら何も変わらない
      let 式あり = false;
      待ち.forEach(cells => cells.forEach(v => { if (v && typeof v === 'object' && v.式 !== undefined) 式あり = true; }));
      if (式あり) {
        const requests = [];
        待ち.forEach((cells, title) => cells.forEach((v, key) => {
          const [r, c] = key.split(',').map(Number);
          let uv;
          if (v && typeof v === 'object' && v.式 !== undefined) uv = { formulaValue: v.式 };
          else if (v instanceof Date) uv = { numberValue: (Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) - Date.UTC(1899, 11, 30)) / 86400000 };
          else if (typeof v === 'number') uv = { numberValue: v };
          else if (typeof v === 'boolean') uv = { boolValue: v };
          else uv = { stringValue: String(v) };
          requests.push({ updateCells: { range: { sheetId: this.名前.get(title), startRowIndex: r - 1, endRowIndex: r, startColumnIndex: c - 1, endColumnIndex: c },
            rows: [{ values: [{ userEnteredValue: uv }] }], fields: 'userEnteredValue' } });
        }));
        await this.api(':batchUpdate', { method: 'POST', body: { requests } });
        return;
      }
      const raw = [], user = [];
      待ち.forEach((cells, title) => cells.forEach((v, key) => {
        const [r, c] = key.split(',').map(Number);
        const range = 引用(title) + '!' + 列記号(c) + r;
        if (v instanceof Date) user.push({ range, values: [[日付の表示(v)]] });
        else raw.push({ range, values: [[v]] });
      }));
      const go = (data, opt) => data.length ? this.api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: opt, data } }) : null;
      await go(raw, 'RAW');
      await go(user, 'USER_ENTERED');
    }
    // 明細の列だけ、一番下の行の上に n 行挿入して、1つ上の行の書式・入力規則・式を写す
    async 行を挿入(op) {
      const sheetId = this.名前.get(op.title);
      const raw = this.読んだ.get(op.title);
      const r0 = op.last - 1;   // 0始まり：挿入する位置
      const reqs = [{ insertRange: { range: { sheetId, startRowIndex: r0, endRowIndex: r0 + op.n, startColumnIndex: op.c1 - 1, endColumnIndex: op.c2 }, shiftDimension: 'ROWS' } }];
      const src = { sheetId, startRowIndex: r0 - 1, endRowIndex: r0, startColumnIndex: op.c1 - 1, endColumnIndex: op.c2 };
      const dst = { sheetId, startRowIndex: r0, endRowIndex: r0 + op.n, startColumnIndex: op.c1 - 1, endColumnIndex: op.c2 };
      reqs.push({ copyPaste: { source: src, destination: dst, pasteType: 'PASTE_FORMAT' } });
      reqs.push({ copyPaste: { source: src, destination: dst, pasteType: 'PASTE_DATA_VALIDATION' } });
      for (let c = op.c1; c <= op.c2; c++) {
        if (!raw || !raw.F[r0 - 1] || !raw.F[r0 - 1][c - 1]) continue;
        reqs.push({ copyPaste: { source: Object.assign({}, src, { startColumnIndex: c - 1, endColumnIndex: c }),
          destination: Object.assign({}, dst, { startColumnIndex: c - 1, endColumnIndex: c }), pasteType: 'PASTE_FORMULA' } });
      }
      (op.checks || []).forEach(c => reqs.push({ repeatCell: { range: Object.assign({}, dst, { startColumnIndex: c - 1, endColumnIndex: c }),
        cell: { userEnteredValue: { boolValue: false } }, fields: 'userEnteredValue' } }));
      await this.api(':batchUpdate', { method: 'POST', body: { requests: reqs } });
    }
  }

  // ---------- app.js から見える Apps Script の代わり ----------
  let 今の作業場 = null;
  const 作業中 = () => { if (!今の作業場) throw new Error('家計簿につながっていません'); return 今の作業場; };

  global.SpreadsheetApp = {
    getActive() {
      const ctx = 作業中();
      return {
        getSheetByName: name => ctx.シート(name),
        getName: () => ctx.book.題名,
        getSpreadsheetTimeZone: () => ctx.book.tz
      };
    },
    flush() {},
    DataValidationCriteria: { VALUE_IN_LIST: 'VALUE_IN_LIST', VALUE_IN_RANGE: 'VALUE_IN_RANGE', CHECKBOX: 'CHECKBOX', DATE_IS_VALID_DATE: 'DATE_IS_VALID_DATE' }
  };
  global.SpreadsheetApp.getActiveSpreadsheet = global.SpreadsheetApp.getActive;
  global.Session = { getScriptTimeZone: () => (今の作業場 ? 今の作業場.book.tz : 'Asia/Tokyo') };
  global.Utilities = {
    formatDate(d, tz, fmt) {
      const map = { yyyy: d.getFullYear(), MM: 二桁(d.getMonth() + 1), dd: 二桁(d.getDate()), HH: 二桁(d.getHours()), mm: 二桁(d.getMinutes()), ss: 二桁(d.getSeconds()), M: d.getMonth() + 1, d: d.getDate() };
      return fmt.replace(/yyyy|MM|dd|HH|mm|ss|M|d/g, k => map[k]);
    }
  };
  // app.js の中から呼ぶ
  global.書いた後_ = fn => { throw new 書いたあと(fn); };
  global.行を挿入してやり直す_ = (sheet, last, c1, c2, n, checks) => { throw new 行を挿入({ title: sheet.getName(), last, c1, c2, n, checks }); };

  // ---------- 呼び出しの実行 ----------
  // 先に読んでおくと速いシート（なくても動く。足りなければ読み込んでやり直す）
  const 先読み = {
    アプリ_まとめ: ['固定費内訳表', '特別費', '年間収支', '積立計画表', '①積立', '②積立', '総資産', 'クレカ請求額', 'list'],
    アプリ_特別費: ['特別費'],
    アプリ_始まりの設定: Array.from({ length: 12 }, (_, i) => (i + 1) + '月'),
    アプリ_始まりを保存: Array.from({ length: 12 }, (_, i) => (i + 1) + '月')
  };
  const 月の名 = m => Number(m) + '月';
  function 先読みの名前(fn, args) {
    const out = (先読み[fn] || []).slice();
    if (/^アプリ_(月|週予算を保存|日付順)$/.test(fn)) out.push(月の名(args[0]), 'list');
    if (fn === 'アプリ_起動') out.push(月の名(new Date().getMonth() + 1), 'list');
    if (/^アプリ_支出を(記録|直す)$/.test(fn)) {
      const rec = fn === 'アプリ_支出を記録' ? args[0] : args[1];
      const m = String(rec && rec.日付 || '').split('-')[1]; if (m) out.push(月の名(m));
      if (fn === 'アプリ_支出を直す' && args[0]) out.push(月の名(args[0].月));
      out.push('list');
    }
    if (fn === 'アプリ_支出を消す' && args[0]) out.push(月の名(args[0].月), 'list');
    if (/^アプリ_収入を/.test(fn) && args[0]) out.push(月の名(args[0].月), 'list');
    if (/^アプリ_(リスト|リストに追加|リストを直す|チェック)$/.test(fn) && typeof global.リストの定義_ === 'function') {
      const def = global.リストの定義_(args[0]); if (def) out.push(def.シート, 'list');
    }
    return out;
  }

  async function 同期で動かす(book, f) {
    for (let i = 0; i < 40; i++) {
      const ctx = new 作業場(book);
      今の作業場 = ctx;
      try {
        const out = f();
        return { 値: out, 待ち: ctx.待ち };
      } catch (e) {
        if (e instanceof シートが要る) { await book.読む([e.name]); continue; }
        if (e instanceof 書いたあと) return { 続き: e.fn, 待ち: ctx.待ち };
        if (e instanceof 行を挿入) {
          if (ctx.待ち.size) throw new Error('行を増やす前に書きかけのものがあります');
          await book.行を挿入(e.op);
          book.忘れる();
          continue;
        }
        throw e;
      } finally { 今の作業場 = null; }
    }
    throw new Error('家計簿の読み込みがうまくいきませんでした');
  }

  let 順番 = Promise.resolve();
  async function 実行(book, fn, args) {
    const f = global[fn];
    if (typeof f !== 'function' || !/^アプリ_/.test(fn)) throw new Error(fn + ' はありません');
    // 書き込みがまざらないよう、1つずつ順番に
    const run = async () => {
      book.忘れる();
      if (!book.名前.size) await book.目次();
      await book.読む(先読みの名前(fn, args));
      let r = await 同期で動かす(book, () => f.apply(null, JSON.parse(JSON.stringify(args))));
      if (r.続き) {
        if (r.待ち.size) await book.送る(r.待ち);
        book.忘れる();
        await book.読む(先読みの名前(fn, args));
        r = await 同期で動かす(book, r.続き);
      }
      if (r.待ち.size) await book.送る(r.待ち);   // 念のため
      return r.値 === undefined ? null : JSON.parse(JSON.stringify(r.値));
    };
    const p = 順番.then(run, run);
    順番 = p.catch(() => {});
    return p;
  }

  global.家計簿API = { 家計簿, 実行, _内部: { シートを作る, 列記号, 列番号, 連番から日付, 作業場 } };
})(typeof window !== 'undefined' ? window : globalThis);
