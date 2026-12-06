// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const appUrl = process.env.APP_URL || 'http://127.0.0.1:5173/';
export const run = (cmd, args, opts = { encoding: 'utf8' }) => execFileSync(cmd, args, opts);
export const temporaryDirectory = () => mkdtempSync(join(tmpdir(), 'video-stopwatch-'));
export const cleanup = dir => rmSync(dir, { recursive: true, force: true });
export async function waitForPreview(page, options) {
  await page.locator('#endpoint-panel[aria-busy="false"]').waitFor(options);
  const hint = await page.locator('#hint').textContent();
  if (hint.startsWith('Could not decode')) throw Error(hint);
}
export const launchBrowser = () => chromium.launch({
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  headless: true,
  args: ['--no-sandbox'],
});

export function createAudioFixture(path) {
  run('ffmpeg', ['-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=320x240:rate=30:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',path]);
}

export function createHdrFixture(path, transfer) {
  // Convert SDR to the requested transfer and gamut, not just bitstream tags.
  run('ffmpeg', ['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x240:rate=10:duration=2','-vf',`zscale=matrixin=709:transferin=709:primariesin=709:rangein=limited:matrix=gbr:transfer=linear:primaries=709:range=full:npl=100,format=gbrpf32le,zscale=matrixin=gbr:transferin=linear:primariesin=709:rangein=full:primaries=2020:transfer=${transfer}:matrix=2020_ncl:range=limited:npl=100,format=yuv420p10le`,'-c:v','libvpx-vp9','-deadline','good','-cpu-used','4','-color_primaries','bt2020','-color_trc',transfer,'-colorspace','bt2020nc',path]);
}
