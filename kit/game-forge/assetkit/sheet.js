import { blit } from './pixel.js';

export function packSheet(frames, { maxWidth = 512, padding = 2, name = 'sheet' } = {}) {
  let cursorX = padding;
  let cursorY = padding;
  let rowHeight = 0;
  let width = 0;
  const placements = [];
  for (const frame of frames) {
    if (cursorX + frame.w + padding > maxWidth && cursorX > padding) {
      cursorX = padding;
      cursorY += rowHeight + padding;
      rowHeight = 0;
    }
    placements.push({ frame, x: cursorX, y: cursorY });
    cursorX += frame.w + padding;
    width = Math.max(width, cursorX + padding);
    rowHeight = Math.max(rowHeight, frame.h);
  }
  const height = cursorY + rowHeight + padding;
  const data = new Uint8Array(width * height * 4);
  const entries = {};
  for (const placement of placements) {
    const { frame, x, y } = placement;
    blit(frame.data, frame.w, frame.h, data, width, height, x, y);
    entries[frame.name] = {
      image: name,
      x,
      y,
      w: frame.w,
      h: frame.h,
      ox: frame.ox,
      oy: frame.oy,
    };
  }
  return { name, width, height, data, entries };
}
