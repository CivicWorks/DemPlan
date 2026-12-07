// Ask a question over the DemPlan collection from the command line.
//
//   node ask.mjs "Which states give a tax credit for selling to an ESOP?"
//   node ask.mjs --search-only "worker cooperative statute"
//   node ask.mjs --section "Employee ownership" --level state --since 2024 "succession programs"
//
// Retrieves the best-matching sections from search/index.json, then (unless
// --search-only) asks Claude to answer using only those sections, with citations.
// Credentials: ANTHROPIC_API_KEY, or an `ant auth login` profile.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline, env } from "@huggingface/transformers";
import Anthropic from "@anthropic-ai/sdk";
import { prepare, search, buildPrompt, SYSTEM_PROMPT } from "../../search/retrieve.js";

const here = path.dirname(fileURLToPath(import.meta.url));
env.cacheDir = path.join(here, ".cache");

const args = process.argv.slice(2);
const opts = { k: 8, filters: {} };
let searchOnly = false;
const words = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--search-only") searchOnly = true;
  else if (a === "--k") opts.k = Number(args[++i]);
  else if (a === "--section") opts.filters.section = args[++i];
  else if (a === "--level") opts.filters.level = args[++i];
  else if (a === "--type") opts.filters.type = args[++i];
  else if (a === "--tag") opts.filters.tag = args[++i];
  else if (a === "--since") opts.filters.minYear = args[++i];
  else words.push(a);
}
const question = words.join(" ").trim();
if (!question) {
  console.error('usage: node ask.mjs [--search-only] [--section S] [--level L] [--type T] [--tag t] [--since YYYY] [--k N] "question"');
  process.exit(1);
}

const index = JSON.parse(fs.readFileSync(path.resolve(here, "../../search/index.json"), "utf8"));
const prep = prepare(index);
const extractor = await pipeline("feature-extraction", index.model, { dtype: "q8" });
const out = await extractor(index.queryPrefix + question, { pooling: index.pooling, normalize: true });
const results = search(prep, question, out.data, opts);

if (!results.length) {
  console.log("No matching sections.");
  process.exit(0);
}
console.log("Sources:");
results.forEach((r, i) => {
  const c = r.chunk;
  const meta = [c.jurisdiction, c.year, c.type].filter(Boolean).join(", ");
  console.log(`  [${i + 1}] ${c.heading}${meta ? ` — ${meta}` : ""}\n      ${c.url}`);
});
if (searchOnly) process.exit(0);

const client = new Anthropic();
const stream = client.beta.messages.stream({
  model: "claude-opus-5-5",
  max_tokens: 16000,
  thinking: { type: "adaptive" },
  output_config: { effort: "medium" },
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
  system: SYSTEM_PROMPT,
  messages: [{ role: "user", content: buildPrompt(question, results) }],
});
console.log("\nAnswer:\n");
stream.on("text", (t) => process.stdout.write(t));
const msg = await stream.finalMessage();
if (msg.stop_reason === "refusal") console.log("\n[The model declined to answer this question.]");
process.stdout.write("\n");
