/**
 * 画面を動かすための入口です。
 * 変数を外部へ漏らさないよう、全体を即時実行関数で包んでいます。
 *
 * v2.0.0 の流れ：原稿を貼るかファイルを開く → 貼り付け先を選ぶ → 「コピー」1回 → 貼り付け先に1回貼る。
 * 原稿は本文欄の文字が基本です。Word・Googleドキュメントなどから書式付きで貼ったとき、
 * または .docx や複数の原稿を開いたとき、書式の情報（attached）を本文欄の文字と一緒に持ちます。
 */
(() => {
  "use strict";
  // ===== 1. HTML部品と画面状態 =====
  const ids = [
    "homeLink", "homeView", "appView", "startHelper", "editionChoice", "editionNote", "editionLink", "editionLinkText", "palette", "themeMode", "themeColor", "appVersion", "updateNotice", "reloadForUpdate",
    "folderInput", "orderPanel", "orderList", "orderSummary", "importOrder", "exportOrder",
    "saveDialog", "saveForm", "saveHeading", "saveDescription", "saveName", "noDate", "savePreview", "cancelSave",
    "fileInput", "source", "sourceCount", "sourceFeedback", "attachedNote", "format", "formatDetected", "formatHelp", "sample", "tryExample", "exampleSource", "clear",
    "docxSettings", "titlePlacement", "includeTitle", "includeSubtitle", "includeHeader", "includeFooter",
    "unifiedSpacing", "customSpacing", "applyUnified", "includeLeadingSpacing", "includeTrailingSpacing",
    "removeFirstHeading", "italicAsNote", "removeHorizontalRules", "disableSizeLimits", "sizeLimitWarning",
    "consecutiveHeadingSpacing", "spacingSettings", "spacingSettingsSummary", "headingSettings", "headingSettingsSummary", "listSettings", "listSettingsSummary", "markerSettings", "markerSettingsSummary", "conversionSettings", "conversionSettingsSummary", "resetSettings", "importSettings", "exportSettings", "settingsFileFeedback",
    "boldH1", "boldH2", "boldH3", "underlineH1", "underlineH2", "underlineH3", "underlineNote", "underlineBody",
    "listMarker", "listPrefixBold", "listPrefixUnderline", "listContentBold", "listContentUnderline", "previewDesktop", "previewMobile", "previewStage",
    "emptyPreview", "preview", "resultCount", "warningDetails", "warningSummary", "warnings",
    "copyFormat", "copyResult", "copyResultText", "copyFeedback", "status", "mobileAction", "mobileActionText",
    "openManualCopy", "manualCopy", "manualCopyReason", "selectManualCopy", "closeManualCopy", "manualCopyRich", "manualCopyText", "manualCopyFeedback",
    "openHelp", "closeHelp", "helpDialog", "helpTabPc", "helpTabMobile", "helpPc", "helpMobile", "pasteHintText"
  ];
  const spacingTypes = ["all", "h1", "h2", "h3", "note", "body"];
  const markerTypes = ["bold", "underline"];
  const markerDefaults = { bold: "**", underline: "==" };
  for (const type of spacingTypes) ids.push(`${type}Before`, `${type}After`);
  for (const type of markerTypes) ids.push(`${type}Marker`, `${type}StartMarker`, `${type}EndMarker`);
  /**
   * HTMLのidとJavaScriptの変数を一度に対応付けます。
   * 以降は document.getElementById を何度も書かず、el.source のように参照できます。
   */
  const el = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const modeInputs = Array.from(document.querySelectorAll('input[name="spacingMode"]'));
  const targetInputs = Array.from(document.querySelectorAll('input[name="target"]'));
  const markerModeInputs = Array.from(document.querySelectorAll("input[data-marker-mode]"));
  const stepButtons = Array.from(document.querySelectorAll("[data-step-target]"));
  const settingsGroups = () => [el.spacingSettings, el.headingSettings, el.listSettings, el.markerSettings, el.conversionSettings];

  // 配布先のURL。HTML の meta（distribution-web-url / distribution-offline-url）から読みます。https 以外は使いません。
  // 空のときは、版の切替とWeb版へのリンクを出しません。
  const distributionUrl = (name) => {
    const value = document.querySelector(`meta[name="${name}"]`)?.content.trim() || "";
    return /^https:\/\/[^\s"<>]+$/.test(value) ? value : "";
  };
  const distributionLinks = { web: distributionUrl("distribution-web-url"), offline: distributionUrl("distribution-offline-url") };

  let result = { title: "", html: "", plainText: "", warnings: [], images: [] };
  // 貼り付け先。"standard" はほかのエディタ（汎用モード）、"talto" は TALTO 用モード。
  let target = "standard";
  // 書式の情報。null（本文欄の文字だけ）／{ kind: "paste", html }／{ kind: "docx", model, name }／{ kind: "collection", documents }
  let attached = null;
  // 本文欄を編集して外した書式の情報。元に戻す（Ctrl+Z など）で本文が同じ文字に戻ったら、書式の情報も戻します。
  let droppedAttached = null;
  // 書式の情報と一緒に本文欄へ入れた文字。編集で外すときの控えに使います。
  let attachedText = "";
  let mode = "unified";
  let customInitialized = false;
  let conversionTimer;
  let statusTimer;
  let busy = false;
  const storageKey = "talto-helper-settings-v1";
  /**
   * 端末の種類を判定します。案内文の出し分けと容量警告の閾値に使います。
   * 判定は表示と警告にだけ使い、機能そのものは制限しません（誤判定しても操作できる）。
   * iPadOS 13 以降の Safari は Mac と同じ UA を名乗るため、タッチ点数で見分けます。
   */
  function detectDevice() {
    const ua = navigator.userAgent;
    const touch = navigator.maxTouchPoints > 1;
    if (/iPhone|iPod/.test(ua)) return "iphone";
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch)) return "ipad";
    if (/Android/.test(ua)) return "android";
    // Mac・Linux などは案内の項目が無いため、「この端末」の印を付けない。
    return /Windows/.test(ua) ? "windows" : "other";
  }
  const device = detectDevice();
  const isMobileDevice = ["iphone", "ipad", "android"].includes(device);
  // タッチ主体の端末（指で操作するスマホ・タブレット）。UA で判定した端末に加え、タッチ点があり主入力が粗い（指）場合も含めます。
  const isTouchDevice = isMobileDevice || (navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches);
  // タブレット判定: iPad、または短辺 600px 以上の Android。容量警告の閾値に使います。
  const isTablet = device === "ipad" || (device === "android" && Math.min(screen.width, screen.height) >= 600);
  // モバイルの容量警告の基準。超えても読み込みは止めず、確認だけ求めます。
  const mobileSizeWarning = isTablet ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
  // 版は HTML の meta（app-version）から読みます。開発中のソースでは "dev" です。
  const appVersion = document.querySelector('meta[name="app-version"]')?.content || "dev";
  // "web" は GitHub Pages 向け、"single" は単一ファイル版、未指定はソースまたはZIP版（分割ファイル）です。
  const buildKind = document.documentElement.dataset.build || "split";
  const isWebEdition = /^https?:$/.test(location.protocol) && (buildKind === "web" || appVersion === "dev");
  const themeStorageKey = "talto-helper-theme-v1";
  const paletteStorageKey = "talto-helper-palette-v1";
  const themeMedia = window.matchMedia("(prefers-color-scheme: dark)");
  const toggleIds = [
    "includeLeadingSpacing", "includeTrailingSpacing", "removeFirstHeading", "italicAsNote", "removeHorizontalRules", "disableSizeLimits",
    "boldH1", "boldH2", "boldH3", "underlineH1", "underlineH2", "underlineH3", "underlineNote", "underlineBody",
    "listPrefixBold", "listPrefixUnderline", "listContentBold", "listContentUnderline", "includeTitle", "includeSubtitle", "includeHeader", "includeFooter"
  ];
  /**
   * 空行数を0〜10の整数へ収めます。空文字や不正な値は安全側の0になります。
   */
  const count = (value) => Math.max(0, Math.min(10, Number.parseInt(value, 10) || 0));
  const formatMegabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)}MB`;
  const formatDescriptions = window.TaltoFormatCatalog.descriptions;
  const formatLabels = {
    text: "プレーンテキスト", commonmark: "標準Markdown", gfm: "Markdown", obsidian: "Obsidian Markdown",
    pixiv: "pixiv小説形式", html: "HTML", docx: "Word（.docx）", paste: "書式付きの貼り付け"
  };

  // ===== 2. 原稿の形式と、変換に渡す原稿 =====
  /** Word の取り込み設定（表題・副題・ヘッダー・フッター）を集めます。 */
  const docxOptions = () => ({
    ...Object.fromEntries(["includeTitle", "includeSubtitle", "includeHeader", "includeFooter"].map((id) => [id, el[id].checked])),
    titlePlacement: el.titlePlacement.value, standard: target !== "talto"
  });

  /**
   * 実際に使う形式を決めます。「自動判定」のときは、書式の情報があればそれを、無ければ本文欄の文字から推定します。
   */
  function effectiveFormat() {
    const chosen = el.format.value;
    if (chosen !== "auto") return chosen;
    if (attached?.documents) return attached.documents[0].format;
    if (attached?.kind === "docx") return "docx";
    if (attached?.kind === "paste") return "html";
    return detectFormat(el.source.value);
  }
  /** 文字だけの原稿の形式を、いまの貼り付け先の決まりで推定します。 */
  function detectFormat(text) {
    return TaltoMarkdown.detectFormat(text, { target });
  }

  /**
   * 変換に渡す原稿の文字（Markdown・HTMLなど）と、読込時の注意を返します。
   * 形式に HTML を選んでいて書式の情報があるときは、本文欄の文字ではなく書式の情報を使います。
   */
  function effectiveSource(format) {
    if (attached?.kind === "docx" && (format === "docx" || format === "html")) {
      const converted = window.TaltoDocx.toHtml(attached.model, docxOptions());
      return { text: converted.html, warnings: converted.warnings };
    }
    if (attached?.kind === "paste" && format === "html") return { text: attached.html, warnings: [] };
    return { text: el.source.value, warnings: [] };
  }

  /**
   * 書式付きの貼り付けを書式の情報として使うかを決めます。
   * 見出し・太字などの書式がHTMLにあり、文字の側が Markdown などの記法に見えないときに使います。
   * （エディタから Markdown の原稿をコピーすると、色付けのHTMLが付くことがあるため。その場合は文字を記法として読む）
   * 見出しを付けた Word・Googleドキュメントの文章だけは、記法に見える文字があっても使います。
   */
  function shouldUseRichPaste(html, text) {
    // 本文や関係のない属性に同じ文字があっても間違えないよう、HTMLを読み取って、要素と style で確かめます。
    const page = new DOMParser().parseFromString(html, "text/html");
    const has = (selector) => Boolean(page.querySelector(selector));
    const styled = (pattern) => Array.from(page.querySelectorAll("[style]")).some((element) => pattern.test(element.getAttribute("style")));
    const google = has('[id^="docs-internal-guid"]');
    const word = has('[style*="mso-"], [class^="Mso"]');
    // 見出しを付けた Word・Googleドキュメントの文章は、本文に記法のような文字（[[…]]・**…** など）があっても書式付きとして読みます。
    // 1か所あるだけで、文書全体の見出しと太字を捨てないためです。見出しを記法（# 見出し、[chapter:…]）で書いた原稿は、下の判定に進みます。
    const headings = "h1,h2,h3,h4,h5,h6";
    if ((google || word) && has(headings) && !/^ {0,3}#{1,6}[ \t]+\S|^[^\S\n]*\[(?:chapter:[^\]\n]+|newpage)\]/m.test(text)) return true;
    // Googleドキュメントは、書式が無くても全体を <b id="docs-internal-guid-…"> で包みます。これは書式に数えません。
    const tags = has(`${headings},strong,b:not([id^="docs-internal-guid"]),em,i,u,s,del,strike,blockquote,ul,ol,li,table`)
      // Wordの文書は、リストの記号・ルビ・傍点・画像・リンクだけでも書式に数えます。文字の側には入らず、黙って消えてしまうためです。
      || (word && (has("ruby,img,a[href]") || styled(/mso-list:\s*ignore|font-emphasize:\s*(?!none)\w/i)));
    const styles = styled(/font-weight:\s*(?:bold|[6-9]00)|text-decoration[^;]{0,60}underline|font-style:\s*italic/i);
    if (!google && !tags && !styles) return false;
    // Wordなどの文書のリストは、文字の側では「1.（タブ）項目」のように番号や記号が行頭に入ります。
    // これを Markdown と読むと見出しや太字まで消えるため、文書からのコピーでは行頭の番号と記号を判定に使いません（「- [ ]」は使う）。
    // 場面の区切りに打った「* * *」だけの行も、同じ理由で外します。
    // コードとして表示している画面（エディタなど）からのコピーは、太字などのタグがあっても文書とみなしません。
    const code = !google && (has("pre") || styled(/white-space:\s*pre(?!-)/i));
    const fromDocument = (tags && !code) || (google && styles);
    const plain = fromDocument ? text.replace(/^[ \t]*([-*+])(?:[ \t]+\1)+[ \t]*$/gm, "").replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?![ \t]|\[[ xX]\])/gm, "") : text;
    return detectFormat(plain) === "text";
  }

  // ===== 3. 形式別のサンプル原稿 =====
  const sampleStyles = [["通常", []], ["太字", ["bold"]], ["下線", ["underline"]], ["太字＋下線", ["bold", "underline"]]];
  const sampleBlockTypes = [["h1", "見出し1"], ["h2", "見出し2"], ["h3", "見出し3"], ["blockquote", "引用"], ["p", "本文"]];

  /**
   * サンプル文字へ、現在選択中の太字・下線の記号を付けます。
   * 前後同一、前後別、行頭だけ、行末だけの4方式をここで吸収します。
   */
  function sampleMarker(text, type) {
    const config = markerConfig(type);
    if (config.mode === "pair") return config.startMarker && config.endMarker ? `${config.startMarker}${text}${config.endMarker}` : text;
    if (!config.marker) return text;
    if (config.mode === "start") return `${config.marker}${text}`;
    if (config.mode === "end") return `${text}${config.marker}`;
    return `${config.marker}${text}${config.marker}`;
  }

  /** 太字と下線の組み合わせを、内側から順に記号へ変換します。 */
  function decoratedMarkdownSample(text, styles) {
    let value = text;
    if (styles.includes("underline")) value = sampleMarker(value, "underline");
    if (styles.includes("bold")) value = sampleMarker(value, "bold");
    return value;
  }

  /** 標準Markdown系で比較に使う、全表示パターンのサンプル原稿を作ります。 */
  function markdownSampleSource() {
    const prefixes = { h1: "# ", h2: "## ", h3: "### ", blockquote: "> ", p: "" };
    return sampleBlockTypes.flatMap(([type, label]) => sampleStyles.map(([style, styles]) =>
      `${prefixes[type]}${decoratedMarkdownSample(`${label}：${style}`, styles)}`
    )).join("\n\n");
  }

  /** Obsidian固有の書き方を含むサンプル原稿を作ります。貼り付け先によって結果が変わる書き方も含めます。 */
  function obsidianSampleSource() {
    return [
      "---\nsample: true\n---",
      "%% このコメントは変換結果から除外されます %%",
      "<!-- このHTMLコメントも除外されます -->",
      markdownSampleSource(),
      "## いろいろな書き方",
      "#### 見出し4",
      "__アンダースコアによる太字__",
      "文中の _斜体_（snake_case のような単語内の _ はそのまま）",
      "*行全体の斜体*",
      "~~打消し~~",
      "> [!note]+ Calloutタイトル\n> Callout本文",
      "- 箇条書き\n- 別の箇条書き\n- さらに別の箇条書き",
      "1. 番号付きリスト\n2. 二番目",
      "- [ ] 未完了タスク\n- [x] 完了タスク",
      "`インラインコード`",
      "```text\nコードブロック\n```",
      "| 列1 | 列2 |\n| --- | --- |\n| セル1 | セル2 |",
      "[[フォルダ/リンク先|内部リンクの表示名]]",
      "[外部リンク](https://example.com/)",
      "![[sample.png|300]]",
      "<u>HTMLのuタグによる下線</u>",
      "HTMLのbrタグ<br>による改行",
      "[ NPC1 ] はそのまま保持",
      "---"
    ].join("\n\n");
  }

  /** 対応するHTML要素を実際のタグで書いたサンプル原稿を作ります。 */
  function htmlSampleSource() {
    const combinations = sampleBlockTypes.flatMap(([type, label]) => sampleStyles.map(([style, styles]) => {
      let value = TaltoMarkdown.escapeHtml(`${label}：${style}`);
      if (styles.includes("underline")) value = `<u>${value}</u>`;
      if (styles.includes("bold")) value = `<strong>${value}</strong>`;
      return `<${type}>${value}</${type}>`;
    }));
    return [...combinations,
      "<h2>いろいろな要素</h2>",
      "<h4>見出し4</h4>",
      "<p>段落内の<br>改行</p>",
      "<p><strong>strongによる太字</strong> / <b>bによる太字</b> / <u>uによる下線</u></p>",
      "<p>文中の<em>em</em>と<i>i</i></p>",
      "<p><em>段落全体がem</em></p>",
      "<p><s>s</s> / <del>del</del></p>",
      "<p><a href=\"https://example.com/\">リンク文字</a></p>",
      "<ul><li>箇条書き1</li><li>箇条書き2</li></ul>",
      "<ol><li>番号付き1</li><li>番号付き2</li></ol>",
      "<table><tr><th>見出しセル</th><th>見出しセル</th></tr><tr><td>セル1</td><td>セル2</td></tr></table>",
      "<pre>コードブロック</pre>",
      "<p><img src=\"sample.png\" alt=\"サンプル画像\"></p>",
      "<p><span style=\"font-weight:700\">spanの太字</span> / <span style=\"text-decoration:underline\">spanの下線</span></p>",
      "<!-- HTMLコメントは表示されません -->"
    ].join("\n");
  }

  /** pixiv小説の書き方で再現できる範囲を示すサンプル原稿を作ります。 */
  function pixivSampleSource() {
    return [
      "[chapter:見出し1：通常]",
      "本文：通常",
      "[b:本文：太字]",
      "[i:本文：斜体]",
      "[[rb:漢字 > かんじ]]のルビ",
      "[[emphasismark:本文：傍点 > ・]]",
      "[newpage]",
      "[[jumpuri:外部リンク > https://example.com/]]"
    ].join("\n\n");
  }

  /** 選択中の形式に合うサンプルを返します。自動判定ではいちばん多くの書き方を含む Obsidian のサンプルを使います。 */
  function sampleSource(format) {
    if (format === "html") return htmlSampleSource();
    if (format === "pixiv") return pixivSampleSource();
    if (format === "text") return "本文：通常\n\nプレーンテキストでは見出し・太字・下線を記号から読み取りません。";
    if (format === "commonmark" || format === "gfm") return markdownSampleSource();
    return obsidianSampleSource();
  }

  /**
   * 「対応する書式」の中身を作ります。TALTO 用モードでは形式カタログの対応表、
   * 汎用モードでは標準の書式のまま残すことを短く示します。説明文は format-catalog.js にあります。
   */
  function updateFormatHelp() {
    const format = effectiveFormat();
    el.docxSettings.hidden = attached?.documents
      ? !["auto", "html"].includes(el.format.value) || !attached.documents.some(doc => doc.model)
      : format !== "docx";
    el.formatHelp.replaceChildren();
    if (target === "standard") {
      const note = document.createElement("p");
      note.className = "hint";
      note.textContent = "見出し・太字・下線・斜体・打消し・引用・リスト・表・コード・リンク・区切り線に対応。ルビは「本文（よみ）」、画像は「【画像：…】」に変換します。";
      el.formatHelp.append(note);
      return;
    }
    if (el.format.value === "auto" && attached?.documents?.some(doc => doc.format !== format)) {
      const note = document.createElement("p");
      note.className = "hint";
      note.textContent = "自動判定はファイルごと。形式を選ぶと全件に適用します。";
      el.formatHelp.append(note);
      return;
    }
    const description = formatDescriptions[format] || formatDescriptions.obsidian;
    const group = document.createElement("section");
    group.className = "format-help-group identifiers";
    const hasOfficialMeaning = description.identifiers.some((row) => row.length === 3);
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const text of hasOfficialMeaning ? ["書き方", "本来の意味", "TALTO用の結果"] : ["原稿上の書き方", "TALTO用の結果"]) {
      const cell = document.createElement("th"); cell.scope = "col"; cell.textContent = text; headRow.append(cell);
    }
    head.append(headRow); table.append(head);
    const body = document.createElement("tbody");
    for (const rowData of description.identifiers) {
      const row = document.createElement("tr");
      for (const text of rowData) { const cell = document.createElement("td"); cell.textContent = text; row.append(cell); }
      body.append(row);
    }
    table.append(body); group.append(table);
    if (description.references?.length) {
      const references = document.createElement("p");
      references.className = "official-references";
      references.append("公式案内：");
      description.references.forEach(([text, href], index) => {
        if (index) references.append("・");
        const link = document.createElement("a");
        link.href = href; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = text.replace(/^.+：/, "");
        references.append(link);
      });
      group.append(references);
    }
    el.formatHelp.append(group);
  }

  // ===== 4. 書式の記号・テーマ・通知 =====
  const markerModeFor = (type) => markerModeInputs.find((input) => input.dataset.markerMode === type && input.checked)?.value || "wrap";

  /** 記号の方式に応じて、1個入力欄と前後2個の入力欄を切り替えます。 */
  function updateMarkerInputVisibility(type) {
    const isPair = markerModeFor(type) === "pair";
    document.querySelector(`[data-single-marker="${type}"]`).hidden = isPair;
    document.querySelector(`[data-pair-markers="${type}"]`).hidden = !isPair;
  }

  /** 画面に入力された記号の設定を、変換処理が受け取れる一つのオブジェクトへまとめます。 */
  function markerConfig(type) {
    return {
      marker: el[`${type}Marker`].value,
      startMarker: el[`${type}StartMarker`].value,
      endMarker: el[`${type}EndMarker`].value,
      mode: markerModeFor(type)
    };
  }

  /** テーマ選択を実際の明暗へ解決し、CSSが参照するdata属性へ反映します。 */
  function applyTheme(value) {
    const theme = ["system", "dark"].includes(value) ? value : "light";
    const resolved = theme === "system" ? (themeMedia.matches ? "dark" : "light") : theme;
    el.themeMode.value = theme;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.resolvedTheme = resolved;
    document.documentElement.dataset.palette = el.palette.value;
    el.themeColor.content = getComputedStyle(document.documentElement).getPropertyValue("--band").trim();
  }

  /** テーマを適用し、必要な場合だけ次回起動用にブラウザへ保存します。 */
  function setTheme(value, shouldSave = true) {
    applyTheme(value);
    if (!shouldSave) return;
    try { localStorage.setItem(themeStorageKey, el.themeMode.value); } catch { /* 保存できない環境でも表示切替は続ける */ }
  }

  /** 前回のテーマ設定を復元します。初回や保存が読めない環境では白磁と朱のライトを使います。 */
  function restoreTheme() {
    let saved;
    try { saved = localStorage.getItem(themeStorageKey); } catch { /* ライトを使う */ }
    try { el.palette.value = localStorage.getItem(paletteStorageKey); } catch { /* 初期配色を使う */ }
    if (!el.palette.value) el.palette.selectedIndex = 0;
    applyTheme(saved);
  }

  /** 画面下部の一時メッセージを表示します。エラー時は見分けられる色も付けます。 */
  function setStatus(message, isError = false) {
    clearTimeout(statusTimer);
    el.status.textContent = message;
    el.status.classList.toggle("error", isError);
    el.status.hidden = !message;
    if (message && (!busy || isError)) statusTimer = setTimeout(() => { el.status.hidden = true; }, 6000);
  }

  /** 原稿欄の近くへ、読込結果などの案内を表示します。 */
  function setSourceFeedback(message, isError = false, announceOnly = false) {
    el.sourceFeedback.textContent = message;
    el.sourceFeedback.classList.toggle("sr-only", announceOnly);
    el.sourceFeedback.classList.toggle("error", isError);
    el.sourceFeedback.hidden = !message;
  }

  /** 書式の情報を使っているときだけ、その旨を本文欄の前に示します。 */
  function updateAttachedNote() {
    attachedText = attached ? el.source.value : "";
    if (attached) droppedAttached = null;
    renderOrder();
    const message = attached?.documents
      ? (attached.documents.some(doc => doc.model)
        ? "本文を編集すると並べ替えとWordの書式が解除されます。"
        : "本文を編集すると並べ替えができなくなります。")
      : attached?.kind === "docx"
      ? `「${attached.name}」の書式を使っています。編集すると書式が外れます。`
      : attached?.kind === "paste"
        ? "貼り付けた書式を使っています。編集すると書式が外れます。"
        : "";
    el.attachedNote.classList.toggle("order-warning", Boolean(attached?.documents));
    el.attachedNote.textContent = message;
    el.attachedNote.hidden = !message;
  }

  /** 書式の情報を外し、本文欄の文字だけの原稿に戻します。keep のときは、元に戻す操作で戻せるよう控えを残します。 */
  function dropAttached({ keep = false } = {}) {
    droppedAttached = keep && attached ? { attached, text: keep } : null;
    if (!attached) return;
    attached = null;
    updateAttachedNote();
  }

  /** 自動判定の結果を形式欄の下に示します。利用者が形式を選んでいるときは出しません。 */
  function updateFormatDetected() {
    const hasSource = Boolean(el.source.value.trim());
    if (el.format.value !== "auto" || !hasSource) {
      el.formatDetected.textContent = "";
      el.formatDetected.hidden = true;
      return;
    }
    const format = effectiveFormat();
    if (attached?.documents) {
      const formats = new Set(attached.documents.map(doc => formatLabels[doc.format]));
      el.formatDetected.textContent = "ファイルごとに判定：" + [...formats].join("、");
      el.formatDetected.hidden = false;
      return;
    }
    const label = attached?.kind === "paste" && format === "html" ? formatLabels.paste : formatLabels[format];
    el.formatDetected.textContent = `判定：${label}`;
    el.formatDetected.hidden = false;
  }

  // ===== 5. コピー形式の表示 =====
  function copyButtonLabel() {
    return { rich: "書式付きでコピー", plain: "テキストをコピー", html: "HTMLをコピー" }[el.copyFormat.value] || "書式付きでコピー";
  }

  /**
   * 文字が変わるときだけ書き換えます。設定欄の値はボタンを押し下げた瞬間に確定して再変換が走るため、
   * 同じ文字でも差し替えると、Safari では押している途中の要素が入れ替わり、そのクリックが無視されます。
   */
  function setButtonText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function updateCopyButtonLabel() {
    setButtonText(el.copyResultText, copyButtonLabel());
  }

  /** 以前のコピー結果を消し、現在の操作結果と取り違えないようにします。 */
  function clearCopyFeedback() {
    el.copyFeedback.hidden = true;
    el.copyFeedback.textContent = "";
    el.copyFeedback.classList.remove("error");
    updateCopyButtonLabel();
  }

  /** コピーの成功・失敗をボタンの近くへ知らせます。 */
  function showCopyFeedback(message, isError = false) {
    el.copyFeedback.textContent = message;
    el.copyFeedback.classList.toggle("error", isError);
    el.copyFeedback.hidden = false;
    updateCopyButtonLabel();
    updateMobileAction();
  }

  /** 貼り付け先と端末に合わせて、貼り付けの操作を案内します。 */
  function updatePasteHint() {
    const place = target === "talto" ? "TALTOの本文欄" : "貼り付け先";
    el.pasteHintText.textContent = isMobileDevice
      ? `${place}を長押し →「${device === "android" ? "貼り付け" : "ペースト"}」。`
      : `${place}へ Ctrl+V（Macは⌘V）。`;
  }

  // ===== 6. 設定の要約・保存・復元 =====
  /** 閉じた設定欄でも有効項目が分かるよう、短い要約を再計算します。 */
  function updateSettingSummaries() {
    const bold = [el.boldH1, el.boldH2, el.boldH3].filter((input) => input.checked).length;
    const underlined = [el.underlineH1, el.underlineH2, el.underlineH3, el.underlineNote, el.underlineBody].filter((input) => input.checked).length;
    const listStyles = [el.listPrefixBold, el.listPrefixUnderline, el.listContentBold, el.listContentUnderline].filter((input) => input.checked).length;
    const enabledInputs = [el.removeFirstHeading, el.removeHorizontalRules, ...(target === "talto" ? [el.italicAsNote] : [])];
    const enabled = enabledInputs.filter((input) => input.checked).length;
    const spacingValues = mode === "unified"
      ? [count(el.allBefore.value), count(el.allAfter.value)]
      : spacingTypes.slice(1).flatMap((type) => [count(el[`${type}Before`].value), count(el[`${type}After`].value)]);
    el.spacingSettingsSummary.textContent = mode === "unified"
      ? (spacingValues.some(Boolean) ? `前${spacingValues[0]}行・後${spacingValues[1]}行` : "追加なし")
      : "種類別";
    el.headingSettingsSummary.textContent = bold || underlined ? `太字${bold}・下線${underlined}` : "追加書式なし";
    const marker = el.listMarker.value;
    // 空白を記号（␠）で示すと小さく潰れて読めないため、末尾の空白は「＋空白」と言葉で添える
    const markerBody = marker.trimEnd();
    const trailingSpaces = marker.length - markerBody.length;
    const spaceLabel = trailingSpaces === 0 ? "" : trailingSpaces === 1 ? "＋空白" : `＋空白${trailingSpaces}文字`;
    const markerLabel = marker === "" ? "冒頭なし" : markerBody === "" ? `冒頭に空白${marker.length}文字` : `冒頭「${markerBody}」${spaceLabel}`;
    el.listSettingsSummary.textContent = listStyles ? `${markerLabel}・書式${listStyles}件` : markerLabel;
    const underlineMode = markerModeFor("underline");
    const underlineMarker = el.underlineMarker.value || "無効";
    const underlinePair = `${el.underlineStartMarker.value || "無効"}文字${el.underlineEndMarker.value || "無効"}`;
    el.markerSettingsSummary.textContent = `下線 ${underlineMode === "wrap" ? `${underlineMarker}文字${underlineMarker}` : underlineMode === "pair" ? underlinePair : underlineMode === "start" ? `${underlineMarker} 行頭` : `行末 ${underlineMarker}`}`;
    el.conversionSettingsSummary.textContent = el.disableSizeLimits.checked ? `${enabled}件有効・容量制限解除中` : `${enabled}件有効`;
    el.sizeLimitWarning.hidden = !el.disableSizeLimits.checked;
  }

  /** 画面の設定値だけをJSON化できる形へ集めます。原稿本文は含めません。 */
  function settingsData() {
    const values = Object.fromEntries(spacingTypes.flatMap((type) => ["Before", "After"].map((side) => {
      const id = `${type}${side}`;
      return [id, count(el[id].value)];
    })));
    return {
      app: "unofficial-talto-migration-helper", version: 3, appVersion, mode, target, format: el.format.value,
      titlePlacement: el.titlePlacement.value, values, consecutiveHeadingSpacing: count(el.consecutiveHeadingSpacing.value), listMarker: el.listMarker.value,
      markers: Object.fromEntries(markerTypes.map((type) => [type, markerConfig(type)])),
      toggles: Object.fromEntries(toggleIds.map((id) => [id, el[id].checked])),
      open: { spacing: el.spacingSettings.open, heading: el.headingSettings.open, list: el.listSettings.open, marker: el.markerSettings.open, conversion: el.conversionSettings.open }
    };
  }

  /** 保存済み設定を画面へ戻します。欠けた値は現在の既定値を維持します。 */
  function applySettingsData(saved) {
    if (!saved || ![1, 2, 3].includes(saved.version)) throw new Error("このツールの設定ファイルとして認識できません。");
    if (saved.version >= 2 && saved.app !== "unofficial-talto-migration-helper") throw new Error("別のアプリの設定ファイルです。");
    // 型や範囲が合わない項目が 1 つでもあれば、既存の設定を一切変えずに止めます（一部だけ適用された中途半端な状態を作らないため）。
    const problems = window.TaltoSettingsSchema.validate(saved);
    if (problems.length) throw new Error(window.TaltoSettingsSchema.describeProblems(problems));
    mode = saved.mode === "custom" ? "custom" : "unified";
    // v1.x の設定ファイルには target が無く、すべて TALTO 向けでした。
    if (saved.target === "standard" || saved.target === "talto") target = saved.target;
    else if (saved.version < 3) target = "talto";
    // v1.x の「Word」は、v2.0.0 では自動判定がファイルの種類で見分けます。
    if (["auto", "text", "commonmark", "gfm", "obsidian", "pixiv", "html"].includes(saved.format)) el.format.value = saved.format;
    else if (saved.format === "docx") el.format.value = "auto";
    if (["start", "everyPage"].includes(saved.titlePlacement)) el.titlePlacement.value = saved.titlePlacement;
    for (const input of modeInputs) input.checked = input.value === mode;
    for (const type of spacingTypes) for (const side of ["Before", "After"]) {
      const id = `${type}${side}`;
      if (saved.values?.[id] !== undefined) el[id].value = String(count(saved.values[id]));
    }
    el.consecutiveHeadingSpacing.value = String(count(saved.consecutiveHeadingSpacing));
    if (typeof saved.listMarker === "string") el.listMarker.value = saved.listMarker;
    for (const type of markerTypes) {
      if (typeof saved.markers?.[type]?.marker === "string") el[`${type}Marker`].value = saved.markers[type].marker;
      if (typeof saved.markers?.[type]?.startMarker === "string") el[`${type}StartMarker`].value = saved.markers[type].startMarker;
      if (typeof saved.markers?.[type]?.endMarker === "string") el[`${type}EndMarker`].value = saved.markers[type].endMarker;
      const savedMode = ["wrap", "pair", "start", "end"].includes(saved.markers?.[type]?.mode) ? saved.markers[type].mode : "wrap";
      for (const input of markerModeInputs.filter((item) => item.dataset.markerMode === type)) input.checked = input.value === savedMode;
      updateMarkerInputVisibility(type);
    }
    for (const id of toggleIds) if (typeof saved.toggles?.[id] === "boolean") el[id].checked = saved.toggles[id];
    el.spacingSettings.open = saved.open?.spacing === true;
    el.headingSettings.open = saved.open?.heading === true;
    el.listSettings.open = saved.open?.list === true;
    el.markerSettings.open = saved.open?.marker === true;
    el.conversionSettings.open = saved.open?.conversion === true;
    customInitialized = mode === "custom" || spacingTypes.slice(1).some((type) => count(el[`${type}Before`].value) || count(el[`${type}After`].value));
    el.unifiedSpacing.hidden = mode !== "unified";
    el.customSpacing.hidden = mode !== "custom";
    applyTarget();
  }

  /** 設定をブラウザ内へ保存します。保存禁止環境でも変換自体は止めません。 */
  function saveSettings() {
    try { localStorage.setItem(storageKey, JSON.stringify(settingsData())); }
    catch { /* The converter still works when browser storage is unavailable. */ }
  }

  /** 起動時に前回設定を読み込みます。壊れたデータは無視して既定値で続行します。 */
  function restoreSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (saved) applySettingsData(saved);
    } catch { /* Ignore invalid or unavailable local settings. */ }
  }

  // ===== 7. 作業画面、変換、プレビュー =====
  /** ホーム画面と変換画面を切り替えます。 */
  function setView(view) {
    const isHome = view === "home";
    setStatus("");
    document.body.dataset.view = isHome ? "home" : "helper";
    el.homeView.hidden = !isHome;
    el.appView.hidden = isHome;
    updateMobileAction();
    window.scrollTo({ top: 0, behavior: "auto" });
    if (isHome) {
      document.getElementById("startLabel").textContent = el.source.value ? "原稿に戻る" : "変換を始める";
      return;
    }
    setStep("source");
    // PCではそのまま貼り付けられるようにする。タッチ端末ではキーボードを勝手に開かない。
    if (window.matchMedia("(min-width: 901px) and (pointer: fine)").matches) el.source.focus({ preventScroll: true });
    else document.getElementById("sourceHeading").focus({ preventScroll: true });
  }

  /** 貼り付け先の選択を画面へ反映します（TALTO用だけの設定の表示、案内文）。 */
  function applyTarget() {
    for (const input of targetInputs) input.checked = input.value === target;
    document.body.dataset.target = target;
    // 自動判定は貼り付け先で変わることがあるため、読み込み済みの原稿も判定し直す。
    for (const doc of attached?.documents || []) if (doc.detected) doc.format = detectFormat(doc.text);
    updatePasteHint();
  }

  /** 貼り付け先を切り替えて、変換をやり直します。 */
  function setTarget(next) {
    target = next === "talto" ? "talto" : "standard";
    applyTarget();
    saveSettings();
    convert();
  }

  /**
   * 画面全体の設定を、converter.jsへ渡す一つの変換オプションへ組み立てます。
   * 空行・見出しの太字と下線・箇条書きの記号・行全体の斜体の注釈化は、TALTO用モードだけで使います。
   */
  function options() {
    const base = {
      target, title: "", firstH1AsTitle: false, frontmatterStarts: [0],
      removeFirstHeading: el.removeFirstHeading.checked, removeHorizontalRules: el.removeHorizontalRules.checked,
      inlineMarkers: Object.fromEntries(markerTypes.map((type) => [type, markerConfig(type)]))
    };
    if (target !== "talto") return base;
    return {
      ...base,
      includeLeadingSpacing: el.includeLeadingSpacing.checked,
      includeTrailingSpacing: el.includeTrailingSpacing.checked,
      italicAsNote: el.italicAsNote.checked,
      consecutiveHeadingSpacing: count(el.consecutiveHeadingSpacing.value),
      boldHeadings: { h1: el.boldH1.checked, h2: el.boldH2.checked, h3: el.boldH3.checked },
      underlineBlocks: {
        h1: el.underlineH1.checked, h2: el.underlineH2.checked, h3: el.underlineH3.checked,
        note: el.underlineNote.checked, body: el.underlineBody.checked
      },
      listMarker: el.listMarker.value,
      listPrefixBold: el.listPrefixBold.checked, listPrefixUnderline: el.listPrefixUnderline.checked,
      listContentBold: el.listContentBold.checked, listContentUnderline: el.listContentUnderline.checked,
      spacingMode: mode,
      spacing: Object.fromEntries(spacingTypes.map((type) => [type, {
        before: count(el[`${type}Before`].value), after: count(el[`${type}After`].value)
      }]))
    };
  }

  /** スマホ下部の固定ボタンを、現在の手順に合う次の操作へ更新します。 */
  function updateMobileAction(temporaryLabel = "") {
    const isPreview = document.body.dataset.step === "preview";
    setButtonText(el.mobileActionText, temporaryLabel || (isPreview ? copyButtonLabel() : "確認へ"));
    // コピーは移動ではないので矢印を付けない
    setButtonText(el.mobileAction.lastElementChild, isPreview ? "" : "→");
    el.mobileAction.disabled = isPreview ? !result.html : !el.source.value.trim();
  }

  /** スマホ表示の3手順を切り替えます。 */
  function setStep(step) {
    document.body.dataset.step = step;
    for (const button of stepButtons) {
      if (button.dataset.stepTarget === step) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    }
    updateMobileAction();
    // スマホでは工程ごとにカードを切り替えるため、新しいカードの先頭から読めるよう最上部へ戻します。
    if (window.matchMedia("(max-width: 900px)").matches) window.scrollTo({ top: 0, behavior: "auto" });
  }

  /**
   * 変換して確認の工程へ進みます（固定ボタンと Ctrl+Enter で共通）。
   * 隠れた本文欄や固定ボタンにフォーカスを残さず、結果の見出しへ移します（読み上げ・キーボードで先頭から読めるように）。
   */
  function goToPreview() {
    if (busy || !el.source.value.trim() || !convert()) return;
    setStep("preview");
    document.getElementById("previewHeading").focus({ preventScroll: true });
  }

  /** 最新の変換結果を安全なプレビューへ反映し、警告や件数も更新します。 */
  function render() {
    const hasSource = Boolean(el.source.value.trim());
    // 原稿が空の間は、使えない案内（表示幅の切替・目安の注記・貼り付け案内・原稿を消す）を見せない。
    document.body.toggleAttribute("data-source-empty", !hasSource);
    el.sourceCount.textContent = `${el.source.value.length.toLocaleString()}文字`;
    el.tryExample.hidden = Boolean(el.source.value) || !["auto", "commonmark", "gfm", "obsidian"].includes(el.format.value);
    // 原稿があるのに本文が残らないときは、空白のままにせず知らせる。
    el.emptyPreview.hidden = Boolean(result.html);
    el.emptyPreview.firstElementChild.textContent = !hasSource ? "原稿の入力待ち"
      : (result.headingOnly ? "「先頭の見出しを除外」がオンのため、" : "") + "コピーする本文がありません。";
    el.preview.innerHTML = result.html;
    el.resultCount.textContent = hasSource
      ? `本文 ${result.plainText.replace(/\n/g, "").length.toLocaleString()}文字 · 画像 ${result.images.length}件`
      : "";
    el.copyResult.disabled = !result.html;
    refreshManualCopy();
    renderWarnings(result.warnings);
    updateFormatDetected();
    updateFormatHelp();
    updateSettingSummaries();
    for (const sync of stepperUpdates) sync();
    updateCopyButtonLabel();
    updateMobileAction();
  }

  /** 変換メモの一覧を描き直します。 */
  function renderWarnings(warnings) {
    el.warnings.replaceChildren();
    for (const warning of warnings) {
      const item = document.createElement("li");
      item.textContent = warning;
      el.warnings.append(item);
    }
    el.warningDetails.hidden = !warnings.length;
    el.warningSummary.textContent = `変換メモ · ${warnings.length}件`;
  }

  /**
   * 現在の原稿と形式を読み、対応する変換関数を呼ぶ中心処理です。
   */
  function convert(preserveCopyFeedback = false) {
    el.titlePlacement.closest(".field").hidden = !el.includeTitle.checked && !el.includeSubtitle.checked;
    clearTimeout(conversionTimer);
    if (!preserveCopyFeedback) clearCopyFeedback();
    try {
      const settings = options();
      const format = effectiveFormat();
      const source = effectiveSource(format);
      if (!el.source.value.trim()) result = { title: "", html: "", plainText: "", warnings: [], images: [] };
      else {
        const run = (current) => attached?.documents ? convertCollection(attached.documents, current) : convertPart(source.text, format, current);
        result = run(settings);
        // 見出しの除外が原因で空になったかは、除外せずに変換し直して確かめる（空のときだけ）。
        if (!result.html && settings.removeFirstHeading) result.headingOnly = Boolean(run({ ...settings, removeFirstHeading: false }).html);
      }
      if (source.warnings.length) result.warnings.push(...source.warnings);
      render();
      return true;
    } catch (error) {
      result = { title: "", html: "", plainText: "", warnings: [], images: [] };
      render();
      const message = `変換できませんでした：${error.message}`;
      showCopyFeedback(message, true);
      setStatus(message, true);
      return false;
    }
  }

  // ===== 8. 原稿の読込（貼り付け・ファイル） =====
  /**
   * 本文欄への貼り付けを調べます。書式付きの内容を、空の本文欄（または全体を選んだ本文欄）へ貼ったときだけ、
   * 書式の情報として持ちます。それ以外はブラウザの通常の貼り付けに任せます。
   */
  function handleSourcePaste(event) {
    if (el.source.readOnly) return event.preventDefault();
    const data = event.clipboardData;
    if (!data) return;
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    const replacesAll = !el.source.value.trim() || (el.source.selectionStart === 0 && el.source.selectionEnd === el.source.value.length);
    if (!replacesAll || !shouldUseRichPaste(html, text)) return;
    const sizeCheck = TaltoMarkdown.checkImportSize([{ name: "貼り付けた内容", size: new Blob([html]).size }], "files", el.disableSizeLimits.checked);
    if (!sizeCheck.allowed) {
      setSourceFeedback(`貼り付けた書式の情報が${formatMegabytes(sizeCheck.actual)}あり、上限10MBを超えたため、文字だけを貼り付けました。書式も使う場合は、設定の「変換オプション」で容量の制限を解除してください。`, true);
      return;
    }
    const converted = TaltoMarkdown.normalizeHtml(html, { target: "standard" });
    event.preventDefault();
    attached = { kind: "paste", html };
    // Wordの文字の側には、変更履歴で消した文や、読めない記号（箇条書きの専用フォント）が残ります。
    // 本文欄を直すとそれが原稿に戻ってしまうため、Wordのときは書式を読み取った結果の文字を入れます。
    el.source.value = converted.fromWord || !text ? converted.plainText : text;
    el.format.value = "auto";
    updateAttachedNote();
    setSourceFeedback("");
    convert();
  }

  /** 選んだファイル（1つ）の種類を拡張子から決めます。対応しない種類は null です。 */
  const fileKind = (name) => /\.docx$/i.test(name) ? "docx" : /\.html?$/i.test(name) ? "html" : /\.(?:md|markdown|txt)$/i.test(name) ? "text" : null;

  /** 形式の混在時も原稿ごとに変換し、先頭見出しの除外は全体で一度だけ適用する。 */
  function convertPart(text, format, settings) {
    if (format === "html" || format === "docx") return TaltoMarkdown.normalizeHtml(text, settings);
    if (format === "text") return TaltoMarkdown.parsePlainText(text, settings);
    if (format === "pixiv") return TaltoMarkdown.parsePixiv(text, settings);
    return TaltoMarkdown.parseMarkdown(text, { ...settings, markdownFlavor: format });
  }

  function convertCollection(documents, settings) {
    const partSettings = settings.target === "talto" ? { ...settings, deferSpacing: true } : settings;
    const parts = documents.filter(doc => doc.text.trim() || doc.model).map((doc, index) => {
      const format = el.format.value === "auto" ? doc.format : el.format.value;
      const word = doc.model && ["docx", "html"].includes(format)
        ? window.TaltoDocx.toHtml(doc.model, docxOptions()) : null;
      const part = convertPart(word ? word.html : doc.text, format,
        index ? { ...partSettings, removeFirstHeading: false } : partSettings);
      part.warnings = [...(word?.warnings || []), ...part.warnings].map(message => doc.path + "： " + message);
      return part;
    });
    if (partSettings.deferSpacing) return TaltoMarkdown.combineBlocks(parts, settings);
    return {
      title: parts[0]?.title || "",
      html: parts.map(part => part.html).filter(Boolean).join("\n"),
      plainText: parts.map(part => part.plainText).filter(Boolean).join("\n\n"),
      warnings: parts.flatMap(part => part.warnings),
      images: parts.flatMap(part => part.images)
    };
  }

  /** 親フォルダを改名しても同じ並びを使えるよう、選択したフォルダより下のパスを使う。 */
  function relativeName(file) {
    return file.webkitRelativePath?.replace(/^[^/]+\//, "") || file.name;
  }

  async function readDocument(file, override) {
    const path = relativeName(file);
    const kind = fileKind(file.name);
    if (kind === "docx") {
      if (file.size > 64 * 1024 * 1024) throw new Error("Word ファイルが絶対上限64MBを超えています。");
      const model = await window.TaltoDocx.extract(await file.arrayBuffer(), { sizeLimit: TaltoMarkdown.FILE_SIZE_LIMIT, override });
      const text = TaltoMarkdown.htmlToPlainText(window.TaltoDocx.toHtml(model, docxOptions()).html, true);
      return { path, model, text, format: "docx", bytes: model.expandedBytes };
    }
    const decoded = TaltoMarkdown.decodeTextBytes(await file.arrayBuffer(), { html: kind === "html" });
    const text = decoded.text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
    // 同じフォルダに置いた書式設定を原稿に混ぜない。
    if (/\.txt$/i.test(path) && text.trimStart().startsWith("{")) {
      let data;
      try { data = JSON.parse(text); } catch { /* 通常の原稿 */ }
      if (data?.app === "unofficial-talto-migration-helper" && data.version) return null;
    }
    return { path, text, format: kind === "html" ? "html" : detectFormat(text), detected: kind !== "html", bytes: file.size };
  }

  async function loadFiles(input, folder = false) {
    if (!input.length || busy) return;
    const selected = Array.from(input);
    const group = folder || selected.length > 1;
    const files = selected.filter(file => fileKind(file.name) && !(folder && file.name.startsWith("~$")));
    const override = el.disableSizeLimits.checked;
    try {
      if (!group && /\.doc$/i.test(selected[0].name)) throw new Error("旧 .doc は Word で .docx として保存し直してください。");
      if (!files.length) throw new Error("対応していない種類です。.docx / .md / .markdown / .html / .htm / .txt を選んでください。");
      if (new Set(files.map(relativeName)).size !== files.length) throw new Error("同名のファイルがあります。親フォルダを選ぶか、ファイル名を変更してください。");
      const byName = new Intl.Collator("ja", { numeric: true });
      files.sort((a, b) => byName.compare(relativeName(a), relativeName(b)));
      const size = TaltoMarkdown.checkImportSize(files.filter(file => fileKind(file.name) !== "docx"), "files", override);
      if (!size.allowed) {
        setSourceFeedback(size.fileName + "は" + formatMegabytes(size.actual) + "で、上限10MBを超えています。読み込む場合は、設定の「変換オプション」から「ファイル容量の制限を解除」をONにして、もう一度選んでください。", true);
        return;
      }
      const total = TaltoMarkdown.checkImportSize(files, "folder", override);
      if (!total.allowed) throw new Error("原稿の合計が上限100MBを超えています。");
      if (isMobileDevice && total.actual > mobileSizeWarning
        && !window.confirm("ファイルが" + formatMegabytes(total.actual) + "あります。スマートフォン・タブレットでは処理に時間がかかったり、画面が固まったりする可能性があります。\n読み込みますか？（元のファイルは変更されません）")) {
        setSourceFeedback("読み込みを中止しました。原稿を分割するか、PCでの読み込みをお試しください。");
        return;
      }
      const label = group ? files.length + "件のファイル" : "「" + files[0].name + "」";
      if (el.source.value.trim() && !window.confirm("今の原稿を" + label + "に置き換えますか？")) return;
      setBusy("ファイルを読み込んでいます…");
      el.source.readOnly = true;
      el.orderPanel.inert = true;
      el.clear.disabled = true;
      const documents = [];
      let expanded = 0;
      for (const file of files) {
        let doc;
        try { doc = await readDocument(file, override); }
        catch (error) { throw new Error(group ? relativeName(file) + "：" + error.message : error.message); }
        if (!doc) continue;
        expanded += doc.bytes;
        if (!override && expanded > TaltoMarkdown.FOLDER_SIZE_LIMIT) throw new Error("展開後の原稿の合計が上限100MBを超えています。");
        documents.push(doc);
      }
      if (!documents.length) throw new Error("書式設定は「設定の管理」の「読み込む」から開いてください。");
      droppedAttached = null;
      const first = documents[0];
      if (group) {
        el.orderPanel.open = true;
        el.format.value = "auto";
        showCollection(documents);
      } else {
        attached = first.model ? { kind: "docx", model: first.model, name: first.path } : null;
        el.source.value = first.text;
        el.format.value = fileKind(first.path) === "html" ? "html" : "auto";
        updateAttachedNote();
        convert();
      }
      const skipped = selected.length - documents.length;
      if (skipped) setSourceFeedback(documents.length + "件を読み込み、対象外の" + skipped + "件を除きました。");
      else if (group) setSourceFeedback("");
      else setSourceFeedback(label + "を読み込みました。", false, Boolean(first.model));
      setStatus("");
    } catch (error) {
      const message = "ファイルを読み込めませんでした：" + error.message;
      setSourceFeedback(message, true);
      setStatus(message, true);
    } finally {
      el.source.readOnly = false;
      el.orderPanel.inert = false;
      el.clear.disabled = false;
      clearBusy();
      el.fileInput.value = "";
      el.folderInput.value = "";
    }
  }

  function showCollection(documents) {
    attached = { kind: "collection", documents };
    el.source.value = documents.map(doc => doc.text).join("\n\n");
    updateAttachedNote();
    convert();
  }

  function renderOrder() {
    const docs = attached?.documents;
    el.orderPanel.hidden = !docs;
    el.orderList.replaceChildren();
    if (!docs) return;
    el.orderSummary.textContent = "ファイルの順番（" + docs.length + "件）";
    docs.forEach(({ path }, index) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.tabIndex = -1;
      name.textContent = path;
      row.append(name);
      for (const delta of [-1, 1]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "text-button";
        button.textContent = delta < 0 ? "↑" : "↓";
        button.setAttribute("aria-label", path + (delta < 0 ? " を上へ" : " を下へ"));
        const next = index + delta;
        button.disabled = !docs[next];
        button.addEventListener("click", () => {
          const reordered = docs.slice();
          [reordered[index], reordered[next]] = [docs[next], docs[index]];
          showCollection(reordered);
          const buttons = el.orderList.children[next].querySelectorAll("button");
          const same = buttons[delta < 0 ? 0 : 1];
          // 端まで移動した後、Enter の連打で逆方向に動かさない。
          (same.disabled ? el.orderList.children[next].querySelector("span") : same).focus();
          setSourceFeedback(path + " を" + (next + 1) + "番目に移動しました。", false, true);
        });
        row.append(button);
      }
      el.orderList.append(row);
    });
  }

  const orderApp = "talto-helper-order";
  async function importOrderFile(file) {
    const current = attached;
    if (!file || !current?.documents) return;
    try {
      if (file.size > 1024 * 1024) throw new Error("並び順ファイルは1MB以下にしてください。");
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      if (data?.app !== orderApp || data.version !== 1 || !Array.isArray(data.paths)
        || !data.paths.every(path => typeof path === "string" && path)
        || new Set(data.paths).size !== data.paths.length) throw new Error("並び順の設定ファイルを選んでください。");
      if (current !== attached || busy) return;
      const remaining = new Map(current.documents.map(doc => [doc.path, doc]));
      const sorted = [];
      for (const path of data.paths) {
        if (remaining.has(path)) sorted.push(remaining.get(path));
        remaining.delete(path);
      }
      if (!sorted.length) throw new Error("一致するファイル名がありません。対象の原稿を開いてください。");
      const missing = data.paths.length - sorted.length;
      showCollection([...sorted, ...remaining.values()]);
      setSourceFeedback("並び順を復元しました。" + (missing ? "見つからない原稿は" + missing + "件です。" : "")
        + (remaining.size ? "未登録の" + remaining.size + "件を末尾に追加しました。" : ""));
    } catch (error) {
      setSourceFeedback("並び順を読み込めませんでした：" + error.message, true);
    } finally { el.importOrder.value = ""; }
  }


  // ===== 9. 空行の設定 =====
  /** 共通の空行数を種類別設定へ複製し、カスタム調整の出発点を揃えます。 */
  function copyUnifiedToCustom() {
    for (const type of spacingTypes.slice(1)) {
      el[`${type}Before`].value = String(count(el.allBefore.value));
      el[`${type}After`].value = String(count(el.allAfter.value));
    }
    customInitialized = true;
  }

  const stepperUpdates = [];
  /** 空行数の増減ボタンを0〜10の範囲で使えるようにします。 */
  function initializeNumberSteppers() {
    for (const input of document.querySelectorAll('input[type="number"]')) {
      if (input.closest(".stepper-field")) continue;
      const label = input.getAttribute("aria-label") || document.querySelector(`label[for="${input.id}"]`)?.textContent.trim() || "数値";
      const field = document.createElement("div");
      field.className = "stepper-field";
      input.before(field);
      // 見た目と Tab の順を揃えるため、DOM も見た目どおりに並べます。
      // 通常は横一列の「− 入力 ＋」、種類別の表の中は 2 段（上に入力、下に − ＋）なので「入力 − ＋」。
      const makeButton = (direction, symbol, action) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = symbol;
        button.setAttribute("aria-label", `${label}を${action}`);
        button.addEventListener("click", () => {
          if (direction > 0) input.stepUp();
          else input.stepDown();
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        return button;
      };
      const decrease = makeButton(-1, "−", "減らす");
      const increase = makeButton(1, "＋", "増やす");
      stepperUpdates.push(() => {
        const value = count(input.value);
        const atMin = value <= Number(input.min);
        const atMax = value >= Number(input.max);
        if ((atMin && decrease === document.activeElement) || (atMax && increase === document.activeElement)) {
          input.focus({ preventScroll: true });
        }
        decrease.disabled = atMin;
        increase.disabled = atMax;
      });
      if (input.closest(".spacing-table")) field.append(input, decrease, increase);
      else field.append(decrease, input, increase);
    }
  }

  /** 空行設定を「すべて同じ」と「種類別」のどちらか一方へ切り替えます。 */
  function setMode(next) {
    mode = next;
    if (mode === "custom" && !customInitialized) copyUnifiedToCustom();
    el.unifiedSpacing.hidden = mode !== "unified";
    el.customSpacing.hidden = mode !== "custom";
    convert();
  }

  /** プレビューのPC幅・スマホ幅を切り替えます。実際の変換HTMLは変えません。 */
  function setDevice(previewDevice) {
    el.previewStage.dataset.device = previewDevice;
    el.previewDesktop.setAttribute("aria-pressed", String(previewDevice === "desktop"));
    el.previewMobile.setAttribute("aria-pressed", String(previewDevice === "mobile"));
  }

  // ===== 10. クリップボード =====
  // Supply the generated HTML explicitly so fallback copying cannot pick up
  // decorative preview CSS or drop the requested empty paragraphs.
  /**
   * Clipboard APIが使えないローカル環境向けの予備コピー処理です。
   * 一時要素を作り、処理後は選択範囲とフォーカスを元に戻します。
   */
  function fallbackCopy(text, html) {
    const active = document.activeElement;
    const selection = window.getSelection();
    const previousRanges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange());
    const holder = document.createElement("div");
    holder.contentEditable = "true";
    holder.style.cssText = "position:fixed;left:-9999px;top:0;white-space:pre-wrap;";
    if (html) holder.innerHTML = html;
    else holder.textContent = text;
    document.body.append(holder);
    const onCopy = (event) => {
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", text);
      if (html) event.clipboardData.setData("text/html", html);
      event.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    let copied = false;
    try {
      holder.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(holder);
      selection.removeAllRanges();
      selection.addRange(range);
      copied = document.execCommand("copy");
    } finally {
      document.removeEventListener("copy", onCopy);
      holder.remove();
      selection.removeAllRanges();
      for (const range of previousRanges) selection.addRange(range);
      active?.focus({ preventScroll: true });
    }
    if (!copied) throw new Error("コピー機能を利用できません。ブラウザのコピー許可を確認してください。");
  }

  /** コピーに使う文字列と、手動コピー欄へ出す内容を、選択中の形式から決めます。 */
  function copyPayload() {
    const copyType = el.copyFormat.value;
    if (copyType === "rich") return { copyType, text: result.plainText, html: result.html };
    return { copyType, text: copyType === "html" ? result.html : result.plainText, html: "" };
  }

  /**
   * 自動コピーが失敗した理由を3種類に分けます。案内文と手動コピー欄の説明がこれで変わります。
   *   unsupported … Clipboard API がない、または https でない（file:// で開いた場合など）
   *   denied      … ブラウザが許可しなかった（iOS Safari の権限拒否、ユーザー操作外での呼び出しなど）
   *   failed      … それ以外の失敗
   */
  function classifyCopyFailure(error) {
    if (!navigator.clipboard || !window.isSecureContext) return "unsupported";
    if (error && (error.name === "NotAllowedError" || error.name === "SecurityError")) return "denied";
    return "failed";
  }

  const copyFailureMessages = {
    unsupported: "このブラウザでは自動コピーを使えません。",
    denied: "ブラウザがコピーを許可しませんでした。",
    failed: "自動コピーに失敗しました。"
  };

  /**
   * Clipboard API で書き込みます。ボタン押下から write() までに await を挟みません。
   * iOS Safari はユーザー操作の同期文脈でしか許可しないため、ここで先に別の非同期処理を待つと必ず失敗します。
   */
  function writeClipboard({ copyType, text, html }) {
    if (!navigator.clipboard) return Promise.reject(Object.assign(new Error("Clipboard API がありません。"), { name: "NotSupportedError" }));
    if (copyType !== "rich") return navigator.clipboard.writeText(text);
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard.write) {
      return Promise.reject(Object.assign(new Error("リッチテキストのコピーに対応していません。"), { name: "NotSupportedError" }));
    }
    const item = new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([text], { type: "text/plain" })
    });
    return navigator.clipboard.write([item]);
  }

  /**
   * 選んだ形式でコピーします。
   * 経路は Clipboard API → execCommand の予備 → 手動コピー欄 の順で、後ろへ行くほど利用者の操作が増えます。
   */
  async function copySelectedResult() {
    if (busy) return;
    if (!el.source.value.trim()) {
      const message = "先に原稿を入力してください。";
      showCopyFeedback(message, true);
      return setStatus(message, true);
    }
    // 変換に失敗した場合は convert() が原因を表示済みなので、ここでは上書きしません。
    if (!convert(true) || !result.html) return;
    const payload = copyPayload();
    const succeed = () => {
      const message = "コピーしました。";
      closeManualCopy();
      // スマホの固定ボタンからコピーした場合も、スクロール位置に関係なく結果を知らせます。
      if (window.matchMedia("(max-width: 900px)").matches) {
        clearCopyFeedback();
        setStatus(`${message}${el.pasteHintText.textContent}`);
      } else {
        showCopyFeedback(message);
        setStatus("");
      }
    };
    // writeClipboard() は同期的に呼び出す必要があるため、処理中表示はその後に立てます（await を挟まない）。
    let reason;
    try {
      const pending = writeClipboard(payload);
      setBusy("コピーしています…");
      await pending;
      clearBusy();
      return succeed();
    } catch (error) {
      reason = classifyCopyFailure(error);
    }
    clearBusy();
    // 予備経路。iOS では効かないことが多いので、失敗しても例外を表に出さず手動コピー欄へ進みます。
    try {
      fallbackCopy(payload.text, payload.html);
      return succeed();
    } catch { /* 手動コピーへ */ }
    const message = copyFailureMessages[reason];
    clearCopyFeedback();
    setStatus("");
    openManualCopy(message);
  }

  /**
   * 手動コピー欄を開き、選択中の形式に合わせて内容を入れます。
   * リッチテキストは編集可能領域に HTML として置き、利用者が「すべて選択→コピー」すると
   * ブラウザが text/html と text/plain の両方をクリップボードへ入れるため、書式付きで貼り付けられます。
   */
  function openManualCopy(reason = "", { scroll = true } = {}) {
    if (!result.html) {
      const message = "先に原稿を入力してください。";
      showCopyFeedback(message, true);
      return setStatus(message, true);
    }
    const payload = copyPayload();
    el.manualCopyReason.textContent = reason;
    el.manualCopyReason.hidden = !reason;
    el.manualCopyRich.hidden = payload.copyType !== "rich";
    el.manualCopyText.hidden = payload.copyType === "rich";
    if (payload.copyType === "rich") el.manualCopyRich.innerHTML = payload.html;
    else el.manualCopyText.value = payload.text;
    el.manualCopyFeedback.hidden = true;
    el.manualCopy.hidden = false;
    el.openManualCopy.setAttribute("aria-expanded", "true");
    if (scroll) {
      el.selectManualCopy.focus({ preventScroll: true });
      el.manualCopy.scrollIntoView({ block: "nearest" });
    }
  }

  function closeManualCopy() {
    const restoreFocus = el.manualCopy.contains(document.activeElement);
    el.manualCopy.hidden = true;
    el.openManualCopy.setAttribute("aria-expanded", "false");
    if (restoreFocus) el.openManualCopy.focus();
    el.manualCopyRich.innerHTML = "";
    el.manualCopyText.value = "";
  }

  /** 手動コピー欄が開いている間に変換結果や形式が変わったら、欄の中身も追従させます。 */
  function refreshManualCopy() {
    if (el.manualCopy.hidden) return;
    if (!result.html) return closeManualCopy();
    openManualCopy(el.manualCopyReason.hidden ? "" : el.manualCopyReason.textContent, { scroll: false });
  }

  /**
   * 手動コピー欄の内容をすべて選択します。選択後のコピーはブラウザのメニュー操作に任せます。
   * iOS では選択範囲を作ると「コピー」の吹き出しが出るため、長押しの手間を省けます。
   */
  function selectManualCopy() {
    if (!el.manualCopyText.hidden) {
      el.manualCopyText.focus({ preventScroll: true });
      el.manualCopyText.setSelectionRange(0, el.manualCopyText.value.length);
    } else {
      el.manualCopyRich.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(el.manualCopyRich);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    el.manualCopyFeedback.textContent = isMobileDevice ? "選択しました。長押し →「コピー」。" : "選択しました。Ctrl+C（Macは⌘C）でコピー。";
    el.manualCopyFeedback.classList.remove("error");
    el.manualCopyFeedback.hidden = false;
  }

  // ===== 11. 設定ファイルとサンプル原稿 =====
  function showSettingsFileFeedback(message, isError = false) {
    el.settingsFileFeedback.textContent = message;
    el.settingsFileFeedback.classList.toggle("error", isError);
    el.settingsFileFeedback.hidden = !message;
  }

  /** 保存日時はダウンロードを確定した時点の端末の現地時刻。 */
  function downloadName() {
    const now = new Date();
    const two = value => String(value).padStart(2, "0");
    const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("-");
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("-");
    const ext = el.saveDialog.dataset.type === "order" ? ".json" : ".txt";
    const name = el.saveName.value.trim().replace(/\.(txt|json)$/i, "").trim();
    const invalid = !name || /[\\/:*?"<>|\u0000-\u001f]|[. ]$/.test(name)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name);
    el.saveName.setCustomValidity(invalid ? "ファイル名に使える名前を入力してください。" : "");
    const filename = name + (el.noDate.checked ? "" : "-" + date + "_" + time) + ext;
    el.savePreview.textContent = invalid ? "名前を確認してください。" : filename;
    return filename;
  }

  function openSaveDialog(type) {
    const order = type === "order";
    el.saveDialog.dataset.type = type;
    el.saveHeading.textContent = order ? "並び順を保存" : "書式設定を保存";
    el.saveDescription.textContent = order ? "ファイル名と相対パスのみ。本文は含みません。"
      : "書式と貼り付け先を保存。本文・並び順は含みません。";
    el.saveName.value = order ? "talto-helper-order" : "talto-helper-settings";
    el.noDate.checked = false;
    downloadName();
    el.saveDialog.showModal();
    el.saveName.select();
  }

  function downloadSettings(event) {
    event.preventDefault();
    const filename = downloadName();
    if (!el.saveForm.reportValidity()) return;
    const order = el.saveDialog.dataset.type === "order";
    if (order && !attached?.documents) return el.saveDialog.close();
    const data = order ? { app: orderApp, version: 1, paths: attached.documents.map(doc => doc.path) } : settingsData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: order ? "application/json" : "text/plain;charset=utf-8" });
    el.saveDialog.close();
    if (blob.size > 1024 * 1024) {
      setStatus("設定が読み込み上限の1MBを超えるため保存できません。", true);
      return;
    }
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const message = filename + " のダウンロードを開始しました。";
    if (order) setSourceFeedback(message);
    else showSettingsFileFeedback(message);
    setStatus("");
  }


  /** 設定ファイルを検査して適用します。不正なJSONは既存設定を壊さず拒否します。 */
  async function importSettingsFile(file) {
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error("設定ファイルは1MB以下のテキストファイルを選んでください。");
      let saved;
      try { saved = JSON.parse((await file.text()).replace(/^﻿/, "")); }
      catch (error) { throw new Error(`設定ファイルの書式（JSON）が壊れています。閉じ括弧や引用符、末尾のカンマを確認してください（${error.message}）`); }
      if (saved?.app === orderApp) throw new Error("並び順は原稿欄の「並び順を読み込む」から開いてください。");
      applySettingsData(saved);
      saveSettings();
      convert();
      showSettingsFileFeedback(`${file.name}の設定を読み込みました。`);
      setStatus("");
    } catch (error) {
      showSettingsFileFeedback(`読み込めませんでした：${error.message}`, true);
      setStatus("設定ファイルを読み込めませんでした。", true);
    } finally {
      el.importSettings.value = "";
    }
  }

  /** 選択中の形式に合ったサンプル原稿へ置き換えます。既存原稿がある場合は先に確認します。 */
  function loadSample() {
    if (busy) return;
    if (el.source.value.trim() && !window.confirm("今の原稿をサンプルに置き換えますか？\nこの操作は元に戻せません。")) return;
    dropAttached();
    el.source.value = sampleSource(el.format.value);
    setSourceFeedback("");
    convert();
    setStatus("");
  }

  // ===== 12. ホームの「使う版」 =====
  // いま開いている版（http/https の Web版・開発版なら Web版、それ以外はオフライン版）を選んだ状態で始めます。
  // もう一方を選ぶと、主ボタンをその版を開くリンクに替えます。配布先のURLが未設定なら、切替を出しません。
  const editionInputs = Array.from(document.querySelectorAll('input[name="edition"]'));
  const currentEdition = isWebEdition ? "web" : "offline";
  const editionLabels = { web: "Web版を開く", offline: "オフライン版を入手" };
  const editionNotes = {
    offline: {
      offline: "通信せず、この端末だけで変換します。",
      web: "ブラウザで開く版です。スマホ・タブレットはこちらを使い、ホーム画面に追加するとオフラインでも使えます。",
    },
    web: {
      web: "ブラウザで開く版です。一度開くと、次からオフラインでも使えます。",
      offline: "PC向けのZIPです。展開した TaltoConv.html を開けば、ネットにつながずに使えます。",
    },
  };

  function setEdition(next) {
    const edition = next === "web" ? "web" : "offline";
    const other = edition !== currentEdition;
    for (const input of editionInputs) input.checked = input.value === edition;
    el.startHelper.hidden = other;
    el.editionLink.hidden = !other;
    el.editionLink.href = distributionLinks[edition] || "#";
    el.editionLinkText.textContent = editionLabels[edition];
    el.editionNote.textContent = editionNotes[currentEdition][edition];
  }

  /** 配布先のURLを画面のリンクへ入れます。未設定のリンクは文字だけにします。 */
  function applyDistributionLinks() {
    const hasBoth = Boolean(distributionLinks.web && distributionLinks.offline);
    // スマホ・タブレットで開いた Web版では、PC 向けの ZIP は使えないため選択を出さない。
    el.editionChoice.hidden = !hasBoth || (isMobileDevice && currentEdition === "web");
    el.editionNote.hidden = el.editionChoice.hidden;
    for (const link of document.querySelectorAll(".web-version-link")) {
      if (distributionLinks.web) link.href = distributionLinks.web;
      else link.removeAttribute("href");
    }
  }

  // ===== 13. 処理中表示・ソフトウェアキーボード =====
  /**
   * 読み込み中・コピー中の状態を表示し、その間の二重操作を防ぎます。
   * CSS 側で body[data-busy] のボタンを無効化しているため、ここでは状態と通知だけを扱います。
   */
  function setBusy(label) {
    busy = true;
    document.body.dataset.busy = "true";
    setStatus(label);
  }
  function clearBusy() {
    busy = false;
    delete document.body.dataset.busy;
  }

  /**
   * ソフトウェアキーボードが出ている間は、画面下の固定ボタンを隠します。
   * visualViewport の高さが window より大きく縮んだときをキーボード表示とみなします（iOS Safari・Android Chrome 共通）。
   */
  function watchSoftwareKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport || !isTouchDevice) return;
    const update = () => {
      const keyboardOpen = viewport.height < window.innerHeight * 0.75;
      if (keyboardOpen) document.body.dataset.keyboard = "open";
      else delete document.body.dataset.keyboard;
    };
    viewport.addEventListener("resize", update);
    update();
  }

  // ===== 14. Web版のオフライン対応と更新案内 =====
  /**
   * Web版（https で配信された場合）だけ Service Worker を登録します。
   * 登録後は配信ファイル一式がキャッシュされ、ネット接続なしでも起動できます。
   * ZIP版や単一ファイル版（file://）では何もしません。ブラウザが file:// での登録を許可しないためです。
   * 新しい版の検出は「すでに動作中の SW がある状態で、別の SW がインストール完了した」ことで判定します。
   */
  function registerServiceWorker() {
    if (buildKind !== "web" || !("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
    // v1 は TALTO 用だけでした。設定を変えずに使っていた端末でも、v1 から切り替わったときは貼り付け先を TALTO にして始めます。
    (async () => {
      if (!localStorage.getItem(storageKey) && await caches.has("talto-helper-from-v1")) setTarget("talto");
    })().catch(() => { /* 端末の保存を読めないときは、いつもの初期値で始める */ });
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // 再読み込みボタンを押した後にだけ再読み込みします。初回登録時の controllerchange では動かしません。
      if (reloading) location.reload();
    });
    navigator.serviceWorker.register("./sw.js").then((registration) => {
      const watch = (worker) => {
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) el.updateNotice.hidden = false;
        });
      };
      watch(registration.installing);
      registration.addEventListener("updatefound", () => watch(registration.installing));
      if (registration.waiting && navigator.serviceWorker.controller) el.updateNotice.hidden = false;
      el.reloadForUpdate.addEventListener("click", () => {
        if (el.source.value.trim() && !window.confirm("再読み込みすると、今の原稿は消えます。続けますか？")) return;
        reloading = true;
        const waiting = registration.waiting;
        if (waiting) waiting.postMessage({ type: "SKIP_WAITING" });
        else location.reload();
      });
    }).catch(() => { /* 登録できなくても通常の Web ページとして動作は続きます */ });
  }

  /**
   * ホーム画面の「端末ごとの始め方」で、いま使っている端末の項目を開きます。
   * 判定は表示の順序と開閉にだけ使い、機能を制限したり隠したりはしません。
   */
  function openDeviceGuide() {
    const item = document.querySelector(`.device-item[data-device="${device}"]`);
    if (!item) return;
    item.open = true;
    item.dataset.recommended = "true";
    item.parentElement.insertBefore(item, item.parentElement.querySelector(".device-item"));
  }

  /** 作業中でも開ける「使い方」ダイアログ。PC／スマホ・タブレットのタブを持ちます。 */
  function showHelpTab(helpTarget) {
    const isPc = helpTarget === "pc";
    el.helpPc.hidden = !isPc;
    el.helpMobile.hidden = isPc;
    el.helpTabPc.setAttribute("aria-pressed", String(isPc));
    el.helpTabMobile.setAttribute("aria-pressed", String(!isPc));
  }
  function openHelp() {
    showHelpTab(isMobileDevice ? "mobile" : "pc");
    if (typeof el.helpDialog.showModal === "function") el.helpDialog.showModal();
    else el.helpDialog.setAttribute("open", "");
  }
  function closeHelp() {
    if (typeof el.helpDialog.close === "function" && el.helpDialog.open) el.helpDialog.close();
    else el.helpDialog.removeAttribute("open");
  }

  // ===== 15. 利用者の操作を各処理へ結び付ける =====
  el.fileInput.addEventListener("change", () => loadFiles(el.fileInput.files));
  el.folderInput.addEventListener("change", () => loadFiles(el.folderInput.files, true));
  el.folderInput.closest("label").hidden = !("webkitdirectory" in el.folderInput);
  el.importOrder.addEventListener("change", () => importOrderFile(el.importOrder.files[0]));
  el.exportOrder.addEventListener("click", () => openSaveDialog("order"));
  // ファイルのドロップは原稿のカード全体で受けます。文字のドロップはブラウザの通常の動作に任せます。
  const sourceCard = document.getElementById("sourcePanel");
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
  for (const eventName of ["dragenter", "dragover"]) sourceCard.addEventListener(eventName, (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    sourceCard.classList.add("dragging");
  });
  sourceCard.addEventListener("dragleave", (event) => { if (!sourceCard.contains(event.relatedTarget)) sourceCard.classList.remove("dragging"); });
  sourceCard.addEventListener("drop", (event) => {
    sourceCard.classList.remove("dragging");
    if (!hasFiles(event)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    loadFiles(files);
  });
  // カードの外へファイルを落としたときに、ブラウザがそのファイルを開いて作業中の画面が消えないようにします。
  for (const eventName of ["dragover", "drop"]) window.addEventListener(eventName, (event) => { if (hasFiles(event)) event.preventDefault(); });
  el.source.addEventListener("paste", handleSourcePaste);
  el.source.addEventListener("input", () => {
    // 書式の情報を使っている本文を手で直したら、文字だけの原稿として読み直します。
    if (attached) {
      dropAttached({ keep: attachedText });
      setSourceFeedback("書式を解除しました。編集を取り消すと書式も戻ります。");
    } else if (droppedAttached && el.source.value === droppedAttached.text) {
      attached = droppedAttached.attached;
      droppedAttached = null;
      updateAttachedNote();
      setSourceFeedback("");
    } else setSourceFeedback("");
    attachedText = attached ? el.source.value : "";
    clearTimeout(conversionTimer);
    conversionTimer = setTimeout(convert, 120);
  });
  el.source.addEventListener("keydown", (event) => {
    // 日本語入力の変換中は、確定の Enter を横取りしない。
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) { event.preventDefault(); goToPreview(); }
  });
  el.format.addEventListener("change", () => { saveSettings(); convert(); });
  targetInputs.forEach((input) => input.addEventListener("change", () => setTarget(input.value)));
  editionInputs.forEach((input) => input.addEventListener("change", () => setEdition(input.value)));
  el.titlePlacement.addEventListener("change", () => { saveSettings(); convert(); });
  el.palette.addEventListener("change", () => {
    applyTheme(el.themeMode.value);
    try { localStorage.setItem(paletteStorageKey, el.palette.value); } catch { /* 表示は維持する */ }
  });
  el.themeMode.addEventListener("change", () => setTheme(el.themeMode.value));
  themeMedia.addEventListener?.("change", () => { if (el.themeMode.value === "system") applyTheme("system"); });
  for (const id of toggleIds) el[id].addEventListener("change", () => { saveSettings(); convert(); });
  el.listMarker.addEventListener("input", () => { saveSettings(); convert(); });
  for (const type of markerTypes) for (const suffix of ["Marker", "StartMarker", "EndMarker"]) {
    el[`${type}${suffix}`].addEventListener("input", () => { saveSettings(); convert(); });
  }
  markerModeInputs.forEach((input) => input.addEventListener("change", () => {
    updateMarkerInputVisibility(input.dataset.markerMode); saveSettings(); convert();
  }));
  for (const type of spacingTypes) for (const side of ["Before", "After"]) {
    const input = el[`${type}${side}`];
    input.addEventListener("input", () => {
      const value = Number.parseInt(input.value, 10);
      if (!Number.isNaN(value) && (value < 0 || value > 10)) input.value = String(count(value));
      saveSettings(); convert();
    });
    input.addEventListener("change", () => { input.value = String(count(input.value)); saveSettings(); convert(); });
  }
  el.consecutiveHeadingSpacing.addEventListener("input", () => {
    const value = Number.parseInt(el.consecutiveHeadingSpacing.value, 10);
    if (!Number.isNaN(value) && (value < 0 || value > 10)) el.consecutiveHeadingSpacing.value = String(count(value));
    saveSettings(); convert();
  });
  el.consecutiveHeadingSpacing.addEventListener("change", () => { el.consecutiveHeadingSpacing.value = String(count(el.consecutiveHeadingSpacing.value)); saveSettings(); convert(); });
  modeInputs.forEach((input) => input.addEventListener("change", () => { setMode(input.value); saveSettings(); }));
  el.applyUnified.addEventListener("click", () => { copyUnifiedToCustom(); saveSettings(); convert(); });
  for (const details of settingsGroups()) details.addEventListener("toggle", saveSettings);
  el.previewDesktop.addEventListener("click", () => setDevice("desktop"));
  el.previewMobile.addEventListener("click", () => setDevice("mobile"));
  stepButtons.forEach((button) => button.addEventListener("click", () => { convert(); setStep(button.dataset.stepTarget); }));
  el.mobileAction.addEventListener("click", () => {
    if (document.body.dataset.step === "preview") return copySelectedResult();
    goToPreview();
  });
  el.copyFormat.addEventListener("change", () => { clearCopyFeedback(); updateMobileAction(); refreshManualCopy(); });
  el.copyResult.addEventListener("click", copySelectedResult);
  el.openManualCopy.addEventListener("click", () => openManualCopy());
  el.selectManualCopy.addEventListener("click", selectManualCopy);
  el.closeManualCopy.addEventListener("click", closeManualCopy);
  el.exportSettings.addEventListener("click", () => openSaveDialog("settings"));
  el.cancelSave.addEventListener("click", () => el.saveDialog.close());
  el.saveForm.addEventListener("input", downloadName);
  el.saveForm.addEventListener("submit", downloadSettings);
  el.importSettings.addEventListener("change", () => importSettingsFile(el.importSettings.files[0]));
  el.tryExample.addEventListener("click", () => {
    // 入力直後の再変換待ちでも原稿を上書きしない。
    if (busy || el.source.value) return;
    dropAttached();
    el.source.value = el.exampleSource.textContent;
    setSourceFeedback("");
    convert();
    if (window.matchMedia("(max-width: 900px)").matches) el.mobileAction.focus({ preventScroll: true });
    else document.getElementById("previewHeading").focus({ preventScroll: true });
  });
  el.sample.addEventListener("click", loadSample);
  el.homeLink.addEventListener("click", () => setView("home"));
  el.startHelper.addEventListener("click", () => setView("helper"));
  el.resetSettings.addEventListener("click", () => {
    if (!window.confirm("書式と変換設定を初期化しますか？原稿と並び順は残ります。")) return;
    for (const type of spacingTypes) for (const side of ["Before", "After"]) el[`${type}${side}`].value = "0";
    el.consecutiveHeadingSpacing.value = "0";
    for (const id of toggleIds) el[id].checked = el[id].defaultChecked;
    el.titlePlacement.selectedIndex = 0;
    el.format.value = "auto";
    el.listMarker.value = "・ ";
    for (const type of markerTypes) {
      el[`${type}Marker`].value = markerDefaults[type];
      el[`${type}StartMarker`].value = markerDefaults[type];
      el[`${type}EndMarker`].value = markerDefaults[type];
      for (const input of markerModeInputs.filter((item) => item.dataset.markerMode === type)) input.checked = input.value === "wrap";
      updateMarkerInputVisibility(type);
    }
    for (const details of settingsGroups()) details.open = false;
    customInitialized = false;
    for (const input of modeInputs) input.checked = input.value === "unified";
    setMode("unified"); saveSettings(); showSettingsFileFeedback("設定を初期化しました。"); setStatus("");
  });
  el.clear.addEventListener("click", () => {
    if (el.source.value.trim() && !window.confirm("今の原稿を消しますか？読み込んだファイルは変更されません。")) return;
    el.source.value = "";
    dropAttached();
    setSourceFeedback(""); convert(); setStatus("");
    el.source.focus();
  });
  el.openHelp.addEventListener("click", openHelp);
  el.closeHelp.addEventListener("click", closeHelp);
  el.helpTabPc.addEventListener("click", () => showHelpTab("pc"));
  el.helpTabMobile.addEventListener("click", () => showHelpTab("mobile"));
  // 背景（ダイアログ枠の外）をクリックしたら閉じます。
  el.helpDialog.addEventListener("click", (event) => { if (event.target === el.helpDialog) closeHelp(); });

  // ===== 16. 起動時の初期化 =====
  // 部品準備→保存値復元→表示更新→初回変換の順なので、途中の未設定状態が見えません。
  openDeviceGuide();
  watchSoftwareKeyboard();
  el.appVersion.textContent = appVersion;
  registerServiceWorker();
  initializeNumberSteppers();
  restoreTheme();
  restoreSettings();
  applyTarget();
  el.unifiedSpacing.hidden = mode !== "unified";
  el.customSpacing.hidden = mode !== "custom";
  applyDistributionLinks();
  setEdition(currentEdition);
  updateAttachedNote();
  convert();
})();
