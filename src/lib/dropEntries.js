// Files and folders dropped from the computer onto the app.
//
// hasDroppedFiles(e)        — true for a drag that carries OS files.
// readDroppedEntries(dt)    — { files: [{ file, path }], folders: [path] }
//   where `path` is the list of folder names from the drop point down
//   (empty for a file dropped on its own). `folders` lists every folder,
//   parents before children, so empty ones are kept too.
//
// The entry handles must be taken from the DataTransfer synchronously,
// inside the drop event; it is emptied once the handler returns. The
// folder contents are then read asynchronously.

const hasDroppedFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

const entryFile = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));

// readEntries hands back a folder's children in batches; an empty batch
// means the end.
async function readAllChildren(dirEntry) {
  const reader = dirEntry.createReader();
  const all = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

async function walk(entry, path, out) {
  if (entry.isFile) {
    out.files.push({ file: await entryFile(entry), path });
    return;
  }
  const here = [...path, entry.name];
  out.folders.push(here);
  for (const child of await readAllChildren(entry)) await walk(child, here, out);
}

function readDroppedEntries(dataTransfer) {
  const items = Array.from(dataTransfer.items || []).filter((it) => it.kind === 'file');
  const entries = items.map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null));
  const plainFiles = Array.from(dataTransfer.files || []);
  return (async () => {
    const out = { files: [], folders: [] };
    if (!entries.length || entries.some((en) => !en)) {
      // No folder support in this browser: take the files as they are.
      out.files = plainFiles.map((file) => ({ file, path: [] }));
      return out;
    }
    for (const entry of entries) await walk(entry, [], out);
    return out;
  })();
}

export { hasDroppedFiles, readDroppedEntries };
