import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_API_RATES,
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeApiRates,
  normalizeSettings,
  saveSettings,
} from '../src/settings.mjs';

test('settings defaults include guardrails, apiEstimator, and onGuardrailAlert', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-set-def-'));
  try {
    const s = loadSettings(tmpDir);
    assert.equal(s.theme, DEFAULT_SETTINGS.theme);
    assert.equal(s.guardrails.enabled, true);
    assert.equal(s.guardrails.minTokensPerSec, 25);
    assert.equal(s.guardrails.maxCacheResetsPerConv, 5);
    assert.equal(s.guardrails.maxRequestsPerConv, 100);
    assert.equal(s.apiEstimator.enabled, false);
    assert.equal(s.apiEstimator.currencySymbol, '$');
    assert.ok(s.apiEstimator.rates.length >= 8);
    assert.equal(s.sounds.onGuardrailAlert, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeApiRates deduplicates case-insensitively and clamps values', () => {
  const rates = normalizeApiRates([
    { pattern: 'gemini-4-neon', inputPer1M: 2.5, cacheReadPer1M: 0.25, outputPer1M: 15 },
    { pattern: 'GEMINI-4-NEON', inputPer1M: 999, cacheReadPer1M: 0, outputPer1M: 0 },
    { pattern: '  ', inputPer1M: 1, cacheReadPer1M: 1, outputPer1M: 1 },
    { pattern: 'edge-model', inputPer1M: 5000, cacheReadPer1M: -2, outputPer1M: 1.23456 },
  ]);
  assert.equal(rates.length, 2);
  assert.equal(rates[0].pattern, 'gemini-4-neon');
  assert.equal(rates[1].inputPer1M, 1000);
  assert.equal(rates[1].cacheReadPer1M, 0);
  assert.equal(rates[1].outputPer1M, 1.2346);
  assert.deepEqual(normalizeApiRates([]), []);
  assert.equal(normalizeApiRates(null).length, DEFAULT_API_RATES.length);
});

test('normalizeSettings & saveSettings clamp guardrails and deep-merge nested objects', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-set-save-'));
  try {
    const norm = normalizeSettings({
      contextWarningPct: 80,
      contextDangerPct: 50,
      guardrails: { enabled: false, minTokensPerSec: 9999, maxCacheResetsPerConv: -5, maxRequestsPerConv: 250 },
      apiEstimator: { enabled: true, currencySymbol: '  EUR  ' },
    });
    assert.equal(norm.contextDangerPct, 85); // minDanger enforced
    assert.equal(norm.guardrails.enabled, false);
    assert.equal(norm.guardrails.minTokensPerSec, 500);
    assert.equal(norm.guardrails.maxCacheResetsPerConv, 0);
    assert.equal(norm.guardrails.maxRequestsPerConv, 250);
    assert.equal(norm.apiEstimator.currencySymbol, 'EUR');

    saveSettings(tmpDir, {
      guardrails: { minTokensPerSec: 40 },
      sounds: { onGuardrailAlert: false },
    });
    saveSettings(tmpDir, {
      guardrails: { maxCacheResetsPerConv: 8 },
    });
    const reloaded = loadSettings(tmpDir);
    assert.equal(reloaded.guardrails.enabled, true);
    assert.equal(reloaded.guardrails.minTokensPerSec, 40);
    assert.equal(reloaded.guardrails.maxCacheResetsPerConv, 8);
    assert.equal(reloaded.sounds.onGuardrailAlert, false);
    assert.equal(reloaded.sounds.onTurnComplete, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
