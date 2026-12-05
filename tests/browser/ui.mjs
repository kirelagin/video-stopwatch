// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { appUrl, cleanup, createAudioFixture, createHdrFixture, launchBrowser, temporaryDirectory } from './helpers.mjs';
import assert from 'node:assert/strict';

const dir=temporaryDirectory();
const fixture=`${dir}/audio.mp4`, pqFixture=`${dir}/pq.webm`;
let browser;
try {
 createAudioFixture(fixture); createHdrFixture(pqFixture,'smpte2084');
 browser=await launchBrowser();
 const page=await browser.newPage();
 await page.goto(appUrl);
 await page.locator('#file').setInputFiles(fixture);
 await page.locator('#editor').waitFor({state:'visible',timeout:60000});
 await page.locator('#start:not(:disabled)').waitFor();
 const pending = await page.evaluate(() => {
  const next = document.querySelector('#next');
  const scrub = document.querySelector('#scrub');
  const readout = document.querySelector('#readout');
  const canvas = document.querySelector('#canvas');
  const before = canvas.toDataURL();
  next.click();
  next.click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  return { requested:scrub.value, readout:readout.textContent, samePicture:canvas.toDataURL()===before };
 });
 assert.equal(pending.requested, '1', 'Steps during pending decode must not advance past the first requested frame');
 assert.equal(pending.samePicture, true, 'Pending decode must leave the previous picture visible');
 assert.match(pending.readout, /^Frame 1 \/ 90/, 'Frame readout must continue to describe the visible picture');
 await page.locator('#start:not(:disabled)').waitFor();
 assert.match(await page.locator('#readout').textContent(), /^Frame 2 \/ 90/);
 await page.locator('#prev').click();
 await page.locator('#start:not(:disabled)').waitFor();
 assert.match(await page.locator('#readout').textContent(), /^Frame 1 \/ 90/);
 console.log('PASS rapid frame steps cannot skip ahead or advance the readout before the picture');
 assert.equal(await page.locator('.placement, [data-x]').count(),0,'placement buttons removed');
 assert.doesNotMatch(await page.locator('body').innerText(),/Times use the video’s playback timeline/);
 assert.equal(await page.locator('#cancel').innerText(),'← Cancel');
 console.log('PASS editor removes placement and timing copy');
 assert.doesNotMatch(await page.locator('.note').innerText(),/HDR/i,'SDR has no HDR warning');
 for(const width of [1000,375]) {
  await page.setViewportSize({width,height:850});
  const [start,end,exp]=await Promise.all(['#start','#end','#export'].map(s=>page.locator(s).boundingBox()));
  assert.ok(Math.abs(start.y-end.y)<2 && exp.y>=start.y+start.height,'Start/End share a row above Export');
 }
 await page.locator('#start').click();
 await page.locator('#end').click();
 await page.locator('#scrub').evaluate(el=>{el.value='10';el.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.locator('#end:not(:disabled)').waitFor();
 await page.locator('#export:not(:disabled)').waitFor();
 await page.locator('#export').click();
 await page.locator('#save').waitFor({state:'visible',timeout:120000});
 for(const width of [1000,375]) {
  await page.setViewportSize({width,height:850});
  const [back,save]=await Promise.all(['#back','#save'].map(s=>page.locator(s).boundingBox()));
  assert.ok(Math.abs(back.y-save.y)<2 && save.x>=back.x+back.width+8,'Back left of Save with gap');
 }
 assert.equal(await page.locator('#cancel').isDisabled(),false,'Cancel remains available after export');
 for(const id of ['scrub','prev','next','start','end','export','file']) assert.equal(await page.locator('#'+id).isDisabled(),true,`${id} locked`);
 if(process.env.SCREENSHOT) await page.screenshot({path:process.env.SCREENSHOT,fullPage:true});
 const before=await page.evaluate(()=>({readout:document.querySelector('#readout').textContent,canvas:document.querySelector('#canvas').toDataURL(),start:document.querySelector('#start').textContent,end:document.querySelector('#end').textContent}));
 await page.evaluate(()=>{
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  const canvas=document.querySelector('#canvas');canvas.dispatchEvent(new PointerEvent('pointerdown',{pointerId:1,clientX:10,clientY:10,bubbles:true}));canvas.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,clientX:30,clientY:30,bubbles:true}));
  for(const id of ['start','end','export','next']) document.querySelector('#'+id).click();
  document.querySelector('#stop').click();document.querySelector('#cancelLoad').click();
  const scrub=document.querySelector('#scrub');scrub.value='2';scrub.dispatchEvent(new Event('input',{bubbles:true}));
 });
 const after=await page.evaluate(()=>({readout:document.querySelector('#readout').textContent,canvas:document.querySelector('#canvas').toDataURL(),start:document.querySelector('#start').textContent,end:document.querySelector('#end').textContent}));
 assert.deepEqual(after,before,'synthetic input cannot change finished export');
 await page.locator('#back').click();
 for(const id of ['cancel','scrub','prev','next','start','end','export','file']) assert.equal(await page.locator('#'+id).isDisabled(),false,`${id} restored`);
 await page.keyboard.press('ArrowLeft');
 await page.waitForFunction(old=>document.querySelector('#readout').textContent!==old,before.readout);
 await page.locator('#scrub').evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.locator('#start:not(:disabled)').waitFor();
 assert.equal(await page.locator('#prev').isDisabled(),true,'first-frame boundary restored');
 const canvasBefore=await page.locator('#canvas').evaluate(el=>el.toDataURL());
 const box=await page.locator('#canvas').boundingBox();
 await page.mouse.move(box.x+box.width*.8,box.y+box.height*.1);await page.mouse.down();await page.mouse.move(box.x+box.width*.2,box.y+box.height*.7);await page.mouse.up();
 assert.notEqual(await page.locator('#canvas').evaluate(el=>el.toDataURL()),canvasBefore,'drag restored');
 console.log('PASS layout, finished-state lock and Back restoration');
 await page.locator('#cancel').click();
 await page.locator('#file').setInputFiles(pqFixture);
 await page.locator('#editor').waitFor({state:'visible',timeout:60000});
 assert.match(await page.locator('.note').innerText(),/HDR.*SDR/i,'HDR notice for HDR input');
 console.log('PASS SDR/HDR notices');
 await page.locator('#start:not(:disabled)').waitFor();
 await page.locator('#start').click(); await page.locator('#end').click();
 await page.locator('#scrub').evaluate(el=>{el.value='10';el.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.locator('#export:not(:disabled)').waitFor(); await page.locator('#export').click();
 await page.locator('#save').waitFor({state:'visible',timeout:120000});
 await page.locator('#cancel').click();
 assert.equal(await page.locator('#picker').isVisible(),true,'Cancel returns to picker after export');
 assert.equal(await page.locator('#editor').isVisible(),false);
 assert.equal(await page.locator('#file').isDisabled(),false);
 console.log('PASS Cancel after completed export');
} finally { try { await browser?.close(); } finally { cleanup(dir); } }