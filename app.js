{
'use strict';
const $=q=>document.querySelector(q), main=$('#main'), nav=$('#nav');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MIN=6e4, DAY=864e5;

/* ---------- days: a study day starts at 4 am local time ---------- */
const dayStart=(t=Date.now(),add=0)=>{const d=new Date(t-4*36e5);return new Date(d.getFullYear(),d.getMonth(),d.getDate()+add,4).getTime()};
const dayKey=(t=Date.now())=>{const d=new Date(t-4*36e5);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};

/* ---------- words and glosses ---------- */
const IX=new Map(WORDS.map((w,i)=>[w[0],i]));
const NOLINK=new Set(['việt nam','hà nội','sài gòn','tiền mặt']);
const split=(l,has)=>{const o=[];for(let i=0;i<l.length;){let k=3;for(;k>1;k--)if(i+k<=l.length&&has(l.slice(i,i+k).join(' ')))break;o.push([i,k]);i+=k}return o};
/* tokens: [{text, key, gloss, links:[word index]}] - longest dictionary match first */
const cache=new Map();
function tokens(s){
  if(cache.has(s))return cache.get(s);
  const raw=s.normalize('NFC').match(/[\p{L}\p{M}\d]+/gu)||[], low=raw.map(x=>x.toLowerCase());
  const out=split(low,p=>IX.has(p)||p in EXTRA).map(([i,k])=>{
    const key=low.slice(i,i+k).join(' '), text=raw.slice(i,i+k).join(' '), name=text==='Nam';
    let links=[];
    if(!name){
      if(IX.has(key))links.push(IX.get(key));
      if(key==='gia đình')links.push(IX.get('gia'));
      if(key in EXTRA&&!NOLINK.has(key)){const a=key.split(' ');for(const [x,n] of split(a,p=>IX.has(p))){const p=a.slice(x,x+n).join(' ');if(IX.has(p))links.push(IX.get(p))}}
    }
    const g=name?'Nam (name)':EXTRA[key]??(IX.has(key)?WORDS[IX.get(key)][1].split(';').slice(0,2).join(';'):'');
    return {text,key,gloss:g,links};
  });
  cache.set(s,out);return out;
}

/* ---------- saved state ---------- */
const KEY='vn-sentences-v1';
const DEF={per:10,modes:{r:true,l:true,b:true},typed:false,auto:true,rate:.85,gloss:true,topic:'',next:[],t:0};
let S={uid:null,set:{...DEF},cards:{},days:{},own:{},dirty:{}};
try{const x=JSON.parse(localStorage.getItem(KEY));if(x&&x.cards)S={...S,...x,set:{...DEF,...x.set}}}catch{}
const keep=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch{}};
let store=null, saved='local';
/* path is "cards/s12", "days/2026-01-31", "own/o1" or "set" */
const local=p=>{const [a,b]=p.split('/');return b?S[a][b]:S.set};
function touch(p){const o=local(p);o.t=Date.now();S.dirty[p]=o.t;keep();push(p)}
const busy=new Set();
async function push(p){
  if(!store||busy.has(p))return;busy.add(p);
  try{
    while(S.dirty[p]){const t=S.dirty[p];await store.ref(p).set(JSON.parse(JSON.stringify(local(p))));if(S.dirty[p]===t)delete S.dirty[p]}
    saved='cloud';keep();
  }catch(e){saved=e?.code==='quota_exceeded'?'full':'wait';if(!['invalid_argument','quota_exceeded'].includes(e?.code))setTimeout(()=>push(p),15e3+Math.random()*5e3)}
  busy.delete(p);status();
}
const reps=c=>['r','l','b'].reduce((n,m)=>n+(c?.[m]?.r||0),0);
function merge(p,got){
  const mine=local(p);
  const [a,b]=p.split('/');
  if(mine&&S.dirty[p]){
    if(a==='days'){for(const k of ['n','sib','rev','ok','extra'])mine[k]=Math.max(mine[k]||0,got[k]||0);return}
    /* a card answered here before the saved copy arrived must not erase a longer history */
    if(!(a==='cards'&&reps(got)>reps(mine)+1)&&(mine.t||0)>=(got.t||0))return;
    delete S.dirty[p];
  }
  const c=JSON.parse(JSON.stringify(got));
  if(b)S[a][b]=c;else S.set={...DEF,...c,modes:{...DEF.modes,...c.modes}};
}
async function connect(){
  if(!window.claude?.use)return false;
  const [db,user]=await Promise.all([claude.use('db'),claude.use('user')]);
  const id=db&&user&&await user.id();if(!id)return false;
  if(S.uid&&S.uid!==id)S={uid:id,set:{...DEF},cards:{},days:{},own:{},dirty:{}};
  S.uid=id;const base='data/users/'+id;
  const ref=p=>{const [a,b]=p.split('/');return b?db.doc(base+'/lists/'+a+'/'+b):db.doc(base+'/settings')};
  const waits=['cards','days','own'].map(a=>new Promise((ok,no)=>{
    db.collection(base+'/lists/'+a).limit(1000).onSnapshot(q=>{
      for(const c of q.docChanges())if(c.type!=='removed'&&!c.doc.metadata.hasPendingWrites)merge(a+'/'+c.doc.id,c.doc.data());
      if(!q.metadata.fromCache)ok();
      changed();
    },e=>{saved='wait';status();no(e)});
  }));
  waits.push(new Promise((ok,no)=>ref('set').onSnapshot(s=>{if(s.exists&&!s.metadata.hasPendingWrites)merge('set',s.data());if(!s.metadata.fromCache)ok();changed()},e=>{saved='wait';status();no(e)})));
  await Promise.all(waits);
  store={ref};saved='cloud';keep();
  for(const p of Object.keys(S.dirty))push(p);
  return true;
}
let chT;const changed=()=>{clearTimeout(chT);chT=setTimeout(()=>{keep();if(started&&!cur&&view==='practice')render()},200)};
const SAVED={cloud:'Progress saved to your account',local:'Progress saved in this browser only',wait:'Not saved to your account yet, retrying',full:'Storage is full, progress stays in this browser'};
const status=()=>{const e=$('#status');if(e)e.textContent=SAVED[saved]};

/* ---------- deck ---------- */
const TOPICS=[...new Set(SENTENCES.map(s=>s[3]))].sort();
const base=SENTENCES.map(([id,v,e,topic])=>({id,v,e,topic}));
const mine=()=>Object.entries(S.own).filter(([,o])=>!o.del).map(([id,o])=>({id,v:o.v,e:o.e,topic:'My sentences'}));
const deck=()=>[...mine(),...base];
const note=id=>S.own[id]&&!S.own[id].del?{id,v:S.own[id].v,e:S.own[id].e,topic:'My sentences'}:base.find(n=>n.id===id);

/* ---------- speech: recorded clips; for your own sentences a Vietnamese system voice, else word clips in a row ---------- */
let voice=null;
const pickVoice=()=>{try{const v=speechSynthesis.getVoices().filter(v=>/^vi([-_]|$)/i.test(v.lang));voice=v.find(x=>/premium|enhanced/i.test(x.name))||v[0]||null}catch{}};
pickVoice();try{speechSynthesis.addEventListener('voiceschanged',pickVoice)}catch{}
const FILES=window.CLIP_FILE||{}, clips={}, loading={}, player=new Audio();
window.CLIPS=o=>Object.assign(clips,o);
const load=n=>loading[n]??=new Promise((ok,no)=>{const e=document.createElement('script');e.src='audio/'+n+'.js';e.onload=ok;e.onerror=()=>{delete loading[n];no(new Error('Recording did not load'))};document.head.append(e)});
const BYTEXT=new Map(base.map(n=>[n.v,n.id]));
/* clip names for a text: one recording, or one per word; null when some word has none */
function clipsFor(text){
  const id=BYTEXT.get(text)??text.toLowerCase();if(id in FILES)return[id];
  const k=tokens(text).map(t=>t.key);return k.length&&k.every(x=>x in FILES)?k:null;
}
const canSay=text=>!!(voice||clipsFor(text));
const warm=text=>{for(const k of clipsFor(text)||[])load(FILES[k]).catch(()=>{})};
let turn=0;
const playClip=(k,rate)=>new Promise((ok,no)=>{
  const old=player.src;player.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(clips[k]),c=>c.charCodeAt(0))],{type:'audio/mpeg'}));
  if(old.startsWith('blob:'))URL.revokeObjectURL(old);
  player.defaultPlaybackRate=player.playbackRate=rate;player.onended=ok;player.onerror=no;player.play().catch(no);
});
async function say(text,slow){
  hush();const me=turn, rate=Math.max(.5,S.set.rate*(slow?.7:1)), k=clipsFor(text);
  if(k&&(k.length===1||!voice)){
    try{const need=[...new Set(k.map(x=>FILES[x]))];if(k.some(x=>!clips[x]))await Promise.all(need.map(load));
      for(const x of k){if(me!==turn)return;await playClip(x,rate)}return}
    catch(e){if(me!==turn||e?.name==='AbortError'||e?.name==='NotAllowedError')return}
  }
  if(voice){const u=new SpeechSynthesisUtterance(text);u.voice=voice;u.lang='vi-VN';u.rate=rate;speechSynthesis.speak(u)}
}
const hush=()=>{turn++;player.pause();try{speechSynthesis.cancel()}catch{}};

/* ---------- scheduler (SM-2 with learning steps, as in classic Anki) ---------- */
const STEPS=[1,10];
function grade(c,g,now=Date.now()){ /* g: 1 again, 2 hard, 3 good, 4 easy */
  c=c?{...c}:{s:'learn',k:0,e:2.5,i:0,r:0,l:0};c.r++;
  const days=n=>{c.s='review';c.i=n;c.d=dayStart(now,n)};
  if(c.s!=='review'){
    const re=c.s==='relearn';
    if(g===1){c.k=0;c.d=now+(re?10:STEPS[0])*MIN}
    else if(g===2)c.d=now+(re?10:c.k?STEPS[1]:6)*MIN;
    else if(g===4)days(re?c.i+1:4);
    else if(re||c.k>=STEPS.length-1)days(re?c.i:1);
    else{c.k++;c.d=now+STEPS[c.k]*MIN}
    return c;
  }
  if(g===1){c.l++;c.e=Math.max(1.3,c.e-.2);c.i=Math.max(1,Math.round(c.i*.4));c.s='relearn';c.d=now+10*MIN;return c}
  const late=Math.max(0,Math.round((dayStart(now)-c.d)/DAY)), i=c.i;
  const hard=Math.max(i+1,Math.round(i*1.2)), good=Math.max(hard+1,Math.round((i+late/2)*c.e)), easy=Math.max(good+1,Math.round((i+late)*c.e*1.3));
  if(g===2)c.e=Math.max(1.3,c.e-.15);if(g===4)c.e+=.15;
  days(Math.min(3650,[0,0,hard,good,easy][g]));return c;
}
const span=ms=>ms<36e5?Math.max(1,Math.round(ms/MIN))+' min':ms<DAY?Math.round(ms/36e5)+' h':ms<30*DAY?plural(Math.round(ms/DAY),'day'):ms<365*DAY?(ms/DAY/30.4).toFixed(1).replace('.0','')+' mo':(ms/DAY/365).toFixed(1)+' yr';
const plural=(n,w)=>n+' '+w+(n===1?'':'s');
const until=(c,now)=>c.s==='review'?plural(c.i,'day'):span(c.d-now);

/* ---------- queue ---------- */
const modes=()=>['r','l','b'].filter(m=>S.set.modes[m]&&(m!=='l'||voice||window.CLIP_FILE));
const today=()=>S.days[dayKey()]||(S.days[dayKey()]={n:0,sib:0,rev:0,ok:0,extra:0,t:0});
let sinceNew=0;
function queue(){
  const now=Date.now(), end=dayStart(now,1), t0=dayStart(now), M=modes(), first=M[0]||'r', T=today();
  const learn=[],due=[],sib=[],fresh=[];
  const pin=new Set(S.set.next);
  for(const n of deck()){
    const c=S.cards[n.id];if(c?.x)continue;
    if(!c||!['r','l','b'].some(m=>c[m])){if(!S.set.topic||n.topic===S.set.topic||pin.has(n.id))fresh.push(n);continue}
    const seenToday=m=>['r','l','b'].some(o=>o!==m&&c[o]&&(c[o].last||0)>=t0);
    for(const m of M){if(m==='l'&&!canSay(n.v))continue;const k=c[m];
      if(k){if(k.s!=='review')learn.push({n,m,d:k.d});else if(k.d<end&&!seenToday(m))due.push({n,m,d:k.d})}
      else if(!seenToday(m)&&(c[first]?.s==='review'||!c[first]))sib.push({n,m,d:0});
    }
  }
  /* listening before building, one form of a sentence per day, reviews first */
  const one=new Set([...due,...learn].map(x=>x.n.id)),sibs=sib.filter(x=>!one.has(x.n.id)&&one.add(x.n.id)).slice(0,Math.max(0,S.set.per*2+(T.extra||0)-T.sib));
  fresh.sort((a,b)=>pin.has(b.id)-pin.has(a.id));
  const nw=fresh.slice(0,Math.max(0,S.set.per+(T.extra||0)-T.n)).map(n=>({n,m:first,d:0}));
  learn.sort((a,b)=>a.d-b.d);due.sort((a,b)=>a.d-b.d);
  return {learn,due,add:[...sibs,...nw],left:fresh.length,now};
}
function pick(q){
  const ready=q.learn.find(x=>x.d<=q.now&&x.n.id!==lastId)||q.learn.find(x=>x.d<=q.now);
  if(ready)return ready;
  if(q.add.length&&(!q.due.length||sinceNew>=3))return q.add[0];
  if(q.due.length)return q.due[0];
  const l=q.learn[0];return l&&l.d-q.now<20*MIN?l:null;
}

/* ---------- practice ---------- */
let view='practice',cur=null,shown=false,undo=[],lastId='',built=[],tiles=[],result=null,started=false,shownNew=[];
const known=()=>{const s=new Set();for(const n of deck()){const c=S.cards[n.id];if(c&&['r','l','b'].some(m=>c[m]?.s==='review'||c[m]?.s==='relearn'))for(const t of tokens(n.v))for(const i of t.links)s.add(i)}return s};
const SPK='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9zm12.5-1.2v8.4a5 5 0 0 0 0-8.4zm0-4.3v2.2a7 7 0 0 1 0 12.6v2.2a9 9 0 0 0 0-17z"/></svg>';
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const cap=(t,i)=>i===0&&!/^(Nam|Lan|Hà Nội|Sài Gòn|Việt)/.test(t)?t[0].toLowerCase()+t.slice(1):t;
function deal(){
  cur=pick(queue());shown=false;result=null;built=[];hush();
  if(cur){
    const k=known();shownNew=S.cards[cur.n.id]?[]:tokens(cur.n.v).filter(t=>t.links.length&&!t.links.some(i=>k.has(i))).map(t=>t.key);
    if(cur.m==='b'){
      const words=tokens(cur.n.v).map((t,i)=>cap(t.text,i)), have=new Set(words.map(w=>w.toLowerCase()));
      const others=shuffle(tokens(base[Math.floor(Math.random()*150)].v).concat(tokens(base[Math.floor(Math.random()*150)].v)).map((t,i)=>t.text.toLowerCase()).filter(w=>!have.has(w)&&!/^(nam|lan|việt nam|hà nội)$/.test(w)));
      tiles=shuffle([...words,...new Set(others.slice(0,2))]);
    }
  }
  if(cur)warm(cur.n.v);
  render();
  if(cur?.m==='l'&&S.set.auto)say(cur.n.v);
}
const plain=s=>s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\d\s]/gu,' ').replace(/\s+/g,' ').trim();
const bare=s=>plain(s).normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
function check(){
  const want=plain(cur.n.v), got=plain(S.set.typed?($('#typed')?.value||''):built.map(i=>tiles[i]).join(' '));
  if(!got){reveal();return}
  const ok=want===got, near=!ok&&bare(want)===bare(got), w=want.split(' ');
  const html=ok?'Correct.':(near?'Right letters, but check the accents: ':'You wrote: ')+got.split(' ').map((x,i)=>x===w[i]?esc(x):'<s>'+esc(x)+'</s>').join(' ')+(near?'':'<br><span class="note">Another word order can also be right. Grade yourself.</span>');
  result={ok,near,html};reveal();
}
function reveal(){if(!cur||shown)return;shown=true;render();if(S.set.auto&&cur.m!=='l')say(cur.n.v)}
function answer(g){
  if(!cur||!shown)return;
  const {n,m}=cur, now=Date.now(), old=S.cards[n.id]?JSON.parse(JSON.stringify(S.cards[n.id])):null, T=today(), day=dayKey();
  undo.push({id:n.id,m,old,day,log:{...T},next:[...S.set.next],since:sinceNew});if(undo.length>50)undo.shift();
  const c=S.cards[n.id]||(S.cards[n.id]={}), isNew=!c[m];
  if(isNew){if(['r','l','b'].some(o=>c[o]))T.sib++;else T.n++;sinceNew=0}else sinceNew++;
  c[m]={...grade(c[m],g,now),last:now};T.rev++;if(g>1)T.ok++;
  if(S.set.next.includes(n.id)){S.set.next=S.set.next.filter(x=>x!==n.id);touch('set')}
  touch('cards/'+n.id);touch('days/'+day);lastId=n.id;deal();
}
function back(){
  const u=undo.pop();if(!u)return;
  S.cards[u.id]=u.old||{};touch('cards/'+u.id);
  S.days[u.day]=u.log;touch('days/'+u.day);sinceNew=u.since;
  if(u.next.length!==S.set.next.length){S.set.next=u.next;touch('set')}
  hush();const n=note(u.id);if(n){deal();cur={n,m:u.m,d:0};shown=u.m!=='b';result=null;if(u.m==='b'){tiles=shuffle(tokens(n.v).map((t,i)=>cap(t.text,i)));built=[]}render()}else deal();
}
const glossHTML=v=>'<div class="gloss">'+tokens(v).map(t=>`<button data-say="${esc(t.text)}" class="${shownNew.includes(t.key)?'new':''}"><b lang="vi">${esc(t.text)}</b><small>${esc(t.gloss||'not in the word list')}</small></button>`).join('')+'</div>';
const ASK={r:'What does this mean?',l:'Listen. What does it mean?',b:'Say it in Vietnamese'};
function practice(){
  const q=queue();
  if(!cur)return done(q);
  const {n,m}=cur, c=S.cards[n.id]?.[m], now=Date.now();
  const say2=canSay(n.v)&&(m!=='b'||shown)?`<div class="say"><button data-a="play">Play</button><button data-a="slow">Slower</button></div>`:'';
  const vi=`<p class="big" lang="vi">${esc(n.v)}</p>`, en=`<p class="ans">${esc(n.e)}</p>`;
  let mid='',under='';
  if(m==='r')mid=vi+(shown?en:'');
  if(m==='l')mid=shown?vi+en:'';
  if(m==='b'){
    mid=shown?vi+en:`<p class="big">${esc(n.e)}</p>`+(S.set.typed?`<input class="typed" id="typed" aria-label="Your Vietnamese sentence" lang="vi" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type the sentence">`:`<div class="slot" aria-label="Your sentence">${built.map((t,i)=>`<button data-out="${i}" lang="vi">${esc(tiles[t])}</button>`).join('')}</div>`);
    if(!shown)under=(S.set.typed?'':`<div class="tiles">${tiles.map((t,i)=>`<button data-in="${i}" lang="vi" ${built.includes(i)?'disabled':''}>${esc(t)}</button>`).join('')}</div>`)+`<button class="solid wide" data-a="check">Check</button>`;
  }
  const sug=result?(result.ok?3:result.near?2:1):0;
  main.innerHTML=`<div class="row top"><div><span><b>${q.add.length}</b> new</span><span><b>${q.learn.length}</b> learning</span><span><b>${q.due.length}</b> to review</span></div><span class="note" style="margin:0">${esc(n.topic)}</span></div>
  <section class="plate" aria-live="polite"><div class="in"><p class="ask">${ASK[m]}</p><div class="mid">${mid}</div>${say2}</div></section>
  ${result?`<p class="verdict">${result.html}</p>`:''}
  ${shown?`<div class="grade">${['Again','Hard','Good','Easy'].map((l,i)=>{return `<button data-g="${i+1}" class="${sug===i+1?'pick':''}">${l}<small>${until(grade(c,i+1,now),now)}</small></button>`}).join('')}</div>`+(S.set.gloss?glossHTML(n.v)+(shownNew.length?'<p class="note">Words in red are new to you. Tap a word to hear it.</p>':''):''):under||'<button class="solid wide" data-a="show">Show answer</button>'}
  <div class="row foot"><div class="row"><button data-a="undo" ${undo.length?'':'disabled style="opacity:.4"'}>Undo</button><button data-a="skip">Never show this sentence</button></div><span id="status" class="note"></span></div>`;
  status();
}
function done(q){
  const T=today(), l=q.learn[0], anyMode=modes().length;
  const tomorrow=Object.values(S.cards).reduce((a,c)=>a+(c.x?0:['r','l','b'].filter(m=>c[m]?.s==='review'&&c[m].d>=dayStart(Date.now(),1)&&c[m].d<dayStart(Date.now(),2)).length),0);
  main.innerHTML=`<section class="plate"><div class="in"><div class="mid"><p class="big">${anyMode?(T.rev?'Done for today':'Nothing due right now'):'No practice type is on'}</p><p class="ans">${anyMode?(T.rev?`${plural(T.rev,'answer')} today, ${Math.round(T.ok/T.rev*100)}% remembered. `:'')+(l?`Next card in ${span(l.d-Date.now())}. `:'')+`${plural(tomorrow,'review')} due tomorrow.`:'Turn on at least one type under Progress.'}</p></div></div></section>
  ${q.left&&anyMode?`<button class="solid wide" data-a="more">Learn 5 more sentences</button>`:''}
  <div class="row foot"><button data-a="undo" ${undo.length?'':'disabled style="opacity:.4"'}>Undo</button><span id="status" class="note"></span></div>`;status();
}

/* ---------- sentences ---------- */
let F={q:'',topic:'',state:'',max:40},WF={q:'',level:'',state:'',max:100},edit=null,draft='',msg='';
const stateOf=id=>{const c=S.cards[id];if(c?.x)return['off','Hidden'];const a=c?['r','l','b'].map(m=>c[m]).filter(Boolean):[];if(!a.length)return S.set.next.includes(id)?['new','Up next']:['new','New'];
  const d=Math.min(...a.map(k=>k.d)), n=Math.round((dayStart(d)-dayStart())/DAY);return[a.some(k=>k.s==='review')?'known':'learning',n<=0?'Due today':n===1?'Due tomorrow':'Due in '+n+' days']};
const sentence=n=>{const [k,l]=stateOf(n.id), own=!!S.own[n.id];return `<div class="item">${canSay(n.v)?`<button class="play" data-say="${esc(n.v)}" aria-label="Play sentence">${SPK}</button>`:'<span></span>'}<div><b lang="vi">${esc(n.v)}</b><br>${esc(n.e)}<br><small>${esc(n.topic)}, ${l.toLowerCase()}</small></div><div class="acts">${k==='new'&&l==='New'?`<button data-next="${n.id}">Learn next</button>`:''}${k==='off'?`<button data-hide="${n.id}">Bring back</button>`:`<button data-hide="${n.id}">Hide</button>`}${own?`<button data-edit="${n.id}">Edit</button><button data-del="${n.id}">Delete</button>`:''}</div></div>`};
const opt=(v,l,c)=>`<option value="${esc(v)}" ${v===c?'selected':''}>${esc(l)}</option>`;
function sentences(){
  main.innerHTML=`<h2>${deck().length} sentences</h2><div class="row filters"><input type="search" id="sq" aria-label="Search sentences" placeholder="Search, accents optional" value="${esc(F.q)}"><select id="st" aria-label="Topic">${opt('','All topics',F.topic)}${opt('My sentences','My sentences',F.topic)}${TOPICS.map(t=>opt(t,t,F.topic)).join('')}</select><select id="ss" aria-label="Status">${[['','Any status'],['new','New'],['learning','Learning'],['known','Reviewing'],['off','Hidden']].map(([v,l])=>opt(v,l,F.state)).join('')}</select></div><div id="list"></div>
  <h3 id="addh">${edit?'Edit sentence':'Add your own sentences'}</h3><p>One per line: Vietnamese, then a semicolon or tab, then English. New ones are studied first.</p><textarea id="own" aria-label="Your sentences" placeholder="Tôi thích phở bò ; I like beef pho">${esc(draft)}</textarea><div class="row"><button class="solid" data-a="add">${edit?'Save change':'Add sentences'}</button>${edit?'<button data-a="cancel">Cancel</button>':''}<button class="line" data-a="copy">Copy deck for Anki</button><span role="status" id="msg">${esc(msg)}</span></div>`;
  sentList();
}
const hit=(q,...a)=>{const b=bare(q), p=plain(q), acc=p!==b;return !p||a.some(x=>acc?plain(x).includes(p):bare(x).includes(b))};
function sentList(){
  const a=deck().filter(n=>(!F.topic||n.topic===F.topic)&&(!F.state||stateOf(n.id)[0]===F.state)&&hit(F.q,n.v,n.e));
  $('#list').innerHTML=a.length?`<div class="sheet">${a.slice(0,F.max).map(sentence).join('')}</div>${a.length>F.max?`<button class="line wide" data-a="moreS">Show more (${a.length-F.max} left)</button>`:''}`:'<p>No sentences match. Clear the search or pick another topic.</p>';
}
function addOwn(){
  const lines=draft.split('\n').map(l=>l.trim()).filter(Boolean), bad=[], good=[];
  for(const l of lines){const m=l.match(/^(.+?)\s*[;\t|]\s*(.+)$/);m?good.push([m[1].normalize('NFC').trim(),m[2].trim()]):bad.push(l)}
  if(edit){if(good.length!==1||bad.length){msg='Keep one line: Vietnamese ; English';return sentences()}S.own[edit]={v:good[0][0],e:good[0][1]};touch('own/'+edit);edit=null;draft='';msg='Saved.';return sentences()}
  const stamp=Date.now().toString(36), have=new Set(deck().map(n=>plain(n.v)));let k=0,dup=0;
  good.forEach(([v,e],i)=>{if(have.has(plain(v))){dup++;return}have.add(plain(v));const id='o'+stamp+i;S.own[id]={v,e};touch('own/'+id);k++});
  draft=bad.join('\n');msg=(k?plural(k,'sentence')+' added. ':'')+(dup?plural(dup,'sentence')+' already in the deck. ':'')+(bad.length?'The lines left here need a semicolon between the two languages.':'')||'Write a sentence first.';sentences();
}

/* ---------- words ---------- */
let byWord=null,met=new Set();
const wordMap=()=>{byWord=WORDS.map(()=>[]);for(const n of deck())for(const i of new Set(tokens(n.v).flatMap(t=>t.links)))byWord[i].push(n);met=known()};
function words(){
  wordMap();
  main.innerHTML=`<h2>${met.size} of 1,000 words met</h2><p>A word counts once a sentence that uses it has moved on to review. Open a word to see its sentences.</p><div class="row filters"><input type="search" id="wq" aria-label="Search words" placeholder="Search, accents optional" value="${esc(WF.q)}"><select id="wl" aria-label="Level">${opt('','All levels',WF.level)}${['A1','A2','B1','B2'].map(l=>opt(l,l,WF.level)).join('')}</select><select id="ws" aria-label="Status">${opt('','Met or not',WF.state)}${opt('met','Met',WF.state)}${opt('not','Not met yet',WF.state)}</select></div><div id="list"></div>`;wordList();
}
function wordList(){
  const a=WORDS.map((w,i)=>[w,i]).filter(([w,i])=>(!WF.level||w[3]===WF.level)&&(!WF.state||(WF.state==='met')===met.has(i))&&hit(WF.q,w[0],w[1]));
  $('#list').innerHTML=a.length?`<div class="sheet">${a.slice(0,WF.max).map(([w,i])=>`<details class="word" data-w="${i}"><summary><span class="n">${i+1}</span><b lang="vi">${esc(w[0])}</b><span>${esc(w[1])}</span><span class="n">${w[3]}${met.has(i)?', met':''}</span></summary><div class="ex"></div></details>`).join('')}</div>${a.length>WF.max?`<button class="line wide" data-a="moreW">Show more (${a.length-WF.max} left)</button>`:''}`:'<p>No words match. Clear the search or the filters.</p>';
}
main.addEventListener('toggle',e=>{const d=e.target;if(d.open&&d.dataset.w){const i=+d.dataset.w;d.lastElementChild.innerHTML=(canSay(WORDS[i][0])?`<button data-say="${esc(WORDS[i][0])}" class="line">Hear the word</button>`:'')+byWord[i].slice(0,8).map(sentence).join('')}},true);

/* ---------- progress and settings ---------- */
function progress(){
  const m=known(), D=S.days, now=Date.now();let streak=0;for(let i=D[dayKey()]?.rev?0:1;D[dayKey(dayStart(now,-i)+1)]?.rev;i++)streak++;
  const ks=Object.values(S.cards).filter(c=>!c.x).flatMap(c=>['r','l','b'].map(x=>c[x]).filter(Boolean));
  const sen=Object.values(S.cards).filter(c=>['r','l','b'].some(x=>c[x]?.s==='review'||c[x]?.s==='relearn')).length;
  let rev=0,ok=0;for(let i=0;i<30;i++){const d=D[dayKey(dayStart(now,-i)+1)];if(d){rev+=d.rev;ok+=d.ok}}
  const fc=[...Array(7)].map((_,i)=>ks.filter(k=>k.d<dayStart(now,i+1)&&(i===0||k.d>=dayStart(now,i))).length), mx=Math.max(1,...fc);
  const dn=i=>i===0?'Today':i===1?'Tomorrow':new Date(dayStart(now,i)).toLocaleDateString('en',{weekday:'long'});
  const s=S.set, chk=(id,l,v)=>`<label for="${id}">${l}<input type="checkbox" id="${id}" ${v?'checked':''}></label>`;
  main.innerHTML=`<h2>${m.size} of 1,000 words met</h2><div class="map" role="img" aria-label="${m.size} of 1,000 words met, in order of frequency">${WORDS.map((w,i)=>`<i class="${m.has(i)?'on':''}" title="${i+1} ${esc(w[0])}"></i>`).join('')}</div><p class="note">One square per word, most common first. Blue ones are in sentences you now review.</p>
  <dl class="nums"><div><dt>day streak</dt><dd>${streak}</dd></div><div><dt>sentences in review</dt><dd>${sen}</dd></div><div><dt>remembered, last 30 days</dt><dd>${rev?Math.round(ok/rev*100)+'%':'–'}</dd></div></dl>
  <h3>Cards due this week</h3><div class="bars">${fc.map((n,i)=>`<div>${dn(i)}<span><i style="width:${n/mx*85}%"></i>${n}</span></div>`).join('')}</div>
  <h3>Settings</h3><div class="sheet set"><label for="per">New sentences a day<input type="number" id="per" min="0" max="100" value="${s.per}" style="width:90px"></label>
  <label for="topic">Take new sentences from<select id="topic">${opt('','All topics, easiest first',s.topic)}${opt('My sentences','My sentences',s.topic)}${TOPICS.map(t=>opt(t,t,s.topic)).join('')}</select></label>
  ${chk('mr','Reading: Vietnamese to English',s.modes.r)}${chk('ml','Listening: audio to English',s.modes.l)}${chk('mb','Building: English to Vietnamese',s.modes.b)}
  ${chk('typed','Type the sentence instead of using word tiles',s.typed)}${chk('gloss','Show word-by-word meanings',s.gloss)}${chk('auto','Play audio automatically',s.auto)}
  <label for="rate">Speech speed<input type="range" id="rate" min="0.6" max="1.2" step="0.05" value="${s.rate}"></label></div>
  <p class="note">Sentences and words in the deck are recorded in Vietnamese. Your own sentences use ${voice?'this device’s Vietnamese voice':'the word recordings one after another, where they exist'}. Listening and building cards for a sentence open a day or two after you learn to read it.</p>
  <h3>Back up or move progress</h3><p>Copy your progress here, then paste it into this app in another browser or in Claude. Restoring keeps whichever answer is newer for each sentence.</p><textarea id="bk" aria-label="Progress backup" spellcheck="false" placeholder="Paste a backup here to restore it"></textarea><div class="row"><button class="line" data-a="backup">Copy my progress</button><button class="line" data-a="restore">Restore from the box</button><span role="status" id="msg"></span></div><p id="status" class="note"></p>`;status();
}
const SET={per:e=>S.set.per=Math.min(100,Math.max(0,Math.round(+e.value)||0)),topic:e=>S.set.topic=e.value,mr:e=>S.set.modes.r=e.checked,ml:e=>S.set.modes.l=e.checked,mb:e=>S.set.modes.b=e.checked,typed:e=>S.set.typed=e.checked,gloss:e=>S.set.gloss=e.checked,auto:e=>S.set.auto=e.checked,rate:e=>S.set.rate=+e.value};

/* ---------- views and events ---------- */
const VIEWS={practice:['Practice',practice],sentences:['Sentences',sentences],words:['Words',words],progress:['Progress',progress]};
function render(){nav.innerHTML=Object.entries(VIEWS).map(([k,[l]])=>`<button data-v="${k}" ${k===view?'aria-current="page"':''}>${l}</button>`).join('');VIEWS[view][1]()}
function go(v){if(v===view)return;view=v;msg='';hush();if(v==='practice'){if(cur&&shown||cur&&built.length)render();else deal()}else render();scrollTo(0,0)}
nav.addEventListener('click',e=>{const b=e.target.closest('[data-v]');if(b&&started){go(b.dataset.v);nav.querySelector('[aria-current]').focus()}});
const ACT={show:reveal,check,undo:back,play:()=>say(cur.n.v),slow:()=>say(cur.n.v,true),
  skip(){const id=cur.n.id;undo.push({id,m:cur.m,old:S.cards[id]?JSON.parse(JSON.stringify(S.cards[id])):null,day:dayKey(),log:{...today()},next:[...S.set.next],since:sinceNew});(S.cards[id]??={}).x=true;touch('cards/'+id);deal()},
  more(){today().extra=(today().extra||0)+5;touch('days/'+dayKey());deal()},
  moreS(){F.max+=80;sentList()},moreW(){WF.max+=200;wordList()},add:addOwn,cancel(){edit=null;draft='';msg='';sentences()},
  async backup(){const t=JSON.stringify({app:KEY,set:S.set,cards:S.cards,days:S.days,own:S.own});try{await navigator.clipboard.writeText(t);$('#msg').textContent='Copied.'}catch{const b=$('#bk');b.value=t;b.select();$('#msg').textContent='Copy the text in the box.'}},
  restore(){
    let d;try{d=JSON.parse($('#bk').value)}catch{}
    if(d?.app!==KEY){$('#msg').textContent='That is not a backup from this app. Copy it again and paste all of it.';return}
    let n=0;const take=(p,o)=>{if((o.t||0)>(local(p)?.t||0)){const [a,b]=p.split('/');if(b)S[a][b]=o;else S.set={...DEF,...o,modes:{...DEF.modes,...o.modes}};S.dirty[p]=o.t;n++}};
    for(const a of ['cards','days','own'])for(const [k,o] of Object.entries(d[a]||{}))if(/^[\w-]+$/.test(k)&&o&&typeof o==='object')take(a+'/'+k,o);
    if(d.set)take('set',d.set);
    keep();for(const p of Object.keys(S.dirty))push(p);cur=null;undo=[];progress();$('#msg').textContent=n?'Progress restored.':'Everything here is already up to date.';
  },
  async copy(){try{await navigator.clipboard.writeText(deck().map(n=>n.v+'\t'+n.e).join('\n'));msg='Copied. Paste into a text file and import it in Anki.'}catch{msg='Copying was blocked by the browser.'}$('#msg').textContent=msg}};
main.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.a)ACT[d.a]();else if(d.g)answer(+d.g);else if(d.say)say(d.say);
  else if(d.in){built.push(+d.in);practice()}else if(d.out){built.splice(+d.out,1);practice()}
  else if(d.next){S.set.next.push(d.next);touch('set');b.closest('.item').outerHTML=sentence(note(d.next))}
  else if(d.hide){const c=S.cards[d.hide]??={};c.x=!c.x;touch('cards/'+d.hide);if(cur?.n.id===d.hide)cur=null;b.closest('.item').outerHTML=sentence(note(d.hide))}
  else if(d.edit){edit=d.edit;const o=S.own[edit];draft=o.v+' ; '+o.e;msg='';view='sentences';render();$('#own').focus()}
  else if(d.del){if(d.sure){S.own[d.del]={del:true,v:'',e:''};touch('own/'+d.del);if(cur?.n.id===d.del)cur=null;b.closest('.item').remove()}else{d.sure=1;b.textContent='Confirm delete'}}
});
main.addEventListener('input',e=>{const t=e.target;if(t.id==='sq'){F.q=t.value;F.max=40;sentList()}if(t.id==='wq'){WF.q=t.value;WF.max=100;wordList()}if(t.id==='own')draft=t.value});
main.addEventListener('change',e=>{const t=e.target;if(t.id==='st'){F.topic=t.value;F.max=40;sentList()}if(t.id==='ss'){F.state=t.value;F.max=40;sentList()}if(t.id==='wl'){WF.level=t.value;wordList()}if(t.id==='ws'){WF.state=t.value;wordList()}
  if(SET[t.id]&&view==='progress'){SET[t.id](t);if(t.id==='per')t.value=S.set.per;touch('set');cur=null;if(t.id==='rate')say('Xin chào, tôi là Nam.')}});
addEventListener('keydown',e=>{
  if(view!=='practice'||!started||e.metaKey||e.ctrlKey||e.altKey)return;
  const t=e.target;if(t.id==='typed'){if(e.key==='Enter'&&!e.isComposing){e.preventDefault();check()}return}
  if(/INPUT|SELECT|TEXTAREA/.test(t.tagName))return;
  const go=(e.key===' '||e.key==='Enter');if(go&&t.tagName==='BUTTON'&&!t.dataset.g&&!t.disabled&&t.isConnected)return;
  if(go&&cur){e.preventDefault();if(e.repeat)return;shown?answer(result?(result.ok?3:result.near?2:1):3):cur.m==='b'?check():reveal()}
  else if(/^[1-4]$/.test(e.key)&&shown&&!e.repeat)answer(+e.key);
  else if(e.key==='r'&&cur&&(cur.m!=='b'||shown))say(cur.n.v);else if(e.key==='u')back();
});
setInterval(()=>{if(started&&view==='practice'&&!cur&&pick(queue()))deal()},2e4);

function start(){if(started)return;started=true;if(view==='practice'){if(!cur)deal();else render()}else render()}
const has=Object.keys(S.cards).length>0;
if(window.claude?.use){
  /* keep the place across a new version of the page */
  claude.hot?.snapshot?.(()=>({view,draft,edit}));
  claude.hot?.ready?.(d=>{if(!d)return;if(d.draft)draft=d.draft;if(d.edit)edit=d.edit;if(VIEWS[d.view]&&d.view!=='practice'){view=d.view;if(started)render()}});
  if(has)start();else setTimeout(start,1e4);
  connect().then(()=>{status();start()},()=>{status();start()});
}else setTimeout(start,50);
}
