// The files under a folder, leaving out subfolders that have their own drive.
function filesInPart(rootId, folders, files, assigned) {
  const inPart = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    folders.forEach((f) => {
      if (inPart.has(f.id) || assigned[f.id] || !inPart.has(f.parents?.[0])) return;
      inPart.add(f.id);
      grew = true;
    });
  }
  return files.filter((f) => inPart.has(f.parents?.[0]));
}

export { filesInPart };
