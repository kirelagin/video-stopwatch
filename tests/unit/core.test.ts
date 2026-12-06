// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, vi } from 'vitest';
import { initial, selectMode, move, valid, elapsed, format, latestPreview, jobGuard, audioCopyOrigin, holdRepeat, sequentialPreview } from '../../src/core';
describe('selection', () => {
 it('selects an unset endpoint without marking it, and restores a saved endpoint', () => {
  let s = selectMode(initial(), 'end');
  expect(s).toEqual({current:0,start:null,end:null,mode:'end'});
  s = move(s, 400000); s = selectMode(s, 'start');
  expect(s).toEqual({current:400000,start:null,end:400000,mode:'start'});
  s = move(s, 170000); s = selectMode(s, 'end');
  expect(s).toEqual({current:400000,start:170000,end:400000,mode:'end'});
  s = selectMode(s, 'start'); expect(s.current).toBe(170000);
 });
 it('retains invalid end and restores validity', () => {
  let s = move(initial(),0); s = selectMode(s, 'end'); s = move(s, 100000);
  expect(valid(s)).toBe(true); s = selectMode(s, 'start'); s = move(s, 150000);
  expect(s.end).toBe(100000); expect(valid(s)).toBe(false);
  s = move(s, 0); expect(valid(s)).toBe(true);
 });
 it('clamps timestamp elapsed and formats milliseconds', () => {
  expect(elapsed(100, 200, 50)).toBe(0); expect(elapsed(100, 200, 150)).toBe(50);
  expect(elapsed(100, 200, 300)).toBe(100); expect(format(61234567)).toBe('01:01.234');
 });
});

describe('preview and jobs', () => {
 it('decodes adjacent frames in order, caches nearby steps back, and restarts near distant seeks', async () => {
  const times=[0, 1/30, 2/30, 4/30, 5/30, 6/30, 7/30, 8/30];
  const opened:number[]=[], decoded:number[]=[];
  let releases=0;
  const source=sequentialPreview(async function*(start) {
   opened.push(start);
   try {
    for(const timestamp of times.slice(Math.max(0,times.indexOf(start)-1))) {
     decoded.push(timestamp);
     yield {timestamp};
    }
   } finally { releases++; }
  },times,2);
  expect((await source.get(0)).timestamp).toBe(times[0]);
  expect((await source.get(1)).timestamp).toBe(times[1]);
  expect((await source.get(0)).timestamp).toBe(times[0]);
  expect(decoded).toEqual(times.slice(0,2));
  expect((await source.get(6)).timestamp).toBe(times[6]);
  expect(opened).toEqual([times[0],times[5]]);
  expect(decoded.slice(2)).toEqual(times.slice(4,7));
  expect((await source.get(5)).timestamp).toBe(times[5]);
  await source.close();
  expect(releases).toBe(2);
  expect((await source.get(1)).timestamp).toBe(times[1]);
  expect(opened).toEqual([times[0],times[5],times[0]]);
  await source.close();
 });
 it('rejects a missing frame instead of returning the next picture', async () => {
  const source=sequentialPreview(async function*() { yield {timestamp:0}; yield {timestamp:.2}; },[0,.1,.2],2);
  await expect(source.get(1)).rejects.toThrow('could not be decoded exactly');
 });
 it('coalesces requests and only displays the latest completed frame', async () => {
  const waiting: Record<number, (n:number)=>void> = {}; const shown:number[]=[]; const pending:boolean[]=[];
  const runner=latestPreview<number,number>(n=>new Promise(resolve=>{waiting[n]=resolve;}), n=>shown.push(n), p=>pending.push(p));
  runner.request(1); runner.request(2); runner.request(3);
  expect(pending.at(-1)).toBe(true); expect(Object.keys(waiting)).toEqual(['1']);
  waiting[1](1); await Promise.resolve(); await Promise.resolve();
  expect(shown).toEqual([]); expect(Object.keys(waiting)).toEqual(['1','3']);
  waiting[3](3); await Promise.resolve(); await Promise.resolve();
  expect(shown).toEqual([3]); expect(pending.at(-1)).toBe(false);
 });
 it('invalidates late completions on cancellation', async () => {
  let finish!: (n:number)=>void; const shown:number[]=[];
  const runner=latestPreview<number,number>(()=>new Promise(resolve=>{finish=resolve;}), n=>shown.push(n),()=>{});
  runner.request(1); runner.cancel(); finish(1); await Promise.resolve(); await Promise.resolve(); expect(shown).toEqual([]);
 });
 it('invalidates callbacks from a stopped or replaced job', () => {
  const guard=jobGuard(); const first=guard.begin(); expect(guard.current(first)).toBe(true);
  guard.cancel(); const second=guard.begin(); expect(guard.current(first)).toBe(false); expect(guard.current(second)).toBe(true);
 });
 it('uses the common earliest timestamp to preserve audio packets', () => {
  expect(audioCopyOrigin(-1024/44100)).toBeCloseTo(-1024/44100); expect(audioCopyOrigin(0.5)).toBe(0.5);
 });
 it('stops repeated stepping on release', () => {
  vi.useFakeTimers(); let steps=0; const repeat=holdRepeat(()=>steps++); repeat.start();
  vi.advanceTimersByTime(550); expect(steps).toBeGreaterThan(1); repeat.stop(); const stopped=steps;
  vi.advanceTimersByTime(1000); expect(steps).toBe(stopped); vi.useRealTimers();
 });
});
