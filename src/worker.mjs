import { DurableObject } from 'cloudflare:workers';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Permissions-Policy':'microphone=(self)','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' wss: https://api.openai.com; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"};
const json=(body,status=200)=>Response.json(body,{status,headers});
const error=(message,status)=>json({error:message},status);
const encode=new TextEncoder();
const hmac=async(secret,data)=>{const key=await crypto.subtle.importKey('raw',encode.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,encode.encode(data)))].map(v=>v.toString(16).padStart(2,'0')).join('')};
const constantEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let r=0;for(let i=0;i<a.length;i++)r|=a.charCodeAt(i)^b.charCodeAt(i);return r===0;};
const makeToken=async(secret,role)=>{let payload=role+'.'+(Date.now()+4*3600000)+'.'+crypto.randomUUID();return payload+'.'+await hmac(secret,payload)};
const tokenRole=async(secret,token)=>{if(!token||token.length>220)return null;const p=token.split('.');if(p.length!==4||!['host','listener'].includes(p[0])||!/^\d{13}$/.test(p[1])||Number(p[1])<=Date.now()||!constantEqual(p[3],await hmac(secret,p.slice(0,3).join('.'))))return null;return p[0]};
const isConfigured=env=>Boolean(env.OPENAI_API_KEY&&env.STUDIO_PASSWORD?.length>=12&&env.ROOM_PASSWORD);
const socketReady=s=>s?.readyState===1;
const room=env=>env.ROOM.get(env.ROOM.idFromName('church-main'));
const onlySameOrigin=req=>req.headers.get('Origin')===new URL(req.url).origin;
export default {async fetch(req,env){try{
 const u=new URL(req.url),p=u.pathname;
 if(p==='/api/status'&&req.method==='GET')return json({configured:isConfigured(env)});
 if(p==='/api/login'&&req.method==='POST'){
  if(!onlySameOrigin(req))return error('Request denied.',403);
  if(!isConfigured(env))return error('The church has not finished configuring audio.',503);
  if(Number(req.headers.get('content-length'))>2048)return error('Invalid request.',400);
  const raw=await req.text();if(raw.length>2048)return error('Invalid request.',400);
  let d;try{d=JSON.parse(raw)}catch{return error('Invalid request.',400)};
  const role=d.role==='host'?'host':d.role==='listener'?'listener':null;if(!role)return error('Invalid request.',400);
  const expected=role==='host'?env.STUDIO_PASSWORD:env.ROOM_PASSWORD;
  const passOk=constantEqual(await hmac(env.STUDIO_PASSWORD,String(d.password||'')),await hmac(env.STUDIO_PASSWORD,expected));
  const invite=await hmac(env.STUDIO_PASSWORD,'fbc-listener-invite-v1');
  const good=passOk&&(role==='host'||constantEqual(d.invite,invite));
  const ip=await hmac(env.STUDIO_PASSWORD,req.headers.get('CF-Connecting-IP')||'local');
  const limited=await room(env).fetch('https://internal/check',{method:'POST',body:JSON.stringify({ip,good,role})});
  if(limited.status===429)return error('Too many attempts. Please try again in a few minutes.',429);
  if(!good)return error(role==='host'?'Incorrect studio password.':'Invitación o contraseña incorrecta.',403);
  const token=await makeToken(env.STUDIO_PASSWORD,role);return json({token,...(role==='host'?{invite}:{})});
 }
 if(p==='/api/session'&&req.method==='POST'){
  if(!onlySameOrigin(req)||!isConfigured(env))return error('Studio unavailable.',403);
  const token=(req.headers.get('Authorization')||'').replace(/^Bearer /,'');
  if(await tokenRole(env.STUDIO_PASSWORD,token)!=='host')return error('Studio login required.',403);
  const lock=await room(env).fetch('https://internal/session',{method:'POST',body:token});
  if(!lock.ok)return error('A broadcast is active or starting. Try again shortly.',409);
  const release=()=>room(env).fetch('https://internal/release',{method:'POST',body:token});
  try{
   const response=await fetch('https://api.openai.com/v1/realtime/translations/client_secrets',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json','OpenAI-Safety-Identifier':await hmac(env.STUDIO_PASSWORD,'fbc-studio')},body:JSON.stringify({session:{model:'gpt-realtime-translate',audio:{output:{language:'es'}}}})});
   if(!response.ok){await release();return error('OpenAI rejected the session ('+response.status+'). Check API billing and model access.',502)}
   const data=await response.json();if(typeof data.value!=='string'){await release();return error('Translation service returned an invalid session.',502)}
   return json({value:data.value,expires_at:data.expires_at});
  }catch{await release();return error('Unable to reach the translation service.',502)}
 }
 if(p==='/ws'&&req.headers.get('Upgrade')?.toLowerCase()==='websocket'){
  if(!onlySameOrigin(req)||!isConfigured(env))return error('Unavailable.',403);
  const token=u.searchParams.get('token')||'';const role=await tokenRole(env.STUDIO_PASSWORD,token);if(!role)return error('Access expired.',403);
  return room(env).fetch('https://internal/socket?role='+role+'&token='+encodeURIComponent(token),{headers:{Upgrade:'websocket'}});
 }
 if(p.startsWith('/api')||p==='/ws')return error('Not found.',404);
 let asset=p==='/'||p==='/studio'||p==='/listen'?'/index.html':p;
 const response=await env.ASSETS.fetch(new Request(new URL(asset,u),req));const h=new Headers(response.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);return new Response(response.body,{status:response.status,headers:h});
 }catch{return error('The translator is temporarily unavailable.',503)}}};
export class BroadcastRoom extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.host=null;this.attempts=new Map();}
 currentHost(){return this.ctx.getWebSockets('host').find(socketReady)}
 listeners(){return this.ctx.getWebSockets('listener').filter(socketReady)}
 send(ws,payload){try{if(socketReady(ws))ws.send(payload)}catch{try{ws.close(1011,'connection lost')}catch{}}}
 status(){const h=this.currentHost();let live=false;try{live=Boolean(h?.deserializeAttachment()?.live)}catch{};return JSON.stringify({type:'status',live,listeners:this.listeners().length})}
 broadcastStatus(){let s=this.status();for(const ws of [...this.listeners(),...this.ctx.getWebSockets('host')])this.send(ws,s)}
 async fetch(req){const u=new URL(req.url);
  if(u.pathname==='/check'){
   const {ip,good,role}=await req.json();const now=Date.now(),key=role+':'+ip;for(const [k,v] of this.attempts)if(v.until<now)this.attempts.delete(k);
   const entry=this.attempts.get(key)||{count:0,until:now+300000};if(entry.count>=10)return new Response(null,{status:429});if(good)this.attempts.delete(key);else{entry.count++;if(this.attempts.size<10000)this.attempts.set(key,entry)}return new Response(null,{status:204});
  }
  if(u.pathname==='/session'){const token=await req.text();const held=await this.ctx.storage.get('reservation');if(this.currentHost()||(held&&held.until>Date.now()))return new Response(null,{status:409});await this.ctx.storage.put('reservation',{token,until:Date.now()+45000});return new Response(null,{status:204});}
  if(u.pathname==='/release'){const token=await req.text();if((await this.ctx.storage.get('reservation'))?.token===token)await this.ctx.storage.delete('reservation');return new Response(null,{status:204});}
  if(u.pathname!=='/socket'||req.headers.get('Upgrade')!=='websocket')return new Response(null,{status:404});
  const role=u.searchParams.get('role'),token=u.searchParams.get('token');if(role==='host'){
   const held=await this.ctx.storage.get('reservation');if(this.currentHost()||!held||held.token!==token||held.until<Date.now())return new Response(null,{status:409});await this.ctx.storage.delete('reservation');
  }else if(role==='listener'){if(this.listeners().length>=25)return new Response(null,{status:429});}else return new Response(null,{status:403});
  const [client,server]=Object.values(new WebSocketPair());this.ctx.acceptWebSocket(server,[role]);server.serializeAttachment({role,live:false});this.broadcastStatus();return new Response(null,{status:101,webSocket:client});
 }
 async webSocketMessage(ws,message){const info=ws.deserializeAttachment();if(info?.role!=='host')return;
  if(typeof message==='string'){
   if(message==='start'){ws.serializeAttachment({...info,live:true});this.broadcastStatus()}
   if(message==='stop'){ws.serializeAttachment({...info,live:false});this.broadcastStatus();ws.close(1000,'finished');}
   return;
  }
  if(info.live&&message instanceof ArrayBuffer&&message.byteLength>0&&message.byteLength<=16000&&message.byteLength%2===0)for(const listener of this.listeners())this.send(listener,message);
 }
 webSocketClose(ws){this.broadcastStatus()}
 webSocketError(ws){try{ws.close(1011,'error')}catch{}this.broadcastStatus()}
}
