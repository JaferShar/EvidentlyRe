/**
 * Local HTTPS certificate generator for concurrent Phone (/phone) + Desktop (/desktop) use on LAN.
 *
 * Mobile browsers (iOS Safari, Android Chrome) require HTTPS (a secure context) to grant
 * microphone and camera access (getUserMedia) on non-localhost LAN IP addresses.
 *
 * Usage:
 *   node app/setup-local-https.mjs
 *
 * Uses `mkcert` if available on PATH, otherwise falls back to `openssl` to create a local
 * Root CA (`app/certs/reonic-local-ca.pem`) and a SAN certificate covering `localhost`,
 * `127.0.0.1`, and all current IPv4 LAN addresses (`app/certs/local-cert.pem` + `local-key.pem`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CERTS_DIR = path.join(__dirname, 'certs');
const CA_KEY = path.join(CERTS_DIR, 'reonic-local-ca-key.pem');
const CA_CERT = path.join(CERTS_DIR, 'reonic-local-ca.pem');
const SERVER_KEY = path.join(CERTS_DIR, 'local-key.pem');
const SERVER_CSR = path.join(CERTS_DIR, 'local.csr');
const SERVER_CERT = path.join(CERTS_DIR, 'local-cert.pem');
const EXT_FILE = path.join(CERTS_DIR, 'local-ext.cnf');
const CA_EXT_FILE = path.join(CERTS_DIR, 'ca-ext.cnf');

export function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      ips.push({ name, address: entry.address });
    }
  }
  // Prefer Wi-Fi / Ethernet over virtual adapters (WSL, VirtualBox, Hyper-V)
  const score = (n) => {
    const low = n.toLowerCase();
    if (/wi-?fi|wlan|airport|en0/.test(low)) return 0;
    if (/vethernet|wsl|virtual|vbox|vmware|docker|hyper-v|loopback/.test(low)) return 3;
    if (/ethernet/.test(low)) return 1;
    return 2;
  };
  ips.sort((a, b) => score(a.name) - score(b.name));
  return ips;
}

function findExecutable(names) {
  for (const name of names) {
    try {
      const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
      const out = execFileSync(cmd, [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (first) return first;
    } catch {
      // keep trying
    }
  }
  return null;
}

function generateWithMkcert(mkcertBin, lanIps) {
  console.log(`Using mkcert (${mkcertBin})...`);
  try {
    execFileSync(mkcertBin, ['-install'], { stdio: 'inherit' });
  } catch {
    console.warn('Warning: mkcert -install returned non-zero (continuing to generate certs).');
  }
  const hosts = ['localhost', '127.0.0.1', '::1', ...lanIps.map((x) => x.address)];
  execFileSync(mkcertBin, ['-key-file', SERVER_KEY, '-cert-file', SERVER_CERT, ...hosts], {
    stdio: 'inherit',
  });
  try {
    const caroot = execFileSync(mkcertBin, ['-CAROOT'], { encoding: 'utf8' }).trim();
    const mkcertCa = path.join(caroot, 'rootCA.pem');
    if (fs.existsSync(mkcertCa)) {
      fs.copyFileSync(mkcertCa, CA_CERT);
    }
  } catch {
    // optional
  }
  return 'mkcert';
}

function generateWithOpenSsl(opensslBin, lanIps) {
  console.log(`Using OpenSSL (${opensslBin})...`);

  // Minimal openssl config so it works even if OPENSSL_CONF is unset on Windows
  const caConf = [
    '[req]',
    'default_bits = 2048',
    'prompt = no',
    'default_md = sha256',
    'distinguished_name = dn',
    'x509_extensions = v3_ca',
    '',
    '[dn]',
    'CN = Reonic Local Dev Root CA',
    'O = Reonic Local Dev',
    '',
    '[v3_ca]',
    'subjectKeyIdentifier = hash',
    'authorityKeyIdentifier = keyid:always,issuer',
    'basicConstraints = critical, CA:true',
    'keyUsage = critical, digitalSignature, cRLSign, keyCertSign',
    '',
  ].join('\n');
  fs.writeFileSync(CA_EXT_FILE, caConf, 'utf8');

  if (!fs.existsSync(CA_KEY) || !fs.existsSync(CA_CERT)) {
    execFileSync(
      opensslBin,
      [
        'req',
        '-x509',
        '-new',
        '-nodes',
        '-newkey',
        'rsa:2048',
        '-keyout',
        CA_KEY,
        '-out',
        CA_CERT,
        '-days',
        '825',
        '-config',
        CA_EXT_FILE,
      ],
      { stdio: 'pipe' }
    );
  }

  const sanEntries = ['DNS:localhost', 'IP:127.0.0.1'];
  for (const { address } of lanIps) {
    if (!sanEntries.includes(`IP:${address}`)) {
      sanEntries.push(`IP:${address}`);
    }
  }

  const serverConf = [
    '[req]',
    'default_bits = 2048',
    'prompt = no',
    'default_md = sha256',
    'distinguished_name = dn',
    'req_extensions = req_ext',
    '',
    '[dn]',
    'CN = localhost',
    'O = Reonic Local Dev',
    '',
    '[req_ext]',
    `subjectAltName = ${sanEntries.join(', ')}`,
    '',
    '[v3_server]',
    'authorityKeyIdentifier = keyid,issuer',
    'basicConstraints = CA:FALSE',
    'keyUsage = digitalSignature, keyEncipherment',
    'extendedKeyUsage = serverAuth',
    `subjectAltName = ${sanEntries.join(', ')}`,
    '',
  ].join('\n');
  fs.writeFileSync(EXT_FILE, serverConf, 'utf8');

  execFileSync(
    opensslBin,
    [
      'req',
      '-new',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-keyout',
      SERVER_KEY,
      '-out',
      SERVER_CSR,
      '-config',
      EXT_FILE,
    ],
    { stdio: 'pipe' }
  );

  execFileSync(
    opensslBin,
    [
      'x509',
      '-req',
      '-in',
      SERVER_CSR,
      '-CA',
      CA_CERT,
      '-CAkey',
      CA_KEY,
      '-CAcreateserial',
      '-out',
      SERVER_CERT,
      '-days',
      '398',
      '-sha256',
      '-extfile',
      EXT_FILE,
      '-extensions',
      'v3_server',
    ],
    { stdio: 'pipe' }
  );

  try {
    fs.unlinkSync(SERVER_CSR);
  } catch {
    // ignore
  }
  return 'openssl';
}

function main() {
  fs.mkdirSync(CERTS_DIR, { recursive: true });
  const lanIps = getLanIpv4Addresses();

  if (lanIps.length === 0) {
    console.warn('No non-internal IPv4 LAN addresses detected; generating cert for localhost only.');
  } else {
    console.log('Detected LAN IPv4 addresses:');
    for (const ip of lanIps) {
      console.log(`  - ${ip.address} (${ip.name})`);
    }
  }

  const mkcertBin = findExecutable(['mkcert']);
  const opensslBin = findExecutable(['openssl']);

  let method = '';
  if (mkcertBin) {
    method = generateWithMkcert(mkcertBin, lanIps);
  } else if (opensslBin) {
    method = generateWithOpenSsl(opensslBin, lanIps);
  } else {
    console.error('Error: Neither `mkcert` nor `openssl` was found on PATH.');
    console.error('Install mkcert (https://github.com/FiloSottile/mkcert) or OpenSSL, then re-run:');
    console.error('  node app/setup-local-https.mjs');
    process.exit(1);
  }

  const primaryIp = lanIps[0]?.address || '127.0.0.1';
  console.log('');
  console.log(`Local HTTPS certificates generated via ${method}:`);
  console.log(`  Cert: ${SERVER_CERT}`);
  console.log(`  Key:  ${SERVER_KEY}`);
  if (fs.existsSync(CA_CERT)) {
    console.log(`  CA:   ${CA_CERT}`);
  }
  console.log('');
  console.log('Next steps:');
  console.log('  1. Start the server:  node app/server.mjs');
  console.log('  2. Open Desktop:      http://localhost:8081/desktop');
  console.log(`  3. Open Phone:        https://${primaryIp}:8443/phone`);
  console.log('     (Accept the certificate warning on your phone, OR install the local CA from');
  console.log(`      http://${primaryIp}:8081/api/local-ca.crt for a clean trusted lock icon.)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main();
}
