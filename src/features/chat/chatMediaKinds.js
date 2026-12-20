const MEDIA_KINDS = { image: 'image', vector: 'vector art', audio: 'audio', song: 'song', midi: 'MIDI' };

function chatMediaKind({ kind, name }) {
  if (/\.(mid|midi)$/i.test(name)) return 'midi';
  return Object.hasOwn(MEDIA_KINDS, kind) ? kind : '';
}

export { MEDIA_KINDS, chatMediaKind };
