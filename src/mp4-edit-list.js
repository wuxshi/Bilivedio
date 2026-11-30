// 内存中修正 MP4 编辑列表（elst）时长为 0 的问题，不修改源文件。
// 原理：部分下载/合并工具会把 elst 的 segment_duration 写成 0，
// 播放器据此认为视频只有零点几秒，播放立即结束。这里把该字段改回
// 影片实际时长（mvhd.duration），画面数据完全不动。

const MAX_BOX_SCAN = 128;

function readAscii(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function readBoxHeader(view, offset, limit) {
  if (offset + 8 > limit) return null;
  let size = view.getUint32(offset);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > limit) return null;
    size = Number(view.getBigUint64(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  return { size, type: readAscii(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), offset + 4), headerSize };
}

function listChildren(view, start, end) {
  const children = [];
  let pos = start;
  while (pos + 8 <= end && children.length < 512) {
    const header = readBoxHeader(view, pos, end);
    if (!header || header.size < 8) break;
    children.push({ type: header.type, start: pos, end: pos + header.size, contentStart: pos + header.headerSize });
    pos += header.size;
  }
  return children;
}

function pick(children, type) {
  return children.find((child) => child.type === type) || null;
}

export async function repairMp4EditList(file) {
  if (!file || file.size < 1024 * 1024) return null;
  try {
    let moov = null;
    let scanned = 0;
    let boxCount = 0;
    while (scanned + 8 <= file.size && boxCount < MAX_BOX_SCAN) {
      boxCount += 1;
      const head = new DataView(await file.slice(scanned, scanned + 16).arrayBuffer());
      if (head.byteLength < 8) break;
      let size = head.getUint32(0);
      const type = readAscii(new Uint8Array(head.buffer, head.byteOffset, head.byteLength), 4);
      if (size === 1) {
        if (head.byteLength < 16) break;
        size = Number(head.getBigUint64(8));
      } else if (size === 0) {
        size = file.size - scanned;
      }
      if (size < 8) break;
      if (type === 'moov') {
        moov = { start: scanned, size };
        break;
      }
      scanned += size;
    }
    if (!moov || moov.start + moov.size > file.size) return null;

    const moovBytes = new Uint8Array(await file.slice(moov.start, moov.start + moov.size).arrayBuffer());
    const view = new DataView(moovBytes.buffer);

    const moovChildren = listChildren(view, 8, moovBytes.length);
    const mvhd = pick(moovChildren, 'mvhd');
    if (!mvhd) return null;
    const mvhdVersion = view.getUint8(mvhd.contentStart);
    const movieDuration = mvhdVersion === 0
      ? view.getUint32(mvhd.contentStart + 16)
      : Number(view.getBigUint64(mvhd.contentStart + 24));
    if (!movieDuration) return null;

    const patches = [];
    let broken = false;
    for (const child of moovChildren) {
      if (child.type !== 'trak') continue;
      const trakChildren = listChildren(view, child.contentStart, child.end);
      const edts = pick(trakChildren, 'edts');
      if (!edts) continue;
      const elst = pick(listChildren(view, edts.contentStart, edts.end), 'elst');
      if (!elst) continue;
      const version = view.getUint8(elst.contentStart);
      const count = view.getUint32(elst.contentStart + 4);
      const entrySize = version === 0 ? 12 : 20;
      for (let index = 0; index < count; index += 1) {
        const entry = elst.contentStart + 8 + index * entrySize;
        if (entry + entrySize > elst.end) break;
        const current = version === 0 ? view.getUint32(entry) : Number(view.getBigUint64(entry));
        if (current !== 0) continue;
        const mediaTime = version === 0 ? view.getInt32(entry + 4) : Number(view.getBigInt64(entry + 8));
        if (mediaTime < 0) continue;
        broken = true;
        if (version === 0) view.setUint32(entry, movieDuration);
        else view.setBigUint64(entry, BigInt(movieDuration));
        patches.push(entry);
      }
    }
    if (!broken || patches.length === 0) return null;

    const parts = [];
    if (moov.start > 0) parts.push(file.slice(0, moov.start));
    parts.push(new Blob([moovBytes]));
    const moovEnd = moov.start + moov.size;
    if (moovEnd < file.size) parts.push(file.slice(moovEnd));
    return { blob: new Blob(parts, { type: 'video/mp4' }), patchedTracks: patches.length };
  } catch (error) {
    console.warn(`修正 MP4 编辑列表失败，按原文件播放：${error.message}`);
    return null;
  }
}
