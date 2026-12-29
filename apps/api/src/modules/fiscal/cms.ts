import { createHash, createPrivateKey, createSign, X509Certificate } from 'node:crypto';

/**
 * Firma CMS (PKCS#7 SignedData, RFC 5652) del ticket de acceso de WSAA, sin dependencias: Node
 * firma con RSA-SHA256 y aquí se arma la estructura DER. Contenido incluido (no "detached"),
 * atributos firmados (tipo de contenido, digest y hora) y el certificado del emisor.
 */

// ── DER mínimo ────────────────────────────────────────────────
const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const set = (...parts: Buffer[]) => tlv(0x31, ...parts);
const ctx = (n: number, ...parts: Buffer[]) => tlv(0xa0 | n, ...parts);
const octets = (b: Buffer) => tlv(0x04, b);
const int = (n: number) => tlv(0x02, Buffer.from([n]));
const nul = () => Buffer.from([0x05, 0x00]);
const oid = (dotted: string): Buffer => {
  const [a, b, ...rest] = dotted.split('.').map(Number) as [number, number, ...number[]];
  const out = [a * 40 + b];
  for (const v of rest) {
    const chunk: number[] = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) chunk.unshift((x & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
};
const utcTime = (d: Date): Buffer => {
  const p = (n: number) => String(n).padStart(2, '0');
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(
    d.getUTCHours(),
  )}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(s, 'ascii'));
};

/** Lee un elemento DER: devuelve su rango completo y el de su contenido. */
function read(buf: Buffer, at: number) {
  const tag = buf[at]!;
  let length = buf[at + 1]!;
  let header = 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    length = 0;
    for (let i = 0; i < count; i++) length = (length << 8) | buf[at + 2 + i]!;
    header += count;
  }
  return { tag, start: at, contentStart: at + header, end: at + header + length };
}

/** Emisor (Name) y número de serie del certificado, en DER, para identificar al firmante. */
function issuerAndSerial(certDer: Buffer): Buffer {
  const cert = read(certDer, 0);
  const tbs = read(certDer, cert.contentStart);
  let at = tbs.contentStart;
  let el = read(certDer, at);
  if (el.tag === 0xa0) {
    at = el.end; // versión explícita
    el = read(certDer, at);
  }
  const serial = certDer.subarray(el.start, el.end);
  const algorithm = read(certDer, el.end);
  const issuer = read(certDer, algorithm.end);
  return seq(certDer.subarray(issuer.start, issuer.end), serial);
}

const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  sha256: '2.16.840.1.101.3.4.2.1',
  rsa: '1.2.840.113549.1.1.1',
};

const pemToDer = (pem: string) =>
  Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');

/** Firma `content` y devuelve el CMS en base64 (lo que espera `loginCms`). */
export function signCms(
  content: string,
  certificatePem: string,
  privateKeyPem: string,
  now = new Date(),
): string {
  const data = Buffer.from(content, 'utf8');
  const certDer = pemToDer(certificatePem);
  const digestAlg = seq(oid(OID.sha256), nul());
  const attrs = [
    seq(oid(OID.contentType), set(oid(OID.data))),
    seq(oid(OID.signingTime), set(utcTime(now))),
    seq(oid(OID.messageDigest), set(octets(createHash('sha256').update(data).digest()))),
  ];
  // Los atributos se firman codificados como SET (DER: ordenados por su codificación).
  const signedSet = set(...[...attrs].sort(Buffer.compare));
  const signer = createSign('sha256');
  signer.update(signedSet);
  const signature = signer.sign(createPrivateKey(privateKeyPem));
  const signedAttrs = Buffer.concat([Buffer.from([0xa0]), signedSet.subarray(1)]);
  const signerInfo = seq(
    int(1),
    issuerAndSerial(certDer),
    digestAlg,
    signedAttrs,
    seq(oid(OID.rsa), nul()),
    octets(signature),
  );
  const signedData = seq(
    int(1),
    set(digestAlg),
    seq(oid(OID.data), ctx(0, octets(data))),
    ctx(0, certDer),
    set(signerInfo),
  );
  return seq(oid(OID.signedData), ctx(0, signedData)).toString('base64');
}

/** Datos visibles del certificado; lanza si el PEM no es válido o la clave no corresponde. */
export function certificateInfo(certificatePem: string, privateKeyPem?: string) {
  const cert = new X509Certificate(certificatePem);
  if (privateKeyPem && !cert.checkPrivateKey(createPrivateKey(privateKeyPem))) {
    throw new Error('key_mismatch');
  }
  return { subject: cert.subject.replace(/\n/g, ', '), expiresAt: new Date(cert.validTo) };
}
