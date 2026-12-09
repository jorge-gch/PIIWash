#!/usr/bin/env node
/**
 * Optional one-time helper script to download a quantized multilingual (Spanish/English)
 * ONNX NER model into `web/public/models/ner/` for 100% offline / self-hosted execution.
 *
 * The PIIWash web app itself NEVER fetches models from remote hosts; running this script
 * explicitly downloads the public model weights locally and writes a SHA-256 manifest so
 * the browser loads everything strictly from `'self'`.
 *
 * Usage:
 *   node scripts/fetch_ner_model.mjs
 *   node scripts/fetch_ner_model.mjs --repo Xenova/wikineural-multilingual-ner
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'web/public/models/ner');

const DEFAULT_REPO = 'Xenova/wikineural-multilingual-ner';
const repoArgIdx = process.argv.indexOf('--repo');
const modelRepo =
  repoArgIdx !== -1 && process.argv[repoArgIdx + 1] ? process.argv[repoArgIdx + 1] : DEFAULT_REPO;

const FILES = [
  { remote: 'config.json', local: 'config.json' },
  { remote: 'vocab.txt', local: 'vocab.txt' },
  { remote: 'onnx/model_quantized.onnx', local: 'model_quantized.onnx' },
];

async function downloadFile(url, destPath) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { bytes: buf.length, sha256 };
}

fs.mkdirSync(outDir, { recursive: true });

console.log(`Downloading quantized ONNX NER model from ${modelRepo} into ${outDir}...`);
const manifest = {
  repo: modelRepo,
  downloadedAt: new Date().toISOString(),
  files: {},
};

for (const item of FILES) {
  const url = `https://huggingface.co/${modelRepo}/resolve/main/${item.remote}`;
  const dest = path.join(outDir, item.local);
  process.stdout.write(`  - ${item.local} ... `);
  const meta = await downloadFile(url, dest);
  manifest.files[item.local] = meta;
  const mb = (meta.bytes / (1024 * 1024)).toFixed(2);
  console.log(`OK (${mb} MiB, sha256=${meta.sha256.slice(0, 12)}...)`);
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log('\nDone! The local NER model is ready to load from /models/ner with zero external calls.');
