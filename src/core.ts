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
/** Keep a forward decoder for nearby seeks and only retain a bounded window of preview frames. */
export function sequentialPreview<T extends {timestamp:number}>(
 open:(start:number)=>AsyncGenerator<T,void,unknown>, times:readonly number[], capacity:number,
) {
 const cache=new Map<number,T>();
 let stream:ReturnType<typeof open>|undefined, next=0, generation=0;
 async function release() {
  const old=stream;
  stream=undefined;
  cache.clear();
  await old?.return();
 }
 return {
  async get(index:number) {
   if(times[index]===undefined)throw Error('Frame is not in the index.');
   const cached=cache.get(index);
   if(cached)return cached;
   const job=generation;
   if(!stream || index<next || index-next>=capacity) {
    await release();
    if(job!==generation)throw Error('Preview was closed.');
    next=Math.max(0,index-capacity+1);
    // Start before the target and keep decoding forward rather than flushing at its packet.
    stream=open(times[next]);
   }
   const current=stream;
   try {
    while(true) {
     const frame=await current.next();
     if(job!==generation)throw Error('Preview was closed.');
     if(frame.done || frame.value.timestamp>times[next])throw Error('The requested frame could not be decoded exactly.');
     // A range may yield the frame immediately preceding its start.
     if(frame.value.timestamp<times[next])continue;
     const i=next++;
     cache.set(i,frame.value);
     if(cache.size>capacity)cache.delete(cache.keys().next().value!);
     if(i===index)return frame.value;
    }
   } catch(e) {
    if(stream===current)await release();
    throw e;
   }
  },
  close() { ++generation; return release(); },
 };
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
