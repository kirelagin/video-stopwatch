// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import assert from 'node:assert/strict';
import { appUrl, cleanup, launchBrowser, run, temporaryDirectory } from './helpers.mjs';

const dir=temporaryDirectory();
const fixture=`${dir}/long-gop.mp4`;
let browser;
try {
 run('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x240:rate=10:duration=3','-c:v','libx264','-g','30','-keyint_min','30','-sc_threshold','0','-bf','0','-pix_fmt','yuv420p',fixture]);
 browser=await launchBrowser();
 const page=await browser.newPage({hasTouch:true});
 if(process.env.INJECT_SHORT_DECODE!=='0') await page.addInitScript(() => {
  // Replay the observed failure at the boundary: a decoder flushed at frame 8
  // can produce its correct timestamp with frame 7's pixels. Let streaming decode normally.
  window.VideoDecoder=class extends window.VideoDecoder {
   #packets=0;
   #flushing=false;
   #previous;
   constructor(init){
    super({...init,output:frame=>{
     if(this.#flushing&&this.#packets===8&&frame.timestamp===700000&&this.#previous){
      const wrong=new VideoFrame(this.#previous,{timestamp:frame.timestamp,duration:frame.duration??undefined});
      frame.close(); frame=wrong;
     }
     if(frame.timestamp===600000&&this.#packets<=8) this.#previous=frame.clone();
     init.output(frame);
    }});
   }
   decode(chunk){this.#packets++;super.decode(chunk);}
   flush(){this.#flushing=true;return super.flush();}
   close(){this.#previous?.close();super.close();}
  };
 });
 await page.goto(appUrl);
 await page.locator('#file').setInputFiles(fixture);
 async function pixels(frame){
  await page.waitForFunction(n=>document.querySelector('#readout').textContent.startsWith(`Frame ${n} / 30`)&&!document.querySelector('#start').disabled,frame);
  return await page.locator('#canvas').evaluate(async canvas=>{
   const copy=document.createElement('canvas');copy.width=320;copy.height=160;
   const ctx=copy.getContext('2d',{willReadFrequently:true});
   ctx.drawImage(canvas,0,80,320,160,0,0,320,160);
   const hash=await crypto.subtle.digest('SHA-256',ctx.getImageData(0,0,320,160).data);
   return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
  });
 }
 await pixels(1);
 for(let frame=2;frame<7;frame++){
  await page.locator('#next').tap();
  await pixels(frame);
 }
 await page.locator('#next').tap();
 const seven=await pixels(7);
 await page.locator('#next').tap();
 const eight=await pixels(8);
 assert.notEqual(eight,seven,'A settled request for frame 8 must not display frame 7 under the new timestamp');
 await page.locator('#next').tap();
 assert.notEqual(await pixels(9),eight,'The next frame must advance again');
 await page.locator('#prev').tap();
 assert.equal(await pixels(8),eight,'Stepping backwards must return the same frame 8');
 console.log('PASS settled touch steps produce distinct and repeatable pictures despite injected short-decode failure');
} finally { try {await browser?.close();} finally {cleanup(dir);} }
