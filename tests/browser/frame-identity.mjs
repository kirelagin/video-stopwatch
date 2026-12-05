// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

// Run with APP_URL pointing at the dev server, under the browser development shell.
import { appUrl, cleanup, launchBrowser, run, temporaryDirectory } from './helpers.mjs';
import assert from 'node:assert/strict';

const dir = temporaryDirectory();
const width = 320, height = 240, frameBytes = width * height * 3;
let browser;

function fixture(path, codec, vfr, open, tenBit) {
  const filter = `${vfr ? "select='not(eq(mod(n,4),3))'," : ''}drawtext=text='%{n}':x=15:y=35:fontsize=65:fontcolor=white:box=1:boxcolor=black`;
  const args = ['-v','error','-y','-f','lavfi','-i',`testsrc2=size=${width}x${height}:rate=30:duration=${vfr ? 4 : 3}`,
    '-vf',filter,'-fps_mode','vfr','-c:v',codec,'-pix_fmt',tenBit?'yuv420p10le':'yuv420p','-g',open?'72':'120','-bf','3'];
  if (codec === 'libx264' && open) args.push('-x264-params','open-gop=1:scenecut=0:keyint=72:min-keyint=72');
  if (codec === 'libx265') args.push('-x265-params','log-level=error:pools=1:frame-threads=1');
  run('ffmpeg',[...args,path]);
}
function references(path) {
  const raw = run('ffmpeg',['-v','error','-i',path,'-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{maxBuffer:64*1024*1024});
  assert.equal(raw.length,90*frameBytes,'fixture must contain 90 decoded frames');
  return Array.from({length:90},(_,i)=>raw.subarray(i*frameBytes,(i+1)*frameBytes));
}
// Ignore the rightmost quarter: the default stopwatch overlay is near the top right.
function distance(actual, reference) {
  let sum=0, n=0;
  for(let y=0;y<height;y++) for(let x=0;x<240;x++) {
    const p=y*width+x;
    for(let c=0;c<3;c++) { sum+=Math.abs(actual[p*4+c]-reference[p*3+c]); n++; }
  }
  return sum/n;
}
async function settled(page, frame) {
  try { await page.waitForFunction(n => document.querySelector('#readout').textContent.startsWith(`Frame ${n} / 90`) && !document.querySelector('#start').disabled,frame,{timeout:15000}); }
  catch(e) { throw Error(`settling frame ${frame}: ${await page.locator('#readout').textContent()}; hint: ${await page.locator('#hint').textContent()}; start disabled: ${await page.locator('#start').isDisabled()}`,{cause:e}); }
  const hint=await page.locator('#hint').textContent();
  assert.doesNotMatch(hint,/could not decode/i);
  const bytes=await page.locator('#canvas').evaluate(el=>{
    const data=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
    return new Uint8Array(data.buffer,data.byteOffset,data.byteLength).toBase64();
  });
  return Buffer.from(bytes,'base64');
}
async function check(page, refs, saved, frame, label) {
  const pixels=await settled(page,frame);
  assert.equal(pixels.length,width*height*4);
  const scores=refs.map(ref=>distance(pixels,ref));
  const best=scores.indexOf(Math.min(...scores));
  assert.equal(best,frame-1,`${label}: nearest FFmpeg frame ${best+1}, expected ${frame}; MAE ${scores[best].toFixed(3)} vs ${scores[frame-1].toFixed(3)}`);
  assert.ok(scores[best]<12,`${label}: reference MAE ${scores[best]}`);
  if(saved.has(frame)) assert.deepEqual(pixels,saved.get(frame),`${label}: repeated frame differs byte-for-byte`);
  else saved.set(frame,pixels);
}
try {
  const files=[['H264 CFR','libx264',false,false,false],['H264 VFR','libx264',true,false,false],['H264 open-GOP','libx264',false,true,false],['HEVC CFR','libx265',false,false,false],['HEVC 10-bit','libx265',false,false,true]];
  browser=await launchBrowser();
  const encoders=run('ffmpeg',['-hide_banner','-encoders']);
  for(const [name,codec,vfr,open,tenBit] of files) {
    if(!new RegExp(`\\b${codec}\\b`).test(encoders)) {
      if(codec==='libx265') { console.log(`SKIP ${name}: FFmpeg encoder ${codec} unavailable`); continue; }
      throw Error(`Required FFmpeg encoder ${codec} unavailable`);
    }
    const path=`${dir}/${codec}-${vfr}-${open}-${tenBit}.mp4`;
    fixture(path,codec,vfr,open,tenBit);
    const metadata=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=key_frame,pict_type,best_effort_timestamp_time','-of','json',path])).frames;
    assert.equal(metadata.length,90);
    assert.ok(metadata.some(f=>f.pict_type==='B'),`${name} must contain B-frames`);
    if(open) assert.ok(metadata.some((f,i)=>i>66 && f.key_frame===1),`${name} needs a keyframe beyond frame 66`);
    if(vfr) assert.ok(new Set(metadata.slice(1).map((f,i)=>(Number(f.best_effort_timestamp_time)-Number(metadata[i].best_effort_timestamp_time)).toFixed(4))).size>1,'fixture must actually be VFR');
    const refs=references(path);
    const page=await browser.newPage();
    try {
      await page.goto(appUrl); await page.locator('#file').setInputFiles(path);
      await page.waitForFunction(()=>!document.querySelector('#editor').hidden || /cannot decode|not supported|could not|error/i.test(document.querySelector('#pickMessage').textContent),null,{timeout:60000});
      if(!(await page.locator('#editor').isVisible())) {
        const message=await page.locator('#pickMessage').textContent();
        if(codec==='libx265' && /cannot decode this video codec/i.test(message)) { console.log(`SKIP ${name}: ${message}`); continue; }
        throw Error(`${name} import: ${message}`);
      }
      const saved=new Map();
      const starts=open ? [7,9,65,metadata.findIndex((f,i)=>i>66 && f.key_frame===1)] : [7,9,65];
      for(const first of starts) {
        await page.locator('#scrub').evaluate((el,n)=>{el.value=String(n-1);el.dispatchEvent(new Event('input',{bubbles:true}));},first);
        await check(page,refs,saved,first,`${name} seek ${first}`);
        for(const method of ['pointer','keyboard']) for(let i=0;i<5;i++) {
          if(method==='pointer') await page.locator('#next').click(); else await page.keyboard.press('ArrowRight');
          await check(page,refs,saved,first+1,`${name} ${method} next`);
          if(method==='pointer') await page.locator('#prev').click(); else await page.keyboard.press('ArrowLeft');
          await check(page,refs,saved,first,`${name} ${method} prev`);
        }
      }
      console.log(`PASS ${name}: FFmpeg pixel references and exact repeats for ${starts.map(n=>`${n}/${n+1}`).join(', ')}; ${starts.length*20} individual pointer/keyboard steps`);
    } finally { await page.close(); }
  }
} finally { try { await browser?.close(); } finally { cleanup(dir); } }
