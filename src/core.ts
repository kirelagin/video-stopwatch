// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

export type Mode = 'start' | 'end';
export interface State { current: number; start: number | null; end: number | null; mode: Mode }
export const initial = (): State => ({ current: 0, start: null, end: null, mode: 'start' });
export function tap(s: State, mode: Mode): State {
 const saved = s[mode];
 return saved === null ? { ...s, mode, [mode]: s.current } : { ...s, mode, current: saved };
}
export function move(s: State, current: number): State { return { ...s, current, [s.mode]: current }; }
export function valid(s: State): boolean { return s.start !== null && s.end !== null && s.start < s.end; }
export function elapsed(start: number, end: number, t: number): number { return Math.min(Math.max(t - start, 0), Math.max(end - start, 0)); }
export function format(us: number): string { const ms = Math.floor(Math.max(0, us) / 1000); return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; }
/** Query inside the source frame, using its unrounded timestamp and never crossing the next frame. */
export function sampleLookupTime(timestamp:number, next?:number):number {
 return timestamp + Math.min(.000001, next===undefined ? .000001 : (next-timestamp)/2);
}

/** Last request wins; at most one decode is running and one request is queued. */
export function latestPreview<T, R>(decode:(target:T)=>Promise<R>, display:(result:R)=>void, pending:(value:boolean)=>void, failed:(error:unknown)=>void=()=>{}) {
 let serial=0, running=false, queued:{target:T,id:number}|undefined, cancelled=false;
 async function run() {
  if(running || !queued || cancelled)return;
  running=true; const item=queued; queued=undefined;
  try { const result=await decode(item.target); if(!cancelled && item.id===serial) { display(result); pending(false); } }
  catch(error) { if(!cancelled && item.id===serial) { pending(true); failed(error); } }
  finally { running=false; if(!cancelled && queued) void run(); }
 }
 return {
  request(target:T) { if(cancelled)return; queued={target,id:++serial}; pending(true); void run(); },
  cancel() { cancelled=true; ++serial; queued=undefined; },
 };
}
export function jobGuard() { let id=0; return { begin:()=>++id, cancel:()=>{++id;}, current:(token:number)=>token===id }; }
export function audioCopyOrigin(firstTimestamp:number):number { return firstTimestamp; }
export function holdRepeat(step:()=>void) {
 let timer:ReturnType<typeof setTimeout>|undefined;
 const stop=()=>{if(timer!==undefined)clearTimeout(timer);timer=undefined;};
 const repeat=()=>{step();timer=setTimeout(repeat,100);};
 return {start(){stop();step();timer=setTimeout(repeat,350);},stop};
}
