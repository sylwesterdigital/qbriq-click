class SpeechCapture extends AudioWorkletProcessor {
 constructor(){super();this.buf=new Float32Array(Math.round(sampleRate*4));this.pos=0;}
 process(inputs){const input=inputs[0]?.[0];if(input)for(const v of input){this.buf[this.pos++]=v;if(this.pos===this.buf.length){this.port.postMessage({pcm:this.buf,rate:sampleRate},[this.buf.buffer]);this.buf=new Float32Array(Math.round(sampleRate*4));this.pos=0;}}return true;}
}
registerProcessor('personas-speech-capture',SpeechCapture);
