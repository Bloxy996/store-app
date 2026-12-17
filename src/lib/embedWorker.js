// One copy of the meaning model in a worker of its own.
// statementsEmbeddings.js starts several of these from inside the
// similarity worker and hands each a group of texts at a time.
//   in:  { model, texts }
//   out: { data: Float32Array } or { error }  (see embedModel.js)
import { runModel } from './embedModel.js';

self.onmessage = async ({ data }) => {
  const reply = await runModel(data.model, data.texts);
  self.postMessage(reply, reply.data ? [reply.data.buffer] : []);
};
