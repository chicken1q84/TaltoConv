/**
 * ブラウザとNode.jsテストの両方で同じ変換処理を使うための外枠です。
 * ブラウザでは window.TaltoMarkdown、テストでは module.exports として公開します。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.TaltoMarkdown = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  // ===== 1. 安全な文字列処理と容量制限 =====
  /**
   * 原稿中の記号をHTMLとして実行させず、文字として安全に表示するために変換します。
   */
  const escapeHtml = (value) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  /**
   * 安全化された基本的なHTML文字参照を、書式なしテキストへ戻します。
   */
  const decodeBasicEntities = (value) =>
    value
      .replaceAll("&nbsp;", " ")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&amp;", "&");

  /**
   * 汎用モードだけが出力するリスト・表・コード・区切り線・リンクを、段落とその中の文字へ置き換えます。
   * 対象はこのファイル自身が作るHTMLだけです（タグの形が決まっているため、正規表現で順に読めます）。
   * TALTO用モードの出力にはこれらのタグが無いため、そちらの書式なしテキストは変わりません。
   * 例: <ol start="3"><li>A</li></ol> → <p>3. A</p>、<tr><td>A</td><td>B</td></tr> → <p>A ｜ B</p>
   */
  function structuredBlocksToParagraphs(html) {
    const lists = [];
    let itemOpen = false;
    let cellIndex = 0;
    return String(html)
      .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, "$2（$1）")
      .replace(/<(\/?)(ul|ol|li|table|thead|tbody|tr|th|td|pre|hr|code)\b([^>]*)>/g, (_match, close, tag, attributes) => {
        if (tag === "ul" || tag === "ol") {
          if (close) { lists.pop(); return ""; }
          // 項目の途中で入れ子のリストが始まるときは、親の項目の段落をここで閉じます。
          const prefix = itemOpen ? "</p>" : "";
          itemOpen = false;
          lists.push({ tag, next: Number(/\bstart="(\d+)"/.exec(attributes)?.[1] || 1) });
          return prefix;
        }
        if (tag === "li") {
          if (close) { const suffix = itemOpen ? "</p>" : ""; itemOpen = false; return suffix; }
          const list = lists[lists.length - 1] || { tag: "ul", next: 1 };
          const indent = "　".repeat(Math.max(0, lists.length - 1));
          const marker = list.tag === "ol" ? `${list.next++}. ` : "・ ";
          itemOpen = true;
          return `<p>${indent}${marker}`;
        }
        if (tag === "tr") { cellIndex = 0; return close ? "</p>" : "<p>"; }
        if (tag === "th" || tag === "td") return close ? "" : cellIndex++ ? " ｜ " : "";
        if (tag === "pre") return close ? "</p>" : "<p>";
        if (tag === "hr") return "<p>──────────</p>";
        return "";
      });
  }

  /**
   * 変換済みHTMLからコピー用の書式なしテキストを作ります。空行保持の有無も選べます。
   */
  function htmlToPlainText(html, preserveBlankLines = false) {
    html = structuredBlocksToParagraphs(html);
    if (preserveBlankLines) {
      return decodeBasicEntities(String(html)
        .replace(/<\/(p|h[1-6]|blockquote)>\s*(?=<)/gi, "</$1>")
        .replace(/<p>\s*<br\s*\/?\s*>\s*<\/p>/gi, "<p></p>")
        .replace(/<br\s*\/?\s*>/gi, "\n")
        .replace(/<\/(p|h[1-6]|blockquote)>/gi, "\n")
        .replace(/<[^>]+>/g, ""))
        .replace(/\n$/, "");
    }
    return decodeBasicEntities(
      String(html)
        .replace(/<br\s*\/?\s*>/gi, "\n")
        .replace(/<\/(p|h[1-6]|blockquote)>/gi, "\n\n")
        .replace(/<[^>]+>/g, "")
    )
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /**
   * 空行設定を必ず0〜10の整数にします。画面外から不正値が来ても増えすぎません。
   */
  const blankLineCount = (value) => Math.max(0, Math.min(10, Number.parseInt(value, 10) || 0));
  const FILE_SIZE_LIMIT = 10 * 1024 * 1024;
  const FOLDER_SIZE_LIMIT = 100 * 1024 * 1024;
  /**
   * 単体ファイル10MB、フォルダ合計100MBの既定上限を検査します。
   * 解除設定が明示された場合だけ上限判定を飛ばします。
   */
  function checkImportSize(files, mode, override = false) {
    const items = Array.from(files || []);
    if (mode === "folder") {
      const actual = items.reduce((total, file) => total + Math.max(0, Number(file.size) || 0), 0);
      return { allowed: override || actual <= FOLDER_SIZE_LIMIT, exceeded: actual > FOLDER_SIZE_LIMIT, kind: "folder", actual, limit: FOLDER_SIZE_LIMIT };
    }
    const oversized = items.find((file) => (Number(file.size) || 0) > FILE_SIZE_LIMIT);
    const actual = oversized ? Number(oversized.size) || 0 : 0;
    return { allowed: override || !oversized, exceeded: Boolean(oversized), kind: "file", actual, limit: FILE_SIZE_LIMIT, fileName: oversized?.name || "" };
  }

  /**
   * 読み込んだファイルのバイト列を文字列に直します。
   * Word の「書式なし」「Webページ」保存は既定で Shift_JIS なので、UTF-8 として読めないときは Shift_JIS とみなします。
   * BOM と HTML の meta charset があればそれを優先します。どの文字コードで読んだかも返します。
   */
  function decodeTextBytes(input, { html = false } = {}) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const decode = (label, fatal = false) => new TextDecoder(label, { fatal }).decode(bytes);
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: decode("utf-8"), encoding: "utf-8" };
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: decode("utf-16le"), encoding: "utf-16le" };
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: decode("utf-16be"), encoding: "utf-16be" };
    if (html) {
      // meta は先頭付近にあり、文字コード名は ASCII なので、先頭だけを latin1 で読んで探します。
      const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
      const label = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1];
      if (label && !/^utf-?8$/i.test(label)) {
        try { return { text: decode(label), encoding: new TextDecoder(label).encoding }; }
        catch { /* ブラウザが知らない名前は無視し、下の判定に任せます。 */ }
      }
    }
    try { return { text: decode("utf-8", true), encoding: "utf-8" }; }
    catch { return { text: decode("shift_jis"), encoding: "shift_jis" }; }
  }
  // ===== 2. TALTO向けの書式と空行 =====
  // TALTO用モードでは空の段落1つが空行1行になります。ここに <br> を入れると、
  // 貼り付け先で段落の中にもう1行できて、空行が2倍になります。
  /**
   * TALTOで空行になる空の段落を、指定個数だけ作ります。
   */
  const emptyParagraphs = (count) => Array.from({ length: blankLineCount(count) }, () => "<p></p>");
  /**
   * 本文へ太字と下線を重ねます。両方のときもタグの対応が崩れない順序にします。
   */
  const styledContent = (content, bold, underline) => {
    let result = content;
    if (bold) result = `<strong>${result}</strong>`;
    if (underline) result = `<u>${result}</u>`;
    return result;
  };
  /**
   * 見出しレベル別の太字・下線設定を適用します。
   */
  const headingContent = (content, tag, options) => styledContent(
    content,
    options.boldHeadings?.[tag],
    options.underlineBlocks?.[tag]
  );
  const noteContent = (content, options) => styledContent(content, false, options.underlineBlocks?.note);
  const bodyContent = (content, options) => styledContent(content, false, options.underlineBlocks?.body);
  const listPrefixHtml = (value) => escapeHtml(value).replaceAll(" ", "&nbsp;").replaceAll("\t", "&nbsp;&nbsp;&nbsp;&nbsp;");
  /**
   * 疑似箇条書きの先頭記号と本文へ、それぞれ独立した書式を適用します。
   */
  const listItemContent = (prefix, content, options) => {
    const prefixMarkup = styledContent(listPrefixHtml(prefix), options.listPrefixBold, options.listPrefixUnderline);
    const contentMarkup = styledContent(content, options.listContentBold, options.listContentUnderline);
    return `${prefixMarkup}${contentMarkup}`;
  };
  /**
   * 見出し記法をTALTO対応のh1〜h3へ制限し、h4以降は太字本文へ簡略化します。
   */
  const headingBlocks = (markup, options) => [
    ...emptyParagraphs(options.spacingMode ? 0 : options.headingBlankLinesBefore),
    markup,
    ...emptyParagraphs(options.spacingMode ? 0 : options.headingBlankLinesAfter),
  ];

  // ===== 2a. 貼り付け先（変換モード） =====
  // options.target が "standard" のときは汎用モード、それ以外（未指定を含む）はTALTO用モードです。
  // 汎用モードは HTML・CommonMark・GFM・Obsidian・pixiv の公開された書き方の意味だけで変換し、
  // 見出し4〜6・斜体・打消し・リスト・表・コード・リンク・区切り線を標準のHTML要素のまま残します。
  const isStandard = (options) => options?.target === "standard";

  /**
   * 汎用モードでリンク先として残してよいURLかを調べます。http・https・mailto だけを許します。
   * javascript: などはリンクにせず、TALTO用モードと同じ「名前（URL）」の文字にします。
   * 引数はHTMLとして安全化済みの文字列でも、そのままの文字列でも構いません。
   */
  const isSafeHref = (href) => /^(?:https?:|mailto:)/i.test(String(href || "").trim());

  /**
   * リンクを貼り付け先に合わせて書きます。labelHtml・hrefHtml は安全化済みのHTMLです。
   */
  const linkMarkup = (labelHtml, hrefHtml, options) => isStandard(options) && isSafeHref(hrefHtml)
    ? `<a href="${hrefHtml.trim()}">${labelHtml}</a>`
    : `${labelHtml}（${hrefHtml}）`;

  /** 複数原稿では結合前に先頭・末尾の空行を確定せず、変換済みの段落を保持する。 */
  function finishBlocks(blocks, options, metadata) {
    if (options.deferSpacing) return { ...metadata, blocks };
    const html = applyBlockSpacing(blocks, options);
    return { ...metadata, html, plainText: htmlToPlainText(html, true) };
  }

  function combineBlocks(parts, options) {
    return finishBlocks(parts.flatMap(part => part.blocks), options, {
      title: parts[0]?.title || "",
      warnings: parts.flatMap(part => part.warnings),
      images: parts.flatMap(part => part.images)
    });
  }

  // Adjacent blocks share a gap: the larger request wins, not their sum.
  // Existing empty HTML paragraphs count toward that gap and are kept.
  /**
   * すべての段落間隔を最後に一度だけ決定します。
   * 隣接設定は加算せず大きい方、連続見出しは専用値を最優先します。
   */
  function applyBlockSpacing(blocks, options) {
    if (!options.spacingMode || !blocks.length) return blocks.join("\n");
    const output = [];
    let previousAfter = 0;
    let previousWasHeading = false;
    let existingBlankLines = 0;
    for (const markup of blocks) {
      if (/^<p>\s*(?:<br\s*\/?\s*>\s*)?<\/p>$/.test(markup)) {
        existingBlankLines += 1;
        continue;
      }
      const tag = /^<(h[123]|blockquote)\b/.exec(markup)?.[1];
      const type = tag === "blockquote" ? "note" : tag || "body";
      const isHeading = /^h[123]$/.test(type);
      const spacing = options.spacing?.[options.spacingMode === "custom" ? type : "all"] || {};
      const before = blankLineCount(spacing.before);
      const isFirstBlock = output.length === 0;
      // A dedicated consecutive-heading value is exact and takes precedence
      // over both headings' ordinary before/after requests and source blanks.
      const gap = previousWasHeading && isHeading && options.consecutiveHeadingSpacing !== undefined
        ? blankLineCount(options.consecutiveHeadingSpacing)
        : isFirstBlock && options.includeLeadingSpacing !== true
          ? 0
          : Math.max(previousAfter, before, existingBlankLines);
      // Existing HTML may contain more than the selectable ten blank lines.
      output.push(...emptyParagraphs(gap), markup);
      previousAfter = blankLineCount(spacing.after);
      previousWasHeading = isHeading;
      existingBlankLines = 0;
    }
    if (options.includeTrailingSpacing === true) {
      output.push(...emptyParagraphs(Math.max(previousAfter, existingBlankLines)));
    }
    return output.join("\n");
  }

  /**
   * 行全体が斜体記法かを判定します。文中斜体と注釈変換を取り違えないための処理です。
   * 認識する例: 「*注意事項*」「_補足_」
   * 認識しない例: 「* 箇条書き *」（記号の内側が空白）「**太字**」
   */
  // ===== 3. Markdownの行内識別子 =====
  const matchItalicOnlyLine = (line) => {
    const match = /^(?:\*(?!\s)([^*\n]+?)(?<!\s)\*|_(?!\s)([^_\n]+?)(?<!\s)_)$/.exec(String(line).trim());
    return match ? match[1] || match[2] : null;
  };

  const markdownEscapablePunctuation = new Set(Array.from("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"));

  /**
   * 先に確定した安全なHTMLを一時記号へ退避し、後続の文字置換から守ります。
   */
  const tokenized = (tokens, html) => {
    const token = `\u0000TOKEN${tokens.length}\u0000`;
    tokens.push(html);
    return token;
  };

  /**
   * Obsidian内部リンクから、画面に表示される名前を取り出します。
   */
  const wikiLinkLabel = (contents) => {
    const separator = /\\?\|/.exec(contents);
    if (separator) return contents.slice(separator.index + separator[0].length).trim();
    const target = contents.split("#")[0].trim().replace(/\\/g, "/");
    return target.split("/").pop().replace(/\.md$/i, "") || contents.trim();
  };

  /**
   * Obsidian埋め込みからファイル名と任意の表示サイズを分離します。
   */
  const wikiEmbedParts = (contents) => {
    const parts = String(contents).split(/\\?\|/);
    const target = parts[0].trim();
    const customLabel = parts.slice(1).join("|").trim();
    const targetName = target.split("#")[0].replace(/\\/g, "/").split("/").pop() || "名称なし";
    return {
      source: target,
      label: customLabel && !/^\d+(?:x\d+)?$/i.test(customLabel) ? customLabel : targetName
    };
  };

  /**
   * 利用者が指定した識別子を、正規表現の命令ではなく文字として扱えるようにします。
   */
  const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const defaultInlineMarkers = {
    bold: { marker: "**", mode: "wrap" },
    italic: { marker: "*", mode: "wrap" },
    strike: { marker: "~~", mode: "wrap" },
    underline: { marker: "==", mode: "wrap" },
  };

  /**
   * 「識別子で挟む」方式の正規表現を作ります。
   * CommonMarkと同じく、開始識別子の直後と終了識別子の直前が空白の場合は書式と見なしません。
   * これがないと「1d6*3 + 1d6*2」の乗算記号が斜体として消えてしまいます。
   * 識別子自体に空白を含む場合は、利用者の意図を優先して空白の検査を行いません。
   * 認識する例: 「**太字**」「==下線==」
   * 認識しない例: 「** 太字 **」「2 * 3 * 4」
   */
  const wrappedMarkerPattern = (encodedStart, encodedEnd, startRaw, endRaw) => {
    const start = escapeRegExp(encodedStart);
    const end = escapeRegExp(encodedEnd);
    // 1文字の識別子（* や _）は「**」のような連続の一部を拾わないよう、隣に同じ記号がないことも確認します。
    const startChar = startRaw.length === 1 ? start : "";
    const endChar = endRaw.length === 1 ? end : "";
    const beforeStart = startChar ? `(?<!${startChar})` : "";
    const afterStart = (/\s/.test(startRaw) ? "" : "(?!\\s)") + (startChar ? `(?!${startChar})` : "");
    const beforeEnd = (/\s/.test(endRaw) ? "" : "(?<!\\s)") + (endChar ? `(?<!${endChar})` : "");
    const afterEnd = endChar ? `(?!${endChar})` : "";
    return new RegExp(`${beforeStart}${start}${afterStart}([^\\n]+?)${beforeEnd}${end}${afterEnd}`, "g");
  };

  /**
   * カスタム識別子の4方式を読み、囲まれた文字へ太字または下線タグを適用します。
   */
  function applyInlineMarker(value, config, fallback, tag) {
    const marker = config?.marker !== undefined ? String(config.marker) : fallback.marker;
    const mode = ["start", "end", "pair"].includes(config?.mode) ? config.mode : "wrap";
    if (mode === "pair") {
      const startMarker = config?.startMarker !== undefined ? String(config.startMarker) : marker;
      const endMarker = config?.endMarker !== undefined ? String(config.endMarker) : marker;
      if (!startMarker || !endMarker) return value;
      return value.replace(wrappedMarkerPattern(escapeHtml(startMarker), escapeHtml(endMarker), startMarker, endMarker), `<${tag}>$1</${tag}>`);
    }
    if (!marker) return value;
    const encodedMarker = escapeHtml(marker);
    if (mode === "start") {
      return value.startsWith(encodedMarker) && value.length > encodedMarker.length
        ? `<${tag}>${value.slice(encodedMarker.length)}</${tag}>`
        : value;
    }
    if (mode === "end") {
      return value.endsWith(encodedMarker) && value.length > encodedMarker.length
        ? `<${tag}>${value.slice(0, -encodedMarker.length)}</${tag}>`
        : value;
    }
    return value.replace(wrappedMarkerPattern(encodedMarker, encodedMarker, marker, marker), `<${tag}>$1</${tag}>`);
  }

  /**
   * 1行内のリンク・画像・太字・下線などを安全なHTMLへ変換します。
   * 先に退避し、最後に戻す順序が誤変換とHTML注入を防ぎます。
   */
  function inlineMarkdown(input, options = {}) {
    const tokens = [];
    let value = String(input);

    // 「\`」で打ち消したバッククォートはコードの始まりにしません（CommonMark と同じ）。
    // これがないと「\`a\`」が「\」と「a\」のコードに化けます。
    value = value.replace(/(?<!\\)`([^`\n]+)`/g, (_match, code) => {
      return tokenized(tokens, isStandard(options) ? `<code>${escapeHtml(code)}</code>` : escapeHtml(code));
    });

    if (!options.markdownFlavor || options.markdownFlavor === "obsidian") {
      value = value.replace(/(!)?\[\[([^\]\n]+)\]\]/g, (_match, embedded, contents) => {
        const label = wikiLinkLabel(contents);
        const embed = wikiEmbedParts(contents);
        return tokenized(tokens, embedded
          ? `【画像：${escapeHtml(embed.label)}｜${escapeHtml(embed.source)}】`
          : escapeHtml(label));
      });
    }

    // Backslash-escaped punctuation is literal Markdown text. Shield it from
    // later emphasis/link parsing so \_ stays an underscore rather than <em>.
    value = value.replace(/\\([^\r\n])/g, (match, character) =>
      markdownEscapablePunctuation.has(character)
        ? tokenized(tokens, escapeHtml(character))
        : match
    );

    value = escapeHtml(value);
    value = value.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, source) => {
      return tokenized(tokens, `【画像：${alt || "名称なし"}｜${source}】`);
    });
    value = value.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => {
      return tokenized(tokens, linkMarkup(label, href, options));
    });
    const markers = options.inlineMarkers || {};
    value = applyInlineMarker(value, markers.bold, defaultInlineMarkers.bold, "strong");
    value = applyInlineMarker(value, markers.underline, defaultInlineMarkers.underline, "u");
    value = applyInlineMarker(value, markers.strike, defaultInlineMarkers.strike, "s");
    value = applyInlineMarker(value, markers.italic, defaultInlineMarkers.italic, "em");
    // Keep the alternate CommonMark emphasis markers when the standard
    // defaults are active. Custom identifiers intentionally take precedence.
    // CommonMarkでは「_」は単語の内側では書式にならないため、前後が文字・数字なら無視します。
    // これがないと「player_hp_max」のような識別子の下線が消えてしまいます。
    // 認識する例: 「これは __太字__ です」「これは _斜体_ です」
    // 認識しない例: 「snake_case_name」「__init__メソッド」
    if (!markers.bold || markers.bold.marker === "**") value = value.replace(/(^|[^\p{L}\p{N}_])__(?!\s)([^_\n]+?)(?<!\s)__(?![\p{L}\p{N}_])/gu, "$1<strong>$2</strong>");
    if (!markers.italic || markers.italic.marker === "*") value = value.replace(/(^|[^\p{L}\p{N}_])_(?!\s)([^_\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu, "$1<em>$2</em>");

    // Obsidian officially supports sanitized HTML in Markdown notes. Keep only
    // the attribute-free inline tags that map safely to TALTO's limited output.
    value = value
      .replaceAll("&lt;u&gt;", "<u>").replaceAll("&lt;/u&gt;", "</u>")
      .replace(/&lt;(\/?)s&gt;/gi, isStandard(options) ? "<$1s>" : "")
      .replace(/&lt;br\s*\/?&gt;/gi, "<br>");

    value = value.replace(/\u0000TOKEN(\d+)\u0000/g, (_match, index) => tokens[Number(index)]);
    // TALTO用モードには斜体・打消しが無いため、ここで記号だけを外して文字を残します。
    return isStandard(options) ? value : value.replace(/<\/?(?:em|s)>/g, "");
  }

  /**
   * ファイル先頭のYAMLプロパティだけを除外します。単なる区切り線は残します。
   * Obsidianはプロパティをファイルの1行目からしか認識しません。複数ファイルを結合した原稿では、
   * 各ファイルの先頭行番号を documentStarts で受け取り、その位置だけを調べます。
   * 途中の「---」で挟まれた「HP: 10」のようなステータス表を誤って削除しないための制限です。
   */
  // ===== 4. Markdown文書全体の補助処理 =====
  function removeMarkdownFrontmatter(source, documentStarts = [0]) {
    const lines = String(source).split("\n");
    const output = [];
    const starts = new Set((Array.isArray(documentStarts) ? documentStarts : [0]).map((value) => Number(value) || 0));
    let removed = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const canStart = starts.has(index) && lines[index].trim() === "---";
      if (canStart) {
        let closing = index + 1;
        while (closing < lines.length && lines[closing].trim() !== "---") closing += 1;
        const bodyLines = lines.slice(index + 1, closing);
        const hasYamlKey = bodyLines.some((line) => /^[A-Za-z0-9_-]+\s*:/.test(line));
        const onlyYamlLines = bodyLines.length <= 200 && bodyLines.every((line) =>
          !line.trim() || /^[A-Za-z0-9_-]+\s*:/.test(line) || /^\s+\S/.test(line) || /^\s*-\s+/.test(line)
        );
        if (closing < lines.length && hasYamlKey && onlyYamlLines) {
          removed += 1;
          index = closing;
          continue;
        }
      }
      output.push(lines[index]);
    }
    return { value: output.join("\n"), removed };
  }

  /**
   * エスケープされた縦線を壊さず、Markdown表のセルを分割します。
   */
  function splitMarkdownTableRow(row) {
    const cells = [];
    let cell = "";
    for (let index = 0; index < row.length; index += 1) {
      const character = row[index];
      if (character === "|" && row[index - 1] !== "\\") {
        cells.push(cell);
        cell = "";
      } else {
        cell += character;
      }
    }
    cells.push(cell);
    return cells;
  }

  /**
   * 完全再現できない記法を検出し、利用者が手作業で確認できる警告へまとめます。
   */
  function collectWarnings(source, standard = false) {
    const warnings = [];
    if (/!\[[^\]]*\]\([^)]+\)/.test(source)) {
      warnings.push(standard
        ? "画像ファイルは読み込まず、参照先を【画像：…】の目印として残しました。貼り付け先で画像を挿入してください。"
        : "画像ファイルは読み込まず、参照先をプレースホルダーとして残しました。リンクを目印にTALTOで画像を手動挿入してください。");
    }
    if (!standard && /^\s*([-*+] |\d+[.)] )/m.test(source)) {
      warnings.push("リストはTALTOで確実に残るよう、各項目を「・」「1.」付きの通常段落に変換しました。");
    }
    // 表の警告は、実際に表として解釈した時点で parseMarkdown 側が追加します。
    // 行内に「|」があるだけの本文まで「表を変換した」と伝えないためです。
    if (!standard && /^#{4,6}\s+/m.test(source)) {
      warnings.push("H4〜H6は太字の通常段落に変換しました。TALTOで安定して扱える見出しはH1〜H3です。");
    }
    const hasSafeObsidianHtml = /<\/?u>|<\/?s>|<br\s*\/?>/i.test(source);
    const sourceWithoutSafeObsidianHtml = source.replace(/<\/?u>|<\/?s>|<br\s*\/?>/gi, "");
    if (/<[a-z][\s\S]*?>/i.test(sourceWithoutSafeObsidianHtml)) {
      warnings.push(hasSafeObsidianHtml
        ? "Markdown中に生HTMLが含まれています。属性なしの<u>・<s>・<br>だけを認識し、その他のHTMLタグは文字として扱いました。HTML原稿は入力形式をHTMLにしてください。"
        : "Markdown中の生HTMLは安全のため文字列として扱いました。HTML原稿は入力形式をHTMLにしてください。");
    }
    return warnings;
  }

  /**
   * Markdown／GFM／Obsidian原稿を行単位で読み、TALTO対応ブロックへ変換します。
   */
  // ===== 5. Markdown／GFM／Obsidianのブロック変換 =====
  function parseMarkdown(source, options = {}) {
    const original = String(source).replace(/\r\n?/g, "\n");
    const obsidianFlavor = !options.markdownFlavor || options.markdownFlavor === "obsidian";
    const gfmFlavor = options.markdownFlavor === "gfm" || obsidianFlavor;
    const standard = isStandard(options);
    const frontmatter = obsidianFlavor ? removeMarkdownFrontmatter(original, options.frontmatterStarts) : { value: original, removed: 0 };
    const commentsRemoved = (frontmatter.value.match(/<!--[\s\S]*?-->/g) || []).length;
    const obsidianCommentsRemoved = obsidianFlavor ? (frontmatter.value.match(/%%[\s\S]*?%%/g) || []).length : 0;
    const normalized = frontmatter.value
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(obsidianFlavor ? /%%[\s\S]*?%%/g : /$^/, "");
    const lines = normalized.split("\n");
    const blocks = [];
    const paragraph = [];
    const warnings = collectWarnings(normalized, standard);
    const images = [];
    let title = options.title || "";
    let firstMeaningfulLineSeen = false;
    // 段落が原稿の最初の内容かどうか。Setext見出しで「先頭の見出しを除外」を正しく判定するために使います。
    let paragraphStartedFirst = false;
    let italicNoteLines = 0;
    let horizontalRulesRemoved = 0;
    let tablesConverted = 0;

    for (const match of normalized.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)) {
      images.push({ alt: match[1], source: match[2] });
    }
    if (obsidianFlavor) for (const match of normalized.matchAll(/!\[\[([^\]\n]+)\]\]/g)) {
      const embed = wikiEmbedParts(match[1]);
      images.push({ alt: embed.label, source: embed.source });
    }

    if (frontmatter.removed) warnings.push(`ObsidianのYAMLメタデータを${frontmatter.removed}件、本文から除外しました。`);
    if (commentsRemoved) warnings.push(`Markdown内のHTMLコメントを${commentsRemoved}件、本文から除外しました。`);
    if (obsidianCommentsRemoved) warnings.push(`Obsidianコメントを${obsidianCommentsRemoved}件、本文から除外しました。`);
    if (obsidianFlavor && /\[\[[^\]\n]+\]\]/.test(normalized)) warnings.push(standard
      ? "Obsidianの内部リンクは、表示名だけを残しました。"
      : "Obsidianの内部リンクはTALTOで使えないため、表示名だけを残しました。");

    /**
     * 蓄積中の通常行を一つの段落として確定します。見出し等の前に必ず呼び出します。
     */
    const flushParagraph = () => {
      if (paragraph.length === 0) return;
      blocks.push(`<p>${bodyContent(paragraph.map((line) => inlineMarkdown(line, options)).join("<br>"), options)}</p>`);
      paragraph.length = 0;
    };

    /**
     * 見出し行をTALTO対応のブロックへ変換します。「#」形式とSetext形式の両方から呼びます。
     * 先頭の見出しは、設定によりタイトル取得や本文からの除外の対象になります。
     */
    const pushHeading = (level, headingText, isFirstHeadingBlock) => {
      if (isFirstHeadingBlock && level === 1 && options.firstH1AsTitle === true) {
        title = htmlToPlainText(inlineMarkdown(headingText, options));
      }
      if (isFirstHeadingBlock && options.removeFirstHeading === true) {
        // The heading may still have supplied the optional title above.
      } else if (level <= 3 || standard) {
        blocks.push(...headingBlocks(`<h${level}>${headingContent(inlineMarkdown(headingText, options), `h${level}`, options)}</h${level}>`, options));
      } else {
        blocks.push(...headingBlocks(`<p><strong>${inlineMarkdown(headingText, options)}</strong></p>`, options));
      }
    };

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const trimmed = line.trim();

      // コードフェンスは「```」と「~~~」の両方を認識します（CommonMark）。
      const fence = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fence) {
        flushParagraph();
        const codeLines = [];
        index += 1;
        while (index < lines.length && !lines[index].trim().startsWith(fence[1][0].repeat(3))) {
          codeLines.push(lines[index]);
          index += 1;
        }
        if (standard) blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        else {
          blocks.push(`<p>${escapeHtml(codeLines.join("\n")).replaceAll("\n", "<br>")}</p>`);
          warnings.push("コードブロックはコード書式を除いた通常段落に変換しました。");
        }
        firstMeaningfulLineSeen = true;
        continue;
      }

      if (!trimmed) {
        flushParagraph();
        continue;
      }

      // Setext見出し：直前の段落の直下に「===」または「---」だけの行を置く形式です。
      // 「---」は段落の直後に限り区切り線ではなく見出し2として扱います（CommonMark・Obsidian共通）。
      // 認識する例: 「章タイトル\n===」「節タイトル\n---」
      // 認識しない例: 空行を挟んだ「---」（区切り線）、「- - -」（区切り線）
      const setext = paragraph.length ? /^(=+|-+)$/.exec(trimmed) : null;
      if (setext) {
        const headingText = paragraph.join(" ");
        const wasFirst = paragraphStartedFirst;
        paragraph.length = 0;
        pushHeading(setext[1][0] === "=" ? 1 : 2, headingText, wasFirst);
        continue;
      }

      const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (heading) {
        flushParagraph();
        const level = heading[1].length;
        const headingText = heading[2].replace(/\s+#+\s*$/, "");
        pushHeading(level, headingText, !firstMeaningfulLineSeen);
        firstMeaningfulLineSeen = true;
        continue;
      }

      if (/^([-*_])(?:\s*\1){2,}\s*$/.test(trimmed)) {
        flushParagraph();
        if (options.removeHorizontalRules) horizontalRulesRemoved += 1;
        else blocks.push(standard ? "<hr>" : "<p>──────────</p>");
        firstMeaningfulLineSeen = true;
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        flushParagraph();
        const quoteLines = [];
        while (index < lines.length && /^>\s?/.test(lines[index].trim())) {
          quoteLines.push(lines[index].trim().replace(/^>\s?/, ""));
          index += 1;
        }
        index -= 1;
        const callout = obsidianFlavor ? /^\[![^\]]+\][+-]?\s*(.*)$/.exec(quoteLines[0] || "") : null;
        if (callout) {
          if (callout[1]) quoteLines[0] = callout[1];
          else quoteLines.shift();
          warnings.push(standard
            ? "ObsidianのCalloutを引用に変換し、種類と開閉状態を除外しました。"
            : "ObsidianのCalloutを注釈に変換し、種類と開閉状態を除外しました。");
        }
        blocks.push(`<blockquote>${noteContent(quoteLines.map((item) => inlineMarkdown(item, options)).join("<br>"), options)}</blockquote>`);
        firstMeaningfulLineSeen = true;
        continue;
      }

      // 行全体の斜体を注釈にするのはTALTO用モードだけです。汎用モードでは文中と同じ斜体（em）のまま残します。
      const italicNote = options.italicAsNote === false || standard ? null : matchItalicOnlyLine(trimmed);
      if (italicNote != null) {
        flushParagraph();
        const noteLines = [];
        while (index < lines.length) {
          const noteText = matchItalicOnlyLine(lines[index]);
          if (noteText == null) break;
          noteLines.push(noteText);
          italicNoteLines += 1;
          index += 1;
        }
        index -= 1;
        blocks.push(`<blockquote>${noteContent(noteLines.map((item) => inlineMarkdown(item, options)).join("<br>"), options)}</blockquote>`);
        firstMeaningfulLineSeen = true;
        continue;
      }

      const unordered = /^\s*[-*+]\s+(.+)$/.exec(line);
      const orderedStart = unordered ? null : /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
      // 汎用モード：続いている同じ種類の項目を1つの ul / ol にまとめます。
      // 入れ子（字下げ）は平らな1段のリストとして扱います。
      if (standard && (unordered || orderedStart)) {
        flushParagraph();
        const tag = unordered ? "ul" : "ol";
        const pattern = unordered ? /^\s*[-*+]\s+(.+)$/ : /^\s*(\d+)[.)]\s+(.+)$/;
        const items = [];
        while (index < lines.length) {
          const item = pattern.exec(lines[index]);
          if (!item) break;
          let content = unordered ? item[1] : item[2];
          const task = unordered && gfmFlavor ? /^\[([^\]])\]\s+(.+)$/.exec(content) : null;
          if (task) content = `${task[1] === " " ? "□" : "☑"} ${task[2]}`;
          items.push(`<li>${inlineMarkdown(content, options)}</li>`);
          index += 1;
        }
        index -= 1;
        const start = orderedStart && Number(orderedStart[1]) !== 1 ? ` start="${Number(orderedStart[1])}"` : "";
        blocks.push(`<${tag}${start}>${items.join("")}</${tag}>`);
        firstMeaningfulLineSeen = true;
        continue;
      }
      if (unordered) {
        flushParagraph();
        const marker = options.listMarker !== undefined ? String(options.listMarker) : "・ ";
        const task = gfmFlavor ? /^\[([^\]])\]\s+(.+)$/.exec(unordered[1]) : null;
        const content = task ? `${task[1] === " " ? "□" : "☑"} ${task[2]}` : unordered[1];
        blocks.push(`<p>${listItemContent(marker, inlineMarkdown(content, options), options)}</p>`);
        firstMeaningfulLineSeen = true;
        continue;
      }

      const ordered = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
      if (ordered) {
        flushParagraph();
        blocks.push(`<p>${listItemContent(`${ordered[1]}. `, inlineMarkdown(ordered[2], options), options)}</p>`);
        firstMeaningfulLineSeen = true;
        continue;
      }

      // 表の区切り行は「|」を含み、ハイフンとコロンだけで構成される行に限ります。
      // 「|」のない「---」は区切り線（またはSetext見出し）なので、表として読みません。
      // 汎用モードは GFM の決まりどおりハイフン1つから、TALTO用モードはこれまでどおり3つから認識します。
      // 認識する例: 「| --- | :-: |」「---|---」（汎用モードは「|-|-|」も）
      // 認識しない例: 「---」「- - -」
      const nextLine = lines[index + 1] || "";
      if (gfmFlavor && line.includes("|") && nextLine.includes("|") && (standard ? /^\s*\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/ : /^\s*\|?(\s*:?-{3,}:?\s*\|)*\s*:?-{3,}:?\s*\|?\s*$/).test(nextLine)) {
        flushParagraph();
        const tableLines = [line];
        index += 2;
        while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
          tableLines.push(lines[index]);
          index += 1;
        }
        index -= 1;
        const rows = tableLines.map((row) => splitMarkdownTableRow(row.replace(/^\s*\||\|\s*$/g, "")).map((cell) => inlineMarkdown(cell.trim(), options)));
        if (standard) {
          // 汎用モード：1行目を見出しセルにした表のまま残します。
          const [head, ...body] = rows;
          const cells = (row, tag) => `<tr>${row.map((cell) => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
          blocks.push(`<table><thead>${cells(head, "th")}</thead>${body.length ? `<tbody>${body.map((row) => cells(row, "td")).join("")}</tbody>` : ""}</table>`);
          firstMeaningfulLineSeen = true;
          continue;
        }
        for (const cells of rows) {
          blocks.push(`<p>${bodyContent(cells.join(" ｜ "), options)}</p>`);
        }
        tablesConverted += 1;
        firstMeaningfulLineSeen = true;
        continue;
      }

      if (!paragraph.length) paragraphStartedFirst = !firstMeaningfulLineSeen;
      paragraph.push(line.replace(/\s{2}$/, ""));
      firstMeaningfulLineSeen = true;
    }

    flushParagraph();
    if (tablesConverted) {
      warnings.push("表はセルを「｜」で区切った通常段落に変換しました。");
    }
    if (italicNoteLines) {
      warnings.push(`行全体が斜体の${italicNoteLines}行をTALTOの注釈に変換しました。文中の斜体は通常文字へ変換しました。`);
    }
    if (horizontalRulesRemoved) {
      warnings.push(`Markdownの区切り線を${horizontalRulesRemoved}件削除しました。`);
    }
    return finishBlocks(blocks, options, { title, warnings: [...new Set(warnings)], images });
  }

  /**
   * 識別子を解釈せず、文字と段落だけを安全な本文へ変換します。
   */
  // ===== 6. プレーンテキストとpixiv形式 =====
  function parsePlainText(source, options = {}) {
    const lines = String(source).replace(/\r\n?/g, "\n").split("\n");
    const blocks = [];
    const paragraph = [];
    /**
     * 現在ためている行を段落へ確定し、次の段落用に空にします。
     */
    const flush = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${bodyContent(paragraph.map(escapeHtml).join("<br>"), options)}</p>`);
      paragraph.length = 0;
    };
    // 空行は空の段落にします。TALTO用モードでは空の段落1つが空行1行、
    // 汎用モードでは多くのエディタが空行として扱う <p><br></p> を使います。
    const blankLine = isStandard(options) ? "<p><br></p>" : "<p></p>";
    for (const line of lines) {
      if (line.trim()) paragraph.push(line);
      else { flush(); blocks.push(blankLine); }
    }
    flush();
    return finishBlocks(blocks, options, { title: "", warnings: [], images: [] });
  }

  /**
   * pixiv小説記法のうちTALTOで対応できる部分を変換し、残りは警告・簡略化します。
   */
  function parsePixiv(source, options = {}) {
    const normalized = String(source).replace(/\r\n?/g, "\n");
    const images = [];
    const warnings = [];
    const blocks = [];
    const paragraph = [];
    let pageTags = 0;
    let rubyTags = 0;
    let emphasisTags = 0;
    let jumpTags = 0;

    /**
     * pixivの1行内記法を処理します。入れ子を守るため確定済みHTMLを一時退避します。
     */
    const inline = (input) => {
      const tokens = [];
      let value = String(input);
      const protect = (html) => tokenized(tokens, html);
      value = value.replace(/\[\[jumpuri:([^>\]\n]+?)\s*>\s*([^\]\n]+)\]\]/g, (_m, label, url) => protect(linkMarkup(escapeHtml(label.trim()), escapeHtml(url.trim()), options)));
      value = value.replace(/\[\[rb:([^>\]\n]+?)\s*>\s*([^\]\n]+)\]\]/g, (_m, base, ruby) => {
        rubyTags += 1;
        return protect(`${escapeHtml(base.trim())}（${escapeHtml(ruby.trim())}）`);
      });
      value = value.replace(/\[\[emphasismark:([^>\]\n]+?)\s*>\s*([^\]\n])\]\]/g, (_m, text, mark) => {
        emphasisTags += 1;
        return protect(`<u>${escapeHtml(text.trim())}</u>（傍点：${escapeHtml(mark)}）`);
      });
      value = value.replace(/\[b:([^\]\n]+)\]/g, (_m, text) => protect(`<strong>${escapeHtml(text)}</strong>`));
      value = value.replace(/\[i:([^\]\n]+)\]/g, (_m, text) => protect(isStandard(options) ? `<em>${escapeHtml(text)}</em>` : escapeHtml(text)));
      value = value.replace(/\[jump:([^\]\n]+)\]/g, (_m, page) => {
        jumpTags += 1;
        return protect(`【ページ移動：${escapeHtml(page.trim())}】`);
      });
      value = escapeHtml(value);
      return value.replace(/\u0000TOKEN(\d+)\u0000/g, (_m, index) => tokens[Number(index)]);
    };
    const flush = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${bodyContent(paragraph.map(inline).join("<br>"), options)}</p>`);
      paragraph.length = 0;
    };
    for (const line of normalized.split("\n")) {
      const trimmed = line.trim();
      const chapter = /^\[chapter:([^\]\n]+)\]$/.exec(trimmed);
      const image = /^\[(uploadedimage|pixivimage):([^\]\n]+)\]$/.exec(trimmed);
      if (!trimmed) { flush(); continue; }
      if (chapter) {
        flush();
        blocks.push(`<h1>${headingContent(escapeHtml(chapter[1]), "h1", options)}</h1>`);
      } else if (trimmed === "[newpage]") {
        flush(); pageTags += 1; blocks.push(isStandard(options) ? "<hr>" : "<p>──────────</p>");
      } else if (image) {
        flush();
        const sourceId = `${image[1]}:${image[2]}`;
        images.push({ alt: "pixiv挿絵", source: sourceId });
        blocks.push(`<p>【画像：pixiv挿絵｜${escapeHtml(sourceId)}】</p>`);
      } else {
        paragraph.push(line);
      }
    }
    flush();
    if (pageTags) warnings.push(`pixivの改ページタグ${pageTags}件を区切り線へ置き換えました。`);
    if (rubyTags) warnings.push(`pixivのルビ${rubyTags}件を「本文（よみ）」へ置き換えました。`);
    if (emphasisTags) warnings.push(`pixivの傍点${emphasisTags}件を下線と注記へ置き換えました。`);
    if (jumpTags) warnings.push(`pixiv内ページへの移動${jumpTags}件は機能しないため、参照文字として残しました。`);
    if (images.length) warnings.push(isStandard(options)
      ? "pixivの挿絵は【画像：…】の目印へ置き換えました。貼り付け先で画像を挿入してください。"
      : "pixivの挿絵は画像プレースホルダーへ置き換えました。TALTOで手動挿入してください。");
    return finishBlocks(blocks, options, { title: "", warnings, images });
  }

  // ===== 7. HTMLの安全な正規化 =====
  /** Word独自の指定（mso-…）を含むstyle属性です。Wordは指定の途中でも改行するため、空白を除いて返します。 */
  const wordStyle = (element) => (element.getAttribute("style") || "").replace(/\s+/g, "");

  /**
   * WordからコピーしたHTMLから、本文ではないものを外し、件数を変換メモ用に返します。決まりは .docx を開いたときと同じです。
   * 残すと、コメント（付けた人の名前も入る）や、変更履歴で消したはずの文が、本文に混ざってしまいます。
   */
  function removeWordExtras(document) {
    const counts = new Map();
    for (const element of document.body.querySelectorAll("*")) {
      if (!element.isConnected) continue; // 外側の要素と一緒に外し終えたもの
      const style = wordStyle(element);
      const label = element.getAttribute("class") === "MsoCommentReference" ? "コメント"
        : /mso-footnote-id:/.test(style) ? "脚注"
        : /mso-endnote-id:/.test(style) ? "文末脚注"
        : /mso-hide:all/.test(style) && element.textContent.trim() ? "隠し文字"
        : element.matches("del[cite], del[datetime]") && element.textContent.trim() ? "変更履歴で消した文"
        : /mso-ignore:vglayout/.test(style) && element.querySelector('div[class="shape"]') ? "テキストボックス"
        : "";
      if (label) counts.set(label, (counts.get(label) || 0) + 1);
      if (label || /mso-element:(?:comment|footnote|endnote)-list/.test(style)) element.remove();
    }
    return Array.from(counts, ([label, count]) => `${label}${count}件は取り込んでいません。`);
  }

  /**
   * WordからコピーしたHTMLのリストを、ul / ol に組み直します。
   * Wordはリストを、行頭の記号を文字として入れた段落で渡します。記号はWingdingsなどの専用フォントの符号なので、
   * そのまま読むと英字の「l」などになります。
   * ol にするのは「1.」の形の番号だけです。①・a)・第1条などは別の番号に変わってしまうため、見たままの文字で残します。
   * 例: <p style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">l   </span>項目</p> → <ul><li>項目</li></ul>
   */
  function readWordLists(document, bulletText) {
    const open = []; // 組み立て中のリスト。外側から順に { level, tag, list, next }
    for (const mark of document.querySelectorAll("span[style]")) {
      if (!/mso-list:ignore/i.test(wordStyle(mark))) continue;
      const paragraph = mark.closest("p, h1, h2, h3, h4, h5, h6");
      // 記号だけを包む外側の要素も、一緒に取り除きます（フォントの指定はここに付く）。
      let shell = mark;
      let styles = wordStyle(mark);
      while (shell.parentElement && shell.parentElement !== paragraph && shell.parentElement.textContent.trim() === mark.textContent.trim()) {
        shell = shell.parentElement;
        styles += `;${wordStyle(shell)}`;
      }
      const label = mark.textContent.replace(/\s+/g, " ").trim();
      const bullet = /wingdings|webdings|font-family:["']?symbol/i.test(styles) || !/[\p{L}\p{N}]/u.test(label) || label === "o";
      const number = !bullet && /^\d+\.$/.test(label) ? Number.parseInt(label, 10) : null;
      const heading = paragraph && paragraph.tagName !== "P";
      if (!paragraph || heading || paragraph.closest("td, th") || (!bullet && number === null)) {
        shell.replaceWith(!bullet ? `${label} ` : heading ? "" : bulletText);
        continue;
      }
      const tag = bullet ? "ul" : "ol";
      const level = Number(/mso-list:[^;]*level(\d+)/i.exec(wordStyle(paragraph))?.[1] || 1);
      // 項目の間の空白と目印のコメントは除きます。残すと、長いリストで毎回たどり直すことになり遅くなります。
      let before = paragraph.previousSibling;
      for (; before && (before.nodeType === 8 || (before.nodeType === 3 && !before.nodeValue.trim())); before = paragraph.previousSibling) before.remove();
      if (!before || before !== open[0]?.list) open.length = 0;
      while (open.length && open[open.length - 1].level > level) open.pop();
      let current = open[open.length - 1];
      if (!current || current.level < level || current.tag !== tag || (number !== null && current.next !== number)) {
        if (current?.level === level) open.pop();
        const list = document.createElement(tag);
        if (number !== null) list.setAttribute("start", String(number));
        const parent = open[open.length - 1];
        if (parent) parent.list.lastElementChild.append(list);
        else paragraph.before(list);
        current = { level, tag, list, next: number };
        open.push(current);
      }
      shell.remove();
      const item = document.createElement("li");
      item.append(...paragraph.childNodes);
      current.list.append(item);
      if (number !== null) current.next = number + 1;
      paragraph.remove();
    }
  }

  /**
   * ul / ol の直下に li 以外があるとき、直前の項目の中へ移します。直前の項目が無ければリストの前に出します。
   * Googleドキュメントは入れ子のリストをこの形で渡すため、li だけを読むと子の項目が消えてしまいます。
   * 例: <ul><li>親</li><ul><li>子</li></ul></ul> → <ul><li>親<ul><li>子</li></ul></li></ul>
   */
  function adoptListChildren(document) {
    for (const list of document.querySelectorAll("ul, ol")) {
      for (const child of Array.from(list.childNodes)) {
        if (child.nodeType === 1 ? child.tagName === "LI" : child.nodeType !== 3 || !child.nodeValue.trim()) continue;
        if (child.previousElementSibling) child.previousElementSibling.append(child);
        else list.before(child);
      }
    }
  }

  /**
   * 貼り付けられたHTMLを許可した要素だけに正規化します。
   * script等は除外し、TALTOが扱える見出し・注釈・本文・太字・下線へ絞ります。
   */
  function normalizeHtml(source, options = {}) {
    if (typeof DOMParser === "undefined") throw new Error("HTML変換はブラウザ内で実行してください。");
    const document = new DOMParser().parseFromString(String(source), "text/html");
    const warnings = [];
    const images = [];
    let title = options.title || "";
    let firstTitleHeadingConsumed = false;
    let italicNoteBlocks = 0;
    let innerLinks = 0;
    const dropped = new Set();

    // 実行・埋め込み・入力用の要素は、文章ではないため中身ごと除外します。
    // svg/video/audio/canvas の内側のテキストは代替説明であり本文ではありません。
    const droppedTags = ["script", "style", "iframe", "object", "embed", "form", "input", "button", "svg", "video", "audio", "canvas", "noscript"];
    const blockTagPattern = /^(h[1-6]|p|div|blockquote|ul|ol|table|pre|section|article|main|img|hr)$/i;
    // 段落のほかに、画面で前後と分かれて見える要素です（リストの項目、用語の一覧、表の中の表の行など）。
    const ownLinePattern = /^(?:address|aside|caption|center|dd|details|dl|dt|fieldset|figcaption|figure|footer|header|hgroup|legend|li|nav|summary|tbody|tfoot|thead|tr)$/i;
    // 行内の要素の中にブロック要素がある場合の判定に使います（img は行内の画像なので含めません）。
    const nestedBlockSelector = "h1,h2,h3,h4,h5,h6,p,div,blockquote,ul,ol,table,pre,section,article,main,hr";
    const standard = isStandard(options);
    const listMarker = !standard && options.listMarker !== undefined ? String(options.listMarker) : "・ ";
    // Word・ExcelのHTMLは、文章の途中にも改行と字下げが入ります。HTMLの決まりどおり、空白1つとして読みます。
    const fromWord = Boolean(document.querySelector('[style*="mso-"], [class^="Mso"]'));
    if (fromWord) {
      warnings.push(...removeWordExtras(document));
      readWordLists(document, listMarker);
    }
    adoptListChildren(document);
    const fromGoogle = Boolean(document.querySelector('[id^="docs-internal-guid"]'));
    // Googleドキュメントのチェックリストは、四角の絵と aria-checked で渡されます。Markdownのタスクと同じ文字にします。
    if (fromGoogle) for (const item of document.querySelectorAll('li[role="checkbox"]')) {
      item.querySelector(":scope > img")?.remove();
      (item.querySelector(":scope > p") || item).prepend(item.getAttribute("aria-checked") === "true" ? "☑ " : "□ ");
    }
    /** ホスト名などを見るために、URLとして読みます。読めない文字（相対パスなど）は null です。 */
    const urlOf = (value) => { try { return new URL(value); } catch { return null; } };

    /**
     * CSSの太さ指定を「太字」「太字を打ち消す」「指定なし」に分けます。
     * Googleドキュメントからコピーした文章は全体が <b style="font-weight:normal"> で包まれているため、
     * b・strong でも font-weight が normal・400 なら太字にしません。
     */
    const weightOf = (style) => {
      const value = String(style?.fontWeight || "").trim().toLowerCase();
      if (value === "bold" || value === "bolder") return "bold";
      if (value === "normal" || value === "lighter") return "normal";
      if (/^\d+$/.test(value)) return Number(value) >= 600 ? "bold" : "normal";
      return "";
    };

    /**
     * 前後の改行と空白を除きます。空白だけの中身は空にします。
     * 頭の全角スペースと &nbsp; は、段落の字下げに使う原稿の文字なので残します。
     */
    const trimEdges = (html) => {
      if (!html.replace(/<[^>]*>/g, "").trim()) return "";
      let text = html.replace(/^(?:[ \t\r\n\f]|<br>)+/, "").trimEnd();
      while (text.endsWith("<br>")) text = text.slice(0, -4).trimEnd();
      return text;
    };

    /**
     * 子を順に読んでつなぎます。段落など（ブロック要素）が並ぶときは、間に gap を入れます。
     * 入れないと、表のマス目や引用の中で、前後の段落が1つの文につながってしまいます。空の段落は詰めます。
     */
    const joinNodes = (nodes, gap) => {
      const parts = [""];
      let blocksInside = 0;
      for (const node of nodes) {
        const html = inline(node, gap);
        if (node.nodeType === 1 && node.tagName !== "IMG" && (blockTagPattern.test(node.tagName) || ownLinePattern.test(node.tagName))) {
          blocksInside += 1;
          parts.push(html, "");
        } else parts[parts.length - 1] += html;
      }
      const filled = parts.map(trimEdges).filter(Boolean);
      return blocksInside && filled.length > 1 ? filled.join(gap) : parts.join("");
    };

    /** リストの中での順番（0から）。項目が多くても遅くならないよう、リストごとに1回だけ数えます。 */
    const itemIndexes = new Map();
    const itemIndex = (item) => {
      if (!itemIndexes.has(item)) Array.from(item.parentElement.children).forEach((child, index) => itemIndexes.set(child, index));
      return itemIndexes.get(item);
    };

    const inline = (node, gap = "<br>") => {
      if (node.nodeType === 3) return escapeHtml(fromWord ? node.nodeValue.replace(/[ \t\r\n\f]+/g, " ") : node.nodeValue || "");
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toLowerCase();
      if (droppedTags.includes(tag)) {
        dropped.add(tag);
        return "";
      }
      if (tag === "br") return "<br>";
      if (tag === "img") {
        const alt = node.getAttribute("alt") || "名称なし";
        const src = node.getAttribute("src") || "参照先なし";
        // 文書に埋め込まれた画像は、srcが長い符号・このPCの中の場所・Googleの一時的なURLになるため、.docx を開いたときと同じ言葉にします。
        const host = (fromGoogle && urlOf(src)?.hostname) || "";
        const embedded = /^\s*(?:data|file):/i.test(src) || host === "docs.google.com" || host.endsWith(".googleusercontent.com");
        const imageSource = embedded ? "文書内の画像" : src;
        images.push({ alt, source: imageSource });
        return `【画像：${escapeHtml(alt)}｜${escapeHtml(imageSource)}】`;
      }
      // 表の中の表の行は、外の表と同じ「｜」で区切ります。
      if (tag === "tr") return Array.from(node.cells, (cell) => inline(cell, node.cells.length > 1 ? " " : gap)).join(" ｜ ");
      // 行と行の間の改行や空白は、画面に出ない文字なので読みません。
      const children = joinNodes(/^(?:table|thead|tbody|tfoot)$/.test(tag) ? node.children : node.childNodes, gap);
      const style = node.style || {};
      const weight = weightOf(style);
      const decoration = `${style.textDecoration || ""} ${style.textDecorationLine || ""}`;
      if (["strong", "b"].includes(tag)) return weight === "normal" ? children : `<strong>${children}</strong>`;
      if (tag === "u") return `<u>${children}</u>`;
      // Wordはルビの括弧を半角で渡すため、ほかの形式のルビと同じ全角にそろえます。
      if (fromWord && tag === "rp") return children.replace("(", "（").replace(")", "）");
      // 汎用モードのルビは「本文（よみ）」にする。原稿の側に括弧（rp）があるときは、その括弧をそのまま使う。
      if (standard && tag === "rt") return node.parentElement?.querySelector("rp") || !children.trim() ? children : `（${children.trim()}）`;
      if (["em", "i"].includes(tag)) return standard && style.fontStyle !== "normal" ? `<em>${children}</em>` : children;
      if (["s", "strike", "del"].includes(tag)) return standard ? `<s>${children}</s>` : children;
      if (tag === "code") return standard ? `<code>${children}</code>` : children;
      if (tag === "a") {
        const href = node.getAttribute("href");
        // 文書の中だけで働くリンク（しおり・目次）は、文字だけを残します。
        if (fromWord && href?.startsWith("#")) return children;
        // Googleドキュメントは、これを原稿そのもののURLで渡します。残すと、共有中の原稿の場所が本文に出てしまいます。
        // 別の文書の見出しへのリンクとは区別できないため、件数を変換メモに出します。
        const url = fromGoogle ? urlOf(href) : null;
        if (url?.hostname === "docs.google.com" && url.pathname.startsWith("/document/") && /^#(?:heading|bookmark)=/.test(url.hash)) {
          innerLinks += 1;
          return children.replace(/<\/?u>/g, "");
        }
        return href ? linkMarkup(children, escapeHtml(href), options) : children;
      }
      // 表のマス目や引用の中のリスト（TALTO用）。項目の頭に、ふつうのリストと同じ記号か番号を付けます。
      if (tag === "li" && !standard) {
        const list = node.parentElement;
        const prefix = list.tagName === "OL" ? `${listStart(list) + itemIndex(node)}. ` : listMarker;
        return listItemContent(prefix, children, options);
      }
      if (tag === "span") {
        let result = children;
        if (weight === "bold") result = `<strong>${result}</strong>`;
        if (decoration.includes("underline")) result = `<u>${result}</u>`;
        if (standard && /italic|oblique/.test(style.fontStyle || "")) result = `<em>${result}</em>`;
        if (standard && decoration.includes("line-through")) result = `<s>${result}</s>`;
        // Wordの傍点は、.docx を開いたときと同じく下線と注記にします。
        const emphasis = fromWord && /font-emphasize:([a-z]+)/.exec(wordStyle(node))?.[1];
        if (emphasis && emphasis !== "none" && children.trim()) result = `<u>${result}</u>（傍点：${{ accent: "、", circle: "○" }[emphasis] || "・"}）`;
        return result;
      }
      return children;
    };

    /** Wordの改行のなごりの空白を、行の頭と終わりから除きます。ほかのHTMLはそのまま返します。 */
    const trimLines = (html) => fromWord ? html.replace(/ *<br> */g, "<br>").replace(/^ +| +$/g, "") : html;
    const contentOf = (nodes, gap = "<br>") => trimLines(joinNodes(nodes, gap));
    const listStart = (element) => /^\d+$/.test(element.getAttribute("start") || "") ? Number(element.getAttribute("start")) : 1;

    /**
     * 汎用モード：要素の中身を行内のHTMLにします。中の段落どうしは <br> でつなぎ、
     * 入れ子のリストはリストのまま残します（引用・リストの項目・表のセルで使います）。
     */
    const inlineOf = (element) => {
      let output = "";
      let afterBlock = false;
      for (const child of element.childNodes) {
        const tag = child.nodeType === 1 ? child.tagName.toLowerCase() : "";
        if (tag === "ul" || tag === "ol") {
          output = output.replace(/(?:\s|<br>)+$/, "") + renderList(child);
          afterBlock = true;
          continue;
        }
        const html = inline(child);
        if (child.nodeType === 1 && (blockTagPattern.test(child.tagName) || ownLinePattern.test(child.tagName))) {
          const block = trimEdges(html);
          if (output.trim() && (block || html.includes("<br>"))) output += "<br>"; // 改行だけの段落は、空行1つになります。
          output += block;
          if (block) afterBlock = true;
        } else if (afterBlock && tag === "br") {
          output += html; // 段落の間の空行。次の段落の前にも <br> が入るので、ここでは1つだけ足します。
        } else if (html.trim()) {
          if (afterBlock) output += "<br>";
          output += html;
          afterBlock = false;
        } else if (!afterBlock) {
          output += html;
        }
      }
      return trimEdges(trimLines(output));
    };

    /** 汎用モード：ul / ol を、項目の書式と入れ子を保ったリストにします。 */
    const renderList = (element) => {
      const tag = element.tagName.toLowerCase();
      const items = Array.from(element.children)
        .filter((child) => child.tagName.toLowerCase() === "li")
        .map((item) => `<li>${inlineOf(item)}</li>`);
      const startValue = tag === "ol" ? listStart(element) : 1;
      return `<${tag}${startValue !== 1 ? ` start="${startValue}"` : ""}>${items.join("")}</${tag}>`;
    };

    /**
     * TALTO用：リストを「1項目＝1段落」に並べます。入れ子の項目も、親に続く段落にします（Markdownと同じ平らな並び）。
     */
    const addListItems = (element) => {
      let number = listStart(element);
      for (const item of element.children) {
        const prefix = element.tagName === "UL" ? listMarker : `${number}. `;
        number += 1;
        // 入れ子のリストを境に、項目の文字を前後へ分けます。
        const parts = [[]];
        for (const child of item.childNodes) {
          if (child.nodeType === 1 && /^(?:UL|OL)$/.test(child.tagName)) parts.push(child, []);
          else parts[parts.length - 1].push(child);
        }
        parts.forEach((part, index) => {
          if (!Array.isArray(part)) return addListItems(part);
          const content = contentOf(part);
          if (!content.trim() && parts.length > 1) return;
          blocks.push(`<p>${index ? bodyContent(content, options) : listItemContent(prefix, content, options)}</p>`);
        });
      }
    };

    const blocks = [];
    let horizontalRulesRemoved = 0;
    /**
     * 容器（body・div など）の子を順に見て、ブロック要素は addBlock へ渡し、
     * テキストや <b>・<u> などの行内要素は「連続するまとまり」を1つの段落にします。
     * <p> を使わない HTML でも、太字や下線を保ったまま1段落として読めるようにするためです。
     */
    const addContainerChildren = (container) => {
      let run = [];
      const flushRun = () => {
        const content = trimEdges(contentOf(run));
        run = [];
        if (content) blocks.push(`<p>${bodyContent(content, options)}</p>`);
      };
      for (const child of container.childNodes) {
        if (child.nodeType === 1 && blockTagPattern.test(child.tagName)) {
          flushRun();
          addBlock(child);
        } else if (child.nodeType === 1 && !droppedTags.includes(child.tagName.toLowerCase()) && child.querySelector(nestedBlockSelector)) {
          // 行内の要素がブロック要素を包んでいる場合（Googleドキュメントの <b id="docs-internal-guid-…"> など）は、
          // 包みを外して中身を容器として読みます。1つの段落へつぶさないためです。
          flushRun();
          addContainerChildren(child);
        } else if (child.nodeType === 1 || child.nodeType === 3) {
          run.push(child); // 空白だけの文字も、字下げや単語の区切りなので入れます。空白だけのまとまりは、flushRun で除かれます。
        }
      }
      flushRun();
    };
    /**
     * HTML要素を一つずつ調べ、対応するTALTO向けブロックとして追加します。
     */
    const addBlock = (element) => {
      const tag = element.tagName.toLowerCase();
      if (droppedTags.includes(tag)) {
        dropped.add(tag);
        return;
      }
      if (tag === "hr") {
        // Markdownの区切り線と同じ設定に従います。
        if (options.removeHorizontalRules) horizontalRulesRemoved += 1;
        else blocks.push(standard ? "<hr>" : "<p>──────────</p>");
        return;
      }
      if (["h1", "h2", "h3"].includes(tag) || (standard && ["h4", "h5", "h6"].includes(tag))) {
        const content = contentOf(element.childNodes);
        const isFirstHeadingBlock = blocks.length === 0 && !firstTitleHeadingConsumed;
        if (isFirstHeadingBlock && tag === "h1" && options.firstH1AsTitle === true) {
          title = htmlToPlainText(content);
          firstTitleHeadingConsumed = true;
        }
        if (isFirstHeadingBlock && options.removeFirstHeading === true) {
          firstTitleHeadingConsumed = true;
        } else {
          blocks.push(...headingBlocks(`<${tag}>${headingContent(content, tag, options)}</${tag}>`, options));
          firstTitleHeadingConsumed = true;
        }
        return;
      }
      if (["h4", "h5", "h6"].includes(tag)) {
        blocks.push(...headingBlocks(`<p><strong>${contentOf(element.childNodes)}</strong></p>`, options));
        warnings.push("H4〜H6は太字の通常段落に変換しました。");
        return;
      }
      if (tag === "blockquote") {
        const content = standard ? inlineOf(element) : contentOf(element.childNodes);
        blocks.push(`<blockquote>${noteContent(content, options)}</blockquote>`);
        return;
      }
      if (standard && ["ul", "ol"].includes(tag)) {
        blocks.push(renderList(element));
        return;
      }
      // 表の題（caption）は、表の前の段落にします。
      const captions = tag === "table" ? Array.from(element.children).filter((child) => child.tagName === "CAPTION") : [];
      const caption = trimEdges(contentOf(captions));
      if (caption) blocks.push(`<p>${bodyContent(caption, options)}</p>`);
      // 入れ子の表の行は、内側の表のセルとして読みます（外側の行に混ぜない）。
      const tableRows = () => Array.from(element.querySelectorAll("tr"))
        .filter((row) => row.closest("table") === element)
        .map((row) => Array.from(row.children).filter((cell) => ["th", "td"].includes(cell.tagName.toLowerCase())));
      if (standard && tag === "table") {
        // 結合したマス目は、数だけを残します（消すと、下の行の列がずれるため）。
        // 縦の結合は、見出しの行などのまとまりを越えません（0 は「最後まで」）。マス目の無い行は出力しないので、数えません。
        const rowSpans = new Map();
        for (const section of element.children) {
          const lines = Array.from(section.rows || []);
          const below = new Array(lines.length + 1).fill(0); // その行から最後までの、マス目のある行の数
          for (let i = lines.length - 1; i >= 0; i -= 1) {
            below[i] = below[i + 1] + (lines[i].cells.length ? 1 : 0);
            for (const cell of lines[i].cells) rowSpans.set(cell, below[i] - (cell.rowSpan ? below[i + cell.rowSpan] || 0 : 0));
          }
        }
        const rows = tableRows()
          .map((cells) => cells
            .map((cell) => {
              const cellTag = cell.tagName.toLowerCase();
              const spans = [["colspan", cell.colSpan], ["rowspan", rowSpans.get(cell)]].filter(([, count]) => count > 1).map(([name, count]) => ` ${name}="${count}"`);
              return `<${cellTag}${spans.join("")}>${inlineOf(cell)}</${cellTag}>`;
            })
            .join(""))
          .filter(Boolean);
        if (rows.length) blocks.push(`<table><tbody>${rows.map((row) => `<tr>${row}</tr>`).join("")}</tbody></table>`);
        return;
      }
      if (standard && tag === "pre") {
        blocks.push(`<pre><code>${escapeHtml(element.textContent || "")}</code></pre>`);
        return;
      }
      if (["ul", "ol"].includes(tag)) {
        addListItems(element);
        warnings.push("HTMLのリストを通常段落に変換しました。");
        return;
      }
      if (tag === "table") {
        for (const row of tableRows()) {
          // マス目が1つの表（囲み）は段落ごとに改行し、2つ以上の行は1行のまま読めるよう空白で区切ります。
          const cells = row.map((cell) => contentOf(cell.childNodes, row.length > 1 ? " " : "<br>"));
          if (cells.length) blocks.push(`<p>${bodyContent(cells.join(" ｜ "), options)}</p>`);
        }
        warnings.push("HTMLの表を「｜」区切りの通常段落に変換しました。");
        return;
      }
      if (tag === "pre") {
        blocks.push(`<p>${escapeHtml(element.textContent || "").replaceAll("\n", "<br>")}</p>`);
        warnings.push("コードブロックを通常段落に変換しました。");
        return;
      }
      if (tag === "img") {
        blocks.push(`<p>${inline(element)}</p>`);
        return;
      }
      if (tag === "p" && options.italicAsNote !== false && !standard) {
        const meaningful = Array.from(element.childNodes).filter((child) => child.nodeType === 1 || (child.nodeType === 3 && child.nodeValue.trim()));
        if (meaningful.length === 1 && meaningful[0].nodeType === 1 && ["em", "i"].includes(meaningful[0].tagName.toLowerCase())) {
          blocks.push(`<blockquote>${noteContent(contentOf(meaningful[0].childNodes), options)}</blockquote>`);
          italicNoteBlocks += 1;
          return;
        }
      }
      const hasBlockChildren = Array.from(element.children).some((child) => blockTagPattern.test(child.tagName));
      if (["body", "div", "section", "article", "main"].includes(tag) && hasBlockChildren) {
        addContainerChildren(element);
        return;
      }
      blocks.push(`<p>${bodyContent(contentOf(element.childNodes), options)}</p>`);
    };

    addContainerChildren(document.body);

    if (images.length) warnings.push(standard
      ? "画像は【画像：…】の目印に変換しました。貼り付け先で画像を挿入してください。"
      : "画像はプレースホルダーに変換しました。TALTOでJPEG/PNGを個別に挿入してください。");
    if (italicNoteBlocks) warnings.push(`斜体だけで構成された${italicNoteBlocks}段落をTALTOの注釈に変換しました。`);
    if (innerLinks) warnings.push(`Googleドキュメントの見出し・しおりへのリンク${innerLinks}件は、文字だけを残しました。`);
    if (horizontalRulesRemoved) warnings.push(`HTMLの区切り線を${horizontalRulesRemoved}件削除しました。`);
    if (dropped.size) warnings.push(`安全のため除外したHTML要素: ${[...dropped].join(", ")}`);
    return finishBlocks(blocks, options, { title, warnings: [...new Set(warnings)], images, fromWord });
  }

  // ===== 8. 形式の自動判定 =====
  /**
   * 原稿の文字から形式を推定します。迷う場合は書式を推測しない「text」を返します。
   * 画面では判定結果を表示し、外れたときは利用者が選び直せます。
   * 優先順: pixiv → HTML → Obsidian → GitHub Markdown → プレーンテキスト
   * 例: 「[chapter:序章]」→ pixiv、「<p>本文</p>」→ html、「[[リンク]]」→ obsidian、「# 見出し」→ gfm、「本文だけ」→ text
   * 「#1 導入」のように # の後に空白が無い行は見出しとみなしません（Markdownの決まりと同じ）。
   */
  function detectFormat(source, options = {}) {
    const text = String(source || "").replace(/\r\n?/g, "\n").replace(/^﻿/, "");
    if (!text.trim()) return "text";
    const pixiv = /^\s*\[(?:chapter:[^\]\n]+|newpage|pixivimage:[^\]\n]+|uploadedimage:[^\]\n]+)\]\s*$/m.test(text)
      || /\[\[(?:rb|jumpuri|emphasismark):[^\]\n]+>[^\]\n]+\]\]/.test(text)
      || /\[jump:\d+\]/.test(text);
    if (pixiv) return "pixiv";
    const htmlTags = "p|div|h[1-6]|ul|ol|li|table|blockquote|section|article|main|span|b|strong|em|i|u|br";
    const html = /^\s*(?:<!doctype html|<html[\s>]|<head[\s>]|<body[\s>]|<meta\s)/i.test(text)
      || (new RegExp(`^\\s*<(?:${htmlTags})[\\s>/]`, "i").test(text) && new RegExp(`</(?:${htmlTags})>`, "i").test(text));
    if (html) return "html";
    const obsidian = /\[\[[^\]\n]+\]\]/.test(text)
      || /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.test(text)
      || /^\s*>\s*\[![^\]\n]+\]/m.test(text)
      || /(^|[^=])==[^=\s][^=\n]*==(?!=)/.test(text)
      || /%%[\s\S]+?%%/.test(text);
    if (obsidian) return "obsidian";
    const markdown = /^ {0,3}#{1,6}[ \t]+\S/m.test(text)
      || /^ {0,3}>[ \t]?\S/m.test(text)
      || /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/m.test(text)
      || /\*\*[^*\n]+\*\*/.test(text)
      || /\[[^\]\n]+\]\([^)\s]+\)/.test(text)
      || /^[ \t]*(?:```|~~~)/m.test(text)
      || /^[ \t]*\|.*\|[ \t]*\n[ \t]*\|?[ \t]*:?-{3,}/m.test(text)
      // 短い区切り（|-|-|）の表は、変換側と同じく汎用モードだけで Markdown とみなします。
      || isStandard(options) && /^[ \t]*\|.*\|[ \t]*\n[ \t]*\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/m.test(text);
    return markdown ? "gfm" : "text";
  }

  /**
   * 外部へ公開する機能をここで限定します。内部補助関数は誤用されないよう公開しません。
   */
  // ===== 9. 外部へ公開するAPI =====
  return { escapeHtml, htmlToPlainText, combineBlocks, parseMarkdown, parsePlainText, parsePixiv, normalizeHtml, detectFormat, checkImportSize, decodeTextBytes, FILE_SIZE_LIMIT, FOLDER_SIZE_LIMIT };
});
