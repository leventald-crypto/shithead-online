'use strict';
/* שמירת חדרים. כברירת מחדל לקובץ; אם הוגדרו UPSTASH_REDIS_REST_URL ו-UPSTASH_REDIS_REST_TOKEN (שירות חינמי) – לשם. */
const fs=require('fs'),path=require('path');
const FILE=path.join(process.env.DATA_DIR||__dirname,'rooms.json');
const U=process.env.UPSTASH_REDIS_REST_URL,T=process.env.UPSTASH_REDIS_REST_TOKEN;
module.exports={
  save(json){
    if(U&&T){fetch(U+'/set/shithead_rooms',{method:'POST',headers:{Authorization:'Bearer '+T},body:json}).catch(()=>{});return}
    try{fs.writeFileSync(FILE,json)}catch(e){}
  },
  async load(){
    if(U&&T){try{const r=await fetch(U+'/get/shithead_rooms',{headers:{Authorization:'Bearer '+T}});const j=await r.json();return j&&j.result||null}catch(e){return null}}
    try{return fs.readFileSync(FILE,'utf8')}catch(e){return null}
  }
};
