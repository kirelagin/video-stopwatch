import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const scratch=process.env.TMPDIR || '/var/lib/hermes/.hermes/cache/scratch';
const fixture=`${scratch}/stopwatch-test-input.mp4`, output=`${scratch}/stopwatch-test-output.mp4`;
mkdirSync(scratch,{recursive:true});
execFileSync('ffmpeg',['-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=320x240:rate=30:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',fixture]);
function probe(path,selector,entries,packets=false){return JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',selector,packets?'-show_packets':'-show_frames',...(packets?['-show_data_hash','sha256']:[]),'-show_entries',entries,'-of','json',path],{encoding:'utf8'}));}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/nix/store/54ws4g5cbz5vqwllpvyczbvz2cn4lx85-chromium-158.0.8127.36/bin/chromium',headless:true,args:['--no-sandbox']});
try { const page=await browser.newPage({acceptDownloads:true}); page.on('pageerror',e=>console.error('PAGE ERROR',e));
 await page.goto('http://127.0.0.1:5173/'); await page.locator('#file').setInputFiles(fixture);
 try { await page.locator('#editor').waitFor({state:'visible',timeout:60000}); } catch(e) { console.error('Import status:',await page.locator('#pickMessage').textContent()); throw e; }
 await page.locator('#start:not(:disabled)').waitFor(); await page.locator('#start').click();
 for(const index of [20,60,70]){
  await page.locator('#scrub').evaluate((el,n)=>{el.value=String(n);el.dispatchEvent(new Event('input',{bubbles:true}));},index);
  try { await page.locator('#end:not(:disabled)').waitFor({timeout:10000}); } catch(e) {console.error('Seek error:',await page.locator('#hint').textContent());throw e;}
  assert.match(await page.locator('#readout').textContent(),new RegExp(`Frame ${index+1} / 90`));
  if(index===20)await page.locator('#end').click();
 }
 assert.equal(await page.locator('#export').isEnabled(),true);
 await page.locator('#export').click(); await page.locator('#save').waitFor({state:'visible',timeout:120000});
 const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]); await download.saveAs(output);
 const sourceVideo=probe(fixture,'v:0','frame=best_effort_timestamp_time').frames;
 const outVideo=probe(output,'v:0','frame=best_effort_timestamp_time').frames;
 const sourceAudio=probe(fixture,'a:0','packet=pts_time,duration_time,data_hash',true).packets;
 const outAudio=probe(output,'a:0','packet=pts_time,duration_time,data_hash',true).packets;
 const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name','-of','json',output],{encoding:'utf8'})).streams;
 assert.equal(streams.find(s=>s.codec_type==='video')?.codec_name,'h264'); assert.equal(streams.find(s=>s.codec_type==='audio')?.codec_name,'aac');
 assert.equal(sourceVideo.length,90); assert.equal(outVideo.length,sourceVideo.length);
 assert.equal(outAudio.length,sourceAudio.length); const shift=-Number(sourceAudio[0].pts_time);
 assert.ok(shift>0&&shift<.1,`expected AAC priming offset, got ${shift}`);
 const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<tolerance,`${label}: expected ${expected}, got ${actual}`);
 sourceVideo.forEach((frame,i)=>near(Number(outVideo[i].best_effort_timestamp_time),Number(frame.best_effort_timestamp_time)+shift,.00003,`video frame ${i}`));
 sourceAudio.forEach((packet,i)=>{ assert.equal(outAudio[i].data_hash,packet.data_hash,`audio packet ${i}`); near(Number(outAudio[i].pts_time),Number(packet.pts_time)+shift,.000003,`audio packet ${i} timestamp`); near(Number(outAudio[i].duration_time),Number(packet.duration_time),.000003,`audio packet ${i} duration`); });
 console.log(`PASS 20→60→70 seek, export/download, ${outVideo.length} video timestamps, ${outAudio.length} identical AAC packets; common origin shift ${shift}s`);
} finally { await browser.close(); }
