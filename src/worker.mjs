import { DurableObject } from 'cloudflare:workers';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Permissions-Policy':'microphone=(self)','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' wss:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"};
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
 if(p==='/api/status'&&req.method==='GET')return json({configured:isConfigured(env),version:'audio-relay-v2'});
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
 if(p==='/ws'&&req.headers.get('Upgrade')?.toLowerCase()==='websocket'){
  if(!onlySameOrigin(req)||!isConfigured(env))return error('Unavailable.',403);
  const token=u.searchParams.get('token')||'';const role=await tokenRole(env.STUDIO_PASSWORD,token);if(!role)return error('Access expired.',403);
  return room(env).fetch('https://internal/socket?role='+role+'&token='+encodeURIComponent(token),{headers:{Upgrade:'websocket'}});
 }
 if(p.startsWith('/api')||p==='/ws')return error('Not found.',404);
 let asset=p==='/'||p==='/studio'||p==='/studio/'||p==='/listen'||p==='/listen/'?'/index.html':p;
 const response=await env.ASSETS.fetch(new Request(new URL(asset,u),req));const h=new Headers(response.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);return new Response(response.body,{status:response.status,headers:h});
 }catch{return error('The translator is temporarily unavailable.',503)}}};
// The server owns one streaming translation session for the entire congregation.
// Input and output are PCM16 mono 24 kHz. Nothing is written to storage.
function encodeAudio(buffer){const bytes=new Uint8Array(buffer);let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(text)}
function decodeAudio(base64){const text=atob(base64);const bytes=new Uint8Array(text.length);for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);return bytes.buffer}
function authMessage(status){if(status===401)return 'OpenAI rejected the API key (401). Check the Cloudflare secret.';if(status===403)return 'The API project does not have translation access (403).';if(status===429)return 'OpenAI usage or rate limit (429). Check API billing and limits.';return 'OpenAI connection failed ('+status+'). Try again.'}
export class BroadcastRoom extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.attempts=new Map();this.ai=null;this.activeHost=null;this.phase='idle';this.text='';this.inputBytes=0;this.outputBytes=0;this.lastInput=0;this.started=0;this.watchdog=null;this.generation=0;this.lastTelemetry=0;}
 currentHost(){return this.ctx.getWebSockets('host').find(socketReady)}
 listeners(){return this.ctx.getWebSockets('listener').filter(socketReady)}
 send(ws,payload){if(!socketReady(ws))return;try{ws.send(payload)}catch{try{ws.close(1011,'connection lost')}catch{}}}
 broadcast(payload){for(const ws of this.listeners())this.send(ws,payload)}
 sendJSON(ws,value){this.send(ws,JSON.stringify(value))}
 status(){return JSON.stringify({type:'status',live:this.phase==='live'&&socketReady(this.activeHost),listeners:this.listeners().length})}
 broadcastStatus(){const s=this.status();this.broadcast(s);for(const ws of this.ctx.getWebSockets('host'))this.send(ws,s)}
 telemetry(force=false){const now=Date.now();if(!force&&now-this.lastTelemetry<900)return;this.lastTelemetry=now;this.sendJSON(this.activeHost,{type:'telemetry',inputBytes:this.inputBytes,outputBytes:this.outputBytes});}
 stopAI(message='',endHost=true){
  const host=this.activeHost,ai=this.ai;this.generation++;this.ai=null;this.activeHost=null;this.phase='idle';clearInterval(this.watchdog);this.watchdog=null;
  if(ai)try{ai.close(1000,'Broadcast ended')}catch{}
  if(host){if(message)this.sendJSON(host,{type:'error',message});else this.sendJSON(host,{type:'ended'});if(endHost)try{host.close(1000,'Broadcast ended')}catch{}}
  this.broadcastStatus();this.text='';this.inputBytes=0;this.outputBytes=0;
 }
 async startAI(host){
  if(this.phase!=='idle'||!socketReady(host))return;
  this.activeHost=host;this.phase='starting';this.text='';this.started=Date.now();this.lastInput=this.started;this.inputBytes=0;this.outputBytes=0;this.lastTelemetry=0;const generation=++this.generation;
  this.broadcastStatus();this.sendJSON(host,{type:'connecting'});
  // Only the worker holds the long-lived key. Do not expose upstream error text or credentials.
  try{
   const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),20000);let response;try{response=await fetch('https://api.openai.com/v1/realtime/translations?model=gpt-realtime-translate',{method:'GET',headers:{Upgrade:'websocket',Authorization:'Bearer '+this.env.OPENAI_API_KEY,'OpenAI-Safety-Identifier':await hmac(this.env.STUDIO_PASSWORD,'fbc-studio')},signal:controller.signal});}finally{clearTimeout(timer);}
   const ai=response.webSocket;if(generation!==this.generation||!socketReady(host)){try{ai?.accept();ai?.close(1000,'No host')}catch{};return;}
   if(!ai||response.status!==101){this.stopAI(authMessage(response.status));return;}
   this.ai=ai;ai.accept();
   ai.addEventListener('message',event=>{if(generation===this.generation)this.translateEvent(event.data,generation)});
   ai.addEventListener('close',()=>{if(generation===this.generation)this.stopAI('Cloud interpreter disconnected. Start again.')});
   ai.addEventListener('error',()=>{if(generation===this.generation)this.stopAI('Cloud interpreter connection failed. Start again.')});
   ai.send(JSON.stringify({type:'session.update',session:{audio:{output:{language:'es'}}}}));
   this.watchdog=setInterval(()=>{if(generation!==this.generation)return;const now=Date.now();if(!socketReady(host)||now-this.lastInput>30000||now-this.started>2*3600000)this.stopAI('Broadcast ended after an interruption or session time limit. Start again.')},5000);
  }catch{if(generation===this.generation)this.stopAI('Could not connect to the cloud interpreter. Try again.')}
 }
 translateEvent(raw,generation){
  if(generation!==this.generation||typeof raw!=='string')return;let e;try{e=JSON.parse(raw)}catch{return;}
  if(e.type==='session.updated'&&this.phase==='starting'){
   this.phase='live';this.lastInput=Date.now();this.sendJSON(this.activeHost,{type:'ready'});this.broadcastStatus();this.telemetry(true);return;
  }
  if(e.type==='error'){
   const code=e.error?.code;let message='OpenAI reported an interpreter error. Check model access and billing.';
   if(code==='invalid_api_key')message='OpenAI rejected the API key.';if(code==='insufficient_quota')message='OpenAI API quota exhausted. Check API billing.';if(code==='rate_limit_exceeded')message='OpenAI API rate limit reached. Try again shortly.';this.stopAI(message);return;
  }
  if(e.type==='session.closed'){this.stopAI('The interpreter session ended. Start again.');return;}
  if(this.phase!=='live')return;
  if(e.type==='session.output_transcript.delta'&&typeof e.delta==='string'){
   const delta=e.delta.slice(0,6000);this.text=(this.text+delta).slice(-2400);const message=JSON.stringify({type:'transcript',delta});this.broadcast(message);this.send(this.activeHost,message);return;
  }
  if(e.type==='session.output_audio.delta'&&typeof e.delta==='string'){
   if(e.delta.length>2000000||(e.sample_rate&&e.sample_rate!==24000)||(e.channels&&e.channels!==1)||(e.format&&e.format!=='pcm16')){this.stopAI('Interpreter returned an unsupported audio format.');return;}
   // Provider chunks have variable lengths; forward the complete PCM delta, in order.
   try{const bytes=decodeAudio(e.delta);if(bytes.byteLength%2||!bytes.byteLength)return;this.outputBytes+=bytes.byteLength;this.broadcast(bytes);this.telemetry();}catch{this.stopAI('Translated audio could not be decoded. Try again.');}
  }
 }
 async fetch(req){const u=new URL(req.url);
  if(u.pathname==='/check'){
   const {ip,good,role}=await req.json();const now=Date.now(),key=role+':'+ip;for(const [k,v] of this.attempts)if(v.until<now)this.attempts.delete(k);
   const entry=this.attempts.get(key)||{count:0,until:now+300000};if(entry.count>=10)return new Response(null,{status:429});if(good)this.attempts.delete(key);else{entry.count++;if(this.attempts.size<10000)this.attempts.set(key,entry)}return new Response(null,{status:204});
  }
  if(u.pathname!=='/socket'||req.headers.get('Upgrade')!=='websocket')return new Response(null,{status:404});
  const role=u.searchParams.get('role');if(role==='host'){if(this.currentHost())return new Response(null,{status:409});}
  else if(role==='listener'){if(this.listeners().length>=25)return new Response(null,{status:429});}else return new Response(null,{status:403});
  const [client,server]=Object.values(new WebSocketPair());this.ctx.acceptWebSocket(server,[role]);server.serializeAttachment({role});this.broadcastStatus();if(role==='listener'&&this.phase==='live'&&this.text)this.sendJSON(server,{type:'transcript',delta:this.text});return new Response(null,{status:101,webSocket:client});
 }
 async webSocketMessage(ws,message){const attachment=ws.deserializeAttachment();if(attachment?.role!=='host')return;
  if(typeof message==='string'){
   if(message==='start'&&this.phase==='idle')await this.startAI(ws);
   else if(message==='stop'&&ws===this.activeHost)this.stopAI('');
   return;
  }
  if(ws!==this.activeHost||this.phase!=='live'||!socketReady(this.ai))return;
  if(!(message instanceof ArrayBuffer)||message.byteLength<2||message.byteLength>16000||message.byteLength%2)return;
  this.lastInput=Date.now();this.inputBytes+=message.byteLength;
  try{this.ai.send(JSON.stringify({type:'session.input_audio_buffer.append',audio:encodeAudio(message)}));this.telemetry()}catch{this.stopAI('Unable to send microphone audio. Start again.')}
 }
 webSocketClose(ws){if(ws===this.activeHost)this.stopAI('',false);else this.broadcastStatus()}
 webSocketError(ws){if(ws===this.activeHost)this.stopAI('Broadcast connection failed.');try{ws.close(1011,'connection error')}catch{}this.broadcastStatus()}
}
