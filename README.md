# Video stopwatch

A local-only static video editor. Choose a video, tap Start and End or move the frame slider to set each endpoint, drag the timer or use the corner controls, then export and save. The complete original playback timeline is exported; times reflect playback, not necessarily real-world capture time.

## Run

Node 20.19+ or 22.12+ is required. `npm ci`, `npm test`, then `npm run dev`; `npm run build` produces `dist/` with relative assets. Serve over HTTPS or localhost. No video is uploaded.

## Limits

Native WebCodecs, a decodable input codec and a working H.264 encoder are required. MP4 output only; export fails instead of silently dropping unsupported tracks. HDR inputs are rendered by the browser to an SDR sRGB canvas for preview and export; tone mapping and appearance depend on the browser and device, and HDR or dynamic Dolby Vision metadata is not preserved. This is not a colour-grade-preserving conversion. Negative video-frame timestamps are rejected. Input is limited to 512 MB, decoded frame index to 300,000 frames, and output is capped at 256 MB. Video frames are decoded once for indexing, so loading long videos can take time. Export uses an in-memory output and may require substantial memory even below the limit; temporary muxer allocations are not strictly bounded by the output cap. Browser suspension can interrupt processing. Browser/device/codec compatibility and audio synchronisation must be verified on target devices; no specific device is guaranteed. The source file remains untouched.

Compatible audio packets are copied without re-encoding; export refuses audio codecs that the MP4 muxer cannot copy. For inputs with negative audio priming timestamps, all tracks are shifted together so the first encoded packet starts at zero. This can add a short leading interval to the exported container. For example, the synthetic AAC fixture gains 23.22 ms; its video is shifted by the same amount. The output may not carry the input's AAC skip-samples metadata. Test playback on the intended player before relying on exact start and end boundaries.

For a synthetic end-to-end smoke test, install dependencies, run `npm run dev` in another terminal, then `node test-browser.mjs`. It requires ffmpeg, ffprobe, and Chromium; set `CHROMIUM` to the browser executable. The test creates its fixture and downloaded output in `$TMPDIR` (or the configured scratch directory).

Run `node test-hdr.mjs` with the same server and dependencies, including ffmpeg's zscale and libvpx-vp9, to test 10-bit HLG and PQ inputs and SDR export. The browser must support native VP9 10-bit decode and H.264 encode.
