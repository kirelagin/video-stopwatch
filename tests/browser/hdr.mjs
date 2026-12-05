// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { appUrl, cleanup, createHdrFixture, launchBrowser, run, temporaryDirectory } from './helpers.mjs';
const dir=temporaryDirectory();
const probe=(file,entries,extra=[])=>JSON.parse(run('ffprobe',['-v','error',...extra,'-show_entries',entries,'-of','json',file]));
let browser;
try {
 browser=await launchBrowser();
 for(const transfer of ['arib-std-b67','smpte2084']) {
  const input=`${dir}/stopwatch-${transfer}.webm`, output=`${dir}/stopwatch-${transfer}-sdr.mp4`;
  createHdrFixture(input,transfer);
  const source=probe(input,'stream=codec_name,pix_fmt,color_transfer,color_primaries,color_space', ['-select_streams','v:0']).streams[0];
  assert.equal(source.pix_fmt,'yuv420p10le'); assert.equal(source.color_transfer,transfer); assert.equal(source.color_primaries,'bt2020');
  const page=await browser.newPage({acceptDownloads:true});
  try {
   await page.goto(appUrl); await page.locator('#file').setInputFiles(input);
   try { await page.locator('#editor').waitFor({state:'visible',timeout:60000}); } catch(e) { throw Error(`${transfer}: ${await page.locator('#pickMessage').textContent()}`,{cause:e}); }
   assert.match(await page.locator('.note').textContent(),/HDR.*SDR/i);
   await page.locator('#start:not(:disabled)').waitFor(); await page.locator('#start').click(); await page.locator('#end').click();
   await page.locator('#scrub').evaluate(el=>{el.value='10';el.dispatchEvent(new Event('input',{bubbles:true}));});
   await page.locator('#end:not(:disabled)').waitFor(); assert.match(await page.locator('#readout').textContent(),/Frame 11 \/ 20/);
   const preview=await page.locator('#canvas').evaluate(el=>Array.from(el.getContext('2d').getImageData(0,0,el.width,el.height).data));
   await page.locator('#export').click(); await page.locator('#save').waitFor({state:'visible',timeout:120000});
   const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]); await download.saveAs(output);
   const dest=probe(output,'stream=codec_name,pix_fmt,color_transfer,color_primaries,color_space', ['-select_streams','v:0']).streams[0];
   assert.equal(dest.codec_name,'h264'); assert.equal(dest.color_transfer,'iec61966-2-1'); assert.equal(dest.color_primaries,'bt709'); assert.equal(dest.color_space,'bt709');
   const frames=f=>probe(f,'frame=best_effort_timestamp_time',['-select_streams','v:0','-show_frames']).frames.map(x=>Number(x.best_effort_timestamp_time));
   const a=frames(input), b=frames(output); assert.equal(b.length,a.length); a.forEach((t,i)=>assert.ok(Math.abs(t-b[i])<.0001,`frame ${i}: ${t} != ${b[i]}`));
   const rgb=execFileSync('ffmpeg',['-v','error','-i',output,'-vf','select=eq(n\\,10)','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1']);
   assert.equal(rgb.length,320*240*3); let error=0, min=255, max=0;
   for(let i=0;i<320*240;i++){ for(let c=0;c<3;c++){ const v=preview[i*4+c]; error+=Math.abs(v-rgb[i*3+c]); min=Math.min(min,v); max=Math.max(max,v); } }
   const mae=error/rgb.length; assert.ok(max-min>100,'preview should contain a visible image'); assert.ok(mae<20,`preview/export RGB mean error ${mae}`);
   console.log(`PASS ${transfer}:`,JSON.stringify({source,dest,frames:b.length,previewExportRgbMAE:mae}));
  } finally { await page.close(); }
 }
} finally { try { await browser?.close(); } finally { cleanup(dir); } }
