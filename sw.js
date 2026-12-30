/* Offline use on the website. App files: newest from the network, else the saved copy. Recordings: saved copy first.
   After re-recording audio, change the version in CACHE. */
const CACHE='vn-1', APP=['./','app.js','deck.js','audio/index.js','manifest.webmanifest','icon-180.png'];
const AUDIO=[...Array(17)].map((_,i)=>'audio/'+i+'.js');
addEventListener('install',e=>{skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll([...APP,...AUDIO])))});
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('vn-')&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const net=()=>fetch(e.request).then(r=>{if(r.ok){const k=r.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(e.request,k)))}return r});
  e.respondWith(/\/audio\/\d+\.js$/.test(u.pathname)?caches.match(e.request).then(r=>r||net()):net().catch(()=>caches.match(e.request)));
});
