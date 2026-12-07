// Build the DemPlan search index.
//
// Walks every Markdown file in the repo, splits it into sections at headings,
// pulls out the structured fields used in model-law entries (Jurisdiction,
// Level, Type, Year, Status, Tags), embeds each section with a small sentence
// embedding model, and writes search/index.json for the static search page
// and the `ask.mjs` CLI.
//
// The same model (MODEL_ID) runs in the browser to embed queries, so the
// vectors line up. Run:  npm run build   (from tools/search-index)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline, env } from "@huggingface/transformers";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const OUT = path.join(ROOT, "search", "index.json");
export const MODEL_ID = "Xenova/bge-small-en-v1.5";
const REPO_BLOB = "https://github.com/CivicWorks/DemPlan/blob/main/";
const SKIP_DIRS = new Set([".git", "node_modules", "tools", "search", ".github"]);
const SKIP_FILES = new Set(["CLAUDE.md", "ENTRY-FORMAT.md"]);
const MAX_CHARS = 2400; // split very long sections so each chunk stays focused

env.cacheDir = path.join(here, ".cache");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out);
    } else if (e.name.endsWith(".md") && !SKIP_FILES.has(e.name)) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}

// GitHub's heading-anchor rules (github-slugger), including -1, -2 for repeats.
function makeSlugger() {
  const seen = new Map();
  return (text) => {
    let slug = text
      .trim()
      .toLowerCase()
      .replace(/<[^>]+>/g, "")
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
      .replace(/ /g, "-");
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    return n ? `${slug}-${n}` : slug;
  };
}

function stripMd(s) {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#|]/g, " ")
    .replace(/-{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function field(body, name) {
  const m = body.match(new RegExp(`\\*\\*${name}:\\*\\*\\s*(.+)`, "i"));
  return m ? stripMd(m[1]).trim() : "";
}

function section(rel) {
  const parts = rel.split("/");
  if (parts[0] === "model-law" && parts[1] === "eo") return parts[2] === "coops" ? "Employee ownership › Co-ops" : "Employee ownership";
  if (parts[0] === "model-law" && parts[1] === "rein-ice") return "Immigration (REIN-ICE)";
  if (parts[0] === "model-law" && parts[1] === "community-owned") return "Community-owned utilities";
  if (parts[0] === "model-law") return "Model law";
  return { CivicTech: "CivicTech", reforms: "Reforms", resistance: "Resistance", "big-ideas": "Big ideas" }[parts[0]] ?? "General";
}

function chunkFile(abs) {
  const rel = path.relative(ROOT, abs).split(path.sep).join("/");
  const text = fs.readFileSync(abs, "utf8");
  const slug = makeSlugger();
  const lines = text.split("\n");
  const chunks = [];
  let docTitle = path.basename(rel, ".md");
  let stack = []; // heading trail [{level, text}]
  let cur = { heading: "", anchor: "", level: 0, body: [] };
  let inFence = false;

  const flush = () => {
    const body = cur.body.join("\n").trim();
    if (!body && !cur.heading) return;
    const plain = stripMd(body);
    if (plain.length < 40 && !cur.heading) return;
    const trail = stack.map((h) => h.text);
    const meta = {
      jurisdiction: field(body, "Jurisdiction"),
      level: field(body, "Level"),
      type: field(body, "Type"),
      year: (field(body, "Year").match(/\b(19|20)\d{2}\b/) || [""])[0],
      status: field(body, "Status"),
      tags: field(body, "Tags").split(/[,;]/).map((t) => t.trim().toLowerCase()).filter(Boolean),
    };
    // Year fallback: a year in the heading, e.g. "## Foo Act (Colorado, 2025)"
    if (!meta.year) meta.year = (cur.heading.match(/\b(20[0-3]\d|19\d{2})\b/) || [""])[0];
    // Year-group headings like "## 2025" carry down to entries below them
    if (!meta.year) {
      const y = [...trail].reverse().find((t) => /^(19|20)\d{2}$/.test(t.trim()));
      if (y) meta.year = y.trim();
    }
    const pieces = [];
    if (plain.length <= MAX_CHARS) pieces.push(plain);
    else for (let i = 0; i < plain.length; i += MAX_CHARS - 300) pieces.push(plain.slice(i, i + MAX_CHARS));
    pieces.forEach((p, i) =>
      chunks.push({
        file: rel,
        docTitle,
        section: section(rel),
        heading: cur.heading || docTitle,
        trail,
        url: REPO_BLOB + rel + (cur.anchor ? `#${cur.anchor}` : ""),
        part: pieces.length > 1 ? i + 1 : undefined,
        text: p,
        ...meta,
      })
    );
  };

  for (const line of lines) {
    if (/^```/.test(line)) inFence = !inFence;
    const h = !inFence && line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flush();
      const level = h[1].length;
      const htext = h[2].trim();
      if (level === 1) docTitle = stripMd(htext);
      stack = stack.filter((s) => s.level < level);
      stack.push({ level, text: stripMd(htext) });
      cur = { heading: stripMd(htext), anchor: slug(htext.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "")), level, body: [] };
    } else {
      cur.body.push(line);
    }
  }
  flush();
  return chunks;
}

// Text that gets embedded: heading trail + body, so short entries keep context.
export function embedText(c) {
  return [c.section, ...c.trail, c.text].filter(Boolean).join(" — ");
}

async function main() {
  const files = walk(ROOT).sort();
  const chunks = files.flatMap(chunkFile).filter((c) => c.text.length >= 30);
  console.log(`${files.length} files → ${chunks.length} chunks`);

  const extractor = await pipeline("feature-extraction", MODEL_ID, { dtype: "q8" });
  const vecs = [];
  const B = 16;
  for (let i = 0; i < chunks.length; i += B) {
    const batch = chunks.slice(i, i + B).map(embedText);
    const out = await extractor(batch, { pooling: "cls", normalize: true });
    const dim = out.dims[1];
    for (let j = 0; j < batch.length; j++) vecs.push(Array.from(out.data.slice(j * dim, (j + 1) * dim)));
    process.stdout.write(`\rembedded ${Math.min(i + B, chunks.length)}/${chunks.length}`);
  }
  process.stdout.write("\n");

  // Store vectors as int8 (scaled) in one base64 blob: ~384 bytes per chunk.
  const dim = vecs[0].length;
  const q = new Int8Array(vecs.length * dim);
  vecs.forEach((v, i) => v.forEach((x, j) => (q[i * dim + j] = Math.max(-127, Math.min(127, Math.round(x * 127))))));

  const index = {
    version: 1,
    model: MODEL_ID,
    pooling: "cls",
    queryPrefix: "Represent this sentence for searching relevant passages: ",
    dim,
    count: chunks.length,
    chunks: chunks.map((c, id) => ({ id, ...c })),
    vectors: Buffer.from(q.buffer).toString("base64"),
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(index));
  console.log(`wrote ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
