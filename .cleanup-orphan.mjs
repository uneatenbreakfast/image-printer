// Cleanup: delete orphan file created in SA's Drive (SA has no storage quota)
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';

const crypto = webcrypto;
const SA = JSON.parse(readFileSync('./.test-sa.json', 'utf8'));
const FILE_ID = '1V0rTOC_uy8ODmDidr7m29CI803_gC5Gr';

function pemToDer(pem) {
  const normalized = pem.split('\\n').join('\n');
  const b64 = normalized.split(/\r?\n/).filter(l => !l.includes('BEGIN') && !l.includes('END')).join('').replace(/\s+/g, '');
  return Buffer.from(b64, 'base64');
}
function base64UrlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function signJwt(payload, key) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const unsigned = base64UrlEncode(JSON.stringify(header)) + '.' + base64UrlEncode(JSON.stringify(payload));
  const k = await crypto.subtle.importKey('pkcs8', pemToDer(key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, Buffer.from(unsigned, 'utf8'));
  return unsigned + '.' + base64UrlEncode(Buffer.from(sig));
}
async function getToken() {
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signJwt({
    iss: SA.client_email,
    scope: 'https://www.googleapis.com/auth/drive.file',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  }, SA.private_key);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  });
  return (await r.json()).access_token;
}
const token = await getToken();
const res = await fetch(`https://www.googleapis.com/drive/v3/files/${FILE_ID}`, {
  method: 'DELETE',
  headers: { Authorization: `Bearer ${token}` },
});
console.log('DELETE status:', res.status, res.status === 204 ? 'OK (file gone)' : await res.text());
