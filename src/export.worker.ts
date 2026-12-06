// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { ALL_FORMATS, BlobSource, Input, Output, Mp4OutputFormat, BufferTarget, Conversion } from 'mediabunny';
import { drawOverlay } from './overlay';
import { elapsed, audioCopyOrigin } from './core';
let conversion: Conversion | undefined;
self.onmessage = async (event: MessageEvent) => {
 if (event.data.type === 'cancel') { await conversion?.cancel(); return; }
 const { file, start, end, position } = event.data;
 let input: Input | undefined;
 try {
  input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  // Conversion otherwise clamps its start to zero, forcing negative AAC priming
  // packets through the resampler and selecting a different encoder.
  const origin = audioCopyOrigin(await input.getFirstTimestamp());
  const target = new BufferTarget();
  target.onwrite = (_a, b) => { if (b > 256 * 1024 * 1024) throw new Error('Output exceeds the 256 MiB memory limit.'); };
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented' }), target });
  const supportedAudio = output.format.getSupportedAudioCodecs();
  for (const track of await input.getAudioTracks()) {
   if (!track.codec || !supportedAudio.includes(track.codec)) throw new Error('The audio codec cannot be copied into MP4 without conversion.');
   if ((await track.getFirstTimestamp()) < origin) throw new Error('Cannot preserve the audio timeline.');
  }
  conversion = await Conversion.init({ input, output, trim: {start: origin}, audio: {forceTranscode: false}, showWarnings: false, video: track => {
   let canvas: OffscreenCanvas | undefined;
   // Mediabunny 1.36 registers the output track before its asynchronous rerender
   // clears the baked-in rotation. Cancel it for muxing and orient pixels here.
   const rotation = track.rotation;
   const inverse = ({0: 0, 90: 270, 180: 180, 270: 90} as const)[rotation];
   return { codec: 'avc', forceTranscode: true, allowRotationMetadata: false, rotate: inverse,
    processedWidth: track.displayWidth, processedHeight: track.displayHeight,
    process(sample) {
     // A direct decoded sample retains track rotation; a conversion rerender
     // has rotation zero because the inverse above requests unrotated pixels.
     const needsRotation = rotation !== 0 && sample.rotation === 0;
     const w = needsRotation && rotation % 180 ? sample.displayHeight : sample.displayWidth;
     const h = needsRotation && rotation % 180 ? sample.displayWidth : sample.displayHeight;
     if (!canvas || canvas.width!==w || canvas.height!==h) canvas=new OffscreenCanvas(w,h);
     const ctx=canvas.getContext('2d',{colorSpace:'srgb'})!;
     if (needsRotation) { ctx.save(); ctx.translate(w/2,h/2); ctx.rotate(rotation*Math.PI/180); sample.draw(ctx,-sample.displayWidth/2,-sample.displayHeight/2,sample.displayWidth,sample.displayHeight); ctx.restore(); }
     else sample.draw(ctx,0,0,w,h);
     drawOverlay(ctx,w,h,position,elapsed(start,end,Math.round((sample.timestamp+origin)*1e6))); return canvas;
    }
   };
  }});
  if (conversion.discardedTracks.length) throw new Error('Cannot preserve every track in MP4: '+conversion.discardedTracks.map(x=>x.reason).join(', '));
  if (!conversion.isValid) throw new Error('The video cannot be exported with this configuration.');
  conversion.onProgress = p => postMessage({ type:'progress', value:p });
  await conversion.execute();
  if (!target.buffer) throw new Error('Output finalisation failed.');
  postMessage({ type:'done', buffer:target.buffer }, { transfer:[target.buffer] });
 } catch (e) { postMessage({type:'error', message:e instanceof Error ? e.message : String(e)}); }
 finally { input?.dispose(); }
};
