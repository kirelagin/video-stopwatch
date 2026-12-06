// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { appUrl, cleanup, createAudioFixture, createHdrFixture, launchBrowser, temporaryDirectory, waitForPreview } from './helpers.mjs';
import assert from 'node:assert/strict';

const dir=temporaryDirectory();
const fixture=`${dir}/audio.mp4`, pqFixture=`${dir}/pq.webm`;
let browser;
try {
 createAudioFixture(fixture); createHdrFixture(pqFixture,'smpte2084');
 browser=await launchBrowser();
 const unsupported=await browser.newPage();
 await unsupported.addInitScript(()=>{globalThis.VideoEncoder=undefined;});
 await unsupported.goto(appUrl);
 assert.match(await unsupported.locator('body').innerText(),/does not provide the native video decoder and encoder/i,'Missing WebCodecs is reported on open');
 assert.equal(await unsupported.locator('#file').isDisabled(),true,'Missing WebCodecs prevents choosing a file');
 assert.equal(await unsupported.locator('#picker .note').isVisible(),false,'Unsupported browsers do not show the privacy note');
 await unsupported.close();

 const affected=await browser.newPage();
 await affected.addInitScript(()=>{
  globalThis.VideoEncoder=class {
   static async isConfigSupported(config){return {supported:true,config};}
   constructor({output}){this.output=output;this.state='unconfigured';}
   configure(){this.state='configured';}
   encode(){
    // The malformed configuration emitted by Firefox’s AVC encoder.
    const description=Uint8Array.from('016400280301001a6767640028acd940780227e5840000030004007a12003c60c6580100066868ebecb22c'.match(/../g),byte=>parseInt(byte,16));
    this.output(null,{decoderConfig:{description}});
   }
   async flush(){}
   close(){this.state='closed';}
  };
 });
 await affected.goto(appUrl);
 await affected.getByText(/Firefox 162 or later/).waitFor({timeout:5000});
 await affected.locator('#choose').waitFor({state:'visible'});
 assert.equal(await affected.locator('#file').isDisabled(),false,'The Firefox warning does not prevent file selection');
 assert.equal(await affected.locator('#picker .note').isVisible(),true,'A non-blocking Firefox warning does not hide the privacy note');
 await affected.close();

 const page=await browser.newPage({hasTouch:true});
 await page.goto(appUrl);
 await page.locator('#choose').waitFor({state:'visible'});
 assert.equal(await page.getByText(/Firefox 162 or later/).isVisible(),false,'Valid encoder configurations do not trigger the warning');
 assert.equal(await page.locator('#picker .note').isVisible(),true,'Privacy note is visible on the initial picker');
 assert.equal(await page.locator('#picker .note').innerText(),'Video stays on this device.');
 await page.locator('#file').setInputFiles(fixture);
 await page.locator('#editor').waitFor({state:'visible',timeout:60000});
 assert.equal(await page.getByRole('tablist',{name:'Stopwatch endpoints'}).count(),1,'Start and End are tabs attached to the editor');
 await waitForPreview(page);
 assert.equal(await page.locator('#start').getAttribute('aria-selected'),'true');
 assert.equal(await page.locator('#mark-current').count(),0,'The editor has no separate mark button');
 assert.equal(await page.locator('#hint').textContent(),'Scrub or step to set Start');
 assert.equal(await page.locator('#start-time').textContent(),'Not set');
 assert.equal(await page.locator('#end-time').textContent(),'Not set');
 await page.locator('#start').focus();
 await page.keyboard.press('ArrowRight');
 assert.equal(await page.locator('#end').getAttribute('aria-selected'),'true');
 assert.equal(await page.locator('#end-time').textContent(),'Not set','Switching tabs does not set End');
 assert.equal(await page.locator('#hint').textContent(),'Scrub or step to set End');
 assert.match(await page.locator('#readout').textContent(),/^Frame 1 \/ 90/);
 await page.keyboard.press('Home');
 assert.equal(await page.locator('#start').getAttribute('aria-selected'),'true');
 assert.equal(await page.locator('#start-time').textContent(),'Not set','Switching tabs does not set Start');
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
 await waitForPreview(page);
 assert.match(await page.locator('#readout').textContent(), /^Frame 2 \/ 90/);
 await page.locator('#prev').click();
 await waitForPreview(page);
 assert.match(await page.locator('#readout').textContent(), /^Frame 1 \/ 90/);
 console.log('PASS rapid frame steps cannot skip ahead or advance the readout before the picture');
 assert.equal(await page.locator('.placement, [data-x]').count(),0,'placement buttons removed');
 assert.doesNotMatch(await page.locator('body').innerText(),/Times use the video’s playback timeline/);
 assert.equal(await page.locator('#cancel').innerText(),'← Cancel');
 console.log('PASS editor removes placement and timing copy');
 assert.match(await page.locator('#editor .note').innerText(),/^Video stays on this device\./,'Editor privacy notice survives loading');
 assert.doesNotMatch(await page.locator('#editor .note').innerText(),/HDR/i,'SDR has no HDR warning');
 for(const width of [1000,320,375]) {
  await page.setViewportSize({width,height:850});
  const [start,end,panel,exp]=await Promise.all(['#start','#end','#endpoint-panel','#export'].map(s=>page.locator(s).boundingBox()));
  assert.ok(Math.abs(start.y-end.y)<2 && Math.abs(start.y-panel.y-panel.height)<=1 && exp.y>=start.y+start.height,'Tabs share a row attached below the editor, above Export');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Editor fits the viewport');
  const cancel=await page.locator('#cancel').evaluate(el=>{
   const range=document.createRange();range.selectNodeContents(el);
   const box=el.getBoundingClientRect(), text=range.getBoundingClientRect();
   return {left:box.left,textLeft:text.left,width:box.width,height:box.height};
  });
  if(width<=375) {
   assert.ok(Math.abs(cancel.left-panel.x)<=1,`Cancel button aligns with panel at ${width}px`);
   assert.ok(Math.abs(cancel.textLeft-panel.x)<=1,`Cancel text aligns with panel at ${width}px`);
   assert.ok(cancel.width>=48 && cancel.height>=48,'Cancel retains its tap target');
  } else {
   assert.ok(cancel.textLeft>cancel.left,'Desktop Cancel retains its inset');
  }
  await page.locator('#cancel').focus();
  assert.equal(await page.locator('#cancel').evaluate(el=>getComputedStyle(el).outlineStyle),'solid','Cancel retains visible keyboard focus');
 }
 const corners=await page.locator('#endpoint-panel').evaluate(el=>{
  const style=getComputedStyle(el);
  return [style.borderTopLeftRadius,style.borderTopRightRadius,style.borderBottomLeftRadius,style.borderBottomRightRadius];
 });
 assert.deepEqual(corners,['10px','10px','0px','0px'],'Preview panel has rounded top corners and square tab joins');
 await page.locator('#end').click();
 assert.equal(await page.locator('#end-time').textContent(),'Not set');
 assert.equal(await page.locator('#start-time').textContent(),'00:00.000');
 assert.equal(await page.locator('#interval').isVisible(),false);
 await page.locator('#scrub').evaluate(el=>{el.value='10';el.dispatchEvent(new Event('input',{bubbles:true}));});
 await waitForPreview(page);
 assert.equal(await page.locator('#start-marker').isVisible(),true);
 assert.equal(await page.locator('#end-marker').isVisible(),true);
 assert.equal(await page.locator('#interval').isVisible(),true);
 // The midpoint is outside the selected interval (frames 0–10 of 89).
 // It must have the same rail colour on either side of the native thumb.
 const railPixels=[];
 for(const value of ['20','80']) {
  await page.locator('#scrub').evaluate((el,value)=>{el.value=value;},value);
  const image=await page.locator('#scrub').screenshot();
  railPixels.push(await page.evaluate(async data=>{
   const img=new Image();img.src=`data:image/png;base64,${data}`;await img.decode();
   const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
   const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
   return Array.from(ctx.getImageData(Math.floor(img.width/2),Math.floor(img.height/2),1,1).data);
  },image.toString('base64')));
 }
 assert.deepEqual(railPixels[0],railPixels[1],'Unselected rail colour does not depend on thumb position');
 await page.locator('#scrub').evaluate(el=>{el.value='10';});
 assert.equal(await page.locator('#hint').textContent(),'Duration: 00:00.333');
 await page.locator('#start').click();
 await waitForPreview(page);
 assert.match(await page.locator('#readout').textContent(),/^Frame 1 \/ 90/);
 await page.locator('#next').click();
 await waitForPreview(page);
 assert.equal(await page.locator('#start-time').textContent(),'00:00.033');
 assert.equal(await page.locator('#end-time').textContent(),'00:00.333','Stepping Start leaves End unchanged');
 await page.locator('#end').click();
 await waitForPreview(page);
 assert.match(await page.locator('#readout').textContent(),/^Frame 11 \/ 90/);
 assert.equal(await page.locator('#hint').textContent(),'Duration: 00:00.300');
 if(process.env.EDITOR_SCREENSHOT) await page.screenshot({path:process.env.EDITOR_SCREENSHOT,fullPage:true});
 console.log('PASS tab activation, endpoint recall, independent stepping, and interval markers');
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
 await waitForPreview(page);
 assert.equal(await page.locator('#prev').isDisabled(),true,'first-frame boundary restored');
 assert.equal(await page.locator('#interval').isVisible(),false);
 assert.equal(await page.locator('#hint').textContent(),'End must be after Start');
 const canvasBefore=await page.locator('#canvas').evaluate(el=>el.toDataURL());
 const box=await page.locator('#canvas').boundingBox();
 await page.mouse.move(box.x+box.width*.8,box.y+box.height*.1);await page.mouse.down();await page.mouse.move(box.x+box.width*.2,box.y+box.height*.7);await page.mouse.up();
 assert.notEqual(await page.locator('#canvas').evaluate(el=>el.toDataURL()),canvasBefore,'drag restored');
 console.log('PASS layout, finished-state lock and Back restoration');
 await page.locator('#cancel').click();
 await page.locator('#file').setInputFiles(pqFixture);
 await page.locator('#editor').waitFor({state:'visible',timeout:60000});
 assert.match(await page.locator('#editor .note').innerText(),/^Video stays on this device\..*HDR.*SDR/i,'HDR notice for HDR input');
 console.log('PASS SDR/HDR notices');
 await waitForPreview(page);
 await page.locator('#scrub').tap({position:{x:4,y:16}});
 assert.equal(await page.locator('#start-time').textContent(),'00:00.000','Tapping the current scrubber position records the first frame');
 await page.locator('#end').click();
 await page.locator('#scrub').evaluate(el=>{el.value='10';el.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.locator('#export:not(:disabled)').waitFor(); await page.locator('#export').click();
 await page.locator('#save').waitFor({state:'visible',timeout:120000});
 await page.locator('#cancel').click();
 assert.equal(await page.locator('#picker').isVisible(),true,'Cancel returns to picker after export');
 assert.equal(await page.locator('#picker .note').isVisible(),true,'Privacy note remains visible after Cancel');
 assert.equal(await page.locator('#picker .note').innerText(),'Video stays on this device.');
 assert.equal(await page.locator('#editor').isVisible(),false);
 assert.equal(await page.locator('#file').isDisabled(),false);
 console.log('PASS Cancel after completed export');
} finally { try { await browser?.close(); } finally { cleanup(dir); } }