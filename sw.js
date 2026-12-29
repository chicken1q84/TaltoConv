/*
 * Web 版をオフラインでも開けるようにし、新しい版へ切り替えるための Service Worker です。
 * 保存した TaltoConv.html を直接開いたときは使いません。原稿がここを通ることはありません。
 */
const CACHE_PREFIX = "talto-helper-";
const CACHE_NAME = `${CACHE_PREFIX}2.1.0-ea88c5d2ee`;
// 端末に保存するファイルと、その中身のハッシュ。
const FILES = {
  "./index.html": "sha256-lr0paF5TjMFiGTKzYKMsli0ObeFC/nIucw7ymRYCBII=",
  "./manifest.webmanifest": "sha256-PByS9v7Q8cW088mBtMStXg+VXUK2csst6ZjXLfgsqns=",
  "./icon.png": "sha256-XNp5RiXlUzyLdhu0QdXNP4REVGvwysw+8f02lc6uNrI=",
  "./src/scripts/app.js": "sha256-IWbVpsENHPC8ctpKFgvknOlBNKJEffwcUuxaB3YDr44=",
  "./src/scripts/converter.js": "sha256-QJUpVWVplpwu1FxcQCiyrMAsRr4RKOY9cNEuuy5lbQ0=",
  "./src/scripts/docx-reader.js": "sha256-VxUl5a3JOGPyKyqC4UxMXMoANELDzhI0+nsRUlrkvn8=",
  "./src/scripts/format-catalog.js": "sha256-/RrS1KjfNM+ZvAbjPLRQZbYXIiupGxSts1GVo85WoGM=",
  "./src/scripts/settings-schema.js": "sha256-0dJjuuWy30hIoRdyPN45KtJcSaWk9Cq+fP7BGO/Z5Mc=",
  "./src/styles/app.css": "sha256-jvdGohdGKNvlM1NQjTnEQG/IKyg9U+SH+MLRLszU6ec="
};

// 1つの版のファイルが全部そろったときだけ、その版を使えるようにします。
// 配信元やブラウザに古いファイルが残っていて中身が合わなければ失敗させ、いまの版のまま、次に開いたときにやり直します。
self.addEventListener("install", (event) => {
  const requests = Object.entries(FILES).map(([path, integrity]) => new Request(path, { cache: "reload", integrity }));
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(requests)));
});

// 前の版のファイルを消します。同じ配信元にある、ほかのアプリのものには触れません。
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    // v1 は TALTO 用だけだったので、v1 から切り替わったことを画面へ伝えます（最初の貼り付け先に使います）。
    if (names.some((name) => name.startsWith(`${CACHE_PREFIX}1.`))) await caches.open(`${CACHE_PREFIX}from-v1`);
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

// 画面の「再読み込み」が押されたら、待っている新しい版に切り替えます。
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // 画面を開くときは、どの URL から来ても保存してある画面を返します。
    const saved = await cache.match(request.mode === "navigate" ? "./index.html" : request, { ignoreSearch: true });
    return saved || fetch(request);
  })());
});
