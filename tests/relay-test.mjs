import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
let source=(await readFile(new URL('../src/worker.mjs',import.meta.url),'utf8')).replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject { constructor(ctx,env) {} }");
const {default:handler,BroadcastRoom,takePhrase}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
class MockSocket{constructor(role){this.role=role;this.readyState=1;this.events={};this.sent=[];}accept(){}addEventListener(n,f){this.events[n]=f;}send(value){this.sent.push(value);}emit(n,data){this.events[n]?.({data});}close(){this.readyState=3;}deserializeAttachment(){return {role:this.role};}}
const host=new MockSocket('host'),listener=new MockSocket('listener'),ai=new MockSocket('ai');const env={OPENAI_API_KEY:'test-not-a-real-key',STUDIO_PASSWORD:'test-studio-password',ROOM_PASSWORD:'test-room-password',TRANSLATOR_MODE:'direct'};let d=new BroadcastRoom({getWebSockets:tag=>tag==='host'?[host]:[listener]},env);
const realFetch=globalThis.fetch;let connected=0;globalThis.fetch=async (url,params)=>{assert.match(url,/realtime\/translations\?model=gpt-realtime-translate$/);assert.equal(params.headers.Upgrade,'websocket');assert.equal(params.headers.Authorization,'Bearer '+env.OPENAI_API_KEY);connected++;return {status:101,webSocket:ai};};
try{
 await d.webSocketMessage(listener,'start');assert.equal(connected,0);await d.webSocketMessage(host,'start');assert.equal(connected,1);assert.deepEqual(JSON.parse(ai.sent.at(-1)),{type:'session.update',session:{audio:{output:{language:'es'}}}});ai.emit('message',JSON.stringify({type:'session.updated'}));assert.equal(d.phase,'live');assert.ok(host.sent.some(x=>typeof x==='string'&&JSON.parse(x).type==='ready'));
 // Synthetic silent test bytes only: verify exact data forwarding, not generated speech.
 const pcm=new Uint8Array(3840).buffer;await d.webSocketMessage(host,pcm);const append=JSON.parse(ai.sent.at(-1));assert.equal(append.type,'session.input_audio_buffer.append');assert.equal(Buffer.from(append.audio,'base64').byteLength,3840);const n=ai.sent.length;await d.webSocketMessage(listener,pcm);assert.equal(ai.sent.length,n);
 ai.emit('message',JSON.stringify({type:'session.output_transcript.delta',delta:'Bien'}));ai.emit('message',JSON.stringify({type:'session.output_transcript.delta',delta:'venidos'}));assert.equal(d.text,'Bienvenidos');assert.ok(listener.sent.some(x=>typeof x==='string'&&JSON.parse(x).delta==='venidos'));
 ai.emit('message',JSON.stringify({type:'session.output_audio.delta',delta:Buffer.alloc(2400).toString('base64'),sample_rate:24000,channels:1,format:'pcm16'}));assert.equal(d.outputBytes,2400);assert.equal(listener.sent.at(-1).byteLength,2400);await d.webSocketMessage(host,'stop');assert.equal(d.phase,'idle');assert.equal(ai.readyState,3);assert.equal(d.text,'');
 console.log('PASS: one OpenAI translation socket; host-only microphone input; exact audio relay; Spanish transcript; session cleanup.');
}finally{d.stopAI('',false);globalThis.fetch=realFetch;}
const mock={...env,ROOM:{idFromName:()=>0,get:()=>({fetch:async()=>new Response(null,{status:204})})}};const base='https://church.example.test';const post=(path,body,origin=base)=>new Request(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
let r=await handler.fetch(post('/api/login',{role:'host',password:env.STUDIO_PASSWORD}),mock);assert.equal(r.status,200);const invite=(await r.json()).invite;r=await handler.fetch(post('/api/login',{role:'listener',password:env.ROOM_PASSWORD,invite:'bad'}),mock);assert.equal(r.status,403);r=await handler.fetch(post('/api/login',{role:'listener',password:env.ROOM_PASSWORD,invite}),mock);assert.equal(r.status,200);r=await handler.fetch(post('/api/session',{}),mock);assert.equal(r.status,404);console.log('PASS: invite security, no browser API secret endpoint.');

assert.deepEqual(takePhrase('Hola, Dios te bendiga. Y seguimos'),['Hola, Dios te bendiga.',' Y seguimos']);
assert.equal(takePhrase('Bendici'),null);
assert.deepEqual(takePhrase('uno dos tres cuatro cinco seis siete ocho nue'),['uno dos tres cuatro cinco seis siete ocho ','nue']);
assert.deepEqual(takePhrase(' Hola',true),[' Hola','']);
const fixedHost=new MockSocket('host'),fixedListener=new MockSocket('listener'),translator=new MockSocket('ai'),voice=new MockSocket('voice');
const fixedEnv={...env,TRANSLATOR_MODE:'fixed'};
const fixed=new BroadcastRoom({getWebSockets:tag=>tag==='host'?[fixedHost]:[fixedListener]},fixedEnv);
let connections=[];
globalThis.fetch=async(url,params)=>{connections.push(url);assert.equal(params.headers.Authorization,'Bearer '+fixedEnv.OPENAI_API_KEY);return {status:101,webSocket:url.includes('/translations?')?translator:voice}};
try{
 await fixed.webSocketMessage(fixedHost,'start');
 assert.equal(connections.length,2);assert.equal(fixed.phase,'starting');
 const settings=JSON.parse(voice.sent[0]);assert.equal(settings.session.audio.output.voice,'cedar');assert.equal(settings.session.audio.output.speed,1);assert.equal(settings.session.audio.input.turn_detection,null);
 translator.emit('message',JSON.stringify({type:'session.updated'}));assert.equal(fixed.phase,'starting');
 voice.emit('message',JSON.stringify({type:'session.updated'}));assert.equal(fixed.phase,'live');
 translator.emit('message',JSON.stringify({type:'session.output_transcript.delta',delta:'Bien'}));
 assert.equal(voice.sent.length,1);
 translator.emit('message',JSON.stringify({type:'session.output_transcript.delta',delta:'venidos a la iglesia. Dios les bendiga.'}));
 assert.equal(fixed.text,'Bienvenidos a la iglesia. Dios les bendiga.');
 let response=JSON.parse(voice.sent[1]);assert.equal(response.response.input[0].content[0].text,'Bienvenidos a la iglesia.');assert.equal(response.response.conversation,'none');assert.equal(fixed.phrases.length,1);
 // Native voice must NOT mix with the Cedar stream.
 translator.emit('message',JSON.stringify({type:'session.output_audio.delta',delta:Buffer.alloc(4800).toString('base64')}));assert.equal(fixed.outputBytes,0);
 voice.emit('message',JSON.stringify({type:'response.created',response:{id:'r1'}}));
 voice.emit('message',JSON.stringify({type:'response.output_audio.delta',response_id:'r1',delta:Buffer.alloc(2400).toString('base64')}));
 assert.equal(fixed.outputBytes,2400);assert.equal(fixedListener.sent.filter(x=>x instanceof ArrayBuffer).length,1);
 // Speaker keeps talking while the fixed voice is generating audio.
 await fixed.webSocketMessage(fixedHost,new Uint8Array(1920).buffer);assert.equal(fixed.inputBytes,1920);
 translator.emit('message',JSON.stringify({type:'session.output_transcript.delta',delta:' El Señor es bueno.'}));assert.equal(fixed.phrases.length,2);
 voice.emit('message',JSON.stringify({type:'response.done',response:{id:'r1',status:'completed'}}));
 response=JSON.parse(voice.sent[2]);assert.equal(response.response.input[0].content[0].text,'Dios les bendiga.');
 voice.emit('message',JSON.stringify({type:'response.created',response:{id:'r2'}}));
 voice.emit('message',JSON.stringify({type:'response.output_audio.delta',response_id:'r2',delta:Buffer.alloc(2400).toString('base64')}));
 voice.emit('message',JSON.stringify({type:'response.done',response:{id:'r2',status:'completed'}}));
 response=JSON.parse(voice.sent[3]);assert.equal(response.response.input[0].content[0].text,'El Señor es bueno.');
 await fixed.webSocketMessage(fixedHost,'stop');assert.equal(voice.readyState,3);assert.equal(fixed.phrases.length,0);
 console.log('PASS: fixed Cedar session; split words assembled; audio queued in order; ongoing microphone input; no mixed native voice; cleanup.');
}finally{fixed.stopAI('',false);globalThis.fetch=realFetch}
