<!-- SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/> -->
<!-- SPDX-License-Identifier: MPL-2.0 -->

# Testing

## Unit tests and build

```sh
nix flake check
nix build
nix develop --command reuse lint
```

The flake pins the tools and npm dependency cache, builds the app in the Nix sandbox, runs the unit tests, checks licensing with REUSE, and lints the deployment workflow. Unit tests cover endpoint selection, invalid-end retention, sequential preview and cache behaviour, stopwatch formatting, preview races, cancellation, audio origin handling, and repeated stepping. The build also type-checks the source and unit tests. GitHub Actions runs these checks on pushes and pull requests to `main`.

## Browser regression tests

On Linux, enter the browser-test shell and install the project’s locked JavaScript dependencies from its Nix-provided cache:

```sh
nix develop .#browser
npm ci --offline --ignore-scripts
```

The optional `browser` shell provides Node.js, FFmpeg/ffprobe, Chromium through `CHROMIUM`, and fonts for the synthetic fixtures; no browser download or global package installation is needed. The default `nix develop` shell stays lightweight and includes Node.js and the lint tools. The browser shell is exposed only on Linux; other systems can build the site and run unit/licensing checks, but need a separately supplied codec-capable browser, FFmpeg, and fonts for these integration tests. The browser needs native H.264 encoding, H.264/AAC decoding, and 10-bit VP9 decoding for the full suite.

In another terminal, enter `nix develop` and start `npm run dev`. Then, in the browser-test shell, run:

```sh
npm run test:browser
```

Individual checks:

```sh
node tests/browser/smoke.mjs
node tests/browser/ui.mjs
node tests/browser/partial-decode.mjs
node tests/browser/hdr.mjs
node tests/browser/rotation.mjs
```

- **Smoke:** seeking, export/download, frame timestamps, and unchanged AAC packets.
- **UI:** endpoint controls, narrow/wide layouts, export locking, Back restoration, Cancel after export, and conditional HDR notices.
- **Partial decode:** a synthetic decoder fault returns an adjacent picture with the requested timestamp when a decode is flushed early. Settled touch steps must not show that repeated picture.
- **HDR:** synthetic HLG/PQ inputs, SDR output colour tags, preserved frame timestamps, and preview/export pixel comparison.
- **Rotation:** 0°, 90°, 180°, and 270° metadata, exported dimensions, absent double rotation, and comparison with FFmpeg-autorotated pixels.

For a longer frame-identity check against FFmpeg references, run `node tests/browser/frame-identity.mjs`. It checks constant and variable frame rates, open-GOP H.264, and HEVC when the browser and FFmpeg support it.

Fixtures and downloaded outputs are generated in temporary directories, not committed or taken from private videos. `APP_URL` overrides the default `http://127.0.0.1:5173/`; include the trailing slash. `CHROMIUM` overrides Playwright’s browser path. Set these variables using your shell’s normal syntax.

To test the exact Nix-built output, run `nix build` and serve `result/` using a local static server. To verify a project-site deployment, serve it under a directory such as `/video-stopwatch/` and point `APP_URL` there. This exercises the bundled export worker as well as the page assets. For an editable-tree preview, run `npm run build` and `npm run preview` inside the shell, and use `APP_URL=http://127.0.0.1:4173/`.

The full media suite is deliberately not part of the Pages workflow: it requires a codec-capable browser and FFmpeg build. Local browser tests do not establish support on physical phones, HEVC inputs, or Dolby Vision recordings; test your intended device and files separately.
