'use strict';
/* SHIT HEAD – מנוע משחק לשרת (ללא DOM). פורט נאמן ללוגיקה שב-shithead.html.
   כל השעון הפנימי מוזן מבחוץ: act(G,seat,msg,now) ו-tick(G,now). */
const RANKS=['4','5','6','7','8','9','J','Q','K','A','2','3','10','JOKER'];
const SUITS=['spades','hearts','diamonds','clubs'];
const SYM={spades:'♠',hearts:'♥',diamonds:'♦',clubs:'♣'};
const GRACE=90;
const P=r=>RANKS.indexOf(r);
const er=c=>c.as||c.rank;
const lab=c=>c.as?'JOKER='+c.as:c.label;
const gv=(p,m,f,n)=>p.g==='f'?f:p.g==='n'?(n||m):m;

function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function sortHand(a){return a.sort((x,y)=>P(x.rank)-P(y.rank)||String(x.suit).localeCompare(String(y.suit)))}
function mkDeck(){const d=[];let n=1;for(const s of SUITS)for(const r of RANKS.slice(0,13))d.push({id:'c-'+(n++),kind:'standard',suit:s,rank:r,label:r+SYM[s]});for(let i=0;i<2;i++)d.push({id:'c-'+(n++),kind:'joker',suit:null,rank:'JOKER',label:'JOKER'});return d}
function shuffle(G,a){for(let i=a.length-1;i>0;i--){const j=Math.floor(G.rng()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function say(G,m){G.last=m;G.log.push(m);if(G.log.length>200)G.log.shift()}
function special(G,t){G.notes.push(t)}

/* ---------- חוקים ---------- */
function effTop(G){for(let i=G.pile.length-1;i>=0;i--)if(er(G.pile[i])!=='3')return G.pile[i];return null}
function canPlayRank(G,r){if(r==='3'||r==='10'||r==='JOKER'||r==='2')return true;const t=effTop(G);if(!t)return true;const tr=er(t);if(tr==='2')return true;if(tr==='7')return P(r)<=P('7');return P(r)>=P(tr)}
function govLabel(G){const t=effTop(G);if(!t||er(t)==='2')return 'פתוח';return er(t)==='7'?'7 (או נמוך)':er(t)}
function topRun(G){const pl=G.pile;if(!pl.length)return 0;const r=er(pl[pl.length-1]);let n=0;for(let i=pl.length-1;i>=0&&er(pl[i])===r;i--)n++;return n}
function phaseOf(G,p){if(p.handCards.length)return 'hand';if(!G.draw.length&&p.faceUpCards.length)return 'face';if(!G.draw.length&&p.blindCards.length)return 'blind';return 'none'}
function srcOf(G,p){const ph=phaseOf(G,p);return ph==='hand'?p.handCards:ph==='face'?p.faceUpCards:[]}
function legalCards(G,p){return srcOf(G,p).filter(c=>c.rank==='JOKER'||canPlayRank(G,c.rank))}
function nextAlive(G,p){const n=G.players.length;let i=p.seatIndex;for(let k=0;k<n;k++){i=(i+1)%n;if(!G.players[i].isOut)return i}return p.seatIndex}
function cutSrc(G,p){return p.handCards.length?p.handCards:(!G.draw.length?p.faceUpCards:[])}
function cutInfo(G,p){
  if(G.state!=='playing'||p.isOut||G.lastP===p.seatIndex||!cutSrc(G,p).length)return null;
  if(!G.pile.length){const m=cutSrc(G,p).filter(c=>c.rank==='4');return m.length?{rank:'4',min:1,max:m.length,cards:m}:null}
  const t=G.pile[G.pile.length-1],r=topRun(G);
  if(r>=4)return null;
  const m=cutSrc(G,p).filter(c=>c.rank===er(t)),need=4-r;
  return m.length>=need?{rank:er(t),min:need,max:need,cards:m}:null;
}
function pickStarter(G){
  if(G.next!=null&&G.next<G.players.length)return G.next;
  let m=99,c=[];
  G.players.forEach(p=>p.handCards.forEach(k=>{const v=P(k.rank);if(v<m){m=v;c=[p.seatIndex]}else if(v===m&&!c.includes(p.seatIndex))c.push(p.seatIndex)}));
  return c[Math.floor(G.rng()*c.length)];
}

/* ---------- חלון התפרצות ותורות ---------- */
function openWin(G){
  const t=++G.tok;
  const el=G.players.filter(q=>cutInfo(G,q)),hm=el.some(q=>q.isHuman&&q.seatIndex!==G.cur);
  const dur=hm?5000:1000+G.rng()*1000;
  G.win={t:t,start:G.now,dur:dur,end:G.now+dur,wv:{},cuts:[]};
  el.filter(q=>!q.isHuman).forEach(q=>{
    if(G.rng()<(G.pile.length?.85:.7)*(G.diff===0?.4:G.diff===2?1.15:1))G.win.cuts.push({seat:q.seatIndex,at:G.now+500+G.rng()*500,done:false});
  });
}
function closeWin(G){if(G.win){G.win=null;turnStart(G)}}
function turnStart(G){
  if(G.state!=='playing')return;
  const p=G.players[G.cur];
  if(p.isOut){G.cur=nextAlive(G,p);return turnStart(G)}
  if(p.isHuman)return;
  const ph=phaseOf(G,p);
  if(ph==='none'){G.cur=nextAlive(G,p);return openWin(G)}
  if(ph==='blind')return doPlay(G,p,[p.blindCards[Math.floor(G.rng()*p.blindCards.length)]],'blind');
  const lg=legalCards(G,p);
  const t=effTop(G);
  if(!lg.length||(G.pile.length>=1&&G.pile.length<=4&&t&&er(t)!=='2'&&lg.every(c=>['2','3','10','JOKER'].includes(c.rank))&&G.rng()<(G.diff===0?.05:.2)))return pickUp(G,p,'');
  if(G.diff===0)shuffle(G,lg);else lg.sort((a,b)=>P(a.rank)-P(b.rank));
  const r=lg[0].rank;
  doPlay(G,p,lg.filter(c=>c.rank===r),'play');
}

/* ---------- הנחה, משיכה, הדבקה, הרמה ---------- */
function pickUp(G,p,prefix){
  const n=G.pile.length;G.lastP=null;
  G.pile.forEach(c=>{delete c.as});p.handCards.push(...G.pile);G.pile=[];sortHand(p.handCards);
  G.cur=nextAlive(G,p);
  say(G,(prefix||p.name+':')+' '+gv(p,'הרים','הרימה','הרים/ה')+' את הערמה (הרמת ערמה, '+n+' קלפים) | קלף קובע: פתוח');
  openWin(G);
}
function doPlay(G,p,cards,kind,as){
  G.lastP=p.seatIndex;
  cards.forEach(c=>{if(c.rank==='JOKER')c.as=as||'10'});
  const ph=kind==='blind'?'blind':kind==='cut'?'hand':phaseOf(G,p);
  const arr=ph==='blind'?p.blindCards:ph==='face'?p.faceUpCards:p.handCards;
  G.log.push('['+({blind:'מוסתר',face:'גלוי',hand:'יד'})[ph]+'] '+p.name+': '+cards.map(lab).join(' ')+' | יד:'+p.handCards.length+' גלויים:'+p.faceUpCards.length+' מוסתרים:'+p.blindCards.length);
  cards.forEach(c=>{const i=arr.indexOf(c);if(i>=0)arr.splice(i,1);else{const j=p.faceUpCards.indexOf(c);if(j>=0)p.faceUpCards.splice(j,1)}});
  const legal=kind==='blind'?(cards[0].rank==='JOKER'||canPlayRank(G,cards[0].rank)):true;
  G.pile.push(...cards);
  if(!legal)return pickUp(G,p,p.name+': '+gv(p,'חשף','חשפה','חשף/ה')+' קלף מוסתר '+cards[0].label+' – לא חוקי,');
  const r=er(cards[0]);
  const burn=r==='10'||topRun(G)>=4;
  const ctx={p:p,cards:cards,kind:kind,r:r,burn:burn,ph:ph,drawn:0,stuck:[]};
  if(ph==='hand'&&!drawLoop(G,ctx))return;
  return finishPlay(G,ctx);
}
function doStick(G,ctx,c){const p=ctx.p,i=p.handCards.indexOf(c);if(i<0)return;p.handCards.splice(i,1);G.pile.push(c);ctx.stuck.push(c);if(topRun(G)>=4)ctx.burn=true}
function drawLoop(G,ctx){
  const p=ctx.p;
  while(G.draw.length&&p.handCards.length<3){
    const c=G.draw.pop();p.handCards.push(c);ctx.drawn++;
    if(!ctx.burn&&c.rank!=='JOKER'&&c.rank===ctx.r&&G.pile.length&&er(G.pile[G.pile.length-1])===ctx.r){
      if(!p.isHuman){if(G.rng()<(G.diff===0?.3:G.diff===2?1:.7))doStick(G,ctx,c)}
      else{G.stk={ctx:ctx,card:c,t:++G.tok,end:G.now+5000};return false}
    }
  }
  sortHand(p.handCards);return true;
}
function resStk(G,yes){const s=G.stk;if(!s)return;G.stk=null;if(yes)doStick(G,s.ctx,s.card);if(drawLoop(G,s.ctx))finishPlay(G,s.ctx)}
function finishPlay(G,ctx){
  let p=ctx.p,cards=ctx.cards,kind=ctx.kind,r=ctx.r,burn=ctx.burn,drawn=ctx.drawn,stuck=ctx.stuck;
  const type=kind==='cut'?'התפרצות':kind==='blind'?'קלף מוסתר':cards.length>1?'הנחה משותפת':'הנחה רגילה';
  let msg=p.name+': '+cards.map(lab).join(' ')+' ('+type+(drawn?', משיכה מהקופה: '+drawn:'')+(stuck.length?', הדבקה: '+stuck.map(lab).join(' '):'')+')';
  if(burn){msg+=' 🔥 שריפה – '+(r==='10'?lab(cards[0]):'רביעייה של '+r);G.burned+=G.pile.length;G.pile=[]}
  if(!p.handCards.length&&!p.faceUpCards.length&&!p.blindCards.length){p.isOut=true;p.place=G.players.filter(q=>q.isOut).length;if(G.first==null)G.first=p.seatIndex;msg+=' ✅ '+p.name+' '+gv(p,'יצא','יצאה','יצא/ה')+' מהמשחק'}
  const alive=G.players.filter(q=>!q.isOut);
  if(alive.length<=1){
    G.state='over';G.tok++;G.win=null;G.stk=null;G.next=G.first;
    const sh=alive[0]||p;sh.isShitHead=true;G.loser=sh.seatIndex;
    say(G,msg);return;
  }
  G.cur=(burn&&!p.isOut)?p.seatIndex:nextAlive(G,p);
  if(r==='8'&&!burn){const nA=G.players.filter(q=>!q.isOut).length,kk=Math.min(cards.length+stuck.length,Math.max(nA-1,0)),sk=[];let c=p.seatIndex;for(let k=0;k<=kk;k++){c=nextAlive(G,G.players[c]);if(k<kk)sk.push(G.players[c].name)}G.cur=c;if(sk.length)msg+=' ⏭️ דילוג על '+sk.join(', ')}
  if(burn)special(G,'🔥 שריפה!');else if(kind==='cut')special(G,'⚡ התפרצות!');else if(r==='8')special(G,'⏭️ דילוג!');else if(r==='2')special(G,'♻️ איפוס!');else if(r==='3')special(G,'👻 קלף שקוף');
  say(G,msg+' | קלף קובע: '+govLabel(G));openWin(G);
}

/* ---------- פתיחת משחק ובחירת גלויים ---------- */
function maybeBegin(G){
  if(G.state!=='choose'||!G.players.every(q=>q.faceUpCards.length===3))return false;
  G.state='playing';G.cur=pickStarter(G);
  say(G,'המשחק התחיל! מתחיל: '+G.players[G.cur].name);openWin(G);return true;
}
function hostChoose(G,seat,ids){
  const p=G.players[seat];if(!p||p.faceUpCards.length||G.state!=='choose'||!Array.isArray(ids)||ids.length!==3)return false;
  const pick=p.handCards.filter(c=>ids.includes(c.id));if(pick.length!==3)return false;
  p.faceUpCards=sortHand(pick.slice());p.handCards=sortHand(p.handCards.filter(c=>!pick.includes(c)));
  if(maybeBegin(G))return true;
  const w=G.players.filter(q=>q.isHuman&&q.faceUpCards.length<3).map(q=>q.name);
  say(G,p.name+' '+gv(p,'בחר','בחרה','בחר/ה')+'. ממתינים ל: '+w.join(', '));return true;
}
function createGame(seats,opts){
  opts=opts||{};
  const G={rng:opts.rng||Math.random,now:opts.now||0,diff:opts.diff===undefined?1:opts.diff,tok:0,state:'choose',players:[],draw:[],pile:[],cur:0,lastP:null,first:null,burned:0,win:null,stk:null,last:'',log:[],notes:[],next:opts.next==null?null:opts.next,loser:null};
  const deck=shuffle(G,mkDeck());
  seats.forEach((s,i)=>{
    const p={id:'p'+i,name:s.name,isHuman:!!s.isHuman,seatIndex:i,handCards:[],faceUpCards:[],blindCards:[],isOut:false,isShitHead:false,avi:s.avi,av:'😎',g:s.g||'m',tok:s.tok||null,away:null,net:null};
    p.blindCards=deck.splice(0,3);p.handCards=sortHand(deck.splice(0,6));G.players.push(p);
  });
  G.draw=deck;
  G.players.forEach((p,i)=>{
    if(i===opts.loser){const ix=shuffle(G,p.handCards.slice()).slice(0,3);p.faceUpCards=sortHand(ix.slice());p.handCards=sortHand(p.handCards.filter(c=>!ix.includes(c)))}
    else if(!p.isHuman){const best=p.handCards.slice().sort((a,b)=>P(b.rank)-P(a.rank)).slice(0,3);p.faceUpCards=sortHand(best.slice());p.handCards=sortHand(p.handCards.filter(c=>!best.includes(c)))}
    p.blindCards.forEach((c,k)=>{c.hid='h'+Math.floor(G.rng()*1e9).toString(36)+k});
  });
  say(G,'בחרו 3 קלפים גלויים');
  maybeBegin(G);
  return G;
}

/* ---------- פעולות שחקנים (כמו hostAct) ---------- */
function act(G,seat,m,now){
  if(now!=null)G.now=now;
  if(!m||typeof m!=='object')return false;
  const p=G.players[seat];if(!p||!p.isHuman)return false;
  const all=p.handCards.concat(p.faceUpCards,p.blindCards);
  const find=ids=>(Array.isArray(ids)?ids:[]).slice(0,5).map(id=>all.find(x=>x.id===id||x.hid===id)).filter(Boolean);
  if(m.k==='choose')return hostChoose(G,seat,Array.isArray(m.ids)?m.ids.slice(0,3):[]);
  if(G.state!=='playing')return false;
  if(m.k==='stick'){if(G.stk&&G.stk.ctx.p===p){resStk(G,!!m.yes);return true}return false}
  if(m.k==='waive'){if(!G.win)return false;G.win.wv[seat]=1;if(G.players.filter(q=>q.isHuman&&cutInfo(G,q)).every(q=>G.win.wv[q.seatIndex])){G.win.end=Math.min(G.win.end,Math.max(G.now,G.win.start+1050))}return true}
  if(G.stk)return false;
  if(m.k==='pick'){if(G.cur===seat&&!G.win&&G.pile.length&&phaseOf(G,p)!=='blind'){pickUp(G,p,'');return true}return false}
  if(m.k==='play'){
    if(G.cur!==seat||G.win)return false;
    const cards=find(m.ids);if(!cards.length)return false;
    if(m.kind==='blind'){if(phaseOf(G,p)==='blind'&&p.blindCards.includes(cards[0])){const bc=cards[0];doPlay(G,p,[bc],'blind',bc.rank==='JOKER'?'10':undefined);return true}return false}
    const ph=phaseOf(G,p),pool=ph==='hand'?p.handCards:ph==='face'?p.faceUpCards:[],combo=ph==='hand'&&!G.draw.length;
    if(!cards.every(x=>pool.includes(x)||(combo&&p.faceUpCards.includes(x))))return false;
    const nj=cards.filter(x=>x.rank!=='JOKER');
    if(cards.length>4||!nj.every(x=>x.rank===nj[0].rank))return false;
    const as=nj.length?nj[0].rank:m.as;
    if(!as||!canPlayRank(G,as))return false;
    doPlay(G,p,cards,'play',as);return true;
  }
  if(m.k==='cut'){
    if(!G.win)return false;
    const i=cutInfo(G,p);if(!i)return false;
    const cards=find(m.ids);
    if(!cards.length||!cards.every(x=>x.rank===i.rank)||cards.length<i.min||cards.length>i.max)return false;
    doPlay(G,p,cards,'cut');return true;
  }
  return false;
}

/* ---------- שעון ---------- */
function tick(G,now){
  G.now=now;
  if(G.state!=='playing')return;
  if(G.stk&&now>=G.stk.end){resStk(G,false);return}
  if(G.win){
    for(const c of G.win.cuts){
      if(c.done||now<c.at)continue;
      c.done=true;const q=G.players[c.seat],j=q&&cutInfo(G,q);
      if(j){doPlay(G,q,j.cards.slice(0,j.min===j.max?j.min:(j.max>1&&G.rng()<.5?2:1)),'cut');return}
    }
    if(G.win&&now>=G.win.end)closeWin(G);
  }
}

/* ---------- ניתוק, בוט, חזרה ---------- */
function setAway(G,seat,on,now){const p=G.players[seat];if(!p)return;if(now!=null)G.now=now;p.away=on?(p.away||G.now):null;p.net=on?'r':'g'}
function takeover(G,seat,now){
  const p=G.players[seat];if(!p||!p.isHuman)return false;if(now!=null)G.now=now;
  p.away=null;p.isHuman=false;p.replaced=true;p.baseName=p.baseName||p.name;p.name=p.baseName+' (בוט)';p.net=null;
  special(G,p.baseName+' עזב/ה את המשחק והוחלף/ה בבוט');
  if(G.state==='choose'&&!p.faceUpCards.length){const best=p.handCards.slice().sort((a,b)=>P(b.rank)-P(a.rank)).slice(0,3);hostChoose(G,seat,best.map(c=>c.id));return true}
  if(G.stk&&G.stk.ctx.p===p){resStk(G,false);return true}
  if(G.state==='playing'&&G.cur===seat&&!G.win&&!G.stk)openWin(G);
  return true;
}
function restore(G,seat,now){
  const p=G.players[seat];if(!p)return false;if(now!=null)G.now=now;
  p.away=null;p.isHuman=true;p.net='g';
  if(p.replaced){p.name=p.baseName||p.name;p.replaced=false}
  special(G,p.name+' חזר/ה למשחק');return true;
}

/* ---------- תצוגה לשחקן: רק מה שמותר לו לראות ---------- */
function view(G,f){
  const n=G.players.length,rot=a=>a.slice(f).concat(a.slice(0,f)),rs=x=>x==null?x:(x-f+n)%n;
  const dummy=(arr,pfx,k0)=>arr.map((c,k)=>({id:pfx+k,hidden:true,kind:'standard',suit:null,rank:'?',label:'?'}));
  const pl=rot(G.players.map(p=>({id:p.id,name:p.name,isHuman:p.isHuman,
    handCards:p.seatIndex===f?p.handCards:dummy(p.handCards,'x'+p.seatIndex+'-'),
    faceUpCards:p.faceUpCards,
    blindCards:p.blindCards.map(c=>({id:c.hid,hidden:true,kind:'standard',suit:null,rank:'?',label:'?'})),
    isOut:p.isOut,isShitHead:p.isShitHead,avi:p.avi,av:p.av,g:p.g,place:p.place,net:p.net,
    awayLeft:p.away?Math.max(0,GRACE-Math.round((G.now-p.away)/1000)):0})));
  pl.forEach((p,i)=>{p.seatIndex=i});
  return{state:G.state,players:pl,draw:new Array(G.draw.length).fill(0),pile:G.pile,cur:rs(G.cur),lastP:rs(G.lastP),first:rs(G.first),burned:G.burned,
    win:G.win?{t:G.win.t,start:G.win.start,dur:G.win.dur,waived:!!(G.win.wv&&G.win.wv[f])}:null,
    stk:G.stk?{t:G.stk.t,card:{label:G.stk.card.label},mine:G.stk.ctx.p.seatIndex===f}:null,
    last:G.last,log:G.log.slice(-30)};
}
function drainNotes(G){const n=G.notes;G.notes=[];return n}

/* ---------- שמירה ושחזור ---------- */
function save(G){const o=Object.assign({},G);delete o.rng;delete o.win;delete o.stk;return JSON.stringify(o)}
function load(json,rng,now){const G=JSON.parse(json);G.rng=rng||Math.random;G.now=now||0;G.win=null;G.stk=null;if(G.state==='playing')openWin(G);return G}

module.exports={RANKS,GRACE,mulberry32,mkDeck,createGame,act,tick,view,drainNotes,save,load,setAway,takeover,restore,
  effTop,canPlayRank,topRun,phaseOf,legalCards,cutInfo,cutSrc,nextAlive,pickStarter,openWin,closeWin,turnStart,doPlay,pickUp,resStk,hostChoose,finishPlay,govLabel,sortHand,shuffle};
