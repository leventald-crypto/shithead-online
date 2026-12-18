'use strict';
/* SHIT HEAD – ניהול חדרים, חיבורים וזמנים בשרת (בלי תלות ב-WebSocket, כדי שיהיה אפשר לבדוק).
   כל "חיבור" הוא אובייקט עם send(מחרוזת) ו-close(). */
const crypto=require('crypto');
const E=require('./engine.js');

const GRACE_MS=E.GRACE*1000;          // כמה זמן מחכים לשחקן במשחק לפני בוט
const LOBBY_GRACE_MS=60000;           // כמה זמן מחזיקים מקום בלובי
const PING_MS=5000, DEAD_MS=22000;    // בדיקת חיבור
const ROOM_IDLE_MS=45*60000;          // חדר בלי פעילות נמחק
const MAX_ROOMS=300, MAX_MSG=4096, MAX_AVI=199;
const BOT_NAMES=['דנה','אורי','נועה','איתי','מיכל','עידו','רוני','שירן','יובל','תמר','אלון','ליאור'];
const FEM=['דנה','נועה','מיכל','שירן','רוני','תמר','ליאור'];
const CODE_CH='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const clean=(s,n)=>String(s==null?'':s).replace(/[\u0000-\u001f<>]/g,'').trim().slice(0,n);
const okTok=t=>typeof t==='string'&&/^[A-Za-z0-9_-]{16,64}$/.test(t);
const rnd=n=>crypto.randomInt(n);

class Hub{
  constructor(opts){
    opts=opts||{};
    this.clock=opts.now||Date.now;this.rooms=new Map();this.conns=new Set();this.dirty=false;
    this.seedRng=opts.seedRng||(()=>E.mulberry32(crypto.randomInt(2147483647)));
    this.lastPing=0;this.lastSave=0;this.store=opts.store||null;
  }
  now(){return this.clock()}
  /* ---------- חיבורים ---------- */
  connect(conn){
    const t=this.now();
    conn._h={id:crypto.randomBytes(6).toString('hex'),tok:null,code:null,seat:-1,lastPong:t,tokens:40,tAt:t,drops:0,rtt:null};
    this.conns.add(conn);
  }
  disconnect(conn){
    this.conns.delete(conn);
    const h=conn._h;if(!h||!h.code)return;
    const room=this.rooms.get(h.code);if(!room)return;
    const s=room.seats[h.seat];
    if(!s||s.connId!==h.id)return;           // חיבור ישן שכבר הוחלף
    s.conn=null;s.connId=null;s.offlineAt=this.now();
    if(room.G&&s.type==='human'){E.setAway(room.G,h.seat,true,this.now());this.push(room)}
    else this.lobbyBroadcast(room);
    this.dirty=true;
  }
  send(conn,o){try{conn.send(JSON.stringify(o))}catch(e){}}
  /* ---------- הודעות ---------- */
  message(conn,raw){
    const h=conn._h;if(!h)return;
    const t=this.now();
    h.tokens=Math.min(40,h.tokens+(t-h.tAt)/1000*20);h.tAt=t;
    if(h.tokens<1){if(++h.drops>300)conn.close();return}
    h.tokens--;
    if(typeof raw!=='string'||raw.length>MAX_MSG)return;
    let m;try{m=JSON.parse(raw)}catch(e){return}
    if(!m||typeof m!=='object'||typeof m.t!=='string')return;
    if(m.t==='pong'){h.lastPong=t;if(typeof m.ts==='number')h.rtt=t-m.ts;return}
    if(m.t==='hello')return this.hello(conn,m);
    const room=h.code&&this.rooms.get(h.code);if(!room)return;
    const s=room.seats[h.seat];if(!s||s.connId!==h.id)return;
    room.active=t;
    if(m.t==='chat')return this.chat(room,s,m.txt);
    if(m.t==='act')return this.act(room,h.seat,m,conn);
    if(m.t==='leave')return this.leave(room,h.seat);
    if(m.t==='lobby')return this.lobbyAct(room,h.seat,m);
  }
  hello(conn,m){
    const h=conn._h;
    if(!okTok(m.tok))return this.send(conn,{t:'error',msg:'מזהה לא תקין'});
    const prof={name:clean(m.name,14)||'שחקן',avi:Math.max(0,Math.min(MAX_AVI,m.avi|0)),g:['m','f','n'].includes(m.g)?m.g:'m'};
    let room;
    if(m.create){
      if(this.rooms.size>=MAX_ROOMS)return this.send(conn,{t:'error',msg:'השרת עמוס, נסה שוב בעוד רגע'});
      room=this.makeRoom(m.tok,prof,Math.max(2,Math.min(4,m.n|0||3)));
    }else{
      room=this.rooms.get(String(m.code||'').toUpperCase().slice(0,5));
      if(!room)return this.send(conn,{t:'error',code:'nf',msg:'החדר לא נמצא. בדוק את הקוד ושהמארח פתוח'});
      if(room.banned[m.tok])return this.send(conn,{t:'banned'});
    }
    let i=room.seats.findIndex(s=>s.type==='human'&&s.tok===m.tok);
    if(i>=0){                                   // חזרה של שחקן קיים
      const s=room.seats[i];
      if(s.conn&&s.conn!==conn){const old=s.conn;s.conn=null;s.connId=null;try{old.close()}catch(e){}}
      Object.assign(s,prof);
    }else{
      if(room.G)return this.send(conn,{t:'full'});
      i=room.seats.findIndex(s=>s.type==='empty');
      if(i<0)return this.send(conn,{t:'full'});
      room.seats[i]={type:'human',tok:m.tok,conn:null,connId:null,offlineAt:null,...prof};
      this.addChat(room,'המערכת',prof.name+' הצטרף/ה לחדר');
    }
    const s=room.seats[i];
    s.conn=conn;s.connId=h.id;s.offlineAt=null;
    h.tok=m.tok;h.code=room.code;h.seat=i;room.active=this.now();
    if(room.G&&room.G.players[i]){
      const p=room.G.players[i];
      if(p.replaced)E.restore(room.G,i,this.now());else E.setAway(room.G,i,false,this.now());
      p.name=p.replaced?p.name:p.name;
    }
    this.send(conn,{t:'joined',code:room.code,seat:i,host:room.hostTok===m.tok});
    this.send(conn,{t:'hist',chat:room.chat.slice(-30)});
    this.lobbyBroadcast(room);
    if(room.G){this.send(conn,{t:'go'});room.last={};this.push(room)}
    this.dirty=true;
  }
  makeRoom(tok,prof,n){
    let code;do{code='';for(let k=0;k<5;k++)code+=CODE_CH[rnd(CODE_CH.length)]}while(this.rooms.has(code));
    const room={code,created:this.now(),active:this.now(),hostTok:tok,n,seats:[],chat:[],banned:{},bans:[],G:null,last:{},diff:1};
    for(let i=0;i<n;i++)room.seats.push({type:'empty'});
    room.seats[0]={type:'human',tok,conn:null,connId:null,offlineAt:null,...prof};
    this.rooms.set(code,room);return room;
  }
  /* ---------- לובי ---------- */
  pubSeats(room){return room.seats.map((s,i)=>({type:s.type,name:s.name,avi:s.avi,g:s.g,online:s.type==='human'?!!s.conn:true,host:s.type==='human'&&s.tok===room.hostTok}))}
  lobbyBroadcast(room){
    const seats=this.pubSeats(room),ban=room.bans.map(b=>({id:b.id,name:b.name}));
    room.seats.forEach((s,i)=>{if(s.conn)this.send(s.conn,{t:'lobby',seats,n:room.seats.length,ban,you:i,host:s.tok===room.hostTok,inGame:!!room.G})});
  }
  addChat(room,n,txt){
    room.chat.push({n,txt});if(room.chat.length>60)room.chat.shift();
    room.seats.forEach(s=>{if(s.conn)this.send(s.conn,{t:'chat',n,txt})});
  }
  chat(room,s,txt){const x=clean(txt,140);if(x)this.addChat(room,s.name,x)}
  lobbyAct(room,i,m){
    const me=room.seats[i];if(me.tok!==room.hostTok)return;
    const k=m.k,idx=m.i|0;
    if(k==='kick'&&!room.G){
      const s=room.seats[idx];if(!s||s.type!=='human'||s.tok===room.hostTok)return;
      const id=crypto.randomBytes(4).toString('hex');room.banned[s.tok]=id;room.bans.push({id,tok:s.tok,name:s.name});
      if(s.conn){this.send(s.conn,{t:'kicked'});const c=s.conn;s.conn=null;s.connId=null;try{c.close()}catch(e){}}
      this.addChat(room,'המערכת',s.name+' הוסר/ה מהחדר');room.seats[idx]={type:'empty'};
    }else if(k==='unban'){
      const b=room.bans.find(x=>x.id===m.id);if(b){delete room.banned[b.tok];room.bans=room.bans.filter(x=>x!==b)}
    }else if(k==='addBot'&&!room.G){
      const s=room.seats[idx];if(!s||s.type!=='empty')return;
      const used=room.seats.map(x=>x.name),nm=BOT_NAMES.find(n=>!used.includes(n))||'בוט';
      room.seats[idx]={type:'bot',name:nm,avi:rnd(66),g:FEM.includes(nm)?'f':'m'};
    }else if(k==='rmBot'&&!room.G){
      const s=room.seats[idx];if(s&&s.type==='bot')room.seats[idx]={type:'empty'};
    }else if(k==='seats'&&!room.G){
      const n=Math.max(2,Math.min(4,idx)),hu=room.seats.filter(s=>s.type==='human').length;if(n<hu)return;
      while(room.seats.length<n)room.seats.push({type:'empty'});
      while(room.seats.length>n){let j=-1;for(let q=room.seats.length-1;q>0;q--)if(room.seats[q].type!=='human'){j=q;break}if(j<0)return;room.seats.splice(j,1)}
      room.seats.forEach((s,q)=>{if(s.conn){s.conn._h.seat=q}});
    }else if(k==='start'&&!room.G){
      if(room.seats.some(s=>s.type==='empty'))return;this.startGame(room,{});
    }else if(k==='again'&&room.G&&room.G.state==='over'){
      this.startGame(room,{loser:room.G.loser,next:room.G.next});
    }else if(k==='diff'){room.diff=Math.max(0,Math.min(2,idx))}
    this.lobbyBroadcast(room);this.dirty=true;
  }
  /* ---------- משחק ---------- */
  startGame(room,o){
    const seats=room.seats.map(s=>({name:s.name,avi:s.avi,g:s.g,isHuman:s.type==='human',tok:s.tok}));
    const G=E.createGame(seats,{rng:this.seedRng(),now:this.now(),diff:room.diff,loser:o.loser==null?undefined:o.loser,next:o.next});
    room.G=G;room.last={};
    room.seats.forEach((s,i)=>{if(s.type==='human'&&!s.conn)E.setAway(G,i,true,this.now())});
    room.seats.forEach(s=>{if(s.conn)this.send(s.conn,{t:'go'})});
    this.push(room);this.lobbyBroadcast(room);this.dirty=true;
  }
  act(room,i,m,conn){
    const G=room.G;if(!G)return;
    const ok=E.act(G,i,m,this.now());
    if(m.k==='choose')this.send(conn,{t:'ack',k:'choose',ok:!!ok});
    this.push(room);this.dirty=true;
  }
  leave(room,i){
    const s=room.seats[i];
    if(room.G){
      if(s.type==='human'&&room.G.players[i]&&room.G.players[i].isHuman)E.takeover(room.G,i,this.now());
      s.type='human';s.tok='x'+crypto.randomBytes(8).toString('hex');s.conn=null;s.connId=null;   // המקום נשאר למשחק, עם בוט
      this.push(room);
    }else{room.seats[i]={type:'empty'};this.addChat(room,'המערכת',s.name+' עזב/ה את החדר')}
    this.fixHost(room);this.lobbyBroadcast(room);this.dirty=true;
  }
  fixHost(room){
    const h=room.seats.find(s=>s.type==='human'&&s.tok===room.hostTok&&!/^x/.test(s.tok));
    if(h)return;
    const n=room.seats.find(s=>s.type==='human'&&!/^x/.test(s.tok));
    if(n)room.hostTok=n.tok;
  }
  push(room){
    const G=room.G;if(!G)return;
    const notes=E.drainNotes(G);
    room.seats.forEach((s,i)=>{
      if(!s.conn||s.type!=='human')return;
      notes.forEach(n=>this.send(s.conn,{t:'note',txt:n}));
      const v=E.view(G,i),sig=JSON.stringify(v);
      if(room.last[i]!==sig){room.last[i]=sig;this.send(s.conn,{t:'snap',s:v})}
    });
  }
  /* ---------- שעון ---------- */
  tick(){
    const t=this.now();
    if(t-this.lastPing>=PING_MS){
      this.lastPing=t;
      for(const c of this.conns){
        const h=c._h;if(!h)continue;
        if(t-h.lastPong>DEAD_MS){try{c.close()}catch(e){}continue}
        this.send(c,{t:'ping',ts:t});
      }
    }
    for(const [code,room] of this.rooms){
      const G=room.G;
      if(G){
        E.tick(G,t);
        room.seats.forEach((s,i)=>{
          const p=G.players[i];if(!p)return;
          if(p.isHuman&&p.away&&t-p.away>=GRACE_MS){E.takeover(G,i,t);this.fixHost(room)}
          if(p.isHuman&&!p.away&&s.conn){const h=s.conn._h;p.net=(t-h.lastPong>12000||(h.rtt||0)>1500)?'y':'g'}
        });
        this.push(room);
      }else{
        let ch=false;
        room.seats.forEach((s,i)=>{if(s.type==='human'&&!s.conn&&s.offlineAt&&t-s.offlineAt>LOBBY_GRACE_MS&&!/^x/.test(s.tok)){room.seats[i]={type:'empty'};ch=true}});
        if(ch){this.fixHost(room);this.lobbyBroadcast(room)}
      }
      const anyOn=room.seats.some(s=>s.conn);
      if(!anyOn&&t-room.active>ROOM_IDLE_MS||t-room.active>4*ROOM_IDLE_MS){this.rooms.delete(code);this.dirty=true}
      else if(anyOn)room.active=Math.max(room.active,t-ROOM_IDLE_MS/2);
    }
    if(this.store&&this.dirty&&t-this.lastSave>15000){this.lastSave=t;this.dirty=false;this.save()}
  }
  /* ---------- שמירה ושחזור ---------- */
  save(){
    if(!this.store)return;
    const out=[];
    for(const room of this.rooms.values()){
      out.push({code:room.code,hostTok:room.hostTok,diff:room.diff,chat:room.chat.slice(-30),bans:room.bans,banned:room.banned,
        seats:room.seats.map(s=>s.type==='human'?{type:'human',tok:s.tok,name:s.name,avi:s.avi,g:s.g}:s),G:room.G?E.save(room.G):null});
    }
    try{this.store.save(JSON.stringify(out))}catch(e){}
  }
  restore(json){
    let arr;try{arr=JSON.parse(json)}catch(e){return 0}
    const t=this.now();let n=0;
    for(const r of arr){
      const room={code:r.code,created:t,active:t,hostTok:r.hostTok,n:r.seats.length,chat:r.chat||[],banned:r.banned||{},bans:r.bans||[],G:null,last:{},diff:r.diff||1,
        seats:r.seats.map(s=>s.type==='human'?{type:'human',tok:s.tok,conn:null,connId:null,offlineAt:t,name:s.name,avi:s.avi,g:s.g}:s)};
      if(r.G){room.G=E.load(r.G,this.seedRng(),t);room.seats.forEach((s,i)=>{if(s.type==='human'&&room.G.players[i]&&room.G.players[i].isHuman)E.setAway(room.G,i,true,t)})}
      this.rooms.set(room.code,room);n++;
    }
    return n;
  }
}
module.exports={Hub,GRACE_MS,LOBBY_GRACE_MS};
