import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=(await readFile(new URL('../src/worker.mjs',import.meta.url),'utf8')).replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject {}");
const {BroadcastRoom}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
class Socket{
 constructor(role){this.role=role;this.readyState=1;this.sent=[];this.events={};}
 accept(){} send(x){this.sent.push(x)} addEventListener(n,f){this.events[n]=f} emit(e){this.events.message({data:JSON.stringify(e)})} close(){this.readyState=3} deserializeAttachment(){return{role:this.role}}
}
const host=new Socket('host'),listener=new Socket('listener'),upstream=new Socket('upstream');
const env={OPENAI_API_KEY:'test-only',STUDIO_PASSWORD:'test-password-only',ROOM_PASSWORD:'test-room-only'};
const room=new BroadcastRoom({getWebSockets:tag=>tag==='host'?[host]:[listener]},env);
const fetchOriginal=globalThis.fetch;
let requests=0;
globalThis.fetch=async(url,options)=>{
 requests++;assert.equal(url,'https://api.openai.com/v1/live/sessions');assert.equal(options.headers.Authorization,'Bearer test-only');assert.equal(options.headers.Upgrade,'websocket');return{status:101,webSocket:upstream};
};
try{
 await room.webSocketMessage(listener,'start:destello');assert.equal(requests,0);
 await room.webSocketMessage(host,'start:destello');assert.equal(requests,1);assert.equal(room.phase,'starting');
 const start=JSON.parse(upstream.sent[0]);assert.equal(start.type,'session.start');assert.equal(start.session.model,'gpt-live-1.2');assert.equal(start.session.audio.output.voice,'destello');assert.equal(start.session.audio.format.rate,24000);assert.equal(start.session.speech_eagerness,'medium');assert.equal(start.session.store,false);assert.match(start.session.instructions,/Reynosa, Tamaulipas/);assert.match(start.session.instructions,/never race, compress or omit words/);
 const bytes=new Uint8Array([1,2,3,4]).buffer;
 await room.webSocketMessage(host,bytes);assert.equal(upstream.sent.length,1);
 upstream.emit({type:'session.started',session:{id:'test-live'}});assert.equal(room.phase,'live');assert.equal(room.activeVoice(),'destello');
 upstream.emit({type:'session.output_audio.delta',delta:'AQIDBA=='});assert.equal(room.outputBytes,0);
 await room.webSocketMessage(host,bytes);assert.equal(JSON.parse(upstream.sent.at(-1)).type,'session.input_audio.append');assert.equal(JSON.parse(upstream.sent.at(-1)).audio,'AQIDBA==');
 upstream.emit({type:'session.output_transcript.delta',delta:'Dios les bendiga.'});
 upstream.emit({type:'session.output_audio.delta',delta:'AQIDBA=='});
 await room.webSocketMessage(host,bytes);
 upstream.emit({type:'session.output_audio.delta',delta:'BQYHCA=='});
 assert.equal(room.text,'Dios les bendiga.');assert.equal(room.outputBytes,8);assert.equal(room.inputBytes,8);assert.ok(Number.isFinite(room.firstOutputMs));
 assert.deepEqual(listener.sent.filter(x=>x instanceof ArrayBuffer).map(x=>Array.from(new Uint8Array(x))),[[1,2,3,4],[5,6,7,8]]);
 assert.equal(requests,1);
 await room.webSocketMessage(host,'start:fixed');assert.equal(room.activeVoice(),'destello');assert.equal(requests,1);
 upstream.emit({type:'session.delegation.created'});assert.equal(room.phase,'idle');assert.equal(upstream.readyState,3);assert.equal(JSON.parse(upstream.sent.at(-1)).type,'session.close');
 console.log('PASS: Destello one-socket startup, voice and regional instructions, no unsolicited pre-input relay, concurrent mic/PCM, latency telemetry, no midstream engine switching, clean stop on delegation.');
}finally{room.stopAI('',false);globalThis.fetch=fetchOriginal}
