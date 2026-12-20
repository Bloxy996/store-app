import { parseMidi } from 'midi-file';
import { DRUMS, parseSong, pitchName, songBars } from '../song/songState.js';
import { compileVectorSvg, parseVectorContent } from '../vector/vectorState.js';

const AUDIO_SECONDS = 12;
const AUDIO_RATE = 16000;
const MAX_IMAGE_BYTES = 225000;
const MAX_AUDIO_FILE_BYTES = 20 * 1024 * 1024;
const MAX_MEDIA_BYTES = 2_000_000;

function songText(content) {
  const doc = parseSong(content);
  const snapshots = new Map(doc.clips.filter((c) => c.snapshot).map((c) => [c.segmentId, c.snapshot]));
  return [
    `Tempo: ${doc.bpm} BPM; ${songBars(doc)} bars; ${doc.lanes} lanes; 16 steps per bar. Positions below start at 1.`,
    `Synth: ${doc.synth.wave}, attack ${doc.synth.attack}s, release ${doc.synth.release}s, cutoff ${doc.synth.cutoff} Hz, detune ${doc.synth.detune} cents.`,
    ...doc.clips.map((c) => `Clip ${c.id} — Bar ${c.bar + 1}, lane ${c.lane + 1}: ${c.segmentId ? `shared segment ${c.segmentId}` : `pattern ${c.patternId}`}; repeat ${c.repeat}, transpose ${c.transpose}, volume ${c.volume}, reverb ${c.reverb}${c.automation ? `; automation ${JSON.stringify(c.automation)}` : ''}`),
    ...[...doc.patterns, ...snapshots.values()].map((p) => `${snapshots.get(p.id) === p ? 'Segment snapshot' : 'Pattern'} ${p.id}: ${p.name} (${p.instrument}, ${p.bars} bars)\n${p.notes.map((n) => `Step ${n.step + 1}: ${typeof n.pitch === 'number' ? pitchName(n.pitch) : (DRUMS.find((d) => d.id === n.pitch)?.label || n.pitch) + ` (${n.pitch})`}, length ${n.len}, velocity ${n.vel}`).join('\n')}`),
    ...doc.recordings.map((r) => `Voice recording (not part of the score): ${r.name}`)
  ].join('\n');
}

function midiBytes(bytes) {
  return new Proxy(bytes, {
    get(target, key) {
      if (key !== 'slice') return target[key];
      return (start, end) => {
        if (end < start || end > target.length) throw new Error('Invalid or truncated MIDI chunk.');
        return midiBytes(target.subarray(start, end));
      };
    }
  });
}

async function midiText(blob) {
  if (blob.size > 2 * 1024 * 1024) throw new Error('MIDI file is larger than 2 MB.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 14) throw new Error('This is not a complete MIDI file.');
  const { header, tracks } = parseMidi(midiBytes(bytes));
  if (!tracks.length || tracks.length !== header.numTracks) throw new Error('This MIDI file is missing tracks.');
  const timing = header.ticksPerBeat ? `${header.ticksPerBeat} ticks per quarter note` : `${header.framesPerSecond} frames/sec, ${header.ticksPerFrame} ticks/frame`;
  return [`MIDI format ${header.format}; ${timing}; ${tracks.length} tracks. Tick positions are relative to the start of each track; channels start at 1.`, ...tracks.map((track, i) => {
    let tick = 0;
    const events = [];
    for (const e of track) {
      tick += e.deltaTime;
      const ch = `channel ${e.channel + 1}`;
      let message;
      switch (e.type) {
        case 'trackName': message = e.text; break;
        case 'setTempo': message = `Tempo ${Number((60e6 / e.microsecondsPerBeat).toFixed(2))} BPM`; break;
        case 'timeSignature': message = `Time signature ${e.numerator}/${e.denominator}`; break;
        case 'keySignature': message = `Key signature ${e.key} sharps (negative means flats), ${e.scale ? 'minor' : 'major'}`; break;
        case 'programChange': message = `${ch} program ${e.programNumber} (0-based)`; break;
        case 'noteOn':
        case 'noteOff': message = `${ch} ${e.type === 'noteOn' ? 'on' : 'off'} ${pitchName(e.noteNumber)} (${e.noteNumber}) velocity ${e.velocity}`; break;
        default: continue;
      }
      events.push(`Tick ${tick}: ${message}`);
    }
    return `Track ${i + 1}\n${events.join('\n')}`;
  })].join('\n');
}

async function blobDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return `data:${blob.type};base64,${bytes.toBase64 ? bytes.toBase64() : btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))}`;
}

async function imagePart(blob) {
  // Chrome taints canvases drawn from blob-URL SVGs containing foreignObject.
  const objectUrl = blob.type !== 'image/svg+xml';
  const url = objectUrl ? URL.createObjectURL(blob) : await blobDataUrl(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    for (const maxSide of [1024, 768, 512]) {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
      if (jpeg?.size <= MAX_IMAGE_BYTES) return { type: 'image_url', image_url: { url: await blobDataUrl(jpeg) } };
    }
    throw new Error('This image could not be prepared for the model.');
  } finally {
    if (objectUrl) URL.revokeObjectURL(url);
  }
}

function waveBlob(buffer, begin, end) {
  const data = new DataView(new ArrayBuffer(44 + (end - begin) * 2));
  const tag = (offset, text) => Array.from(text).forEach((c, i) => data.setUint8(offset + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); data.setUint32(4, data.byteLength - 8, true); tag(8, 'WAVE');
  tag(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true);
  data.setUint16(22, 1, true); data.setUint32(24, buffer.sampleRate, true);
  data.setUint32(28, buffer.sampleRate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  tag(36, 'data'); data.setUint32(40, data.byteLength - 44, true);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  for (let i = begin; i < end; i += 1) {
    const x = Math.max(-1, Math.min(1, channels.reduce((sum, ch) => sum + ch[i], 0) / channels.length));
    data.setInt16(44 + (i - begin) * 2, Math.round(x * (x < 0 ? 32768 : 32767)), true);
  }
  return new Blob([data.buffer], { type: 'audio/wav' });
}

async function audioExcerpt(blob, from) {
  if (blob.size > MAX_AUDIO_FILE_BYTES) throw new Error('Audio files larger than 20 MB cannot be decoded in Chat.');
  const ctx = new OfflineAudioContext(1, 1, AUDIO_RATE);
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  const begin = Math.floor(from * decoded.sampleRate);
  if (begin >= decoded.length) throw new Error(`The clip is only ${decoded.duration.toFixed(2)} seconds long.`);
  const end = Math.min(decoded.length, begin + AUDIO_SECONDS * decoded.sampleRate);
  const url = await blobDataUrl(waveBlob(decoded, begin, end));
  return {
    text: `Audio ${(begin / decoded.sampleRate).toFixed(2)}–${(end / decoded.sampleRate).toFixed(2)} sec of ${decoded.duration.toFixed(2)} sec.`,
    part: { type: 'input_audio', input_audio: { data: url.slice(url.indexOf(',') + 1), format: 'wav' } }
  };
}

async function readChatMedia({ kind, id, from = 0, readBlob, readFile }) {
  if (kind === 'song') return songText(await readFile(id));
  if (kind === 'vector') {
    const svg = compileVectorSvg(parseVectorContent(await readFile(id)));
    return { text: 'Rendered view of the drawing (one frame).', part: await imagePart(new Blob([svg], { type: 'image/svg+xml' })) };
  }
  const blob = await readBlob(id);
  if (kind === 'midi') return midiText(blob);
  if (kind === 'audio') return audioExcerpt(blob, from);
  return { text: 'Image.', part: await imagePart(blob) };
}

const mediaSize = (p) => p.image_url?.url?.length || p.input_audio?.data?.length || 0;

export { MAX_MEDIA_BYTES, mediaSize, readChatMedia, songText, midiText, waveBlob };
