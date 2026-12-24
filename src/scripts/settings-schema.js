(() => {
  "use strict";

  /**
   * 設定ファイル（保存・読込用の JSON）の書式を検査します。
   * 画面（app.js）は読込時にここで検査し、問題があれば適用せずに理由を表示します。
   * ここは画面要素に触らない純粋な検査だけなので、Node のテストからも呼べます。
   *
   * 方針:
   *   - 項目が「無い」ことは許します（古い版のファイルや、一部だけ書いたファイルを受け付けるため）。
   *   - 項目が「ある」のに型や範囲が合わないときは、その項目名と理由を返します。
   *   - 知らない項目があるときも返します（誤字や別ファイルの取り違えに気づけるように）。
   */
  const app = "unofficial-talto-migration-helper";
  // 3 は v2.0.0（貼り付け先 target と形式の自動判定 auto を追加）。古い 1・2 も読み込めます。
  const versions = [1, 2, 3];
  const spacingTypes = ["all", "h1", "h2", "h3", "note", "body"];
  const spacingKeys = spacingTypes.flatMap((type) => [`${type}Before`, `${type}After`]);
  const markerTypes = ["bold", "underline"];
  const markerModes = ["wrap", "pair", "start", "end"];
  const markerFields = ["mode", "marker", "startMarker", "endMarker"];
  const toggleIds = [
    "includeLeadingSpacing", "includeTrailingSpacing", "removeFirstHeading", "italicAsNote", "removeHorizontalRules", "disableSizeLimits",
    "boldH1", "boldH2", "boldH3", "underlineH1", "underlineH2", "underlineH3", "underlineNote", "underlineBody",
    "listPrefixBold", "listPrefixUnderline", "listContentBold", "listContentUnderline", "includeTitle", "includeSubtitle", "includeHeader", "includeFooter"
  ];
  const openKeys = ["spacing", "heading", "list", "marker", "conversion"];
  const modes = ["unified", "custom"];
  // sourceMode は v1.x の設定ファイルにだけある項目です。読み込みは許し、v2.0.0 では使いません。
  const sourceModes = ["paste", "files", "folder", "link"];
  const targets = ["standard", "talto"];
  const formats = ["auto", "text", "commonmark", "gfm", "obsidian", "pixiv", "html", "docx"];
  const topLevelKeys = ["titlePlacement", "app", "version", "appVersion", "mode", "sourceMode", "target", "format", "values", "consecutiveHeadingSpacing", "listMarker", "markers", "toggles", "open"];
  // 識別子（太字・下線・リストの冒頭）に許す長さです。改行や制御文字は原稿を壊すため許しません。
  const markerMaxLength = 20;

  const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const show = (value) => {
    if (typeof value === "string") return `"${value.length > 30 ? `${value.slice(0, 30)}…` : value}"`;
    if (value === undefined) return "未指定";
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  const isCount = (value) => Number.isInteger(value) && value >= 0 && value <= 10;
  const isMarkerText = (value) => typeof value === "string" && value.length <= markerMaxLength && !/[\u0000-\u001f\u007f]/.test(value);

  /**
   * 問題点の一覧（日本語の文）を返します。空配列なら書式どおりです。
   */
  function validate(saved) {
    const problems = [];
    if (!isPlainObject(saved)) return ["設定ファイルの中身が設定の形（項目名と値の組）になっていません。"];

    if (!versions.includes(saved.version)) problems.push(`version は ${versions.join(" または ")} である必要があります（現在: ${show(saved.version)}）`);
    if (saved.version >= 2 && saved.app !== app) problems.push(`app が別のアプリの値です（現在: ${show(saved.app)}）`);
    if (saved.appVersion !== undefined && typeof saved.appVersion !== "string") problems.push(`appVersion は文字列で指定してください（現在: ${show(saved.appVersion)}）`);

    const oneOf = (key, allowed) => {
      if (saved[key] !== undefined && !allowed.includes(saved[key])) problems.push(`${key} は ${allowed.join("・")} のいずれかです（現在: ${show(saved[key])}）`);
    };
    oneOf("mode", modes);
    oneOf("sourceMode", sourceModes);
    oneOf("target", targets);
    oneOf("format", formats);
    oneOf("titlePlacement", ["start", "everyPage"]);

    if (saved.values !== undefined) {
      if (!isPlainObject(saved.values)) problems.push(`values は項目名と数値の組で指定してください（現在: ${show(saved.values)}）`);
      else {
        for (const [key, value] of Object.entries(saved.values)) {
          if (!spacingKeys.includes(key)) problems.push(`values に不明な項目 ${key} があります`);
          else if (!isCount(value)) problems.push(`values.${key} は 0〜10 の整数で指定してください（現在: ${show(value)}）`);
        }
      }
    }
    if (saved.consecutiveHeadingSpacing !== undefined && !isCount(saved.consecutiveHeadingSpacing)) {
      problems.push(`consecutiveHeadingSpacing は 0〜10 の整数で指定してください（現在: ${show(saved.consecutiveHeadingSpacing)}）`);
    }
    if (saved.listMarker !== undefined && !isMarkerText(saved.listMarker)) {
      problems.push(`listMarker は ${markerMaxLength} 文字以内の文字列で、改行を含めないでください（現在: ${show(saved.listMarker)}）`);
    }

    if (saved.markers !== undefined) {
      if (!isPlainObject(saved.markers)) problems.push(`markers は bold と underline の設定の組で指定してください（現在: ${show(saved.markers)}）`);
      else {
        for (const [type, config] of Object.entries(saved.markers)) {
          if (!markerTypes.includes(type)) { problems.push(`markers に不明な項目 ${type} があります`); continue; }
          if (!isPlainObject(config)) { problems.push(`markers.${type} は設定の組で指定してください（現在: ${show(config)}）`); continue; }
          for (const [field, value] of Object.entries(config)) {
            if (!markerFields.includes(field)) problems.push(`markers.${type} に不明な項目 ${field} があります`);
            else if (field === "mode" && !markerModes.includes(value)) problems.push(`markers.${type}.mode は ${markerModes.join("・")} のいずれかです（現在: ${show(value)}）`);
            else if (field !== "mode" && !isMarkerText(value)) problems.push(`markers.${type}.${field} は ${markerMaxLength} 文字以内の文字列で、改行を含めないでください（現在: ${show(value)}）`);
          }
        }
      }
    }

    const booleanMap = (key, allowedKeys) => {
      if (saved[key] === undefined) return;
      if (!isPlainObject(saved[key])) { problems.push(`${key} は項目名と true/false の組で指定してください（現在: ${show(saved[key])}）`); return; }
      for (const [name, value] of Object.entries(saved[key])) {
        if (!allowedKeys.includes(name)) problems.push(`${key} に不明な項目 ${name} があります`);
        else if (typeof value !== "boolean") problems.push(`${key}.${name} は true か false で指定してください（現在: ${show(value)}）`);
      }
    };
    booleanMap("toggles", toggleIds);
    booleanMap("open", openKeys);

    for (const key of Object.keys(saved)) {
      if (!topLevelKeys.includes(key)) problems.push(`不明な項目 ${key} があります`);
    }
    return problems;
  }

  /**
   * 問題点の一覧を、画面に出す 1 つの文にまとめます。多いときは先頭だけ示します。
   */
  function describeProblems(problems, limit = 3) {
    const shown = problems.slice(0, limit).map((problem) => `・${problem}`);
    const rest = problems.length - shown.length;
    return `設定ファイルに書式に合わない項目が${problems.length}件あります。${shown.join(" ")}${rest > 0 ? ` ほか${rest}件` : ""}`;
  }

  const api = Object.freeze({ validate, describeProblems, toggleIds: Object.freeze(toggleIds), spacingKeys: Object.freeze(spacingKeys), markerMaxLength });
  if (typeof window !== "undefined") window.TaltoSettingsSchema = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
