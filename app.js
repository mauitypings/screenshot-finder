/* Shots: keep important screenshots on this phone and find them by searching.
   Nothing here sends a picture anywhere. The page's security rule in index.html
   also blocks connections to any other website. */
'use strict';
{
const $ = id => document.getElementById(id);
const KEY = 'shots.v1';
const SUGGEST = ['School','Receipts','Payments','Tickets','Chats','Notes','Recipes','Shopping'];
const PAGE = 40, MAX_PICK = 40;
const items = new Map();                       // id -> {id,label,tags,note,text,ocr,tries,created,updated,w,h,type,size,hash}
const S = {q:'', tag:'', view:null, show:PAGE};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const showDate = t => { const d = new Date(t); return d.toLocaleDateString('en-PH',{month:'short',day:'numeric', year: d.getFullYear()===new Date().getFullYear()?undefined:'numeric'}); };
const size = n => n >= 1e9 ? (n/1e9).toFixed(1)+' GB' : n >= 1e6 ? Math.round(n/1e6)+' MB' : Math.max(1,Math.round(n/1e3))+' KB';
const plural = (n,w) => n+' '+w+(n===1?'':'s');
const title = it => it.label || 'Screenshot from ' + showDate(it.created);
const later = (ms,msg) => new Promise((_,no) => setTimeout(() => no(new Error(msg)), ms));

let noteTimer = null;
function note(msg, ms){ const n = $('note'); n.textContent = msg || ''; n.hidden = !msg; clearTimeout(noteTimer); if(msg && ms) noteTimer = setTimeout(() => note(''), ms); }

/* ---------- small settings ---------- */
let prefs = {};
try { prefs = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch(e){}
function setPref(k,v){ prefs[k] = v; try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch(e){} }

/* ---------- pictures saved on this phone (IndexedDB) ----------
   items = labels and words, pics = full pictures, thumbs = small ones.
   Pictures are kept as plain bytes because iPhones have had bugs with stored files. */
let dbp = null;
function openDb(){
  if(dbp) return dbp;
  dbp = new Promise((ok,no) => {
    const r = indexedDB.open('shots', 1);
    r.onupgradeneeded = () => { ['items','pics','thumbs'].forEach(s => { if(!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); }); };
    r.onsuccess = () => { const db = r.result; db.onclose = () => { dbp = null; }; db.onversionchange = () => { db.close(); dbp = null; }; ok(db); };
    r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
async function once(stores, mode, fn){
  const db = await Promise.race([openDb(), later(15000,'timeout')]);
  return Promise.race([new Promise((ok,no) => {
    const t = db.transaction(stores, mode); let out;
    t.oncomplete = () => ok(out && 'result' in out ? out.result : undefined);
    t.onerror = () => no(t.error || new Error('failed')); t.onabort = () => no(t.error || new Error('stopped'));
    out = fn(t);
  }), later(30000,'timeout')]);
}
async function tx(stores, mode, fn){
  try { return await once(stores, mode, fn); }
  catch(e){
    if(e && e.name === 'QuotaExceededError') throw e;
    // iPhones can drop the connection while the app is in the background, so open it again once.
    const old = dbp; dbp = null; if(old) old.then(d => d.close()).catch(()=>{});
    return once(stores, mode, fn);
  }
}
const getOne = (store,id) => tx([store],'readonly', t => t.objectStore(store).get(id));
const saveItem = it => tx(['items'],'readwrite', t => { t.objectStore('items').put(it, it.id); });
const saveAll = (it,pic,thumb) => tx(['items','pics','thumbs'],'readwrite', t => { t.objectStore('items').put(it,it.id); t.objectStore('pics').put(pic,it.id); t.objectStore('thumbs').put(thumb,it.id); });
const removeAll = id => tx(['items','pics','thumbs'],'readwrite', t => { ['items','pics','thumbs'].forEach(s => t.objectStore(s).delete(id)); });
async function patch(id, data){
  const cur = items.get(id); if(!cur) return false;
  const next = {...cur, ...data};
  await saveItem(next); if(items.has(id)) items.set(id, next);
  return true;
}
function saveError(e){ return e && e.name === 'QuotaExceededError' ? 'Your phone is out of space for this app, so that was not saved.' : "Couldn't save on this phone. Close the app, open it again and retry."; }

/* ---------- pictures ---------- */
function decode(blob){
  return new Promise((ok,no) => {
    const url = URL.createObjectURL(blob), im = new Image();
    im.onload = () => ok({im, w:im.naturalWidth, h:im.naturalHeight, free(){ im.onload = im.onerror = null; URL.revokeObjectURL(url); }});
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('unreadable')); };
    im.src = url;
  });
}
function canvas(w,h){ const c = document.createElement('canvas'); c.width = Math.max(1,Math.round(w)); c.height = Math.max(1,Math.round(h)); return c; }
function toBlob(c, type, q){ return new Promise((ok,no) => c.toBlob(b => b ? ok(b) : no(new Error('canvas')), type, q)); }
async function makeThumb(d){
  const w = Math.min(360, d.w), s = w/d.w, h = Math.min(d.h*s, w*1.4);
  const c = canvas(w,h), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0,0,c.width,c.height);
  x.drawImage(d.im, 0, 0, d.w, h/s, 0, 0, c.width, c.height);
  const b = await toBlob(c,'image/jpeg',.8); c.width = c.height = 0; return b;
}
const KEEP = ['image/png','image/jpeg'];
// Small pictures are kept as they are. Big ones are saved as a sharp JPEG at full size to save space.
async function makePic(file, d){
  const keepable = KEEP.includes(file.type);
  if((keepable && file.size < 9e5) || d.w*d.h > 16e6){ if(!keepable) throw new Error('unreadable'); return file; }
  const c = canvas(d.w,d.h), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(d.im,0,0);
  const b = await toBlob(c,'image/jpeg',.88); c.width = c.height = 0;
  return keepable && file.size <= b.size ? file : b;
}
async function hashOf(buf){
  try { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2,'0')).join(''); } catch(e){ return ''; }
}

/* ---------- reading the words in a picture, on the phone ---------- */
// Turns any mix of colours into dark letters on white, so words inside coloured chat bubbles are read too.
function flatten(px, w, h){
  const n = w*h, L = new Uint8Array(n), P = new Int32Array(n);
  for(let i=0,j=0;i<n;i++,j+=4) L[i] = (px[j]*77 + px[j+1]*150 + px[j+2]*29) >> 8;
  const find = a => { while(P[a]!==a){ P[a] = P[P[a]]; a = P[a]; } return a; };
  const join = (i,k) => { const a = find(i), b = find(k); if(a<b) P[b] = a; else P[a] = b; };
  const group = same => {
    for(let i=0;i<n;i++) P[i] = i;
    for(let y=0,i=0;y<h;y++) for(let x=0;x<w;x++,i++){ if(x && same(i,i-1)) join(i,i-1); if(y && same(i,i-w)) join(i,i-w); }
  };
  // Large areas of nearly the same shade are background.
  group((a,b) => { const d = L[a]-L[b]; return d<=5 && d>=-5; });
  const area = new Uint32Array(n); for(let i=0;i<n;i++) area[find(i)]++;
  const big = Math.min(w*h, w*w*2.2)/512, bg = new Uint8Array(n); let cover = 0;
  for(let i=0;i<n;i++) if(area[find(i)] > big){ bg[i] = 1; cover++; }
  // What's left is ink: how far each dot is from the background beside it.
  const out = new Uint8Array(n), left = new Int16Array(w);
  for(let y=0;y<h;y++){
    const o = y*w; let l = -1, r = -1;
    for(let x=0;x<w;x++){ if(bg[o+x]) l = L[o+x]; left[x] = l; }
    for(let x=w-1;x>=0;x--){
      if(bg[o+x]){ r = L[o+x]; continue; }
      const v = L[o+x], a = left[x]<0 ? 999 : Math.abs(v-left[x]), b = r<0 ? 999 : Math.abs(v-r), d = Math.min(a,b);
      out[o+x] = d===999 ? 0 : d;
    }
  }
  // Drop outlines of bubbles, cards and photos: ink much bigger than a letter.
  group((a,b) => out[a]>12 && out[b]>12);
  const top = area.fill(h), bot = new Int32Array(n), lo = new Int32Array(n).fill(w), hi = new Int32Array(n);
  for(let y=0,i=0;y<h;y++) for(let x=0;x<w;x++,i++){ if(out[i]<=12) continue; const r = find(i); if(y<top[r]) top[r]=y; if(y>bot[r]) bot[r]=y; if(x<lo[r]) lo[r]=x; if(x>hi[r]) hi[r]=x; }
  for(let i=0,j=0;i<n;i++,j+=4){
    let d = out[i];
    if(d>12){ const r = find(i); if(bot[r]-top[r] > w*.1 || hi[r]-lo[r] > w*.3) d = 0; } else d = 0;
    px[j] = px[j+1] = px[j+2] = 255 - Math.min(255, d*2); px[j+3] = 255;
  }
  return cover/n;
}
let reader = null, busy = false;
function here(p){ return new URL(p, location.href).href; }
const SIMD = new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]);
async function startReader(core){
  let fail; const bad = new Promise((_,no) => { fail = no; }); bad.catch(()=>{});
  const w = Tesseract.createWorker('eng', 1, {workerPath:here('ocr/worker.min.js'), corePath:here('ocr/'+core), langPath:here('ocr'), workerBlobURL:false, cacheMethod:'none', errorHandler:e => fail(new Error(String(e)))});
  return Promise.race([w, bad, later(120000,'timeout')]);
}
async function getReader(){
  if(reader) return reader;
  if(typeof Tesseract === 'undefined') throw new Error('offline');
  const simd = typeof WebAssembly === 'object' && WebAssembly.validate(SIMD);
  try { reader = await startReader(simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'); }
  catch(e){ if(!simd || !navigator.onLine) throw e; reader = await startReader('tesseract-core-lstm.wasm.js'); }
  return reader;
}
async function stopReader(){ const r = reader; reader = null; if(r) try { await r.terminate(); } catch(e){} }
const tidy = t => t.split('\n').map(l => l.replace(/\s+/g,' ').trim()).filter(l => /[\p{L}\p{N}]{2}/u.test(l)).join('\n');
async function readWords(blob){
  const d = await decode(blob);
  try {
    const W = Math.min(900, Math.max(600, d.w)), s = W/d.w, H = Math.round(d.h*s), STEP = 2300, LAP = 90, out = [];
    for(let y=0; y<H; y+=STEP){
      const h = Math.min(H-y, STEP+LAP); if(y && h <= LAP) break;
      const c = canvas(W,h), x = c.getContext('2d',{willReadFrequently:true});
      const draw = () => { x.fillStyle = '#fff'; x.fillRect(0,0,W,h); x.drawImage(d.im, 0, y/s, d.w, h/s, 0, 0, W, h); };
      draw();
      const r = await getReader();
      const run = async () => (await Promise.race([r.recognize(await toBlob(c,'image/png')), later(120000,'timeout')])).data;
      const px = x.getImageData(0,0,W,h), cover = flatten(px.data,W,h);
      let lines = [];
      if(cover > .3){ x.putImageData(px,0,0); const a = await run(); lines = tidy(a.text).split('\n'); if(a.confidence >= 70 && lines.join('').length > 12){ out.push(...lines); c.width = c.height = 0; continue; } }
      draw(); const b = await run();      // photos and odd pictures: read them as they are too
      if(b.confidence >= 45) lines.push(...tidy(b.text).split('\n'));
      out.push(...lines); c.width = c.height = 0;
    }
    return [...new Set(out.filter(Boolean))].join('\n').slice(0,20000);
  } finally { d.free(); }
}
const waiting = () => [...items.values()].filter(it => it.ocr === 'wait');
async function readQueue(){
  if(busy) return; busy = true;
  try {
    for(let it; (it = waiting().sort((a,b) => b.created-a.created)[0]); ){
      drawReading();
      // Counted before starting, so a picture that crashes the app can't do it forever.
      if((it.tries||0) >= 3){ await patch(it.id, {ocr:'fail'}); continue; }
      await patch(it.id, {tries:(it.tries||0)+1});
      try {
        const buf = await getOne('pics', it.id);
        if(!buf) throw new Error('missing');
        const text = await readWords(new Blob([buf], {type:it.type}));
        await patch(it.id, {text, ocr:'done', tries:0});
      } catch(e){
        await stopReader();
        if(!navigator.onLine || typeof Tesseract === 'undefined'){ await patch(it.id, {tries:it.tries||0}); break; }   // try again when back online
      }
      if(S.view) drawOne(); else if(S.q) render();      // leave the list alone while they're looking at it
    }
  } catch(e){ /* saving failed: the picture stays in line for next time */ }
  await stopReader(); busy = false; drawReading(); if(S.view) drawOne();
}
function drawReading(){
  const n = waiting().length, p = $('reading');
  p.hidden = !n;
  p.textContent = busy ? `Reading the words in ${plural(n,'picture')}. Keep the app open ♡` : `${plural(n,'picture')} still to be read. Go online once so the app can get its word reader.`;
}

/* ---------- searching ---------- */
const fold = s => { let o = ''; for(const c of s.split('')){ const f = c.normalize('NFD')[0].toLowerCase(); o += f.length===1 ? f : c; } return o; };   // same length as s, for highlighting
const loose = s => fold(s).replace(/o/g,'0').replace(/[li|!]/g,'1');       // letters the reader mixes up
function hit(it, words){
  let score = 0;
  const label = fold(it.label||''), tags = fold((it.tags||[]).join(' | ')), nt = fold(it.note||''), tx = loose(it.text||'');
  for(const w of words){
    if(label.includes(w)) score += label.split(/\s+/).some(x => x.startsWith(w)) ? 9 : 7;
    else if(tags.includes(w)) score += 6;
    else if(nt.includes(w)) score += 4;
    else if(tx.includes(loose(w))) score += 2;
    else if(/^\d{4,}$/.test(w) && tx.replace(/[\s-]/g,'').includes(loose(w))) score += 2;
    else if(fold(title(it)).includes(w)) score += 1;
    else return 0;
  }
  return score;
}
function results(){
  const words = fold(S.q).split(/\s+/).filter(Boolean);
  let l = [...items.values()].filter(it => !S.tag || (it.tags||[]).includes(S.tag));
  if(words.length) l = l.map(it => [hit(it,words),it]).filter(x => x[0]).sort((a,b) => b[0]-a[0] || b[1].created-a[1].created).map(x => x[1]);
  else l.sort((a,b) => b.created-a.created);
  return {words, list:l};
}
function markUp(s, words, f){
  const t = f(s), on = new Uint8Array(s.length);
  words.forEach(w => { const k = f(w); for(let i = t.indexOf(k); k && i >= 0; i = t.indexOf(k,i+k.length)) on.fill(1,i,i+k.length); });
  let o = '', m = 0;
  for(let i=0;i<s.length;i++){ if(on[i]!==m){ o += on[i] ? '<mark>' : '</mark>'; m = on[i]; } o += esc(s[i]); }
  return o + (m ? '</mark>' : '');
}
function snippet(it, words){
  for(const [src,f] of [[it.note||'',fold],[it.text||'',loose]]){
    const t = f(src); let at = -1;
    for(const w of words){ const i = t.indexOf(f(w)); if(i>=0){ at = i; break; } }
    if(at < 0) continue;
    let a = Math.max(0,at-30); while(a && a<at && !/\s/.test(src[a-1])) a++;
    const cut = src.slice(a, at+70).replace(/\n/g,' ');
    return `<span class="sn">${a?'…':''}${markUp(cut,words,f)}${at+70<src.length?'…':''}</span>`;
  }
  return '';
}

/* ---------- small pictures, loaded only when they're on screen ---------- */
const thumbs = new Map();
async function thumb(img){
  const id = img.dataset.th; delete img.dataset.th; if(!id) return;
  let u = thumbs.get(id);
  if(!u){ try { const b = await getOne('thumbs', id); if(!b || !items.has(id)) return; u = thumbs.get(id) || URL.createObjectURL(new Blob([b],{type:'image/jpeg'})); thumbs.set(id,u); } catch(e){ return; } }
  img.src = u;
}
const eye = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ eye.unobserve(e.target); thumb(e.target); } }), {rootMargin:'300px'}) : null;
function dropThumb(id){ const u = thumbs.get(id); if(u){ URL.revokeObjectURL(u); thumbs.delete(id); } }

/* ---------- drawing the page ---------- */
function allTags(){
  const n = new Map(); for(const it of items.values()) for(const t of it.tags||[]) n.set(t,(n.get(t)||0)+1);
  return [...n.entries()].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
}
function render(){
  const tags = allTags(); if(S.tag && !tags.some(t => t[0]===S.tag)) S.tag = '';
  $('tagbar').hidden = !tags.length;
  $('tagbar').innerHTML = tags.length ? `<button type="button" data-tag="" aria-pressed="${!S.tag}">All</button>` + tags.map(([t,n]) => `<button type="button" data-tag="${esc(t)}" aria-pressed="${t===S.tag}">${esc(t)} ${n}</button>`).join('') : '';
  $('qx').hidden = !S.q;
  const {words, list} = results(), shown = list.slice(0,S.show);
  $('listT').textContent = words.length ? `${list.length} found` : S.tag ? `${S.tag} (${list.length})` : `Saved (${list.length})`;
  const meta = it => esc([it.label ? showDate(it.created) : '', ...(it.tags||[])].filter(Boolean).join(' · '));
  if(!items.size) $('list').innerHTML = `<div class="card"><div class="empty">Nothing here yet. Tap + and pick the screenshots you don't want to lose.</div></div>`;
  else if(!list.length) $('list').innerHTML = `<div class="card"><div class="empty">${waiting().length ? 'No match yet. Some pictures are still being read.' : 'No match. Try one shorter word.'}</div></div>`;
  else if(words.length) $('list').innerHTML = '<div class="card">' + shown.map(it => `<button type="button" class="r" data-act="open" data-id="${esc(it.id)}"><img alt="" data-th="${esc(it.id)}"><span class="c"><span class="nm">${markUp(title(it),words,fold)}</span><span class="mt">${meta(it)}</span>${snippet(it,words)}</span></button>`).join('') + '</div>';
  else $('list').innerHTML = '<div class="grid">' + shown.map(it => `<button type="button" class="g" data-act="open" data-id="${esc(it.id)}"><img alt="" data-th="${esc(it.id)}"><span class="c"><span class="nm">${esc(title(it))}</span><span class="mt">${meta(it)}</span></span></button>`).join('') + '</div>';
  document.querySelectorAll('#list img[data-th]').forEach(i => { if(thumbs.has(i.dataset.th) || !eye) thumb(i); else eye.observe(i); });
  $('more').hidden = list.length <= S.show;
  drawReading(); drawBackup();
}
function drawBackup(){
  const n = [...items.values()].filter(it => Math.max(it.created, it.updated||0) > (prefs.backup||0)).length;
  $('bkInfo').textContent = !items.size ? 'Your pictures are saved only on this phone, so save a backup now and then.'
    : !n ? `Everything is in your backup from ${showDate(prefs.backup)}.`
    : prefs.backup ? `${plural(n,'screenshot')} added or changed since your backup from ${showDate(prefs.backup)}.`
    : `No backup yet. ${n===1?'Your screenshot is':'Your '+n+' screenshots are'} saved only on this phone.`;
}
async function drawStorage(){
  let used = 0; for(const it of items.values()) used += it.size||0;
  let safe = null; try { safe = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch(e){}
  $('stInfo').textContent = (items.size ? `Your pictures use about ${size(used)}. ` : '') + 'They are copies, and nothing is uploaded. Deleting the app icon deletes them.' + (safe === false ? ' Your iPhone may also clear them if it runs very low on space.' : '');
}

/* ---------- one screenshot ---------- */
let cur = {id:null, url:null, blob:null};
function freeCur(){ if(cur.url) URL.revokeObjectURL(cur.url); cur = {id:null,url:null,blob:null}; $('oImg').removeAttribute('src'); $('vImg').removeAttribute('src'); $('view').hidden = true; }
function drawOne(){
  const it = items.get(S.view); if(!it) return;
  $('oLabel').textContent = title(it);
  $('oMeta').textContent = `Added ${showDate(it.created)}, ${size(it.size||0)}`;
  $('oTags').innerHTML = (it.tags||[]).map(t => `<span>${esc(t)}</span>`).join('');
  $('oNote').textContent = it.note || '';
  $('oText').textContent = it.text || (it.ocr==='wait' ? 'Not read yet.' : it.ocr==='fail' ? "The app couldn't read this one. A label and tags will still find it." : 'No words found.');
  $('oCopy').hidden = !it.text;
}
async function loadOne(id){
  if(cur.id === id) return; freeCur(); cur.id = id;
  try {
    const it = items.get(id), b = await getOne('pics', id); if(cur.id !== id) return;
    if(!b) throw new Error('missing');
    cur.blob = new Blob([b], {type:it.type}); cur.url = URL.createObjectURL(cur.blob);
    $('oImg').src = cur.url; $('oImg').alt = title(it);
  } catch(e){ if(cur.id === id){ cur.id = null; note("Couldn't open this picture. Close the app and open it again.", 6000); } }
}
let homeY = 0;
function route(){
  const m = /^#s-([a-z0-9]+)$/.exec(location.hash), was = S.view;
  S.view = m && items.has(m[1]) ? m[1] : null;
  if(S.view && !was) homeY = scrollY;
  $('home').hidden = !!S.view; $('one').hidden = !S.view; document.querySelector('.fab').hidden = !!S.view;
  if(S.view){ drawOne(); loadOne(S.view); scrollTo(0,0); } else { freeCur(); render(); drawStorage(); scrollTo(0, was ? homeY : 0); }
}
addEventListener('hashchange', route);

/* ---------- add and edit ---------- */
let mode = 'add', draft = [], picked = [], editId = null, base = '', saving = false;
function drawTags(){
  const have = allTags().map(t => t[0]), l = [...picked, ...have, ...SUGGEST].filter((t,i,a) => a.findIndex(x => fold(x)===fold(t))===i).slice(0,Math.max(18,picked.length));
  $('eTags').innerHTML = l.map(t => `<button type="button" data-pt="${esc(t)}" aria-pressed="${picked.includes(t)}">${esc(t)}</button>`).join('');
}
function addTag(){
  const v = $('eNew').value.replace(/\s+/g,' ').trim().slice(0,24); $('eNew').value = '';
  if(!v) return;
  const known = [...picked, ...allTags().map(t => t[0]), ...SUGGEST].find(t => fold(t)===fold(v)) || v;
  if(!picked.includes(known)) picked.push(known);
  drawTags();
}
function openSheet(m, it){
  mode = m; saving = false; $('efErr').textContent = ''; $('eNew').value = '';
  $('efSave').disabled = $('efNo').disabled = false;
  const many = m==='add' && draft.length > 1;
  $('efT').textContent = m==='edit' ? 'Edit' : many ? `Add ${draft.length} screenshots` : 'Add screenshot';
  $('lbBox').hidden = m==='add'; $('ntBox').hidden = many; $('txBox').hidden = m==='add';
  $('tagT').textContent = many ? 'Tags for all of them' : 'Tags';
  picked = it ? [...(it.tags||[])] : S.tag ? [S.tag] : [];
  $('eLabel').value = it ? it.label||'' : ''; $('eNote').value = it ? it.note||'' : ''; $('eText').value = base = it ? it.text||'' : '';
  editId = it ? it.id : null;
  $('efSave').textContent = m==='edit' ? 'Save changes' : 'Save';
  drawRows(); drawTags(); $('sheet').hidden = false; document.querySelector('#ef').scrollTop = 0;
}
function drawRows(){
  $('rows').innerHTML = mode==='edit' ? '' : draft.map((d,i) => `<div class="rw"><img alt="" src="${d.url}"><div class="d"><input data-i="${i}" maxlength="80" autocomplete="off" placeholder="${draft.length>1?'Label':'Label, e.g. dorm water receipt'}" aria-label="Label for picture ${i+1}" value="${esc(d.label)}">${d.dup?'<span class="mt">Looks like you already saved this one</span>':''}</div>${draft.length>1?`<button type="button" class="x" data-act="skip" data-i="${i}" aria-label="Leave out picture ${i+1}">×</button>`:''}</div>`).join('');
}
$('rows').addEventListener('input', e => { const d = draft[e.target.dataset.i]; if(d) d.label = e.target.value; });
function clearDraft(){ draft.forEach(d => URL.revokeObjectURL(d.url)); draft = []; }
function closeSheet(){ if(saving) return; $('sheet').hidden = true; clearDraft(); $('rows').innerHTML = ''; editId = null; }

$('pick').addEventListener('change', async () => {
  const all = [...$('pick').files]; $('pick').value = ''; if(!all.length) return;
  const files = all.slice(0,MAX_PICK); clearDraft(); let bad = 0;
  const known = new Set([...items.values()].map(it => it.hash).filter(Boolean));
  for(const [i,f] of files.entries()){
    note(`Getting ${i+1} of ${files.length} ready…`);
    try {
      const d = await decode(f); let t; try { t = await makeThumb(d); } finally { d.free(); }
      const hash = await hashOf(await f.arrayBuffer());
      draft.push({file:f, thumb:t, url:URL.createObjectURL(t), label:'', hash, dup:!!hash && known.has(hash)});
      if(hash) known.add(hash);
    } catch(e){ bad++; }
  }
  const msg = [bad ? `${plural(bad,'picture')} couldn't be opened.` : '', all.length > MAX_PICK ? `Only the first ${MAX_PICK} were taken. Add the rest after this.` : ''].filter(Boolean).join(' ');
  note(msg, 7000);
  if(draft.length) openSheet('add');
});
async function saveDraft(){
  const tags = [...picked], nt = draft.length===1 ? $('eNote').value.trim() : '', total = draft.length; let done = 0;
  while(draft.length){
    const d = draft[0];
    $('efSave').textContent = `Saving ${done+1} of ${total}…`;
    const p = await decode(d.file); let pic; try { pic = await makePic(d.file, p); } finally { p.free(); }
    const buf = await pic.arrayBuffer(), now = Date.now();
    const it = {id:newId(), label:d.label.trim().slice(0,80), tags:[...tags], note:nt.slice(0,1000), text:'', ocr:'wait', tries:0, created:now, updated:now, w:p.w, h:p.h, type:pic.type, size:buf.byteLength, hash:d.hash};
    await saveAll(it, buf, await d.thumb.arrayBuffer());
    items.set(it.id, it); URL.revokeObjectURL(d.url); draft.shift(); done++;
  }
  return done;
}
$('ef').addEventListener('submit', async ev => {
  ev.preventDefault(); if(saving) return; addTag(); saving = true;
  $('efSave').disabled = $('efNo').disabled = true; $('efErr').textContent = '';
  try {
    if(mode==='edit'){
      const data = {label:$('eLabel').value.trim().slice(0,80), tags:[...picked], note:$('eNote').value.trim().slice(0,1000), updated:Date.now()};
      if($('eText').value !== base) Object.assign(data, {text:$('eText').value.trim().slice(0,20000), ocr:'done', tries:0});
      await patch(editId, data); note('Changes saved.', 2500);
    } else {
      const n = await saveDraft(); S.q = ''; $('q').value = ''; if(!picked.includes(S.tag)) S.tag = '';
      note(n===1 ? 'Screenshot saved ♡' : `${n} screenshots saved ♡`, 3000);
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist().then(drawStorage,()=>{}); } catch(e){}
    }
    saving = false; closeSheet(); route(); readQueue();
  } catch(e){
    saving = false; $('efSave').disabled = $('efNo').disabled = false; $('efSave').textContent = 'Try again';
    $('efErr').textContent = e && (e.message==='unreadable' || e.message==='canvas') ? "One picture couldn't be opened, so it wasn't saved. Remove it and try again." : saveError(e);
    drawRows(); render(); readQueue();
  }
});

/* ---------- questions ---------- */
let cfCb = null;
function ask(t, text, ok, cb, no){ $('cfT').textContent = t; $('cfP').textContent = text; $('cfOk').textContent = ok; $('cfNo').textContent = no || 'Cancel'; $('cfNo').hidden = no === ''; cfCb = cb; $('cfm').hidden = false; }

/* ---------- backup: one .zip file with the pictures and a list ---------- */
const CRC = (() => { const t = new Uint32Array(256); for(let i=0;i<256;i++){ let c = i; for(let k=0;k<8;k++) c = c&1 ? 0xEDB88320^(c>>>1) : c>>>1; t[i] = c>>>0; } return t; })();
function crc(u){ let c = 0xFFFFFFFF; for(let i=0;i<u.length;i++) c = CRC[(c^u[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
function zipper(){
  const parts = [], dir = []; let at = 0; const enc = new TextEncoder();
  const head = (sig,extra,n,c,len) => { const b = new DataView(new ArrayBuffer(sig===0x04034b50?30:46)); let o = 0; const u16 = v => { b.setUint16(o,v,true); o += 2; }, u32 = v => { b.setUint32(o,v,true); o += 4; };
    u32(sig); if(extra) u16(20); u16(20); u16(0x800); u16(0); u16(0); u16(0x5A21); u32(c); u32(len); u32(len); u16(n); u16(0);
    if(extra){ u16(0); u16(0); u16(0); u32(0); u32(extra.at); } return b.buffer; };
  return {
    add(name, bytes){ const n = enc.encode(name), c = crc(bytes); parts.push(new Blob([head(0x04034b50,null,n.length,c,bytes.length), n, bytes])); dir.push(new Blob([head(0x02014b50,{at},n.length,c,bytes.length), n])); at += 30+n.length+bytes.length; if(at > 3.9e9) throw new Error('toobig'); },
    end(){ const d = new Blob(dir), e = new DataView(new ArrayBuffer(22)); e.setUint32(0,0x06054b50,true); e.setUint16(8,dir.length,true); e.setUint16(10,dir.length,true); e.setUint32(12,d.size,true); e.setUint32(16,at,true); return new Blob([...parts,d,e.buffer],{type:'application/zip'}); }
  };
}
async function unzip(file){
  const slice = async (a,b) => new Uint8Array(await file.slice(a,b).arrayBuffer());
  const tail = await slice(Math.max(0,file.size-66000), file.size); let i = tail.length-22;
  while(i>=0 && !(tail[i]===0x50 && tail[i+1]===0x4b && tail[i+2]===5 && tail[i+3]===6)) i--;
  if(i<0) throw new Error('notzip');
  const e = new DataView(tail.buffer, i), n = e.getUint16(10,true), len = e.getUint32(12,true), at = e.getUint32(16,true);
  const cd = await slice(at, at+len), v = new DataView(cd.buffer), files = new Map(), dec = new TextDecoder(); let o = 0;
  for(let k=0;k<n;k++){
    if(v.getUint32(o,true) !== 0x02014b50) throw new Error('notzip');
    const nl = v.getUint16(o+28,true);
    files.set(dec.decode(cd.subarray(o+46,o+46+nl)), {how:v.getUint16(o+10,true), crc:v.getUint32(o+16,true), len:v.getUint32(o+20,true), at:v.getUint32(o+42,true)});
    o += 46+nl+v.getUint16(o+30,true)+v.getUint16(o+32,true);
  }
  return { has:f => files.has(f), async read(name){
    const f = files.get(name); if(!f || f.how!==0) throw new Error('missing');
    const h = new DataView((await slice(f.at,f.at+30)).buffer), s = f.at+30+h.getUint16(26,true)+h.getUint16(28,true), b = await slice(s,s+f.len);
    if(b.length!==f.len || crc(b)!==f.crc) throw new Error('damaged'); return b;
  }};
}
let working = false;
async function backup(){
  if(working) return; if(!items.size){ ask('Nothing to back up yet','Add a screenshot first.','OK',null,''); return; }
  working = true; const at = Date.now();
  try {
    const z = zipper(), list = [], l = [...items.values()]; let i = 0, lost = 0;
    for(const it of l){
      note(`Preparing your backup, ${++i} of ${l.length}…`);
      const [pic,th] = [await getOne('pics',it.id), await getOne('thumbs',it.id)]; if(!pic || !th){ lost++; continue; }
      const name = (it.label||'screenshot').normalize('NFD').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40) || 'screenshot';
      const file = `pictures/${name}-${it.id}.${it.type==='image/png'?'png':'jpg'}`;
      z.add(file, new Uint8Array(pic)); z.add(`small/${it.id}.jpg`, new Uint8Array(th));
      const {tries, ...m} = it; list.push({...m, file});
    }
    z.add('list.json', new TextEncoder().encode(JSON.stringify({app:'shots', v:1, exported:new Date(at).toISOString(), items:list}, null, 1)));
    const d = new Date(at), pad = n => String(n).padStart(2,'0');
    const file = new File([z.end()], `shots-backup-${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}.zip`, {type:'application/zip'});
    note('');
    // A second tap is needed because the iPhone only opens its share menu right after a tap.
    ask('Your backup is ready', `${plural(list.length,'screenshot')}, ${size(file.size)}.${lost ? ` ${lost} couldn't be read and ${lost===1?'is':'are'} not in it.` : ''}\nTap Save, then pick Save to Files. Anyone who opens this file can see your pictures, so keep it somewhere private.`, 'Save', () => giveFile(file, at));
  } catch(e){ note(e.message==='toobig' ? 'Your pictures are too big for one backup file.' : "Couldn't prepare the backup. Close the app, open it again and retry.", 7000); }
  working = false;
}
async function giveFile(file, at){
  const done = () => { if(at){ setPref('backup', at); drawBackup(); note('Backup saved. Check that you can see it in Files.', 6000); } };
  if(navigator.canShare && navigator.canShare({files:[file]})){
    try { await navigator.share({files:[file]}); done(); return; }
    catch(e){ if(e && e.name==='AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); done();
}
const str = (v,n) => typeof v==='string' ? v.slice(0,n) : '';
$('rFile').addEventListener('change', async () => {
  const f = $('rFile').files[0]; $('rFile').value = ''; if(!f || working) return;
  let z, l;
  try {
    z = await unzip(f); const d = JSON.parse(new TextDecoder().decode(await z.read('list.json')));
    if(d.app!=='shots' || !Array.isArray(d.items)) throw new Error('other');
    l = d.items.filter(m => m && /^s[a-z0-9]{6,30}$/.test(m.id) && KEEP.includes(m.type) && typeof m.file==='string' && z.has(m.file) && z.has(`small/${m.id}.jpg`));
  } catch(e){ note("That file isn't a backup from this app, or it's damaged.", 6000); return; }
  const fresh = l.filter(m => !items.has(m.id));
  if(!fresh.length){ ask('Nothing new in this backup', `All ${l.length} of its screenshots are already here.`, 'OK', null, ''); return; }
  ask('Restore this backup?', `${plural(fresh.length,'screenshot')} will be added. What's already here stays as it is.`, 'Restore', async () => {
    working = true; let ok = 0, bad = 0, full = null;
    for(const m of fresh){
      note(`Restoring ${ok+bad+1} of ${fresh.length}…`);
      try {
        const pic = await z.read(m.file), th = await z.read(`small/${m.id}.jpg`);
        const it = {id:m.id, label:str(m.label,80), tags:(Array.isArray(m.tags)?m.tags:[]).filter(t => typeof t==='string' && t.trim()).slice(0,30).map(t => t.slice(0,24)), note:str(m.note,1000), text:str(m.text,20000), ocr:['done','fail'].includes(m.ocr)?m.ocr:'wait', tries:0, created:+m.created||Date.now(), updated:+m.updated||+m.created||Date.now(), w:+m.w||0, h:+m.h||0, type:m.type, size:pic.length, hash:/^[0-9a-f]{64}$/.test(m.hash)?m.hash:''};
        await saveAll(it, pic.buffer, th.buffer); items.set(it.id,it); ok++;
      } catch(e){ if(e && e.name==='QuotaExceededError'){ full = e; break; } bad++; }
    }
    working = false; route(); readQueue();
    note(full ? `Restored ${ok} of ${fresh.length}, then your phone ran out of space for this app.` : bad ? `Restored ${ok}. ${bad} couldn't be read from the file.` : `Restored ${plural(ok,'screenshot')} ♡`, 8000);
  });
});

/* ---------- taps ---------- */
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
let warned = false;
async function sharePic(){
  const it = items.get(S.view); if(!it || !cur.blob) return;
  const name = (it.label||'screenshot').replace(/[\\/:*?"<>|\n]+/g,' ').trim().slice(0,60) + (it.type==='image/png'?'.png':'.jpg');
  giveFile(new File([cur.blob], name, {type:it.type}));
}
document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-act],[data-tag],[data-pt]'); if(!t) return;
  if(t.dataset.tag !== undefined){ S.tag = t.dataset.tag; S.show = PAGE; const x = $('tagbar').scrollLeft; render(); $('tagbar').scrollLeft = x; return; }
  if(t.dataset.pt !== undefined){ const p = t.dataset.pt; picked = picked.includes(p) ? picked.filter(x => x!==p) : [...picked,p]; t.setAttribute('aria-pressed', picked.includes(p)); return; }
  const act = t.dataset.act, it = items.get(S.view);
  if(act==='add'){
    if(ios && !standalone && !warned){ warned = true; ask('Add it to your Home Screen first?', "Pictures you add here in Safari don't move to the Home Screen app, and Safari can delete them after 7 days of not opening this page.", 'Add here anyway', () => $('pick').click(), 'Go back'); return; }
    $('pick').click();
  }
  else if(act==='open') location.hash = 's-'+t.dataset.id;
  else if(act==='home') location.hash = '';
  else if(act==='more'){ S.show += PAGE; render(); }
  else if(act==='clear'){ S.q = $('q').value = ''; S.show = PAGE; render(); $('q').focus(); }
  else if(act==='edit') openSheet('edit', it);
  else if(act==='close') closeSheet();
  else if(act==='addtag') addTag();
  else if(act==='skip'){ if(saving) return; const [d] = draft.splice(+t.dataset.i,1); URL.revokeObjectURL(d.url); $('efT').textContent = draft.length>1 ? `Add ${draft.length} screenshots` : 'Add screenshot'; $('efErr').textContent = ''; if(draft.length===1) $('ntBox').hidden = false; drawRows(); }
  else if(act==='share') sharePic();
  else if(act==='copy') navigator.clipboard.writeText(it.text).then(() => note('Words copied.', 2500), () => note("Couldn't copy. Press and hold the words instead.", 4000));
  else if(act==='reread') patch(it.id, {ocr:'wait', tries:0}).then(() => { note('Reading it again…', 2500); readQueue(); }, e => note(saveError(e), 6000));
  else if(act==='del') ask('Delete this screenshot?', `“${title(it)}” will be removed from this app. This can't be undone. The one in your Photos stays.`, 'Delete', async () => {
    try { await removeAll(it.id); items.delete(it.id); dropThumb(it.id); location.hash = ''; note('Deleted.', 2500); } catch(e){ note("Couldn't delete it. Close the app, open it again and retry.", 6000); }
  });
  else if(act==='zoom'){ if(cur.url){ $('vImg').src = cur.url; $('vImg').classList.remove('big'); $('view').hidden = false; } }
  else if(act==='unzoom') $('view').hidden = true;
  else if(act==='bigger') $('vImg').classList.toggle('big');
  else if(act==='backup') backup();
  else if(act==='restore') $('rFile').click();
  else if(act==='hideInstall'){ $('install').hidden = true; setPref('hint',1); }
  else if(act==='cfNo'){ $('cfm').hidden = true; cfCb = null; }
  else if(act==='cfYes'){ const cb = cfCb; cfCb = null; $('cfm').hidden = true; if(cb) cb(); }
});
$('q').addEventListener('input', () => { S.q = $('q').value; S.show = PAGE; render(); });
$('q').addEventListener('keydown', e => { if(e.key==='Enter') $('q').blur(); });
$('eNew').addEventListener('keydown', e => { if(e.key==='Enter'){ e.preventDefault(); addTag(); } });
document.addEventListener('keydown', e => { if(e.key!=='Escape') return; if(!$('cfm').hidden){ $('cfm').hidden = true; cfCb = null; } else if(!$('view').hidden) $('view').hidden = true; else if(!$('sheet').hidden) closeSheet(); });
addEventListener('online', () => { if(typeof Tesseract === 'undefined'){ const s = document.createElement('script'); s.src = 'ocr/tesseract.min.js'; s.onload = readQueue; document.head.appendChild(s); } else readQueue(); });
document.addEventListener('visibilitychange', () => { if(!document.hidden) readQueue(); });

/* ---------- start ---------- */
if(ios && !standalone && !prefs.hint) $('install').hidden = false;
if('serviceWorker' in navigator && location.protocol==='https:') navigator.serviceWorker.register('sw.js').catch(()=>{});
try { if(standalone && navigator.storage && navigator.storage.persist) navigator.storage.persist().then(drawStorage,()=>{}); } catch(e){}
tx(['items'],'readonly', t => t.objectStore('items').getAll()).then(l => {
  l.forEach(it => items.set(it.id, it)); route(); readQueue();
}).catch(() => { route(); note("Couldn't open your saved pictures. Close the app and open it again. Don't delete the app icon, because that deletes them."); });
}
