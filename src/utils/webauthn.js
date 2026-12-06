/**
 * WebAuthn / Passkey (FIDO2) Utilities
 * - Zero external dependencies; uses standard browser WebAuthn + Web Crypto APIs
 * - Supports platform biometrics (Face Unlock / Face ID, Fingerprint / Touch ID, Windows Hello) & security keys
 * - Supports ES256 (ECDSA P-256) and RS256 (RSASSA-PKCS1-v1_5) public key extraction & verification
 */

export function isWebAuthnSupported() {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials) &&
    typeof navigator.credentials.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  );
}

export async function isPlatformAuthenticatorAvailable() {
  if (!isWebAuthnSupported()) return false;
  try {
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return false;
  } catch {
    return false;
  }
}

export function bufferToBase64Url(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBuffer(base64url) {
  const cleaned = String(base64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = cleaned.padEnd(cleaned.length + ((4 - (cleaned.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function derSignatureToP1363(derBytes, componentSize = 32) {
  const bytes = derBytes instanceof Uint8Array ? derBytes : new Uint8Array(derBytes);
  if (bytes.length < 8 || bytes[0] !== 0x30) {
    throw new Error('Invalid DER ECDSA signature');
  }
  let offset = 2;
  if (bytes[1] & 0x80) {
    const lenBytes = bytes[1] & 0x7f;
    offset = 2 + lenBytes;
  }

  if (bytes[offset] !== 0x02) throw new Error('Invalid DER r marker');
  const rLen = bytes[offset + 1];
  const rStart = offset + 2;
  const rRaw = bytes.slice(rStart, rStart + rLen);
  offset = rStart + rLen;

  if (bytes[offset] !== 0x02) throw new Error('Invalid DER s marker');
  const sLen = bytes[offset + 1];
  const sStart = offset + 2;
  const sRaw = bytes.slice(sStart, sStart + sLen);

  const out = new Uint8Array(componentSize * 2);
  const copyComponent = (src, destOffset) => {
    let trimmed = src;
    while (trimmed.length > componentSize && trimmed[0] === 0x00) {
      trimmed = trimmed.slice(1);
    }
    if (trimmed.length > componentSize) {
      throw new Error('ECDSA signature component exceeds curve size');
    }
    out.set(trimmed, destOffset + (componentSize - trimmed.length));
  };

  copyComponent(rRaw, 0);
  copyComponent(sRaw, componentSize);
  return out;
}

export function generateClientChallenge() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bufferToBase64Url(bytes);
}

export async function createPasskeyCredential({
  challengeB64Url,
  userId,
  userEmail,
  userName,
  excludeCredentialIds = [],
  rpName = 'Miklens Trial Manager',
}) {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys (WebAuthn) are not supported in this browser.');
  }

  const rpId = window.location.hostname;
  const userHandleBytes = new TextEncoder().encode(String(userId || userEmail));

  const publicKey = {
    challenge: base64UrlToBuffer(challengeB64Url),
    rp: {
      name: rpName,
      id: rpId,
    },
    user: {
      id: userHandleBytes,
      name: String(userEmail || 'user@miklens'),
      displayName: String(userName || userEmail || 'Miklens Researcher'),
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    timeout: 60000,
    attestation: 'none',
    authenticatorSelection: {
      residentKey: 'preferred',
      requireResidentKey: false,
      userVerification: 'required',
    },
    excludeCredentials: excludeCredentialIds
      .filter(Boolean)
      .map((id) => ({
        type: 'public-key',
        id: base64UrlToBuffer(id),
      })),
  };

  const credential = await navigator.credentials.create({ publicKey });
  if (!credential || !credential.response) {
    throw new Error('Passkey creation was cancelled or returned no credential.');
  }

  const response = credential.response;
  const spkiBuffer = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  const alg = typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : -7;

  if (!spkiBuffer) {
    throw new Error('Your browser does not expose WebAuthn public keys (getPublicKey). Please update your browser.');
  }

  const transports = typeof response.getTransports === 'function' ? response.getTransports() : [];

  return {
    credentialId: bufferToBase64Url(credential.rawId),
    publicKeySpkiB64: bufferToBase64Url(spkiBuffer),
    alg,
    transports,
    rpId,
  };
}

export async function getPasskeyAssertion({
  challengeB64Url,
  allowCredentialIds = [],
  rpId = typeof window !== 'undefined' ? window.location.hostname : '',
}) {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys (WebAuthn) are not supported in this browser.');
  }

  const publicKey = {
    challenge: base64UrlToBuffer(challengeB64Url),
    rpId,
    timeout: 60000,
    userVerification: 'required',
  };

  if (Array.isArray(allowCredentialIds) && allowCredentialIds.length > 0) {
    publicKey.allowCredentials = allowCredentialIds.map((id) => ({
      type: 'public-key',
      id: base64UrlToBuffer(id),
    }));
  }

  const assertion = await navigator.credentials.get({ publicKey });
  if (!assertion || !assertion.response) {
    throw new Error('Passkey verification was cancelled.');
  }

  return {
    credentialId: bufferToBase64Url(assertion.rawId),
    authenticatorData: bufferToBase64Url(assertion.response.authenticatorData),
    clientDataJSON: bufferToBase64Url(assertion.response.clientDataJSON),
    signature: bufferToBase64Url(assertion.response.signature),
    userHandle: assertion.response.userHandle ? bufferToBase64Url(assertion.response.userHandle) : '',
  };
}

export async function verifyWebAuthnAssertionLocal({
  publicKeySpkiB64,
  alg = -7,
  expectedChallenge,
  expectedRpId,
  expectedOrigin,
  assertion,
}) {
  if (!publicKeySpkiB64 || !assertion?.authenticatorData || !assertion?.clientDataJSON || !assertion?.signature) {
    return { ok: false, error: 'Missing passkey assertion payload.' };
  }

  const clientDataBytes = base64UrlToBuffer(assertion.clientDataJSON);
  let clientData;
  try {
    clientData = JSON.parse(new TextDecoder().decode(clientDataBytes));
  } catch {
    return { ok: false, error: 'Malformed clientDataJSON.' };
  }

  if (clientData.type !== 'webauthn.get') {
    return { ok: false, error: 'Unexpected WebAuthn ceremony type.' };
  }
  if (clientData.challenge !== expectedChallenge) {
    return { ok: false, error: 'Passkey challenge mismatch.' };
  }
  if (expectedOrigin && clientData.origin !== expectedOrigin) {
    return { ok: false, error: 'Passkey origin mismatch.' };
  }

  const authDataBytes = base64UrlToBuffer(assertion.authenticatorData);
  if (authDataBytes.length < 37) {
    return { ok: false, error: 'Malformed authenticatorData.' };
  }

  if (expectedRpId) {
    const expectedRpHash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(expectedRpId))
    );
    const actualRpHash = authDataBytes.slice(0, 32);
    for (let i = 0; i < 32; i++) {
      if (expectedRpHash[i] !== actualRpHash[i]) {
        return { ok: false, error: 'Passkey RP ID mismatch.' };
      }
    }
  }

  const flags = authDataBytes[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent || !userVerified) {
    return { ok: false, error: 'Biometric/PIN user verification was not completed.' };
  }

  const signCountView = new DataView(authDataBytes.buffer, authDataBytes.byteOffset + 33, 4);
  const signCount = signCountView.getUint32(0, false);

  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
  const signedData = new Uint8Array(authDataBytes.length + clientDataHash.length);
  signedData.set(authDataBytes, 0);
  signedData.set(clientDataHash, authDataBytes.length);

  const spkiBytes = base64UrlToBuffer(publicKeySpkiB64);
  const rawSigBytes = base64UrlToBuffer(assertion.signature);

  let valid = false;
  if (alg === -7) {
    const key = await crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const p1363Sig = derSignatureToP1363(rawSigBytes, 32);
    valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, p1363Sig, signedData);
  } else if (alg === -257) {
    const key = await crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, rawSigBytes, signedData);
  } else {
    return { ok: false, error: `Unsupported passkey algorithm (${alg}).` };
  }

  return valid ? { ok: true, signCount } : { ok: false, error: 'Invalid passkey cryptographic signature.' };
}
