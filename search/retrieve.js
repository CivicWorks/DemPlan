// Shared retrieval logic for the DemPlan search page (browser) and ask.mjs (Node).
// Hybrid search: semantic similarity (int8 embeddings) + BM25 keyword scoring,
// merged with reciprocal-rank fusion, then filtered by section / level / year / type.

const STOP = new Set(
  "a an and are as at be by for from has have in into is it its of on or that the their this to was were will with what which who how does do can i my our we you".split(" ")
);

export function tokenize(s) {
  return (s.toLowerCase().match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) || []).filter((t) => !STOP.has(t) && t.length > 1);
}

function decodeBase64(b64) {
  if (typeof Buffer !== "undefined") return new Int8Array(Buffer.from(b64, "base64"));
  const bin = atob(b64);
  const out = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = (bin.charCodeAt(i) << 24) >> 24;
  return out;
}

export function prepare(index) {
  const vectors = decodeBase64(index.vectors);
  const docs = index.chunks.map((c) => {
    const text = [c.section, ...(c.trail || []), c.jurisdiction, c.tags?.join(" "), c.text].filter(Boolean).join(" ");
    const toks = tokenize(text);
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    // headings count double for keyword matching
    for (const t of tokenize(c.heading)) tf.set(t, (tf.get(t) || 0) + 2);
    return { tf, len: toks.length };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avgLen = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length);
  return { ...index, vectors, docs, df, avgLen };
}

function bm25(prep, qTokens) {
  const N = prep.docs.length, k1 = 1.4, b = 0.75;
  return prep.docs.map((d) => {
    let s = 0;
    for (const t of qTokens) {
      const f = d.tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (N - prep.df.get(t) + 0.5) / (prep.df.get(t) + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / prep.avgLen)));
    }
    return s;
  });
}

function cosine(prep, qvec) {
  const { dim, vectors } = prep;
  const out = new Float32Array(prep.count);
  for (let i = 0; i < prep.count; i++) {
    let s = 0;
    const o = i * dim;
    for (let j = 0; j < dim; j++) s += vectors[o + j] * qvec[j];
    out[i] = s / 127;
  }
  return out;
}

export function matchesFilters(c, f = {}) {
  if (f.section && !c.section.startsWith(f.section)) return false;
  if (f.level && !(c.level || "").toLowerCase().includes(f.level.toLowerCase())) return false;
  if (f.type && !(c.type || "").toLowerCase().includes(f.type.toLowerCase())) return false;
  if (f.minYear && !(Number(c.year) >= Number(f.minYear))) return false;
  if (f.tag && !(c.tags || []).includes(f.tag.toLowerCase())) return false;
  return true;
}

// qvec: normalized Float32Array query embedding, or null for keyword-only.
export function search(prep, query, qvec, { k = 20, filters = {} } = {}) {
  const qTokens = tokenize(query);
  const kw = qTokens.length ? bm25(prep, qTokens) : null;
  const sem = qvec ? cosine(prep, qvec) : null;
  const ids = prep.chunks.map((c) => c.id).filter((i) => matchesFilters(prep.chunks[i], filters));
  const rank = (scores) => {
    const r = new Map();
    [...ids].sort((a, b) => scores[b] - scores[a]).forEach((id, i) => r.set(id, i));
    return r;
  };
  const RRF = 60;
  const rs = sem && rank(sem);
  const rk = kw && rank(kw);
  const scored = ids.map((id) => {
    let s = 0;
    if (rs) s += 1 / (RRF + rs.get(id));
    if (rk && kw[id] > 0) s += 1 / (RRF + rk.get(id));
    return { id, score: s, semantic: sem ? sem[id] : null, keyword: kw ? kw[id] : null };
  });
  return scored
    .filter((r) => (sem ? r.semantic > 0.35 || r.keyword > 0 : r.keyword > 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((r) => ({ ...r, chunk: prep.chunks[r.id] }));
}

export const SYSTEM_PROMPT = `You answer questions about law and policy using ONLY the numbered source excerpts provided from the DemPlan model-law collection.
- Cite sources inline as [1], [2] matching the excerpt numbers.
- If the excerpts don't answer the question, say so plainly and suggest what to search for instead. Do not fill gaps from memory.
- Be factual and neutral. Note jurisdiction, year, and status (enacted, pending, died) when relevant.
- Keep it short: a direct answer, then a few bullets.`;

export function buildPrompt(question, results) {
  const ctx = results
    .map((r, i) => {
      const c = r.chunk;
      const meta = [c.jurisdiction, c.level, c.type, c.year, c.status].filter(Boolean).join(" | ");
      return `[${i + 1}] ${c.heading}${meta ? ` (${meta})` : ""}\nFrom: ${c.file}\n${c.text}`;
    })
    .join("\n\n");
  return `Source excerpts:\n\n${ctx}\n\nQuestion: ${question}`;
}
