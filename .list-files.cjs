// List files SA can see + optional round-trip on the discovered file
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const SA_JSON_PATH = path.join(__dirname, '.test-sa.json');

const sa = JSON.parse(fs.readFileSync(SA_JSON_PATH, 'utf8'));

function pemToDer(pem) {
  const normalized = pem.split('\\n').join('\n');
  const b64 = normalized
    .split(/\r?\n/)
    .filter(l => !l.includes('BEGIN') && !l.includes('END'))
    .join('')
    .replace(/\s+/g, '');
  return Buffer.from(b64, 'base64');
}

async function signJwt(payload, privateKeyPem) {
  const crypto = require('node:crypto').webcrypto;
  const header = { alg: 'RS256', typ: 'JWT' };
  const b64url = (buf) => Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unsigned = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(payload));
  const der = pemToDer(privateKeyPem);
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(unsigned, 'utf8'));
  return unsigned + '.' + b64url(Buffer.from(sig));
}

async function getToken() {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/drive.file',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  };
  const jwt = await signJwt(payload, sa.private_key);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  });
  if (!res.ok) throw new Error(`token: ${res.status}`);
  return (await res.json()).access_token;
}

async function main() {
  const token = await getToken();

  console.log('Listing all files SA can see...');
  const listRes = await fetch('https://www.googleapis.com/drive/v3/files?pageSize=50&fields=files(id,name,mimeType,createdTime,shared)', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listRes.ok) {
    console.error(`list failed: ${listRes.status}`, await listRes.text());
    return;
  }
  const data = await listRes.json();
  console.log(`Found ${data.files?.length || 0} file(s):`);
  (data.files || []).forEach(f => {
    console.log(`  - id: ${f.id}`);
    console.log(`    name: ${f.name}`);
    console.log(`    mime: ${f.mimeType}`);
    console.log(`    shared: ${f.shared}`);
    console.log(`    created: ${f.createdTime}`);
  });
}

main().catch(e => console.error('FAIL:', e.message));
