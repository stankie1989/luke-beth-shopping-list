const CACHE = "luke-beth-shopping-v2.1.0";
const VERSION = "2.1.0";
const CORE = [
 "./", "./index.html", "./styles.css?v=" + VERSION, "./app.js?v=" + VERSION,
 "./shopping-core.js?v=" + VERSION, "./shopping-sync.js?v=" + VERSION, "./shopping-app.js?v=" + VERSION,
 "./vendor/supabase-2.119.2.js", "./manifest.webmanifest?v=" + VERSION,
 "./icon.svg", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png",
 "./images/wallace-avatar.png", "./images/gromit-avatar.png",
 "./images/sausages.png", "./images/bangers-mash.png", "./images/chicken-nuggets.png",
 "./images/fish-fingers.png", "./images/shepherds-pie.png", "./images/spaghetti-bolognese.png",
 "./images/chicken-fajitas.png", "./images/roast-dinner.png", "./images/macaroni-cheese.png",
 "./images/chicken-curry.png", "./images/beans-toast.png", "./images/chips.png",
 "./images/pancakes.png", "./images/pizza.png", "./images/tomato-soup.png", "./images/fish-chips.png",
];
const scope = self.registration.scope;
const appRoot = new URL(scope);
const assets = new Set(CORE.map(path => new URL(path, scope).href));

self.addEventListener("install", event => event.waitUntil((async () => {
 const cache = await caches.open(CACHE);
 await cache.addAll(CORE.map(path => new Request(new URL(path, scope), { cache: "reload" })));
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
 const keys = await caches.keys();
 await Promise.all(keys.filter(key => key.startsWith("luke-beth-shopping-") && key !== CACHE).map(key => caches.delete(key)));
 await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
 const request = event.request;
 const url = new URL(request.url);
 if (request.method !== "GET" || request.headers.has("Authorization") || url.origin !== appRoot.origin) return;
 const appNavigation = request.mode === "navigate" &&
  [appRoot.pathname, new URL("./index.html", scope).pathname].includes(url.pathname);
 if (!assets.has(url.href) && !appNavigation) return;

 event.respondWith((async () => {
  const cache = await caches.open(CACHE);
  return await cache.match(appNavigation ? appRoot.href : request) || fetch(request);
 })());
});

self.addEventListener("message", event => {
 if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});
