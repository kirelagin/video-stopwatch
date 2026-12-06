<!-- SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/> -->
<!-- SPDX-License-Identifier: MPL-2.0 -->

# Video Stopwatch _(video-stopwatch)_

A local-only video stopwatch editor with frame-accurate selection and MP4 export.

Measure the time between two video frames and export a copy with a digital stopwatch overlaid. Everything runs locally in your browser – no backend, accounts, analytics, or video uploads.

## Table of Contents

- [Security](#security)
- [Install](#install)
- [Usage](#usage)
- [Development](#development)
- [Deploy to GitHub Pages](#deploy-to-github-pages)
- [Repository layout](#repository-layout)
- [Contributing](#contributing)
- [License](#license)

## Security

Your source file is never modified or uploaded. All runtime dependencies are bundled locally; no CDN is required. The hosting provider still receives ordinary requests for the app files, but the selected video stays on your device.

The browser must support native WebCodecs, decoding your input, and H.264 encoding. Availability is checked at runtime, not by browser name. Serve the app over HTTPS or localhost; opening `index.html` directly is not supported. See [limits and media handling](docs/limitations.md) for HDR, audio, and memory details.

## Install

### Dependencies

Install [Nix](https://nixos.org/download/) with the `nix-command` and `flakes` experimental features enabled. The committed `flake.lock` pins the toolchain, and the build uses a fixed-hash npm dependency cache.

Build the static site without installing tools or JavaScript dependencies globally:

```sh
nix build
```

The generated `result/` directory contains the site’s `index.html`, assets, licensing notices, and corresponding source under `source/`. Serve that directory from any static HTTPS host. No runtime server-side components are needed.

## Usage

For local use or development:

```sh
nix develop
npm ci --offline --ignore-scripts
npm run dev
```

The shell supplies the tools and pinned npm cache; the explicit offline installation prepares `node_modules/` for editing. Open the localhost URL printed by Vite, then:

1. Choose a video from your device.
2. Select **Start**, then scrub or use the arrow buttons to set the starting frame. To mark the frame already on screen, tap the scrubber thumb.
3. Select **End**, then set the finishing frame the same way. Switching back to a saved endpoint returns to that frame.
4. Drag the stopwatch to position it.
5. Tap **Export**, wait for processing, and choose **Save video**.

The stopwatch shows zero before Start, runs between the selected frames, and freezes at the final duration afterwards. The export keeps the entire clip, not just the measured interval.

**Timing uses the video’s presentation timestamps.** Ordinary, unretimed footage reflects elapsed recording time, subject to the camera’s timing accuracy. Slow-motion, time-lapse, or speed-adjusted footage may not reflect real-world elapsed time. This is not a calibrated measurement tool.

## Development

Run the reproducible checks and the licensing check through Nix:

```sh
nix flake check
nix develop --command reuse lint
```

The flake checks build the app, run unit tests, type-check the source, check REUSE compliance, and lint the deployment workflow. See [testing](docs/testing.md) for browser export tests and production-preview instructions. No shell hook silently installs JavaScript dependencies.

The nixpkgs input has no release or revision in `flake.nix`; CI uses `flake.lock`. To use your local registry’s nixpkgs without changing that lock, append `--override-input nixpkgs flake:nixpkgs --no-write-lock-file` to `nix build`, `nix flake check`, or `nix develop` (before `--command`, if present).

## Deploy to GitHub Pages

No hosting credentials or repository-name configuration are needed.

1. Create an empty GitHub repository and push this repository’s **`main`** branch to it.
2. In the GitHub repository, open **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Open **Actions → Checks and GitHub Pages**. If the initial run happened before Pages was enabled, re-run it or select **Run workflow** on `main`.
4. The deployment’s URL appears in the workflow and in **Settings → Pages**. Later pushes to `main` deploy automatically.

The included [workflow](.github/workflows/pages.yml) installs Nix, runs `nix flake check`, builds the site with `nix build`, and deploys `result/`. Pull requests run the checks but cannot deploy. GitHub Actions and Pages must be allowed by your repository or organisation settings.

Assets and the export worker use relative URLs, so both `https://OWNER.github.io/REPOSITORY/` project sites and root/custom-domain sites work without changing the Vite configuration. Keep the trailing slash on directory URLs. If you rename the deployment branch, update the workflow’s branch filters and deployment conditions too.

## Repository layout

```text
.github/workflows/pages.yml  Checks and GitHub Pages deployment
flake.nix / flake.lock      Pinned build, development shell, and checks
LICENSES/ / REUSE.toml      MPL-2.0 text and file-level licensing metadata
src/
  main.ts                   Editor UI, preview, and selection
  core.ts                   Timing, selection state, and job guards
  overlay.ts                Stopwatch rendering
  export.worker.ts          Local MP4 export in a web worker
  style.css                 Editor layout
tests/
  unit/                     Timing and state regression tests
  browser/                  Generated-media export and UI tests
docs/                       Test setup and media limitations
```

## Contributing

Questions and bug reports belong in this repository’s issue tracker; pull requests are welcome. Include a short reproduction for bugs, use the Nix development shell, run `nix flake check`, and preserve the project’s REUSE licensing metadata. Run the relevant browser regression tests for changes to video handling or the editor.

## License

[Mozilla Public License 2.0 (MPL-2.0)](LICENSES/MPL-2.0.txt).

Copyright © 2026 [Kirill Elagin](https://kir.elagin.me/). SPDX copyright text: `2026 Kirill Elagin <https://kir.elagin.me/>`.

File-level notices and [REUSE metadata](REUSE.toml) follow the [REUSE specification](https://reuse.software/). Third-party dependencies retain their own licences; see [third-party notices](NOTICE.md).
