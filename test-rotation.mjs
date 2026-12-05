import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const dir=process.env.TMPDIR || '/var/lib/hermes/.hermes/cache/scratch'; mkdirSync(dir,{recursive:true});
const run=(cmd,args,opts={encoding:'utf8'})=>execFileSync(cmd,args,opts);
const base=`${dir}/rotation-base.mp4`;
run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=black:size=320x240:rate=10:duration=1','-vf',"drawbox=x=0:y=0:w=160:h=120:color=red:t=fill,drawbox=x=160:y=0:w=160:h=120:color=green:t=fill,drawbox=x=0:y=120:w=160:h=120:color=blue:t=fill,drawbox=x=160:y=120:w=160:h=120:color=yellow:t=fill,drawtext=text='TOP LEFT':x=10:y=15:fontsize=20:fontcolor=white",'-c:v','libx264','-pix_fmt','yuv420p',base]);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/nix/store/54ws4g5cbz5vqwllpvyczbvz2cn4lx85-chromium-158.0.8127.36/bin/chromium',headless:true,args:['--no-sandbox']});
let failures=[];
try { for(const angle of [0,90,180,270]) {
 const input=`${dir}/rotation-${angle}.mp4`,output=`${dir}/rotation-${angle}-out.mp4`;
 run('ffmpeg',['-v','error','-y','-display_rotation',String(angle),'-i',base,'-c','copy',input]);
 const page=await browser.newPage({acceptDownloads:true});
 try {
  await page.goto('http://127.0.0.1:5173/'); await page.locator('#file').setInputFiles(input); await page.locator('#editor').waitFor({state:'visible',timeout:60000});
  await page.locator('#start:not(:disabled)').waitFor(); await page.locator('#start').click(); await page.locator('#end').click(); await page.locator('#scrub').evaluate(el=>{el.value='5';el.dispatchEvent(new Event('input',{bubbles:true}));}); await page.locator('#end:not(:disabled)').waitFor();
  const preview=await page.locator('#canvas').evaluate(el=>({width:el.width,height:el.height,data:Array.from(el.getContext('2d').getImageData(0,0,el.width,el.height).data)}));
  await page.locator('#export').click(); await page.locator('#save').waitFor({state:'visible',timeout:120000}); const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]); await download.saveAs(output);
  const stream=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height:stream_side_data=rotation','-of','json',output])).streams[0];
  const inputStream=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream_side_data=rotation','-of','json',input])).streams[0];
  const inputRotation=inputStream.side_data_list?.find(x=>x.rotation!==undefined)?.rotation ?? 0;
  assert.equal((inputRotation+360)%360,angle,`fixture rotation ${angle}`);
  const frame=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-read_intervals','%+#1','-show_frames','-show_entries','frame_side_data=side_data_type,rotation','-of','json',output])).frames[0];
  const frameRotation=frame.side_data_list?.find(x=>x.rotation!==undefined)?.rotation ?? 0;
  const reference=run('ffmpeg',['-v','error','-i',input,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{});
  const rgb=run('ffmpeg',['-v','error','-i',output,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{});
  let sum=0; if(rgb.length===preview.width*preview.height*3) for(let i=0;i<rgb.length/3;i++)for(let c=0;c<3;c++)sum+=Math.abs(rgb[i*3+c]-preview.data[i*4+c]);
  const mae=rgb.length===preview.width*preview.height*3?sum/rgb.length:Infinity;
  const rotation=stream.side_data_list?.find(x=>x.rotation!==undefined)?.rotation ?? 0;
  const referenceMae=reference.length===rgb.length ? reference.reduce((s,v,i)=>s+Math.abs(v-rgb[i]),0)/rgb.length : Infinity;
  console.log(JSON.stringify({angle,inputRotation,preview:[preview.width,preview.height],encoded:[stream.width,stream.height],rotation,frameRotation,mae,referenceMae}));
  try { assert.deepEqual([stream.width,stream.height],[preview.width,preview.height]); assert.equal(rotation,0,'output rotation metadata must be zero'); assert.equal(frameRotation,0,'frame rotation metadata must be zero'); assert.ok(mae<15,`preview/export pixel MAE ${mae}`); assert.ok(referenceMae<15,`ffmpeg autorotated source/export MAE ${referenceMae}`); } catch(e) {failures.push(`${angle}: ${e.message}`);}
 } finally { await page.close(); }
} } finally { await browser.close(); }
assert.deepEqual(failures,[],failures.join('\n'));
