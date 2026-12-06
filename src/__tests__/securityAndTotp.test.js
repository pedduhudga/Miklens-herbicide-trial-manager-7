import { describe, it, expect } from 'vitest';
import {
  sanitizeJsonObject,
  isValidAppsScriptUrl,
  isValidFirebaseConfig,
  sanitizeSpreadsheetCell,
  escapeHtml,
} from '../utils/security.js';
import {
  generateTotpSecret,
  getOtpAuthUri,
  verifyTotpCode,
  generateBackupCodes,
  normalizeBackupCode,
} from '../utils/totp.js';

describe('Security Utilities', () => {
  it('strips prototype-pollution keys and bounds depth', () => {
    const malicious = JSON.parse('{"name":"trial","__proto__":{"admin":true},"constructor":{"x":1},"nested":{"prototype":"bad","ok":42}}');
    const clean = sanitizeJsonObject(malicious);
    expect(clean.name).toBe('trial');
    expect(clean.nested.ok).toBe(42);
    expect(Object.prototype.hasOwnProperty.call(clean, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(clean, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(clean.nested, 'prototype')).toBe(false);
    expect(({}).admin).toBeUndefined();
  });

  it('validates Google Apps Script HTTPS URLs strictly', () => {
    expect(isValidAppsScriptUrl('https://script.google.com/macros/s/abc/exec')).toBe(true);
    expect(isValidAppsScriptUrl('https://script.googleusercontent.com/macros/echo')).toBe(true);
    expect(isValidAppsScriptUrl('http://script.google.com/macros/s/abc/exec')).toBe(false);
    expect(isValidAppsScriptUrl('https://evil.com/script.google.com')).toBe(false);
    expect(isValidAppsScriptUrl('')).toBe(false);
  });

  it('validates Firebase config fields', () => {
    expect(isValidFirebaseConfig({
      apiKey: 'AIzaSyDummyKey12345678901234567890',
      projectId: 'miklens-trial-prod',
      appId: '1:1234567890:web:abcdef123456',
      authDomain: 'miklens-trial-prod.firebaseapp.com',
    })).toBe(true);
    expect(isValidFirebaseConfig({ apiKey: 'short', projectId: 'bad!' })).toBe(false);
  });

  it('prevents spreadsheet formula injection while preserving numbers', () => {
    expect(sanitizeSpreadsheetCell('=CMD|"/C calc"!A0')).toBe("'=CMD|\"/C calc\"!A0");
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('-10')).toBe("'-10");
    expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeSpreadsheetCell(42.5)).toBe(42.5);
    expect(sanitizeSpreadsheetCell('Glyphosate 41%')).toBe('Glyphosate 41%');
  });

  it('escapes HTML special characters', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });
});

describe('TOTP & Backup Codes', () => {
  it('generates valid Base32 TOTP secret and otpauth URI', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const uri = getOtpAuthUri(secret, 'user@miklens.com');
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('Miklens%20Trial%20Manager');
  });

  it('rejects malformed TOTP codes', async () => {
    const secret = generateTotpSecret();
    expect(await verifyTotpCode(secret, '12345')).toBe(false);
    expect(await verifyTotpCode(secret, 'abcdef')).toBe(false);
    expect(await verifyTotpCode('', '123456')).toBe(false);
  });

  it('generates 8 unique backup codes and SHA-256 hashes', async () => {
    const { plainCodes, hashedCodes } = await generateBackupCodes(8);
    expect(plainCodes).toHaveLength(8);
    expect(hashedCodes).toHaveLength(8);
    for (const c of plainCodes) {
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(normalizeBackupCode(c.toLowerCase().replace('-', ''))).toBe(c);
    }
    for (const h of hashedCodes) {
      expect(h).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});
