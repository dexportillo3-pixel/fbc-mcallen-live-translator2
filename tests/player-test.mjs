import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const elements=new Map();
const element=()=>({textContent:'',hidden:false,style:{},classList:{toggle(){},add(){},remove(){}},addEventListener(){}});
const sandbox={ArrayBuffer,DataView,Float32Array,Set,Math,Promise,URLSearchParams,location:{pathname:'/listen',hash:'#invite=test'},window:{addEventListener(){}},document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},addEventListener(){}},fetch:async()=>({json:async()=>({configured:true})}),setTimeout,clearTimeout,console};
vm.createContext(sandbox);
vm.runInContext(await readFile(new URL('../public/client.js',import.meta.url),'utf8'),sandbox);
const result=vm.runInContext(`
 const scheduled=[];let stopped=0;
 listen.ctx={state:'running',currentTime:0,destination:{},createBuffer(ch,n,rate){return{duration:n/rate,getChannelData(){return new Float32Array(n)}}},createBufferSource(){return {playbackRate:{value:1},connect(){},disconnect(){},stop(){stopped++},start(t){scheduled.push({t,rate:this.playbackRate.value})}}}};
 listen.active=true;listen.live=true;
 for(let i=0;i<50;i++)playPCM(new ArrayBuffer(9600));
 JSON.stringify({count:scheduled.length,stop:stopped,last:scheduled.at(-1).t,allNormal:scheduled.every(x=>x.rate===1)})
`,sandbox);
const r=JSON.parse(result);assert.equal(r.count,50);assert.equal(r.stop,0);assert.ok(r.last>9.8);assert.ok(r.allNormal);
console.log('PASS: 10 seconds of queued phone audio preserved at 1x, no cancellation or skipped words.');
