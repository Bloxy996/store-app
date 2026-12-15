// ---------------------------------------------------------------------------
// Word (.docx) -> sections of one-line items, for the Sparks importer.
//
// A .docx is a zip: `word/document.xml` holds the paragraphs,
// `word/_rels/document.xml.rels` maps image/link ids to targets, and
// `word/media/*` holds the images. The zip is read here with the browser's
// DecompressionStream, so there is no unzip dependency.
//
// Each heading starts a section; a heading under a higher-level one becomes
// a nested category ("sites/articles"). Every other non-empty paragraph (or line inside one) becomes an
// item. Images belong to the section they sit in, not to a line.
// ---------------------------------------------------------------------------
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

// name -> () => Promise<Uint8Array>, from the zip's central directory.
function readZipEntries(buffer) {
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This is not a Word (.docx) file.');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map();
  for (let n = 0; n < count && view.getUint32(at, true) === 0x02014b50; n++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(new Uint8Array(buffer, at + 46, nameLen));
    entries.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const bytes = new Uint8Array(buffer, start, size);
      if (method === 0) return bytes;
      if (method !== 8) throw new Error(`Unsupported compression in ${name}.`);
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const cleanLine = (text) => text.replace(/\s+/g, ' ').trim();
// "/" nests categories, so a heading like "VR/simulation" must not contain it.
const headingToCategory = (text) => cleanLine(text.replace(/[\\/]+/g, ' - ').replace(/[\t\n\r]+/g, ' '));

// Returns { sections: [{ heading, category, lines: [text], images: [{ name, type, read }] }] }.
// `read()` resolves to a File, so image bytes are only inflated on import.
async function parseDocx(file) {
  const buffer = await file.arrayBuffer();
  const entries = readZipEntries(buffer);
  const readText = async (name) => (entries.has(name) ? new TextDecoder().decode(await entries.get(name)()) : '');
  const xml = await readText('word/document.xml');
  if (!xml) throw new Error('This is not a Word (.docx) file.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const relsDoc = new DOMParser().parseFromString((await readText('word/_rels/document.xml.rels')) || '<r/>', 'application/xml');
  const rels = new Map(Array.from(relsDoc.getElementsByTagName('Relationship')).map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));

  // Heading level per style id ("Heading2", or whatever a template named it).
  const levelByStyle = new Map();
  const stylesXml = await readText('word/styles.xml');
  if (stylesXml) {
    const stylesDoc = new DOMParser().parseFromString(stylesXml, 'application/xml');
    Array.from(stylesDoc.getElementsByTagNameNS(W_NS, 'style')).forEach((st) => {
      const name = st.getElementsByTagNameNS(W_NS, 'name')[0]?.getAttributeNS(W_NS, 'val') || '';
      const m = /^heading\s*(\d)$/i.exec(name) || (/^title$/i.test(name) ? [0, '1'] : null);
      // A custom style counts as a heading when it carries an outline level.
      const outline = st.getElementsByTagNameNS(W_NS, 'outlineLvl')[0]?.getAttributeNS(W_NS, 'val');
      if (m) levelByStyle.set(st.getAttributeNS(W_NS, 'styleId'), Number(m[1]));
      else if (outline !== undefined && outline !== null && Number(outline) < 9) levelByStyle.set(st.getAttributeNS(W_NS, 'styleId'), Number(outline) + 1);
    });
  }
  const headingLevel = (p) => {
    const styleId = p.getElementsByTagNameNS(W_NS, 'pStyle')[0]?.getAttributeNS(W_NS, 'val') || '';
    if (levelByStyle.has(styleId)) return levelByStyle.get(styleId);
    const m = /^heading\s*(\d)$/i.exec(styleId);
    if (m) return Number(m[1]);
    const outline = p.getElementsByTagNameNS(W_NS, 'outlineLvl')[0]?.getAttributeNS(W_NS, 'val');
    return outline !== undefined && outline !== null && Number(outline) < 9 ? Number(outline) + 1 : 0;
  };

  // A paragraph's text as lines (a manual line break starts a new one),
  // with a link's address added when its visible text doesn't show it.
  const paragraphLines = (p) => {
    let text = '';
    const walk = (node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType !== 1 || child.namespaceURI !== W_NS) {
          if (child.nodeType === 1) walk(child);
          continue;
        }
        if (child.localName === 't') text += child.textContent;
        else if (child.localName === 'tab') text += ' ';
        else if (child.localName === 'br' || child.localName === 'cr') text += '\n';
        else if (child.localName === 'hyperlink') {
          const before = text.length;
          walk(child);
          const url = rels.get(child.getAttributeNS(R_NS, 'id')) || '';
          const shown = text.slice(before).trim();
          if (/^https?:/i.test(url) && !/^https?:/i.test(shown) && !shown.includes(url.replace(/\/$/, ''))) text += ` ${url}`;
        } else walk(child);
      }
    };
    walk(p);
    return text.split('\n').map(cleanLine).filter(Boolean);
  };

  const sections = [];
  const stack = []; // heading texts by level
  let current = null;
  const sectionFor = () => {
    if (!current) {
      current = { heading: '', category: '', lines: [], images: [] };
      sections.push(current);
    }
    return current;
  };
  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
  const paragraphs = body ? Array.from(body.getElementsByTagNameNS(W_NS, 'p')) : [];
  let imageNo = 0;
  for (const p of paragraphs) {
    const level = headingLevel(p);
    const lines = paragraphLines(p);
    if (level && lines.length) {
      stack.length = level - 1;
      stack[level - 1] = headingToCategory(lines.join(' '));
      const category = Array.from(stack).filter(Boolean).join('/');
      current = sections.find((s) => s.category === category) || null;
      if (!current) {
        current = { heading: lines.join(' '), category, lines: [], images: [] };
        sections.push(current);
      }
    } else if (lines.length) {
      sectionFor().lines.push(...lines);
    }
    for (const blip of Array.from(p.getElementsByTagNameNS(A_NS, 'blip'))) {
      const target = rels.get(blip.getAttributeNS(R_NS, 'embed')) || '';
      const path = target.startsWith('/') ? target.slice(1) : `word/${target}`;
      const ext = (/\.([a-z0-9]+)$/i.exec(path) || [])[1]?.toLowerCase();
      if (!entries.has(path) || !IMAGE_TYPES[ext]) continue;
      imageNo += 1;
      const name = `${String(imageNo).padStart(3, '0')}.${ext}`;
      sectionFor().images.push({ name, type: IMAGE_TYPES[ext], read: async () => new File([await entries.get(path)()], name, { type: IMAGE_TYPES[ext] }) });
    }
  }
  return { sections: sections.filter((s) => s.lines.length || s.images.length) };
}

export { parseDocx };
