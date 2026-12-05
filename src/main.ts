// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, CanvasSink } from 'mediabunny';
import { initial, tap, move, valid, elapsed, format, latestPreview, jobGuard, holdRepeat, sequentialPreview, type Mode } from './core';
import { drawOverlay } from './overlay';
import './style.css';
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `<main><section id="picker"><label id="choose" class="choose">Choose video<input id="file" type="file" accept="video/*"></label><button id="cancelLoad" hidden>Cancel loading</button><p id="pickMessage" role="status"></p></section><section id="editor" hidden><header><button id="cancel" class="quiet">← Cancel</button></header><div class="work"><div class="preview"><canvas id="canvas" aria-label="Video frame preview; drag the stopwatch to reposition it"></canvas></div><div class="timeline"><input id="scrub" type="range" min="0" value="0" step="1" aria-label="Choose frame"><div class="steps"><button id="prev" aria-label="Previous frame">◀</button><span id="readout"></span><button id="next" aria-label="Next frame">▶</button></div><div id="hint" role="status"></div></div><div class="actions"><button id="start">Start</button><button id="end">End</button><button id="export">Export</button></div><div id="exportPanel" hidden><p id="progress" role="status"></p><button id="stop">Stop export</button><div class="result-actions"><button id="back" hidden>Back to editing</button><a id="save" hidden>Save video</a></div></div><p class="note">Video stays on this device.</p></div></section></main>`;
const $ = <T extends HTMLElement>(id:string) => document.getElementById(id) as T;
const picker=$<HTMLElement>('picker'), editor=$<HTMLElement>('editor'), fileInput=$<HTMLInputElement>('file'), canvas=$<HTMLCanvasElement>('canvas'), scrub=$<HTMLInputElement>('scrub');
let input:Input | undefined, file:File | undefined, worker:Worker | undefined, objectUrl='';
let state=initial(), timestamps:number[]=[], pos={x:.88,y:.1}, generation=0, busy=false, exporting=false, completed=false;
let previewFailed=false;
let preview: ReturnType<typeof latestPreview<number, {canvas:HTMLCanvasElement|OffscreenCanvas,timestamp:number}>> | undefined;
let releasePreview:(()=>Promise<void>)|undefined;
let displayed: {canvas:HTMLCanvasElement|OffscreenCanvas,timestamp:number} | undefined;
const jobs=jobGuard();
function msg(text:string){$('pickMessage').textContent=text;}
function reset(){ generation++; jobs.cancel(); preview?.cancel(); preview=undefined; displayed=undefined; void releasePreview?.(); releasePreview=undefined; worker?.terminate(); worker=undefined; const old=input; input=undefined; old?.dispose(); if(objectUrl) URL.revokeObjectURL(objectUrl); objectUrl=''; file=undefined; timestamps=[]; state=initial(); exporting=false; completed=false; busy=false; fileInput.disabled=false; fileInput.value=''; editor.hidden=true; picker.hidden=false; $('choose').hidden=false; $('cancelLoad').hidden=true; $('exportPanel').hidden=true; msg(''); }
function update(){
 const locked=exporting||completed; const i=Math.max(0,timestamps.indexOf(state.current)); scrub.value=String(i); scrub.disabled=locked; fileInput.disabled=completed;
 const shown=displayed===undefined?null:Math.round(displayed.timestamp*1e6);
 $('readout').textContent=shown===null?'Loading frame…':`Frame ${timestamps.indexOf(shown)+1} / ${timestamps.length} · ${format(shown - timestamps[0])}`;
 for(const mode of ['start','end'] as Mode[]){ const b=$<HTMLButtonElement>(mode); const selected=state[mode]!==null && (mode==='start'||valid(state)); b.textContent=`${mode==='start'?'Start':'End'}${selected?' ✓':''}`; b.setAttribute('aria-pressed',String(state.mode===mode)); b.disabled=busy||locked; }
 $<HTMLButtonElement>('prev').disabled=i===0||locked; $<HTMLButtonElement>('next').disabled=i>=timestamps.length-1||locked;
 $<HTMLButtonElement>('export').disabled=!valid(state)||busy||locked;
 $('hint').textContent=busy?'Decoding frame…':state.start!==null&&state.end!==null&&!valid(state)?'End must be after start.':valid(state)?`Duration ${format(state.end!-state.start!)}`:`Scrub or tap ${state.mode === 'start'?'Start':'End'} to select a frame.`;
}
function paint(){ if(!displayed)return; canvas.width=displayed.canvas.width; canvas.height=displayed.canvas.height; const ctx=canvas.getContext('2d',{colorSpace:'srgb'})!; ctx.drawImage(displayed.canvas,0,0); drawOverlay(ctx,canvas.width,canvas.height,pos,valid(state)?elapsed(state.start!,state.end!,Math.round(displayed.timestamp*1e6)):0); }
function render(){preview?.request(state.current);}
async function load(f:File){ reset(); const g=++generation; $('choose').hidden=true; $('cancelLoad').hidden=false; msg('Loading frames…'); try{
 if(!('VideoDecoder' in window)||!('VideoEncoder' in window)) throw Error('This browser does not provide the native video decoder and encoder required.');
 if(f.size>512*1024*1024) throw Error('This file exceeds the 512 MB input limit.');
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
 document.querySelector<HTMLElement>('.note')!.textContent='Video stays on this device.'+(hdr?' HDR video is converted to SDR for preview and export; appearance depends on your browser.':'')+(firstTimestamp<0?` Audio priming adds ${Math.round(-firstTimestamp*1000)} ms to the start of the export; audio and video shift together.`:'');
 preview=latestPreview(us=>source.get(times.indexOf(us)), frame=>{displayed=frame;paint();}, p=>{busy=p;previewFailed=false;update();}, e=>{previewFailed=true;$('hint').textContent='Could not decode this frame: '+String(e);});
 render();
 }catch(e){ if(g===generation){ const old=input;input=undefined;old?.dispose(); $('choose').hidden=false; $('cancelLoad').hidden=true; msg(e instanceof Error?e.message:String(e)); } }
}
fileInput.addEventListener('change',()=>{if(!completed&&fileInput.files?.[0])void load(fileInput.files[0]);});
$('cancel').onclick=reset;
$('cancelLoad').onclick=()=>{if(!completed)reset();};
for(const mode of ['start','end'] as Mode[]) $(mode).onclick=()=>{if(busy||exporting||completed)return;const before=state.current;state=tap(state,mode);if(state.current!==before)render();else {update();paint();}};
function seek(index:number){if(exporting||completed){scrub.value=String(Math.max(0,timestamps.indexOf(state.current)));return;} index=Math.max(0,Math.min(timestamps.length-1,index)); if(timestamps[index]===state.current)return; state=move(state,timestamps[index]); render();}
scrub.addEventListener('input',()=>seek(Number(scrub.value)));
// Scrubbing can coalesce requests; don't accept another step while a decode is in flight.
function step(delta:number){if(!editor.hidden&&(!busy||previewFailed)&&!exporting&&!completed)seek(timestamps.indexOf(state.current)+delta);}
for(const [id,delta] of [['prev',-1],['next',1]] as const){
 const button=$<HTMLButtonElement>(id); const repeat=holdRepeat(()=>step(delta));
 button.addEventListener('pointerdown',e=>{if(e.button!==0||exporting||completed||button.disabled)return;button.setPointerCapture(e.pointerId);repeat.start();});
 button.addEventListener('pointerup',repeat.stop); button.addEventListener('pointercancel',repeat.stop); button.addEventListener('lostpointercapture',repeat.stop); window.addEventListener('blur',repeat.stop);
 button.onclick=e=>{if(e.detail===0)step(delta);};
}
document.addEventListener('keydown',e=>{if(editor.hidden||exporting||completed||e.target instanceof HTMLInputElement)return; if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}});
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
