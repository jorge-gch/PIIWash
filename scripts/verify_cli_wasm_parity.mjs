#!/usr/bin/env node
/**
 * Cross-engine parity & cryptographic interoperability verification between:
 *  - Native Rust CLI (`piiwash`)
 *  - Compiled WebAssembly module (`web/src/wasm/pkg/piiwash_wasm_bg.wasm`)
 *
 * Runs 100% offline using only Node.js built-ins.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const wasmModulePath = path.join(repoRoot, 'web/src/wasm/pkg/piiwash_wasm.js');
const wasmBinaryPath = path.join(repoRoot, 'web/src/wasm/pkg/piiwash_wasm_bg.wasm');

const releaseBin = path.join(repoRoot, 'target/release/piiwash');
const debugBin = path.join(repoRoot, 'target/debug/piiwash');
const cliBin = fs.existsSync(releaseBin) ? releaseBin : debugBin;

if (!fs.existsSync(cliBin)) {
  throw new Error('CLI binary not found. Run `cargo build -p piiwash-cli` first.');
}
if (!fs.existsSync(wasmBinaryPath)) {
  throw new Error('WASM binary not found. Run `npm --prefix web run build:wasm` first.');
}

const { initSync, PiiWashSession, core_version, parse_rule_pack, export_rule_pack } = await import(
  wasmModulePath
);
initSync({ module: fs.readFileSync(wasmBinaryPath) });

function runCli(args, stdinText) {
  return execFileSync(cliBin, args, {
    input: stdinText,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

// 1. Exact byte-for-byte parity across all 4 formats (reversible + irreversible)
const fixtures = [
  { file: 'sample.txt', format: 'plain' },
  { file: 'sample.csv', format: 'csv' },
  { file: 'sample.json', format: 'json' },
  { file: 'sample.log', format: 'log' },
];

for (const { file, format } of fixtures) {
  const fullPath = path.join(repoRoot, 'fixtures', file);
  const content = fs.readFileSync(fullPath, 'utf8');

  // Reversible parity
  const cliReversible = runCli(['wash', '--quiet', '-i', fullPath]);
  const wasmSessionRev = new PiiWashSession();
  const wasmReversible = wasmSessionRev.process_format(
    content,
    format,
    undefined,
    undefined,
    { mode: 'reversible' },
  );
  assert.equal(
    wasmReversible.text,
    cliReversible,
    `Reversible output mismatch between CLI and WASM for ${file}`,
  );

  // Irreversible parity (CategoryTag)
  const cliIrrev = runCli(['wash', '--quiet', '--irreversible', '-i', fullPath]);
  const wasmSessionIrrev = new PiiWashSession();
  const wasmIrrev = wasmSessionIrrev.process_format(
    content,
    format,
    undefined,
    undefined,
    { mode: 'irreversible', style: 'category_tag' },
  );
  assert.equal(
    wasmIrrev.text,
    cliIrrev,
    `Irreversible output mismatch between CLI and WASM for ${file}`,
  );
  assert.equal(wasmIrrev.has_session, false);
}

// 1b. English token locale (`--lang en`) parity between CLI and WASM
{
  const sampleTxtPath = path.join(repoRoot, 'fixtures/sample.txt');
  const sampleTxt = fs.readFileSync(sampleTxtPath, 'utf8');
  const cliEn = runCli(['wash', '--quiet', '--lang', 'en', '-i', sampleTxtPath]);
  const wasmEnSession = new PiiWashSession();
  const wasmEn = wasmEnSession.process_format(
    sampleTxt,
    'plain',
    undefined,
    {
      email: true,
      phone: true,
      document_id: true,
      credit_card: true,
      ip_address: true,
      custom_rules: [],
      token_locale: 'en',
    },
    { mode: 'reversible' },
  );
  assert.equal(wasmEn.text, cliEn, 'English token locale output mismatch between CLI and WASM');
  assert.ok(wasmEn.text.includes('[EMAIL_1]') && wasmEn.text.includes('[CARD_1]'));
}

// 1c. Team Rule Pack (`.piiwash-rules.json`) parity between CLI and WASM
{
  const packPath = path.join(repoRoot, 'fixtures/rule-packs/support-team.piiwash-rules.json');
  const packJson = fs.readFileSync(packPath, 'utf8');
  const sampleLine = 'Project Orion ticket CASE-424211 for ACC-99AB12CD (ana@example.com).\n';

  const cliPackOut = runCli(['wash', '--quiet', '--rules-file', packPath], sampleLine);
  const parsedPack = parse_rule_pack(packJson, undefined);
  assert.equal(parsedPack.format, 'piiwash-rules-v1');
  assert.equal(parsedPack.pack_rule_count, 3);

  const wasmPackSession = new PiiWashSession();
  const wasmPackOut = wasmPackSession.process_format(
    sampleLine,
    'plain',
    undefined,
    parsedPack.config,
    { mode: 'reversible' },
  );
  assert.equal(wasmPackOut.text, cliPackOut, 'Rule pack output mismatch between CLI and WASM');

  // Re-exported rule pack from WASM validates cleanly in CLI `piiwash rules validate`
  const exportedJson = export_rule_pack('WASM Exported', 'Parity check', parsedPack.config);
  const cliValidateOut = runCli(['rules', 'validate'], exportedJson);
  assert.ok(cliValidateOut.includes('Valid rule pack'));
}

// 2. Bidirectional `.piiwash.enc` cryptographic interoperability (CLI <-> WASM)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'piiwash-parity-'));
try {
  const passFile = path.join(tmpDir, 'pass.txt');
  const cliMapFile = path.join(tmpDir, 'cli.piiwash.enc');
  const wasmMapFile = path.join(tmpDir, 'wasm.piiwash.enc');
  const sampleTxtPath = path.join(repoRoot, 'fixtures/sample.txt');
  const sampleTxt = fs.readFileSync(sampleTxtPath, 'utf8');
  const passphrase = 'cross-platform-synthetic-passphrase';

  fs.writeFileSync(passFile, `${passphrase}\n`, 'utf8');

  // 2a. CLI encrypts -> WASM decrypts & rehydrates
  const cliWashed = runCli([
    'wash',
    '--quiet',
    '-i',
    sampleTxtPath,
    '--map-out',
    cliMapFile,
    '--passphrase-file',
    passFile,
  ]);
  const cliEnvelope = fs.readFileSync(cliMapFile, 'utf8');
  const wasmImporter = new PiiWashSession();
  const importedCount = wasmImporter.import_encrypted_session(cliEnvelope, passphrase);
  assert.ok(importedCount >= 6, 'Expected at least 6 restored entities from CLI map');
  const wasmRestored = wasmImporter.rehydrate(cliWashed);
  assert.equal(wasmRestored.text, sampleTxt, 'WASM failed to rehydrate CLI-encrypted session');

  // 2b. WASM encrypts -> CLI decrypts & rehydrates
  const wasmExporter = new PiiWashSession();
  const wasmWashed = wasmExporter.process_format(
    sampleTxt,
    'plain',
    undefined,
    undefined,
    { mode: 'reversible' },
  );
  const wasmEnvelope = wasmExporter.export_encrypted_session(passphrase);
  fs.writeFileSync(wasmMapFile, wasmEnvelope, 'utf8');

  const cliRestored = runCli(
    ['rehydrate', '--quiet', '--map', wasmMapFile, '--passphrase-file', passFile],
    wasmWashed.text,
  );
  assert.equal(cliRestored, sampleTxt, 'CLI failed to rehydrate WASM-encrypted session');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 3. Multi-MB throughput sanity check inside compiled WebAssembly
const bigLines = [];
for (let i = 0; i < 5000; i += 1) {
  bigLines.push(
    `2026-01-15T10:00:00Z INFO user=user${i}@example.com ip=192.0.${Math.floor(i / 250) % 250}.${(i % 250) + 1} doc=CC ${1000000000 + i}`,
  );
}
const bigLog = `${bigLines.join('\n')}\n`;
const bigSession = new PiiWashSession();
const t0 = performance.now();
const bigOut = bigSession.process_format(bigLog, 'log', undefined, undefined, {
  mode: 'reversible',
});
const washMs = Math.round(performance.now() - t0);
const t1 = performance.now();
const bigRestored = bigSession.rehydrate(bigOut.text);
const rehydrateMs = Math.round(performance.now() - t1);

assert.equal(bigRestored.text, bigLog, 'Large WASM log roundtrip mismatch');
assert.equal(bigOut.stats.total_replacements, 15000);

console.log('CLI_WASM_PARITY_AND_INTEROP_OK', {
  version: core_version(),
  formatsVerified: fixtures.length,
  bidirectionalEncryptedMapInterop: true,
  wasmLargeLogBytes: Buffer.byteLength(bigLog, 'utf8'),
  wasmLargeLogWashMs: washMs,
  wasmLargeLogRehydrateMs: rehydrateMs,
});
