/* ARCTIC BUSBAR AI v2.5.0-prod: scripts/app/xlsx-lite.js  (ЭТАП 6: выгрузка таблиц в .xlsx без внешних библиотек)
   Зачем: .csv зависит от региональных настроек Excel (в русской версии разделитель «;», десятичная запятая, «1.5» превращается в дату), из-за чего архив
   NTEK-2021-2026 (43 824 строки + заголовок = 43 825) «склеивался» в один столбец или сдвигался. В .xlsx каждая ячейка типизирована (число / дата / текст),
   поэтому таблица одинаково раскладывается по столбцам A–G в Excel, LibreOffice, Google Таблицах и Numbers при любых настройках.
   Что внутри: ZIP-контейнер (метод deflate, если в браузере есть CompressionStream, иначе без сжатия) + минимальный набор частей OOXML:
   [Content_Types].xml, _rels/.rels, xl/workbook.xml, xl/_rels/workbook.xml.rels, xl/styles.xml, xl/worksheets/sheet1.xml.
   Первая строка закреплена и имеет автофильтр; даты хранятся как серийные числа Excel (UTC) с форматом «гггг-мм-дд чч:мм:сс».
   API: window.XlsxLite = { build({ sheet, cols, rows, n }) → Promise<Uint8Array>, zip(entries, {deflate}) → Promise<Uint8Array>, crc32(u8), colName(i), serial(ms) }.
     cols: [{ title, width, kind: 'text' | 'date' | 'int' | 'f1' | 'f2' }]; rows: функция (i) → массив значений по столбцам (число — число, для 'date' миллисекунды UTC) либо массив массивов; n — число строк.
   Зависимостей нет (только TextEncoder, а для сжатия — CompressionStream / Blob / Response). */
(function (g) {
'use strict';
const ENC = new TextEncoder();
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

/* буква столбца: 0 → A, 25 → Z, 26 → AA */
function colName(i) { let s = ''; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; }
/* миллисекунды UTC → серийная дата Excel (дни от 1899-12-30) */
const serial = ms => ms / 86400000 + 25569;
const xml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/* ---------- ZIP ---------- */
const canDeflate = () => typeof CompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function';
async function deflateRaw(u8) { const st = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw')); return new Uint8Array(await new Response(st).arrayBuffer()); }
function dosTime(d) { return { t: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), d: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; }
/* entries: [{ name, data: Uint8Array | string }]; deflate: true / false / undefined (авто) */
async function zip(entries, opt) {
  const useDef = opt && opt.deflate !== undefined ? !!opt.deflate && canDeflate() : canDeflate(), now = dosTime(new Date()), parts = [], cd = []; let off = 0;
  for (const e of entries) {
    const name = ENC.encode(e.name), raw = typeof e.data === 'string' ? ENC.encode(e.data) : e.data, crc = crc32(raw);
    let body = raw, method = 0; if (useDef && raw.length > 64) { const z = await deflateRaw(raw); if (z.length < raw.length) { body = z; method = 8; } }
    const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true); lh.setUint16(10, now.t, true); lh.setUint16(12, now.d, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, body.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, body);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true); ch.setUint16(12, now.t, true); ch.setUint16(14, now.d, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true); ch.setUint32(24, raw.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    cd.push(new Uint8Array(ch.buffer), name); off += 30 + name.length + body.length;
  }
  let cdSize = 0; cd.forEach(p => { cdSize += p.length; });
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  const all = parts.concat(cd, [new Uint8Array(end.buffer)]); let total = 0; all.forEach(p => { total += p.length; });
  const out = new Uint8Array(total); let p = 0; all.forEach(a => { out.set(a, p); p += a.length; }); return out;
}

/* ---------- части OOXML ---------- */
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', NSR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/* стили ячеек: 0 обычный · 1 заголовок · 2 дата-время · 3 «0,00» · 4 «0,0» · 5 целое · 6 текст */
const STYLE = { text: 6, date: 2, f2: 3, f1: 4, int: 5 };
const STYLES = HEAD + '<styleSheet xmlns="' + NS + '"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/><numFmt numFmtId="165" formatCode="0.0"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE9F7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function sheetName(s) { return String(s || 'Sheet1').replace(/[\[\]:*?\/\\]/g, '_').slice(0, 31) || 'Sheet1'; }

/* значение ячейки → XML; NaN / null / '' — пустая ячейка (в .csv она была бы пустой строкой) */
function cell(ref, v, kind) {
  if (v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v))) return '';
  if (kind === 'text') return '<c r="' + ref + '" s="6" t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
  const n = kind === 'date' ? serial(+v) : +v; if (!isFinite(n)) return '<c r="' + ref + '" s="6" t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
  return '<c r="' + ref + '" s="' + (STYLE[kind] || 0) + '"><v>' + (kind === 'date' ? n.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : String(n)) + '</v></c>';
}

/* build: собирает книгу из одного листа. rows — функция (i) → массив значений или готовый массив массивов; n — число строк данных */
async function build(o) {
  const cols = o.cols || [], nCols = cols.length, rowsF = typeof o.rows === 'function' ? o.rows : (i => o.rows[i]), n = o.n != null ? o.n : (o.rows ? o.rows.length : 0);
  if (!nCols) throw new Error('XLSX: no columns');
  const last = colName(nCols - 1) + (n + 1), chunks = [], buf = [];
  const flush = () => { if (buf.length) { chunks.push(buf.join('')); buf.length = 0; } };
  chunks.push(HEAD + '<worksheet xmlns="' + NS + '" xmlns:r="' + NSR + '"><dimension ref="A1:' + last + '"/><sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
    '<cols>' + cols.map((c, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (c.width || 14) + '" customWidth="1"/>').join('') + '</cols><sheetData>');
  buf.push('<row r="1" ht="20" customHeight="1">' + cols.map((c, i) => '<c r="' + colName(i) + '1" s="1" t="inlineStr"><is><t>' + xml(c.title) + '</t></is></c>').join('') + '</row>');
  for (let i = 0; i < n; i++) {
    const r = rowsF(i), rn = i + 2; let s = '<row r="' + rn + '">';
    for (let j = 0; j < nCols; j++) s += cell(colName(j) + rn, r[j], cols[j].kind || 'f2');
    buf.push(s + '</row>'); if (buf.length >= 2000) flush();
  }
  flush(); chunks.push('</sheetData><autoFilter ref="A1:' + last + '"/></worksheet>');
  const sheetXml = chunks.join('');
  const entries = [
    { name: '[Content_Types].xml', data: HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: HEAD + '<workbook xmlns="' + NS + '" xmlns:r="' + NSR + '"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="' + xml(sheetName(o.sheet)) + '" sheetId="1" r:id="rId1"/></sheets>' +
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">\'' + xml(sheetName(o.sheet)).replace(/'/g, "''") + '\'!$A$1:$' + colName(nCols - 1) + '$' + (n + 1) + '</definedName></definedNames></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: STYLES },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml }
  ];
  return zip(entries, { deflate: o.deflate });
}

g.XlsxLite = Object.freeze({ build, zip, crc32, colName, serial });
})(typeof window !== 'undefined' ? window : globalThis);
