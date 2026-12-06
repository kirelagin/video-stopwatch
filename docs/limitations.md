<!-- SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/> -->
<!-- SPDX-License-Identifier: MPL-2.0 -->

# Limits and media handling

## Browser capabilities

The app uses native WebCodecs and canvas APIs, with [Mediabunny](https://mediabunny.dev/) for media parsing and muxing. It does not use a server-side processor or a software codec fallback. Unsupported formats or encoder configurations produce an error rather than silently dropping media tracks. Codec availability depends on the browser, operating system, and device; no particular phone is guaranteed.

## Timing

Stopwatch timing comes from presentation timestamps, not frame count divided by an assumed frame rate. This supports variable-frame-rate footage, but cannot recover the original recording speed from retimed video. Displayed times are truncated to milliseconds; that does not imply millisecond measurement accuracy. Negative video-frame timestamps are rejected.

## Output and audio

- Output is H.264 video in an MP4 container. Video is re-encoded; the source file is untouched.
- The entire clip is exported. The overlay stays at zero before Start and holds the selected duration after End.
- Compatible audio packets are copied without re-encoding. Unsupported audio codecs cause export to fail instead of being silently removed.
- For negative audio priming timestamps, all tracks are shifted together so the first encoded packet starts at zero. This can add a short leading interval. The synthetic AAC fixture, for example, gains about 23 ms; its video shifts by the same amount.
- Input AAC skip-samples metadata may not be preserved. Check audio synchronisation and boundaries in the intended player before relying on them.

## HDR and orientation

HDR inputs are rendered through the browser’s colour-managed sRGB canvas for SDR preview and export. Tone mapping depends on the browser and device. HDR and dynamic Dolby Vision metadata are not preserved, and this is not a colour-grade-preserving conversion. The original file keeps its HDR data.

Export bakes the displayed orientation into the pixels instead of asking a player to apply the source rotation again. Regression tests compare exported pixels with the preview and an independently rotated reference.

## Size and performance

- Input limit: **512 MiB**.
- Frame index limit: **300,000 frames**.
- Output limit: **256 MiB**.

Frames are decoded once for indexing, so loading can take time. Export is memory-backed and can need substantially more RAM than the file size; temporary muxer allocations are not strictly bounded by the output cap. Large or high-resolution videos may exhaust a phone’s memory. Backgrounding the browser or locking the device can interrupt processing. Start with a short clip and keep the page open during export.
