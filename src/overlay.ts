// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { format } from './core';
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export function drawOverlay(ctx: Context, w: number, h: number, position: {x:number,y:number}, time: number) {
 const size = Math.max(12, Math.min(w * .052, h * .09));
 ctx.font = `600 ${size}px monospace`; ctx.textBaseline = 'middle';
 const text = format(time); const width = Math.max(ctx.measureText('00:00.000').width, ctx.measureText(text).width) + size * .65, height = size * 1.55;
 const x = Math.max(0, Math.min(w - width, position.x * w - width / 2));
 const y = Math.max(0, Math.min(h - height, position.y * h - height / 2));
 ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.beginPath(); ctx.roundRect(x, y, width, height, size * .24); ctx.fill();
 ctx.fillStyle = '#fff'; ctx.fillText(text, x + size * .325, y + height / 2);
}
