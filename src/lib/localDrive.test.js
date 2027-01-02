import test from 'node:test';
import assert from 'node:assert/strict';

import { driveCreateFile, driveCreateFolder, driveDeleteItem, driveGetFileBlob, driveGetFileContent, driveListFolderTree, driveListVaultContentInFolders, driveMoveItem, driveRenameItem, driveTrashItem, driveUntrashItem, driveUpdateFileContent, driveUploadBinary } from './driveApi.js';
import { LOCAL_ROOT_ID, LOCAL_TOKEN, resetLocalVaultForTests } from './localDrive.js';

test('local vault files and folders round-trip through the Drive API surface', async () => {
  await resetLocalVaultForTests();
  const folder = await driveCreateFolder(LOCAL_TOKEN, LOCAL_ROOT_ID, 'Projects');
  const note = await driveCreateFile(LOCAL_TOKEN, folder.id, 'Roadmap', 'first', 'md', 'text/markdown');

  assert.equal(note.name, 'Roadmap.md');
  assert.equal(note.kind, 'note');
  assert.deepEqual((await driveListFolderTree(LOCAL_TOKEN, LOCAL_ROOT_ID)).map((f) => f.name), ['Projects']);
  assert.deepEqual((await driveListVaultContentInFolders(LOCAL_TOKEN, [LOCAL_ROOT_ID, folder.id])).map((f) => f.name), ['Roadmap.md']);
  assert.equal(await driveGetFileContent(LOCAL_TOKEN, note.id), 'first');

  const updated = await driveUpdateFileContent(LOCAL_TOKEN, note.id, 'second');
  assert.ok(updated.modifiedTime);
  assert.equal(await driveGetFileContent(LOCAL_TOKEN, note.id), 'second');

  await driveRenameItem(LOCAL_TOKEN, note.id, 'Renamed.md');
  await driveMoveItem(LOCAL_TOKEN, note.id, LOCAL_ROOT_ID, folder.id);
  const listed = await driveListVaultContentInFolders(LOCAL_TOKEN, [LOCAL_ROOT_ID]);
  assert.equal(listed[0].name, 'Renamed.md');
  assert.deepEqual(listed[0].parents, [LOCAL_ROOT_ID]);
});

test('local trash hides folder descendants and untrash restores them', async () => {
  await resetLocalVaultForTests();
  const folder = await driveCreateFolder(LOCAL_TOKEN, LOCAL_ROOT_ID, 'Archive');
  const note = await driveCreateFile(LOCAL_TOKEN, folder.id, 'Inside', 'body', 'md', 'text/markdown');

  await driveTrashItem(LOCAL_TOKEN, folder.id);
  assert.deepEqual(await driveListFolderTree(LOCAL_TOKEN, LOCAL_ROOT_ID), []);
  assert.deepEqual(await driveListVaultContentInFolders(LOCAL_TOKEN, [LOCAL_ROOT_ID, folder.id]), []);

  await driveUntrashItem(LOCAL_TOKEN, folder.id);
  assert.equal((await driveListFolderTree(LOCAL_TOKEN, LOCAL_ROOT_ID)).length, 1);
  assert.equal(await driveGetFileContent(LOCAL_TOKEN, note.id), 'body');
});

test('local binary uploads keep bytes and permanent delete removes metadata', async () => {
  await resetLocalVaultForTests();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const uploaded = await driveUploadBinary(LOCAL_TOKEN, LOCAL_ROOT_ID, new File([bytes], 'piece.bin', { type: 'application/octet-stream' }));
  const blob = await driveGetFileBlob(LOCAL_TOKEN, uploaded.id);
  assert.deepEqual(Array.from(new Uint8Array(await blob.arrayBuffer())), [1, 2, 3, 4]);

  await driveDeleteItem(LOCAL_TOKEN, uploaded.id);
  assert.deepEqual(await driveListVaultContentInFolders(LOCAL_TOKEN, [LOCAL_ROOT_ID]), []);
});
