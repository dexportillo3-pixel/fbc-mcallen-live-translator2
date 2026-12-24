// Convert the translated WebRTC audio to 24 kHz mono PCM16, 80 ms per packet.
class Capture extends AudioWorkletProcessor {
 constructor(){super();this.rate=24000;this.phase=0;this.total=0;this.count=0;this.buf=new Int16Array(1920);this.i=0;}
 process(inputs){let input=inputs[0];if(!input?.length)return true;let s=input[0];for(let j=0;j<s.length;j++){let v=0;for(const channel of input)v+=channel[j]/input.length;this.total+=v;this.count++;this.phase+=this.rate;if(this.phase>=sampleRate){this.phase-=sampleRate;const average=Math.max(-1,Math.min(1,this.total/this.count));this.buf[this.i++]=average<0?average*32768:average*32767;this.total=0;this.count=0;if(this.i===this.buf.length){this.port.postMessage(this.buf.buffer,[this.buf.buffer]);this.buf=new Int16Array(1920);this.i=0;}}}return true;}
}registerProcessor('broadcast-pcm',Capture);
