/** Word のパッケージを端末内で読み、設定と独立した文書モデルを作ります。 */
(() => {
  "use strict";
  const ABSOLUTE_LIMIT = 64 * 1024 * 1024;
  const PART_LIMIT = 16 * 1024 * 1024;
  const enc = new TextDecoder("utf-8", { fatal: true });
  const children = (n) => Array.from(n?.children || []);
  const child = (n, name) => children(n).find((e) => e.localName === name);
  const all = (n, name) => Array.from(n?.getElementsByTagName("*") || []).filter((e) => e.localName === name);
  const attr = (n, name) => Array.from(n?.attributes || []).find((a) => a.localName === name)?.value;
  const truth = (v) => !["false", "0", "off", "no"].includes((v || "true").toLowerCase());
  const escape = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function xml(bytes) {
    const text = enc.decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("文書内の XML 宣言には対応していません。");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("文書の XML が壊れています。");
    return doc;
  }
  function resolvePart(base, target) {
    if (!target || /[\\?#]/.test(target) || /^[a-z]+:/i.test(target)) throw new Error("文書内の参照先が不正です。");
    const parts = target.startsWith("/") ? [] : base.split("/").slice(0, -1);
    for (const p of target.split("/")) {
      if (!p || p === ".") continue;
      if (p === "..") { if (!parts.length) throw new Error("文書内の参照先が範囲外です。"); parts.pop(); }
      else parts.push(p);
    }
    return parts.join("/");
  }
  // 中央ディレクトリのサイズを使うため、データ記述子付きの ZIP も読めます。
  function zipIndex(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length > ABSOLUTE_LIMIT) throw new Error("Word ファイルが絶対上限64MBを超えています。");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const range = (offset, length) => { if (offset < 0 || length < 0 || offset + length > bytes.length) throw new Error("Word ファイルの ZIP が壊れています。"); };
    const u16 = (p) => { range(p, 2); return view.getUint16(p, true); };
    const u32 = (p) => { range(p, 4); return view.getUint32(p, true); };
    if (bytes.length < 22 || u32(0) !== 0x04034b50) throw new Error("Word で .docx として保存し直してください（旧 .doc・パスワード付き文書は読めません）。");
    let end = -1;
    for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
      if (u32(p) === 0x06054b50 && p + 22 + u16(p + 20) === bytes.length) { end = p; break; }
    }
    if (end < 0) throw new Error("Word ファイルの ZIP 終端が見つかりません。");
    const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16);
    if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || (end >= 20 && u32(end - 20) === 0x07064b50)) throw new Error("ZIP64 の文書には対応していません。");
    if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count) throw new Error("複数ディスクの文書には対応していません。");
    range(start, size);
    if (start + size !== end) throw new Error("ZIP の中央ディレクトリが不正です。");
    const entries = new Map();
    let p = start;
    for (let i = 0; i < count; i++) {
      range(p, 46);
      if (u32(p) !== 0x02014b50) throw new Error("ZIP の中央ヘッダーが不正です。");
      const flags = u16(p + 8), method = u16(p + 10), packed = u32(p + 20), unpacked = u32(p + 24), offset = u32(p + 42);
      const n = u16(p + 28), extra = u16(p + 30), comment = u16(p + 32);
      if ([packed, unpacked, offset].includes(0xffffffff) || u16(p + 34) === 0xffff) throw new Error("ZIP64 の文書には対応していません。");
      if (flags & 0x41) throw new Error("暗号化された文書には対応していません。");
      if (u16(p + 34)) throw new Error("複数ディスクの文書には対応していません。");
      range(p + 46, n + extra + comment);
      const name = enc.decode(bytes.subarray(p + 46, p + 46 + n));
      if (entries.has(name)) throw new Error("ZIP 内に重複したパーツがあります。");
      range(offset, 30);
      if (u32(offset) !== 0x04034b50 || u16(offset + 6) !== flags || u16(offset + 8) !== method) throw new Error("ZIP のローカルヘッダーが不正です。");
      const localN = u16(offset + 26), localExtra = u16(offset + 28), data = offset + 30 + localN + localExtra;
      range(offset + 30, localN + localExtra);
      if (enc.decode(bytes.subarray(offset + 30, offset + 30 + localN)) !== name || data + packed > start) throw new Error("ZIP のパーツ範囲が不正です。");
      if (!(flags & 8) && (u32(offset + 18) !== packed || u32(offset + 22) !== unpacked)) throw new Error("ZIP のサイズが一致しません。");
      entries.set(name, { method, packed, unpacked, data, crc: u32(p + 16) });
      p += 46 + n + extra + comment;
    }
    if (p !== end) throw new Error("ZIP のパーツ数が一致しません。");
    return { bytes, entries };
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  async function extract(buffer, { sizeLimit = 10 * 1024 * 1024, override = false } = {}) {
    const { bytes, entries } = zipIndex(buffer);
    const cache = new Map();
    let total = 0;
    async function read(name, limit = PART_LIMIT) {
      if (cache.has(name)) return cache.get(name);
      const e = entries.get(name);
      if (!e) throw new Error(`Word 文書のパーツがありません：${name}`);
      if (e.unpacked > limit || total + e.unpacked > ABSOLUTE_LIMIT) throw new Error("文書の展開量が上限を超えています。本文は10MB、その他のパーツは16MB、合計は64MBまでです。");
      const packed = bytes.subarray(e.data, e.data + e.packed);
      let out;
      if (e.method === 0) out = packed;
      else if (e.method === 8) {
        const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        const chunks = []; let length = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > limit || total + length > ABSOLUTE_LIMIT || length > e.unpacked) { await reader.cancel(); throw new Error("文書の展開量が上限を超えています。"); }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
        out = new Uint8Array(length); let at = 0;
        for (const c of chunks) { out.set(c, at); at += c.length; }
      } else throw new Error("この ZIP の圧縮方式には対応していません。");
      if (out.length !== e.unpacked || crc32(out) !== e.crc) throw new Error("文書のパーツが壊れています（サイズまたは CRC が不一致）。");
      total += out.length;
      const parsed = xml(out); cache.set(name, parsed); return parsed;
    }
    async function relationships(base) {
      const path = base ? `${base.slice(0, base.lastIndexOf("/") + 1)}_rels/${base.slice(base.lastIndexOf("/") + 1)}.rels` : "_rels/.rels";
      if (!entries.has(path)) return [];
      return all(await read(path), "Relationship").map((r) => ({ id: attr(r, "Id"), type: attr(r, "Type")?.split("/").pop(), external: attr(r, "TargetMode") === "External", target: attr(r, "Target") }));
    }
    const mainRel = (await relationships("")).find((r) => r.type === "officeDocument" && !r.external);
    if (!mainRel) throw new Error("Word 文書の本文への参照がありません。");
    const main = resolvePart("", mainRel.target);
    const doc = await read(main, override ? ABSOLUTE_LIMIT : sizeLimit);
    const rels = await relationships(main);
    const parts = {};
    for (const type of ["styles", "numbering", "settings"]) {
      const r = rels.find((r) => r.type === type && !r.external);
      parts[type] = r ? await read(resolvePart(main, r.target)) : null;
    }
    const headers = new Map();
    const referenced = new Set([...all(doc, "headerReference"), ...all(doc, "footerReference")].map((r) => attr(r, "id")));
    for (const id of referenced) {
      const r = rels.find((r) => r.id === id && ["header", "footer"].includes(r.type) && !r.external);
      if (!r) throw new Error("ヘッダー・フッターへの参照が壊れています。");
      headers.set(r.id, await read(resolvePart(main, r.target)));
    }
    return { ...buildModel(doc, { ...parts, rels, headers }), expandedBytes: total };
  }
  function buildModel(doc, { styles, numbering, settings, rels, headers }) {
    const notes = new Map();
    const note = (key) => notes.set(key, (notes.get(key) || 0) + 1);
    const styleMap = new Map(all(styles, "style").map((s) => [attr(s, "styleId"), s]));
    function chain(id) {
      const result = [], seen = new Set();
      while (id && !seen.has(id)) { seen.add(id); const s = styleMap.get(id); if (!s) break; result.push(s); id = attr(child(s, "basedOn"), "val"); }
      return result;
    }
    const styleProperty = (list, name, group = "rPr") => list.map((s) => child(child(s, group), name)).find(Boolean);
    function kind(p) {
      const pp = child(p, "pPr"), list = chain(attr(child(pp, "pStyle"), "val"));
      const name = (attr(child(list[0], "name"), "val") || "").toLowerCase().replace(/\s/g, "");
      if (name === "title" || name === "subtitle") return name;
      const heading = name.match(/^heading([1-9])$/);
      if (heading) return `h${Math.min(6, Number(heading[1]))}`;
      const level = attr(child(pp, "outlineLvl") || styleProperty(list, "outlineLvl", "pPr"), "val");
      return level !== undefined && /^[0-2]$/.test(level) ? `h${Number(level) + 1}` : "p";
    }
    // 結果を通すのは、本文の作者が書いた内容を表示するフィールドだけ。作成者・ファイル名・日付などは除外して件数を知らせる。
    // ページ番号は原稿に不要なので件数に含めない。命令文の中に別のフィールドがある場合（QUOTE { AUTHOR } など）も除外する。
    const allowedField = /^(HYPERLINK|REF|NOTEREF|SEQ|TOC|STYLEREF|SYMBOL|EQ|QUOTE|FORMTEXT|FORMDROPDOWN|FORMCHECKBOX)\b/i;
    const pageField = /^(PAGE|NUMPAGES|SECTIONPAGES|PAGEREF)\b/i;
    const fieldAllowed = (f) => !f.nested && allowedField.test(f.code.trim());
    const noteField = (code) => { if (!pageField.test(code.trim())) note("field"); };
    function inline(root, paragraphStyles = [], heading = false, fields = []) {
      const suppressed = () => fields.some((f) => !f.result || !fieldAllowed(f));
      function walk(n) {
        const name = n.localName;
        if (["del", "moveFrom", "pPr", "rPr", "sectPr"].includes(name)) return "";
        if (name === "sdt" && child(child(n, "sdtPr"), "dataBinding")) { note("dataBinding"); return ""; }
        if (["commentReference", "footnoteReference", "endnoteReference", "txbxContent"].includes(name)) { note(name); return ""; }
        if (name === "fldChar") {
          const type = attr(n, "fldCharType");
          if (type === "begin") {
            const parent = fields[fields.length - 1];
            if (parent && !parent.result) parent.nested = true;
            fields.push({ code: "", result: false, nested: false });
          }
          if (type === "separate" && fields.length) fields[fields.length - 1].result = true;
          if (type === "end" && fields.length) { const f = fields.pop(); if (!fieldAllowed(f)) noteField(f.code); }
          return "";
        }
        if (name === "instrText") { if (fields.length) fields[fields.length - 1].code += n.textContent; return ""; }
        if (name === "fldSimple") {
          const code = attr(n, "instr") || "";
          if (allowedField.test(code.trim())) return children(n).map(walk).join("");
          noteField(code);
          return "";
        }
        if (name === "AlternateContent") return children(child(n, "Choice") || child(n, "Fallback")).map(walk).join("");
        if (name === "drawing" || name === "pict") {
          if (suppressed()) return "";
          for (const box of all(n, "txbxContent")) { void box; note("txbxContent"); }
          if (all(n, "txbxContent").length) return "";
          if (all(n, "rect").some((r) => ["t", "true", "1"].includes(attr(r, "hr")))) return "<hr>";
          const pr = all(n, "docPr")[0];
          return `<img alt="${escape(attr(pr, "descr") || attr(pr, "name") || "文書内の画像")}" src="文書内の画像">`;
        }
        if (name === "r") {
          const rp = child(n, "rPr"), rstyles = chain(attr(child(rp, "rStyle"), "val"));
          const property = (key) => child(rp, key) || styleProperty(rstyles, key) || (!heading && styleProperty(paragraphStyles, key));
          // 隠し文字は見出しでも段落スタイルの指定に従い、vanish と specVanish をそれぞれ判定する。
          const hiddenBy = (key) => { const n = child(rp, key) || styleProperty(rstyles, key) || styleProperty(paragraphStyles, key); return !!n && truth(attr(n, "val")); };
          if (["vanish", "specVanish"].some(hiddenBy)) {
            // 隠し文字の中のフィールド境界は追い続け、文字だけを捨てる。
            for (const c of children(n)) if (["fldChar", "instrText"].includes(c.localName)) walk(c);
            if (!suppressed() && children(n).some((c) => c.localName === "t" && c.textContent)) note("vanish");
            return "";
          }
          let value = children(n).map(walk).join("");
          const b = property("b"), u = property("u"), em = property("em"), i = property("i");
          const struck = ["strike", "dstrike"].some((key) => { const n = property(key); return !!n && truth(attr(n, "val")); });
          return value.split("\u0000").map((part) => {
            if (!part) return part;
            if (struck) part = `<s>${part}</s>`;
            if (i && truth(attr(i, "val"))) part = `<em>${part}</em>`;
            if (b && truth(attr(b, "val"))) part = `<strong>${part}</strong>`;
            if (u && attr(u, "val") !== "none" && truth(attr(u, "val"))) part = `<u>${part}</u>`;
            if (em && attr(em, "val") !== "none") part = `<u>${part}</u>（傍点：${({ comma: "、", circle: "○" })[attr(em, "val")] || "・"}）`;
            return part;
          }).join("\u0000");
        }
        if (name === "ruby") return suppressed() ? "" : `${children(child(n, "rubyBase")).map(walk).join("")}（${children(child(n, "rt")).map(walk).join("")}）`;
        if (name === "hyperlink") {
          const value = children(n).map(walk).join("");
          const r = rels.find((r) => r.id === attr(n, "id") && r.external && r.type === "hyperlink");
          return r && /^https?:\/\//i.test(r.target) ? value.split("\u0000").map((part) => part ? `<a href="${escape(r.target)}">${part}</a>` : "").join("\u0000") : value;
        }
        if (suppressed()) return children(n).map(walk).join("");
        if (name === "t") return escape(n.textContent);
        if (name === "tab") return "　";
        if (name === "br") return attr(n, "type") === "page" ? "\u0000" : "<br>";
        if (name === "cr") return "<br>";
        if (name === "noBreakHyphen") return "-";
        if (name === "softHyphen") return "";
        return children(n).map(walk).join("");
      }
      return children(root).map(walk).join("");
    }
    const listType = (p) => {
      const pr = child(child(p, "pPr"), "numPr");
      if (!pr) return null;
      const id = attr(child(pr, "numId"), "val"), level = attr(child(pr, "ilvl"), "val") || "0";
      if (id === "0") return null;
      const num = all(numbering, "num").find((n) => attr(n, "numId") === id);
      const abstractId = attr(child(num, "abstractNumId"), "val");
      const abstract = all(numbering, "abstractNum").find((n) => attr(n, "abstractNumId") === abstractId);
      const lvl = children(abstract).find((n) => n.localName === "lvl" && attr(n, "ilvl") === level);
      return attr(child(lvl, "numFmt"), "val") === "bullet" ? "ul" : "ol";
    };
    function blocks(root, fields = []) {
      const output = [];
      for (const n of children(root)) {
        if (n.localName === "p") {
          const type = kind(n), pp = child(n, "pPr"), list = chain(attr(child(pp, "pStyle"), "val"));
          const before = child(pp, "pageBreakBefore") || styleProperty(list, "pageBreakBefore", "pPr");
          if (before && truth(attr(before, "val"))) output.push({ break: true });
          const values = inline(n, list, /^h/.test(type), fields).split("\u0000");
          values.forEach((html, i) => { if (i) output.push({ break: true }); if (html.replace(/<[^>]*>/g, "").trim() || /<img|<hr/.test(html)) output.push({ type, html, list: listType(n) }); });
          const section = child(pp, "sectPr");
          if (section) output.push({ section });
        } else if (n.localName === "tbl") {
          // 横に結合したマス目は、いくつ分かを残す。縦の結合の続きは、空のマス目になる。
          const open = (c) => { const span = Number(attr(child(child(c, "tcPr"), "gridSpan"), "val")); return span > 1 ? `<td colspan="${span}">` : "<td>"; };
          const rows = children(n).filter((r) => r.localName === "tr").map((r) => `<tr>${children(r).filter((c) => c.localName === "tc").map((c) => `${open(c)}${blocks(c).filter((b) => b.html).map(renderBlock).join("")}</td>`).join("")}</tr>`).join("");
          output.push({ type: "table", html: rows });
        } else if (n.localName === "sdt") {
          if (child(child(n, "sdtPr"), "dataBinding")) note("dataBinding");
          else output.push(...blocks(child(n, "sdtContent"), fields));
        }
        else if (n.localName === "sectPr") output.push({ section: n, final: true });
        else if (n.localName === "AlternateContent") output.push(...blocks(child(n, "Choice") || child(n, "Fallback"), fields));
        else if (!["del", "moveFrom"].includes(n.localName)) output.push(...blocks(n, fields));
      }
      return output;
    }
    const body = all(doc, "body")[0];
    if (!body) throw new Error("Word 文書の本文がありません。");
    const raw = blocks(body);
    const sections = [], inherited = { header: {}, footer: {} };
    let pending = [];
    function section(properties, isFinal) {
      for (const type of ["header", "footer"]) for (const r of children(properties).filter((r) => r.localName === `${type}Reference`)) inherited[type][attr(r, "type") || "default"] = attr(r, "id");
      const decoration = {};
      for (const type of ["header", "footer"]) {
        decoration[type] = {};
        for (const [variant, id] of Object.entries(inherited[type])) decoration[type][variant] = headers.has(id) ? blocks(headers.get(id).documentElement).filter((b) => b.html).map((b) => ({ ...b, type: b.type === "table" ? "table" : "p", list: null })) : [];
      }
      sections.push({ blocks: pending, ...decoration, first: !!child(properties, "titlePg") && truth(attr(child(properties, "titlePg"), "val")), continuous: !isFinal && attr(child(properties, "type"), "val") === "continuous" });
      pending = [];
    }
    for (const b of raw) { if (b.section) section(b.section, b.final); else pending.push(b); }
    if (pending.length || !sections.length) section(null, true);
    return { sections, even: !!all(settings, "evenAndOddHeaders").find((n) => truth(attr(n, "val"))), warnings: Array.from(notes, ([key, count]) => `${({ commentReference: "コメント", footnoteReference: "脚注", endnoteReference: "文末脚注", txbxContent: "テキストボックス", dataBinding: "文書プロパティに連動した入力欄", field: "作成者・ファイル名・日付などの自動入力フィールド", vanish: "隠し文字" })[key]}${count}件は取り込んでいません。`) };
  }
  function renderBlock(b) {
    if (b.list) return `<${b.list}><li>${b.html}</li></${b.list}>`;
    const type = ["title", "subtitle"].includes(b.type) ? "p" : b.type;
    return `<${type}>${b.html}</${type}>`;
  }
  function toHtml(model, { includeTitle = false, includeSubtitle = false, titlePlacement = "start", includeHeader = false, includeFooter = false, standard = false } = {}) {
    const titles = { title: [], subtitle: [] }, warnings = [...model.warnings];
    let lastType = null, extraTitles = false;
    const closed = new Set();
    for (const s of model.sections) for (const b of s.blocks) {
      if (["title", "subtitle"].includes(b.type)) {
        if (!closed.has(b.type)) titles[b.type].push(b.html);
        else extraTitles = true;
      }
      if (lastType && lastType !== b.type && ["title", "subtitle"].includes(lastType)) closed.add(lastType);
      lastType = b.type || null;
    }
    if (extraTitles) warnings.push("表題・副題が複数あります。最初の1組だけを使います。");
    const pages = []; let current = null;
    model.sections.forEach((s, sectionIndex) => {
      let first = true;
      if (sectionIndex && !model.sections[sectionIndex - 1].continuous) current = null;
      for (const b of s.blocks) {
        if (b.break) { current = null; continue; }
        if (["title", "subtitle"].includes(b.type)) continue;
        if (!current) { current = { blocks: [], section: s, first }; pages.push(current); first = false; }
        current.blocks.push(b);
      }
    });
    if (!pages.length && (includeTitle || includeSubtitle)) pages.push({ blocks: [], section: model.sections[0], first: true });
    const html = pages.map((page, i) => {
      const parts = [];
      if (i === 0 || titlePlacement === "everyPage") {
        if (includeTitle && titles.title.length) parts.push(`<p>${titles.title.join("<br>")}</p>`);
        if (includeSubtitle && titles.subtitle.length) parts.push(`<p>${titles.subtitle.join("<br>")}</p>`);
      }
      const variant = page.first && page.section.first ? "first" : model.even && (i + 1) % 2 === 0 ? "even" : "default";
      if (includeHeader) parts.push(...(page.section.header[variant] || []).map(renderBlock));
      parts.push(renderBlocks(page.blocks));
      if (includeFooter) parts.push(...(page.section.footer[variant] || []).map(renderBlock));
      return parts.join("\n");
    }).join("\n");
    // 斜体・打消し線・見出し5〜6は「ほかのエディタ」だけで使う。TALTO用は、これまでどおり通常の文字と見出し4として渡す。
    // 本文の文字は escape 済みなので、ここで一致するのは上で付けたタグだけ。
    return { html: standard ? html : html.replace(/<\/?(?:em|s)>/g, "").replace(/(<\/?)h[56]>/g, "$1h4>"), warnings };
  }
  function renderBlocks(blocks) {
    let html = "", list = null;
    for (const b of blocks) {
      if (list !== b.list) { if (list) html += `</${list}>`; list = b.list || null; if (list) html += `<${list}>`; }
      html += list ? `<li>${b.html}</li>` : renderBlock(b);
    }
    if (list) html += `</${list}>`;
    return html;
  }
  window.TaltoDocx = Object.freeze({ extract, toHtml });
})();
