// One copy of the meaning model in a worker of its own. The page starts
// these (lib/similarity.js) when the similarity worker asks, and hands each
// a MessagePort to that worker (statementsEmbeddings.js), which sends it a
// group of texts at a time.
//   page -> { port }
//   port in:  { model, texts }
//   port out: { data: Float32Array } or { error }  (see embedModel.js)
import { runModel } from './embedModel.js';

self.onmessage = ({ data }) => {
  const { port } = data;
  if (!port) return;
  port.onmessage = async ({ data: job }) => {
    const reply = await runModel(job.model, job.texts);
    port.postMessage(reply, reply.data ? [reply.data.buffer] : []);
  };
};
