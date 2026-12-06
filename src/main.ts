// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, CanvasSink } from 'mediabunny';
import { initial, selectMode, move, valid, elapsed, format, latestPreview, jobGuard, holdRepeat, sequentialPreview, type Mode } from './core';
import { drawOverlay } from './overlay';
import './style.css';
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `<main>
 <section id="picker"><p id="supportMessage" role="status">Checking video support…</p><label id="choose" class="choose" hidden>Choose video<input id="file" type="file" accept="video/*" disabled></label><button id="cancelLoad" hidden>Cancel loading</button><p id="pickMessage" role="status"></p><p id="pickerNote" class="note" hidden>Video stays on this device.</p></section>
 <section id="editor" hidden>
  <header><button id="cancel" class="quiet">← Cancel</button></header>
  <div class="work">
   <div class="endpoint-editor">
    <div id="endpoint-panel" role="tabpanel" aria-labelledby="start" aria-busy="true">
     <div class="preview"><canvas id="canvas" aria-label="Video frame preview; drag the stopwatch to reposition it"></canvas></div>
     <div class="timeline">
      <div class="scrubber">
       <div class="range-guide" aria-hidden="true">
        <span id="interval" hidden></span><span id="start-marker" hidden>S</span><span id="end-marker" hidden>E</span>
       </div>
       <input id="scrub" type="range" min="0" value="0" step="1" aria-label="Choose start frame">
      </div>
      <div class="steps"><button id="prev" aria-label="Previous frame">◀</button><span id="readout"></span><button id="next" aria-label="Next frame">▶</button></div>
      <div id="hint" class="timeline-status" role="status"></div>
     </div>
    </div>
    <div id="endpoint-tabs" role="tablist" aria-label="Stopwatch endpoints">
     <button id="start" role="tab" aria-controls="endpoint-panel" aria-selected="true">Start<span id="start-time">Not set</span></button>
     <button id="end" role="tab" aria-controls="endpoint-panel" aria-selected="false" tabindex="-1">End<span id="end-time">Not set</span></button>
    </div>
   </div>
   <button id="export">Export</button>
   <div id="exportPanel" hidden><p id="progress" role="status"></p><button id="stop">Stop export</button><div class="result-actions"><button id="back" hidden>Back to editing</button><a id="save" hidden>Save video</a></div></div>
   <p class="note">Video stays on this device.</p>
  </div>
 </section>
</main>`;
const $ = <T extends HTMLElement>(id:string) => document.getElementById(id) as T;
const picker=$<HTMLElement>('picker'), editor=$<HTMLElement>('editor'), fileInput=$<HTMLInputElement>('file'), canvas=$<HTMLCanvasElement>('canvas'), scrub=$<HTMLInputElement>('scrub');
const modes=['start','end'] as const, panel=$('endpoint-panel');
let input:Input | undefined, file:File | undefined, worker:Worker | undefined, objectUrl='';
let state=initial(), timestamps:number[]=[], pos={x:.88,y:.1}, generation=0, busy=false, exporting=false, completed=false;
let previewFailed=false;
let preview: ReturnType<typeof latestPreview<number, {canvas:HTMLCanvasElement|OffscreenCanvas,timestamp:number}>> | undefined;
let releasePreview:(()=>Promise<void>)|undefined;
let displayed: {canvas:HTMLCanvasElement|OffscreenCanvas,timestamp:number} | undefined;
const jobs=jobGuard();
const webCodecsAvailable=typeof VideoEncoder==='function'&&typeof VideoDecoder==='function';
// An AVCDecoderConfigurationRecord contains length-prefixed SPS and PPS NALs.
function hasDuplicateNalHeaders(description:AllowSharedBufferSource):boolean {
 const bytes=ArrayBuffer.isView(description)?new Uint8Array(description.buffer,description.byteOffset,description.byteLength):new Uint8Array(description);
 if(bytes.length<7||bytes[0]!==1)return false;
 let offset=6;
 const readNals=(count:number,header:number)=>{
  let duplicate=false;
  for(let i=0;i<count;i++){
   if(offset+2>bytes.length)return false;
   const length=(bytes[offset]<<8)|bytes[offset+1]; offset+=2;
   if(length<1||offset+length>bytes.length)return false;
   if(length>=2&&bytes[offset]===header&&bytes[offset+1]===header)duplicate=true;
   offset+=length;
  }
  return duplicate;
 };
 if(!readNals(bytes[5]&31,0x67)||offset>=bytes.length)return false;
 const ppsCount=bytes[offset++];
 return readNals(ppsCount,0x68);
}
async function probeAvc():Promise<boolean>{
 let encoder:VideoEncoder|undefined, frame:VideoFrame|undefined, timedOut=false, timer:number|undefined;
 const config:VideoEncoderConfig={codec:'avc1.640028',width:64,height:64,bitrate:100000,framerate:30,avc:{format:'avc'}};
 try{
  return await Promise.race([
   (async()=>{
    if(!(await VideoEncoder.isConfigSupported(config)).supported||timedOut)return false;
    let duplicate=false;
    encoder=new VideoEncoder({output:(_chunk,metadata)=>{if(metadata?.decoderConfig?.description)duplicate ||= hasDuplicateNalHeaders(metadata.decoderConfig.description);},error:()=>{}});
    encoder.configure(config);
    const canvas=document.createElement('canvas'); canvas.width=64; canvas.height=64;
    frame=new VideoFrame(canvas,{timestamp:0}); encoder.encode(frame,{keyFrame:true}); frame.close(); frame=undefined;
    await encoder.flush();
    return duplicate;
   })(),
   new Promise<boolean>(resolve=>{timer=window.setTimeout(()=>{timedOut=true;resolve(false);},1500);}),
  ]);
 }catch{return false;}
 finally{if(timer!==undefined)clearTimeout(timer);frame?.close();try{if(encoder&&encoder.state!=='closed')encoder.close();}catch{/* Probe cleanup is best-effort. */}}
}
const preflight=(async()=>{
 if(!webCodecsAvailable){$('supportMessage').textContent='This browser does not provide the native video decoder and encoder required.';return false;}
 const affected=await probeAvc();
 $('supportMessage').textContent=affected?'Some players cannot open exports from this browser. Please use Firefox 162 or later, or Chrome.':'';
 fileInput.disabled=false; $('choose').hidden=false; $('pickerNote').hidden=false;
 return true;
})();
function msg(text:string){$('pickMessage').textContent=text;}
function reset(){ generation++; jobs.cancel(); preview?.cancel(); preview=undefined; displayed=undefined; void releasePreview?.(); releasePreview=undefined; worker?.terminate(); worker=undefined; const old=input; input=undefined; old?.dispose(); if(objectUrl) URL.revokeObjectURL(objectUrl); objectUrl=''; file=undefined; timestamps=[]; state=initial(); exporting=false; completed=false; busy=false; fileInput.disabled=!webCodecsAvailable; fileInput.value=''; editor.hidden=true; picker.hidden=false; $('choose').hidden=!webCodecsAvailable; $('cancelLoad').hidden=true; $('exportPanel').hidden=true; msg(''); }
function renderEndpoints(locked:boolean,isValid:boolean){
 const position=(time:number)=>100*timestamps.indexOf(time)/Math.max(timestamps.length-1,1);
 for(const mode of modes){
  const tab=$<HTMLButtonElement>(mode), selected=mode===state.mode, time=state[mode];
  const marker=$(`${mode}-marker`);
  $(`${mode}-time`).textContent=time===null?'Not set':format(time-timestamps[0]);
  tab.setAttribute('aria-selected',String(selected)); tab.tabIndex=selected?0:-1; tab.disabled=locked;
  marker.hidden=time===null;
  if(time!==null)marker.style.left=`${position(time)}%`;
 }
 const interval=$('interval'); interval.hidden=!isValid;
 if(isValid){const start=position(state.start!); interval.style.left=`${start}%`; interval.style.width=`${position(state.end!)-start}%`;}
 panel.setAttribute('aria-labelledby',state.mode);
 panel.setAttribute('aria-busy',String(busy&&!previewFailed));
 scrub.setAttribute('aria-label',`Choose ${state.mode} frame`);
}
function update(){
 const locked=exporting||completed, isValid=valid(state); const i=Math.max(0,timestamps.indexOf(state.current)); scrub.value=String(i); scrub.disabled=locked; fileInput.disabled=completed;
 scrub.setAttribute('aria-valuetext',`Frame ${i+1} of ${timestamps.length}`);
 const shown=displayed===undefined?null:Math.round(displayed.timestamp*1e6);
 $('readout').textContent=shown===null?'Loading frame…':`Frame ${timestamps.indexOf(shown)+1} / ${timestamps.length} · ${format(shown - timestamps[0])}`;
 renderEndpoints(locked,isValid);
 $<HTMLButtonElement>('prev').disabled=i===0||locked; $<HTMLButtonElement>('next').disabled=i>=timestamps.length-1||locked;
 $<HTMLButtonElement>('export').disabled=!isValid||busy||locked;
 if(!previewFailed) {
  const endpoint=state.mode==='start'?'Start':'End';
  $('hint').textContent=busy?'Decoding frame…':isValid?`Duration: ${format(state.end!-state.start!)}`:
   state.start!==null&&state.end!==null?'End must be after Start':
   state[state.mode]===null?`Scrub or step to set ${endpoint}`:`Choose an ${state.start===null?'earlier Start':'End'} frame`;
 }
}
function paint(){ if(!displayed)return; canvas.width=displayed.canvas.width; canvas.height=displayed.canvas.height; const ctx=canvas.getContext('2d',{colorSpace:'srgb'})!; ctx.drawImage(displayed.canvas,0,0); drawOverlay(ctx,canvas.width,canvas.height,pos,valid(state)?elapsed(state.start!,state.end!,Math.round(displayed.timestamp*1e6)):0); }
function render(){preview?.request(state.current);}
async function load(f:File){ reset(); const g=++generation; $('choose').hidden=true; $('cancelLoad').hidden=false; msg('Loading frames…'); try{
 if(f.size>512*1024*1024) throw Error('This file exceeds the 512 MiB input limit.');
 const local=new Input({source:new BlobSource(f),formats:ALL_FORMATS}); input=local;
 const track=await local.getPrimaryVideoTrack(); if(!track)throw Error('No video track found.');
 if(!(await track.canDecode()))throw Error('This device cannot decode this video codec.');
 const hdr=await track.hasHighDynamicRange();
 if((await local.getVideoTracks()).length!==1)throw Error('Only files with one video track are supported.');
 const firstTimestamp=await local.getFirstTimestamp();

 const times:number[]=[], exactTimes:number[]=[]; const frameSink=new VideoSampleSink(track);
 for await(const sample of frameSink.samples()){ const exact=sample.timestamp, us=Math.round(exact*1e6); sample.close(); if(us<0)throw Error('Video frames with negative timestamps are not supported.'); if(times.length && us<=times[times.length-1]) throw Error('Duplicate or unordered frame timestamps are not supported.'); times.push(us); exactTimes.push(exact); if(times.length>300000)throw Error('Video exceeds the 300,000 frame limit.'); if(g!==generation)return; }
 if(!times.length)throw Error('The video contains no decodable frames.');
 // Mediabunny 1.36 CanvasSink creates a default 2D canvas (sRGB); it has no colorSpace option.
 if(g!==generation)return; file=f; timestamps=times; const localSink=new CanvasSink(track); state={...initial(),current:times[0]}; pos={x:.88,y:.1}; scrub.max=String(times.length-1); picker.hidden=true; editor.hidden=false;
 const frameBytes=track.squarePixelWidth*track.squarePixelHeight*4;
 const capacity=Math.max(1,Math.min(12,Math.floor(32*1024*1024/frameBytes)));
 const source=sequentialPreview(start=>localSink.canvases(start),exactTimes,capacity);
 releasePreview=source.close;
 document.querySelector<HTMLElement>('#editor .note')!.textContent='Video stays on this device.'+(hdr?' HDR video is converted to SDR for preview and export; appearance depends on your browser.':'')+(firstTimestamp<0?` Audio priming adds ${Math.round(-firstTimestamp*1000)} ms to the start of the export; audio and video shift together.`:'');
 preview=latestPreview(us=>source.get(times.indexOf(us)), frame=>{displayed=frame;paint();}, p=>{busy=p;previewFailed=false;update();}, e=>{previewFailed=true;panel.setAttribute('aria-busy','false');const detail=(e instanceof Error?e.message:String(e)).replace(/\.$/,'');$('hint').textContent='Could not decode this frame'+(detail?': '+detail:'');});
 render();
 }catch(e){ if(g===generation){ const old=input;input=undefined;old?.dispose(); $('choose').hidden=false; $('cancelLoad').hidden=true; msg(e instanceof Error?e.message:String(e)); } }
}
fileInput.addEventListener('change',()=>{const selected=fileInput.files?.[0];if(!completed&&selected)void preflight.then(available=>{if(available&&!completed)void load(selected);});});
$('cancel').onclick=reset;
$('cancelLoad').onclick=()=>{if(!completed)reset();};
function activate(mode:Mode){
 if(exporting||completed||state.mode===mode)return;
 const before=state.current;state=selectMode(state,mode);
 if(state.current!==before)render();else update();
}
for(const mode of modes){
 const tab=$<HTMLButtonElement>(mode);
 tab.onclick=()=>activate(mode);
 tab.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  const next=e.key==='Home'?'start':e.key==='End'?'end':mode==='start'?'end':'start';
  activate(next);$(next).focus();
 };
}
function seek(index:number){if(exporting||completed){scrub.value=String(Math.max(0,timestamps.indexOf(state.current)));return;} index=Math.max(0,Math.min(timestamps.length-1,index)); if(timestamps[index]===state.current)return; state=move(state,timestamps[index]); render();}
scrub.addEventListener('input',()=>seek(Number(scrub.value)));
// Native range input does not fire an input event when its value stays the same.
function selectCurrentOnScrub(){
 if(editor.hidden||busy||exporting||completed||state[state.mode]!==null)return;
 state=move(state,state.current);update();paint();
}
scrub.addEventListener('pointerup',e=>{
 if(e.isPrimary&&e.button===0)selectCurrentOnScrub();
});
scrub.addEventListener('keydown',e=>{
 if((e.key==='Home'&&scrub.value===scrub.min)||(e.key==='End'&&scrub.value===scrub.max))selectCurrentOnScrub();
});
// Scrubbing can coalesce requests; don't accept another step while a decode is in flight.
function step(delta:number){if(!editor.hidden&&(!busy||previewFailed)&&!exporting&&!completed)seek(timestamps.indexOf(state.current)+delta);}
for(const [id,delta] of [['prev',-1],['next',1]] as const){
 const button=$<HTMLButtonElement>(id); const repeat=holdRepeat(()=>step(delta));
 button.addEventListener('pointerdown',e=>{if(e.button!==0||exporting||completed||button.disabled)return;button.setPointerCapture(e.pointerId);repeat.start();});
 button.addEventListener('pointerup',repeat.stop); button.addEventListener('pointercancel',repeat.stop); button.addEventListener('lostpointercapture',repeat.stop); window.addEventListener('blur',repeat.stop);
 button.onclick=e=>{if(e.detail===0)step(delta);};
}
document.addEventListener('keydown',e=>{if(e.defaultPrevented||editor.hidden||exporting||completed||e.target instanceof HTMLInputElement)return; if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}});
canvas.addEventListener('pointerdown',e=>{if(exporting||completed)return; canvas.setPointerCapture(e.pointerId); movePosition(e);});
canvas.addEventListener('pointermove',e=>{if(!exporting&&!completed&&canvas.hasPointerCapture(e.pointerId))movePosition(e);});
function movePosition(e:PointerEvent){const r=canvas.getBoundingClientRect();pos={x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};paint();}

$('export').onclick=()=>{if(busy||exporting||completed||!valid(state)||!file)return; exporting=true; void releasePreview?.(); update(); $('exportPanel').hidden=false; $('stop').hidden=false; $('save').hidden=true; $('back').hidden=true; $('progress').textContent='Preparing export… Keep this page open.';
 const token=jobs.begin(); const task=new Worker(new URL('./export.worker.ts',import.meta.url),{type:'module'}); worker=task;
 const active=()=>jobs.current(token) && worker===task && exporting;
 const endJob=()=>{jobs.cancel();task.terminate();if(worker===task)worker=undefined;exporting=false;};
 const fail=(message:string)=>{if(!active())return;endJob();$('progress').textContent=`Export failed: ${message}`; $('stop').hidden=true; $('back').hidden=false; update();};
 task.onmessage=e=>{if(!active())return; if(e.data.type==='progress') $('progress').textContent=e.data.value>=1?'Finalising…':`Exporting ${Math.floor(e.data.value*100)}% · Keep this page open.`;
 if(e.data.type==='error')fail(e.data.message);
 if(e.data.type==='done'){ endJob(); completed=true; if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=URL.createObjectURL(new Blob([e.data.buffer],{type:'video/mp4'}));const a=$<HTMLAnchorElement>('save');a.href=objectUrl;a.download=(file?.name.replace(/\.[^.]+$/,'')||'video')+'-stopwatch.mp4';a.hidden=false;$('stop').hidden=true;$('back').hidden=false;$('progress').textContent='Export ready.';update(); }};
 task.onerror=e=>{e.preventDefault();fail(e.message);};
 task.postMessage({file,start:state.start,end:state.end,position:pos});};
$('stop').onclick=()=>{if(!exporting)return;jobs.cancel();worker?.terminate();worker=undefined;exporting=false;$('exportPanel').hidden=true;update();};
$('back').onclick=()=>{completed=false;$('exportPanel').hidden=true;update();};
