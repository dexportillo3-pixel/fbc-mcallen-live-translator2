'use strict';
const $=id=>document.getElementById(id),studioHost='broadcast.fbcmcallentranslate.win',listenerHost='fbcmcallentranslate.win',isHost=location.hostname===studioHost||(location.hostname!==listenerHost&&location.hostname!=='listen.fbcmcallentranslate.win'&&/^\/studio\/?$/.test(location.pathname));let token=null;
const err=message=>{$('error').textContent=message||''};
const req=async(path,body)=>{const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error(data.error||'Connection failed.');return data};
const wsUrl=()=>`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/ws?token=${encodeURIComponent(token)}`;
const AC=window.AudioContext||window.webkitAudioContext;
const createContext=()=>{if(!AC)throw Error('This browser does not support live audio.');return new AC()};
$(isHost?'studio':'listener').hidden=false;
async function login(e,role){e.preventDefault();err('');let btn=e.currentTarget.querySelector('button');btn.disabled=true;try{const pw=$(role==='host'?'hostPassword':'listenPassword');const d=await req('/api/login',{role,password:pw.value});pw.value='';token=d.token;$(role==='host'?'hostLogin':'listenLogin').hidden=true;$(role==='host'?'hostControls':'listenControls').hidden=false;if(role==='host')$('inviteLink').value=d.listenerUrl||'https://'+listenerHost+'/';else $('listenInfo').textContent='Transmisión en vivo';}catch(e){err(e.message)}finally{btn.disabled=false}}
$('hostLogin').addEventListener('submit',e=>login(e,'host'));$('listenLogin').addEventListener('submit',e=>login(e,'listener'));
$('copyInvite').onclick=async()=>{try{await navigator.clipboard.writeText($('inviteLink').value);$('copyInvite').textContent='Copied';setTimeout(()=>$('copyInvite').textContent='Copy',1500)}catch{$('inviteLink').select();err('Copy the selected link manually.')}};
let hostText='',listenerText='';
function transcript(which,delta,reset=false){const node=$(which==='host'?'studioText':'spanishText');let value=which==='host'?hostText:listenerText;value=reset?'':(value+delta).slice(-2400);if(which==='host')hostText=value;else listenerText=value;node.textContent=value|| (which==='host'?'Translation will appear here.':'La traducción aparecerá aquí.');node.classList.toggle('empty',!value);node.scrollTop=node.scrollHeight;}
let host={ws:null,mic:null,ctx:null,nodes:[],busy:false,running:false,serial:0,meter:0,timeout:null};
const voiceLabel=v=>v==='destello'?'Destello · Mexican Spanish (beta)':v==='adaptive'?'Adaptive voice':'Cedar · steady Spanish voice';
function hostStatus(s){$('hostStatus').textContent=s}
function hostButtons(){$('engine').disabled=host.running||host.busy;$('broadcast').textContent=host.running?'End broadcast':host.busy?'Cancel connection':'Start broadcast';$('broadcast').classList.toggle('active',host.running||host.busy)}
function endHost(reason='Broadcast ended.'){
 host.serial++;host.running=false;host.busy=false;const ws=host.ws;host.ws=null;try{if(ws?.readyState===WebSocket.OPEN)ws.send('stop');ws?.close()}catch{}
 host.mic?.getTracks().forEach(t=>t.stop());host.mic=null;for(const n of host.nodes)try{n.disconnect()}catch{}host.nodes=[];clearTimeout(host.timeout);host.timeout=null;
 clearInterval(host.meter);host.meter=0;host.ctx?.close().catch(()=>{});host.ctx=null;$('level').style.width='0%';$('listenerCount').textContent='0 listeners';hostStatus(reason);hostButtons();
}
function openSocket(){return new Promise((resolve,reject)=>{const s=new WebSocket(wsUrl());s.binaryType='arraybuffer';let timeout=setTimeout(()=>{s.close();reject(Error('Audio relay timed out.'))},10000);s.onopen=()=>{clearTimeout(timeout);resolve(s)};s.onerror=()=>{clearTimeout(timeout);s.close();reject(Error('Audio relay unavailable. Is another studio already live?'))};s.onclose=()=>{clearTimeout(timeout);reject(Error('Audio relay refused connection. Sign in again or end the other studio.'))};})}
async function startHost(){
 if(host.running||host.busy)return;if(!$('consent').checked)return hostStatus('Confirm permission to broadcast first.');err('');host.busy=true;hostButtons();const serial=++host.serial;transcript('host','',true);$('relayMeter').textContent='Microphone sent: 0 s · Spanish audio: 0 s';
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Please use Chrome or Edge on your laptop over HTTPS.');hostStatus('Connecting microphone…');
  const context=createContext();host.ctx=context;await context.resume();if(serial!==host.serial)return;await context.audioWorklet.addModule('/capture.js');if(serial!==host.serial)return;
  const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});if(serial!==host.serial){mic.getTracks().forEach(t=>t.stop());return;}host.mic=mic;
  for(const track of mic.getAudioTracks())track.addEventListener('ended',()=>{if(serial===host.serial)endHost('Microphone disconnected. Start again.')});
  const src=context.createMediaStreamSource(mic),analyser=context.createAnalyser();analyser.fftSize=512;src.connect(analyser);host.nodes.push(src,analyser);const arr=new Float32Array(512);host.meter=setInterval(()=>{if(serial!==host.serial)return;analyser.getFloatTimeDomainData(arr);let p=0;for(const v of arr)p+=v*v;$('level').style.width=Math.min(100,Math.sqrt(p/arr.length)*350)+'%'},100);
  // The capture worklet outputs silence to the laptop speakers; only its captured PCM goes upstream.
  const capture=new AudioWorkletNode(context,'broadcast-pcm',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});src.connect(capture);capture.connect(context.destination);host.nodes.push(capture);
  hostStatus('Starting cloud interpreter…');const s=await openSocket();if(serial!==host.serial){s.close();return;}host.ws=s;
  s.onclose=()=>{if(serial===host.serial)endHost('Audio relay disconnected. Start again.')};s.onerror=()=>{if(serial===host.serial)endHost('Audio relay connection failed. Start again.')};
  capture.port.onmessage=ev=>{if(serial===host.serial&&host.running&&s.readyState===WebSocket.OPEN){if(s.bufferedAmount>480000){endHost('Network cannot keep up. Broadcast stopped rather than skipping speech. Start again.');return;}s.send(ev.data);if(s.bufferedAmount>96000)hostStatus('Network congestion: audio is queued.')}};
  s.onmessage=e=>{if(serial!==host.serial||typeof e.data!=='string')return;try{const m=JSON.parse(e.data);
   if(m.type==='ready'){clearTimeout(host.timeout);host.running=true;host.busy=false;hostStatus('LIVE · '+voiceLabel(m.voice));hostButtons()}
   else if(m.type==='status')$('listenerCount').textContent=m.listeners+' listener'+(m.listeners===1?'':'s');
   else if(m.type==='transcript')transcript('host',m.delta);
   else if(m.type==='telemetry'){$('relayMeter').textContent='Microphone sent: '+(m.inputBytes/48000).toFixed(1)+' s · Spanish audio: '+(m.outputBytes/48000).toFixed(1)+' s'+(Number.isFinite(m.firstOutputMs)?' · First input to audio: '+(m.firstOutputMs/1000).toFixed(2)+' s':'');if(host.running&&m.outputBytes>0)hostStatus('LIVE · '+voiceLabel(m.voice)+(m.queuedPhrases>3?' · '+m.queuedPhrases+' phrases waiting':' · broadcasting'));}
   else if(m.type==='error')endHost(m.message||'Interpreter error');else if(m.type==='ended')endHost('Broadcast ended.');
  }catch{}};
  host.timeout=setTimeout(()=>{if(serial===host.serial&&!host.running)endHost('Interpreter did not become ready. Try again.')},35000);s.send($('engine').value==='destello'?'start:destello':'start:fixed');
 }catch(e){if(serial===host.serial)endHost(e?.message||'Unable to start broadcast.')}}
$('broadcast').onclick=()=>host.running||host.busy?endHost():startHost();
let listen={ws:null,ctx:null,compressor:null,level:null,active:false,live:false,next:0,sources:new Set(),serial:0,retry:null,opening:false,packets:0,seconds:0,played:0,chain:Promise.resolve()};
// Keep a visible HTTPS listening page awake, without altering system-wide settings.
const screenWake={lock:null,request:null};
const screenStatus=s=>{$('screenStatus').textContent=s};
const awakeSession=serial=>serial===listen.serial&&(listen.active||listen.opening);
async function requestScreenWakeLock(serial){
 if(!awakeSession(serial)||document.hidden||screenWake.lock||screenWake.request)return;
 if(!navigator.wakeLock?.request){screenStatus('Tu navegador no puede mantener la pantalla encendida. Ajusta el bloqueo automático del teléfono.');return;}
 const request={};screenWake.request=request;screenStatus('Activando pantalla encendida…');
 try{
  const lock=await navigator.wakeLock.request('screen');
  if(screenWake.request!==request||!awakeSession(serial)||document.hidden){
   try{await lock.release()}catch{}return;
  }
  screenWake.lock=lock;
  lock.addEventListener('release',()=>{
   if(screenWake.lock!==lock)return;
   screenWake.lock=null;
   if(awakeSession(serial))screenStatus(document.hidden?'Pantalla en pausa. Vuelve a esta página para seguir escuchando.':'Protección de pantalla desactivada. Revisa el bloqueo automático o vuelve a tocar Escuchar.');
  });
  screenStatus('Pantalla encendida mientras escuchas.');
 }catch{
  if(screenWake.request===request&&awakeSession(serial))screenStatus('No se pudo mantener la pantalla encendida. Revisa el ahorro de batería o el bloqueo automático.');
 }finally{if(screenWake.request===request)screenWake.request=null;}
}
function releaseScreenWakeLock(reset=true){
 const lock=screenWake.lock;screenWake.lock=null;screenWake.request=null;
 if(lock)try{Promise.resolve(lock.release()).catch(()=>{})}catch{}
 if(reset)screenStatus('La pantalla se mantendrá encendida al escuchar.');
}
function listenStatus(s){$('listenStatus').textContent=s}
function showAudio(){const state=listen.ctx?.state||'closed',queued=Math.max(0,listen.next-(listen.ctx?.currentTime||0));$('audioInfo').textContent=listen.packets?('Audio recibido: '+listen.seconds.toFixed(1)+' s · '+(state==='running'?'Reproduciendo'+(queued>2?' · '+queued.toFixed(1)+' s en cola':''):'Audio pausado: toca Silenciar y Escuchar')):'Audio: esperando los primeros fragmentos.';}
function clearAudio(){for(const s of listen.sources)try{s.stop()}catch{}listen.sources.clear();listen.next=0}
function endListen(message='Listo para escuchar.') {listen.serial++;listen.active=false;listen.live=false;listen.opening=false;releaseScreenWakeLock();clearTimeout(listen.retry);const ws=listen.ws;listen.ws=null;try{ws?.close()}catch{}clearAudio();listen.ctx?.close().catch(()=>{});listen.ctx=null;listen.compressor=null;listen.level=null;$('listenButton').textContent='Escuchar';$('listenButton').classList.remove('active');listenStatus(message);$('audioInfo').textContent='Audio: esperando transmisión.';}
function playPCM(bytes){const ctx=listen.ctx;if(!ctx||!listen.active||!(bytes instanceof ArrayBuffer)||bytes.byteLength<2||bytes.byteLength%2)return;listen.packets++;listen.seconds+=bytes.byteLength/48000;showAudio();if(ctx.state!=='running'){listenStatus('Audio pausado. Toca Silenciar y luego Escuchar.');return;}
 const pcm=new DataView(bytes),buffer=ctx.createBuffer(1,bytes.byteLength/2,24000),data=buffer.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=pcm.getInt16(i*2,true)/32768;
 const now=ctx.currentTime; // Retain the complete ordered queue. Never skip or accelerate speech to catch up.
 if(listen.next<now+.02)listen.next=now+.12;const src=ctx.createBufferSource();src.buffer=buffer;src.playbackRate.value=1;src.connect(listen.compressor||ctx.destination);listen.sources.add(src);src.onended=()=>{listen.sources.delete(src);src.disconnect();if(!listen.live&&listen.active&&!listen.sources.size)listenStatus('Esperando el inicio de la transmisión…');};src.start(listen.next);listen.next+=buffer.duration;listen.played++;}
function connectListener(serial){if(serial!==listen.serial||!listen.active)return;listenStatus('Conectando…');transcript('listener','',true);listen.live=false;clearAudio();const ws=new WebSocket(wsUrl());ws.binaryType='arraybuffer';listen.ws=ws;
 ws.onopen=()=>{if(serial!==listen.serial)return;listenStatus('Esperando el inicio de la transmisión…')};
 ws.onmessage=e=>{if(serial!==listen.serial||listen.ws!==ws)return;if(typeof e.data==='string'){try{const m=JSON.parse(e.data);if(m.type==='status'){const wasLive=listen.live;listen.live=m.live;if(!m.live){listenStatus(listen.sources.size?'Terminando el audio pendiente…':'Esperando el inicio de la transmisión…')}else{if(!wasLive){listen.packets=0;listen.seconds=0;transcript('listener','',true);showAudio()}listenStatus('EN VIVO · Escuchando en español')}}else if(m.type==='transcript'&&listen.live)transcript('listener',m.delta)}catch{};return;}
  if(listen.live){if(e.data instanceof ArrayBuffer)playPCM(e.data);else if(e.data instanceof Blob)listen.chain=listen.chain.then(()=>e.data.arrayBuffer()).then(bytes=>{if(serial===listen.serial&&listen.ws===ws&&listen.live)playPCM(bytes)}).catch(()=>{});}
 };
 ws.onclose=()=>{if(serial!==listen.serial||listen.ws!==ws||!listen.active)return;clearAudio();listenStatus('Reconectando…');listen.retry=setTimeout(()=>connectListener(serial),2500)};ws.onerror=()=>{try{ws.close()}catch{}};
}
async function startListen(){if(listen.active||listen.opening)return;listen.opening=true;const serial=++listen.serial;try{requestScreenWakeLock(serial);const ctx=createContext();listen.ctx=ctx;const compressor=ctx.createDynamicsCompressor(),level=ctx.createGain();compressor.threshold.value=-24;compressor.knee.value=20;compressor.ratio.value=4;compressor.attack.value=.01;compressor.release.value=.25;level.gain.value=1.15;compressor.connect(level);level.connect(ctx.destination);listen.compressor=compressor;listen.level=level;const resume=ctx.resume(); // Unlock playback during the actual tap gesture, using one silent frame.
 const prime=ctx.createBufferSource();prime.buffer=ctx.createBuffer(1,1,ctx.sampleRate);prime.connect(ctx.destination);prime.start();await resume;if(serial!==listen.serial)return;if(ctx.state!=='running')throw Error('Toca Escuchar para habilitar el audio.');listen.active=true;listen.opening=false;listen.packets=0;listen.seconds=0;listen.played=0;$('listenButton').textContent='Silenciar';$('listenButton').classList.add('active');ctx.onstatechange=()=>{if(serial===listen.serial&&listen.active)showAudio()};showAudio();connectListener(serial)}catch(e){if(serial===listen.serial)endListen(e.message)}}
$('listenButton').onclick=()=>listen.active||listen.opening?endListen():startListen();
document.addEventListener('visibilitychange',()=>{
 if(isHost)return;
 if(document.hidden){releaseScreenWakeLock(false);if(listen.active||listen.opening)screenStatus('Pantalla en pausa. Vuelve a esta página para seguir escuchando.');return;}
 if(listen.active||listen.opening)requestScreenWakeLock(listen.serial);
 if(listen.active&&listen.ctx&&listen.ctx.state!=='running')listen.ctx.resume().catch(()=>listenStatus('Toca Silenciar y luego Escuchar para activar el audio.'));
});
window.addEventListener('pagehide',()=>{if(isHost)endHost();else endListen()});window.addEventListener('offline',()=>{if(isHost&&(host.running||host.busy))endHost('Internet disconnected.');else if(listen.active)listenStatus('Sin conexión. Reconectando…')});
fetch('/api/status').then(r=>r.json()).then(data=>{if(!data.configured)err(isHost?'Server setup incomplete. Add required secret variables in Cloudflare.':'La transmisión aún no está configurada.')}).catch(()=>err('Connection unavailable.'));
