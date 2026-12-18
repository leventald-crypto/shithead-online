'use strict';
/* SHIT HEAD – שרת מרכזי. מגיש את המשחק, מנהל חדרים ומשחקים דרך WebSocket (נתיב /ws). */
const http=require('http'),fs=require('fs'),path=require('path');
const {WebSocketServer}=require('ws');
const {Hub}=require('./hub.js');
const store=require('./store.js');
const PORT=process.env.PORT||3000;
const hub=new Hub({store});
store.load().then(j=>{if(j){const n=hub.restore(j);console.log('חדרים ששוחזרו:',n)}}).catch(e=>console.log('שחזור נכשל',e.message));

const HTML=path.join(__dirname,'shithead.html'),ASSETS=path.join(__dirname,'assets');
const MIME={'.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg'};
const server=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/health'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({ok:true,rooms:hub.rooms.size,conns:hub.conns.size,up:Math.round(process.uptime())}))}
  if(url==='/'||url==='/shithead.html'||url==='/index.html'){
    return fs.readFile(HTML,(e,d)=>{if(e){res.writeHead(500);return res.end('shithead.html לא נמצא')}
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-cache','x-content-type-options':'nosniff'});res.end(d)});
  }
  if(url.startsWith('/assets/')){
    const f=path.join(ASSETS,path.basename(url));
    return fs.readFile(f,(e,d)=>{if(e){res.writeHead(404);return res.end('not found')}
      res.writeHead(200,{'content-type':MIME[path.extname(f)]||'application/octet-stream','cache-control':'public, max-age=86400'});res.end(d)});
  }
  res.writeHead(404);res.end('not found');
});

const wss=new WebSocketServer({server,path:'/ws',maxPayload:8192});
const perIp=new Map(),allowed=(process.env.ALLOWED_ORIGINS||'').split(',').filter(Boolean);
wss.on('connection',(ws,req)=>{
  const origin=req.headers.origin,host=req.headers.host;
  if(origin){let ok=false;try{ok=new URL(origin).host===host||allowed.includes(origin)}catch(e){}if(!ok){ws.close(1008,'origin');return}}
  const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim();
  const n=(perIp.get(ip)||0)+1;if(n>30){ws.close(1013,'busy');return}perIp.set(ip,n);
  const conn={send:s=>{if(ws.readyState===1)ws.send(s)},close:()=>{try{ws.terminate()}catch(e){}},ip};
  hub.connect(conn);
  ws.on('message',d=>{try{hub.message(conn,d.toString())}catch(e){console.error('message error',e)}});
  ws.on('close',()=>{perIp.set(ip,Math.max(0,(perIp.get(ip)||1)-1));try{hub.disconnect(conn)}catch(e){console.error(e)}});
  ws.on('error',()=>{});
});
setInterval(()=>{try{hub.tick()}catch(e){console.error('tick error',e)}},100);
process.on('SIGTERM',()=>{try{hub.save()}catch(e){}process.exit(0)});
process.on('uncaughtException',e=>console.error('uncaught',e));
server.listen(PORT,()=>console.log('SHIT HEAD server on',PORT));
