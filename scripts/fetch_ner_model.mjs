#!/usr/bin/env node
/**
 * Optional one-time helper script to download a quantized multilingual (Spanish/English/etc.)
 * ONNX NER model into `web/public/models/ner/` for 100% offline / self-hosted execution.
 *
 * The PIIWash web app itself NEVER fetches models from remote hosts; running this script
 * explicitly downloads the public model weights locally and writes a SHA-256 manifest so
 * the browser loads everything strictly from `'self'`.
 *
 * Usage:
 *   node scripts/fetch_ner_model.mjs
 *   node scripts/fetch_ner_model.mjs --repo Xenova/bert-base-multilingual-cased-ner-hrl
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'web/public/models/ner');

const DEFAULT_REPO = 'Xenova/bert-base-multilingual-cased-ner-hrl';
const repoArgIdx = process.argv.indexOf('--repo');
const modelRepo =
  repoArgIdx !== -1 && process.argv[repoArgIdx + 1] ? process.argv[repoArgIdx + 1] : DEFAULT_REPO;

const FILE_GROUPS = [
  {
    local: 'config.json',
    candidates: ['config.json'],
  },
  {
    local: 'vocab.txt',
    candidates: ['vocab.txt', 'tokenizer.json'],
  },
  {
    local: 'model_quantized.onnx',
    candidates: [
      'onnx/model_quantized.onnx',
      'onnx/model_int8.onnx',
      'onnx/model.onnx',
      'model_quantized.onnx',
      'model.onnx',
    ],
  },
];

async function downloadFirstAvailable(repo, candidates, destPath) {
  const headers = {};
  if (process.env.HF_TOKEN) {
    headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;
  }

  let lastStatus = 0;
  let lastUrl = '';

  for (const remote of candidates) {
    const url = `https://huggingface.co/${repo}/resolve/main/${remote}`;
    lastUrl = url;
    const res = await fetch(url, { redirect: 'follow', headers });
    lastStatus = res.status;
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(destPath, buf);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      return { remote, bytes: buf.length, sha256 };
    }
  }

  throw new Error(
    `HTTP ${lastStatus} downloading ${lastUrl}. Check that the repository "${repo}" exists and is public (or set HF_TOKEN for private repos).`,
  );
}

fs.mkdirSync(outDir, { recursive: true });

console.log(`Downloading quantized ONNX NER model from ${modelRepo} into ${outDir}...`);
const manifest = {
  repo: modelRepo,
  downloadedAt: new Date().toISOString(),
  files: {},
};

for (const group of FILE_GROUPS) {
  const dest = path.join(outDir, group.local);
  process.stdout.write(`  - ${group.local} ... `);
  const meta = await downloadFirstAvailable(modelRepo, group.candidates, dest);
  const actualLocal = meta.remote.endsWith('tokenizer.json') ? 'tokenizer.json' : group.local;
  if (actualLocal !== group.local) {
    fs.renameSync(dest, path.join(outDir, actualLocal));
  }
  manifest.files[actualLocal] = meta;
  const mb = (meta.bytes / (1024 * 1024)).toFixed(2);
  console.log(`OK (${meta.remote}, ${mb} MiB, sha256=${meta.sha256.slice(0, 12)}...)`);
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log('\nDone! The local NER model is ready to load from /models/ner with zero external calls.');
