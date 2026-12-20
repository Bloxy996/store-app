function scanDelimitedBlocks(doc) {
  const blocks = [];
  let inFence = false;
  let first = 1;
  if (doc.line(1).text.trim() === '---') {
    for (let n = 2; n <= doc.lines; n++) {
      if (doc.line(n).text.trim() !== '---') continue;
      first = n + 1;
      break;
    }
  }
  for (let n = first; n <= doc.lines; n++) {
    const trimmed = doc.line(n).text.trim();
    if (/^```/.test(trimmed)) inFence = !inFence;
    if (inFence) continue;
    const columns = /^:::columns-([234])$/.exec(trimmed);
    if (!columns && trimmed !== ':::tabs') continue;

    let end = n + 1;
    while (end <= doc.lines && doc.line(end).text.trim() !== ':::') end++;
    if (end > doc.lines) continue;

    const total = columns ? Number(columns[1]) : 0;
    const heads = [];
    for (let k = n + 1; k < end; k++) {
      const text = doc.line(k).text;
      if (columns ? text.trim() === ':::column' : /^:::tab\s+/.test(text)) heads.push(k);
    }
    blocks.push({ start: n, end, total, heads });
    n = end;
  }
  return blocks;
}

function columnRanges(doc, { heads, start, end }) {
  if (!heads.length) return [];
  return [start + 1, ...heads].map((line, index) => {
    const from = doc.line(line).from;
    const next = heads[index] ?? end;
    const to = next === line ? from : doc.line(next - 1).to;
    return { from, to, text: doc.sliceString(from, to) };
  });
}

function columnChanges(columns, index, transaction) {
  const { from } = columns[index];
  if (index === 0 && from === columns[1].from) {
    // The first column can be implicit: the opener is immediately followed
    // by a separator. Materialize its line without joining it to the marker.
    return [{ from, insert: transaction.newDoc.toString() + '\n' }];
  }
  const changes = [];
  transaction.changes.iterChanges((start, end, _a, _b, insert) => {
    changes.push({ from: from + start, to: from + end, insert });
  });
  return changes;
}

export { columnChanges, columnRanges, scanDelimitedBlocks };
