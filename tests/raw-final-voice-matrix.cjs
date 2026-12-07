#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { cleanDirectWord, buildIsolatedText } = require('../src/isolated-word.cjs');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'var', 'diagnostic-raw-final');
fs.mkdirSync(OUT, { recursive: true });
const cases = [
  { id:'they-emma', text:'they', mode:'isolated_word', sid:7 },
  { id:'we-emma', text:'we', mode:'isolated_word', sid:7 },
  { id:'she-emma', text:'she', mode:'isolated_word', sid:7 },
  { id:'us-emma', text:'us', mode:'isolated_word', sid:7 },
  { id:'my-friend-emma', text:'my friend', mode:'normal', sid:7 },
  { id:'they-george', text:'they', mode:'isolated_word', sid:9 },
  { id:'we-george', text:'we', mode:'isolated_word', sid:9 },
  { id:'she-george', text:'she', mode:'isolated_word', sid:9 },
  { id:'us-george', text:'us', mode:'isolated_word', sid:9 },
  { id:'my-friend-george', text:'my friend', mode:'normal', sid:9 },
];
function runtimePaths(){
  const sherpaDir=path.join(ROOT,'node_modules','sherpa-onnx');
  const modelDir=path.join(ROOT,'node_modules','n8n-nodes-ttsbro','kokoro-int8-en-v0_19');
  return {sherpaDir, modelPath:path.join(modelDir,'model.int8.onnx'),voicesPath:path.join(modelDir,'voices.bin'),tokensPath:path.join(modelDir,'tokens.txt'),dataDir:path.join(modelDir,'espeak-ng-data')};
}
function encodeWav(samples, sr){
  const b=Buffer.alloc(44+samples.length*2); b.write('RIFF',0); b.writeUInt32LE(36+samples.length*2,4); b.write('WAVE',8); b.write('fmt ',12); b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(sr,24); b.writeUInt32LE(sr*2,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(samples.length*2,40);
  for(let i=0;i<samples.length;i++){const v=Math.max(-1,Math.min(1,samples[i])); b.writeInt16LE(Math.round(v<0?v*32768:v*32767),44+i*2);} return b;
}
function processSamples(source,sr,leadingMs=120,trailingMs=350,targetDbfs=-3,fadeMs=10){
  let peak=0; for(const s of source) peak=Math.max(peak,Math.abs(s)); const target=10**(targetDbfs/20); const gain=Math.min(target/peak,3.0); const fade=Math.min(Math.round(sr*fadeMs/1000),Math.floor(source.length/2)); const lead=Math.round(sr*leadingMs/1000), trail=Math.round(sr*trailingMs/1000); const out=new Float32Array(lead+source.length+trail);
  for(let i=0;i<source.length;i++){let env=1;if(i<fade)env=i/Math.max(1,fade);if(i>=source.length-fade)env=Math.min(env,(source.length-1-i)/Math.max(1,fade));out[lead+i]=Math.max(-1,Math.min(1,source[i]*gain*Math.max(0,env)));} return {samples:out,gain};
}
function stats(x){let peak=0, ss=0;for(const s of x){peak=Math.max(peak,Math.abs(s));ss+=s*s;}return {duration:+(x.length/24000).toFixed(3),peak_dbfs:peak?+(20*Math.log10(peak)).toFixed(2):null,rms:+Math.sqrt(ss/x.length).toFixed(6)};}
const rt=runtimePaths(); const sherpa=require(rt.sherpaDir); const old=console.log; console.log=()=>{}; let tts; try{tts=sherpa.createOfflineTts({offlineTtsModelConfig:{offlineTtsKokoroModelConfig:{model:rt.modelPath,voices:rt.voicesPath,tokens:rt.tokensPath,dataDir:rt.dataDir,lengthScale:1.0},numThreads:1,debug:0,provider:'cpu'},maxNumSentences:1});}finally{console.log=old;}
const report=[];
try{
 for(const c of cases){
   const synthText=c.mode==='isolated_word'?buildIsolatedText(c.text):c.text;
   const raw=tts.generate({text:synthText,sid:c.sid,speed:1.0}); const sr=raw.sampleRate||24000;
   const rawSamples=raw.samples; let cleaned=rawSamples, cleanup=null;
   if(c.mode==='isolated_word'){const x=cleanDirectWord(rawSamples,sr,c.text);cleaned=x.samples;cleanup=x.metrics;}
   const final=processSamples(cleaned,sr,120,350,-3,c.mode==='isolated_word'?22:10);
   fs.writeFileSync(path.join(OUT,`${c.id}-raw.wav`),encodeWav(rawSamples,sr));
   fs.writeFileSync(path.join(OUT,`${c.id}-cleaned.wav`),encodeWav(cleaned,sr));
   fs.writeFileSync(path.join(OUT,`${c.id}-final.wav`),encodeWav(final.samples,sr));
   report.push({...c,synthesis_text:synthText,raw:stats(rawSamples),cleaned:stats(cleaned),final:stats(final.samples),normalization_gain:+final.gain.toFixed(3),cleanup});
 }
} finally {if(tts&&typeof tts.free==='function')tts.free();}
fs.writeFileSync(path.join(OUT,'diagnostic-report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
