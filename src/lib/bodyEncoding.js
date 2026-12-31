// Text bodies compress well, and the IndexedDB body cache is the app's
// largest local storage use. Rows written before compression stay readable:
// `encoding` empty/missing means `content` is the plain string.
const MIN_COMPRESS_CHARS = 512;

async function pipeText(text, StreamKind) {
  const stream = new Blob([text]).stream().pipeThrough(new StreamKind('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function encodeBody(content) {
  if (typeof CompressionStream === 'undefined' || content.length < MIN_COMPRESS_CHARS) return { content, encoding: '' };
  try {
    return { content: await pipeText(content, CompressionStream), encoding: 'gzip' };
  } catch {
    return { content, encoding: '' };
  }
}

async function decodeBody(row) {
  if (!row) return null;
  if (row.encoding !== 'gzip') return typeof row.content === 'string' ? row.content : null;
  try {
    if (typeof DecompressionStream === 'undefined') return null;
    const stream = new Blob([row.content]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  } catch {
    return null;
  }
}

// True when rewriting the row would shrink/change its stored representation.
function needsBodyReencode(row, encoded) {
  return (row.encoding || '') !== encoded.encoding || typeof row.content !== typeof encoded.content;
}

export { encodeBody, decodeBody, needsBodyReencode };
