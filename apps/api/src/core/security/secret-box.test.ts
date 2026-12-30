import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from './secret-box';

const OLD = 'clave-anterior-0123456789-0123456789';
const NEW = 'clave-nueva-0123456789-0123456789-abc';
const PLAIN = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----';

/** Formato `v1` tal como lo sellaba la versión anterior a la rotación. */
function sealV1(secret: string, plain: string): string {
  const key = createHash('sha256').update(secret, 'utf8').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

describe('SecretBox (llavero de rotación)', () => {
  it('sella con la clave actual e identifica la clave sin revelarla', () => {
    const box = new SecretBox(NEW);
    const sealed = box.seal(PLAIN);
    expect(sealed.startsWith(`v2:${box.currentKeyId}:`)).toBe(true);
    expect(sealed).not.toContain(NEW);
    expect(box.state(sealed)).toBe('current');
    expect(box.open(sealed)).toBe(PLAIN);
  });

  it('sigue leyendo el formato v1 guardado antes de la rotación', () => {
    const legacy = sealV1(OLD, PLAIN);
    expect(new SecretBox(OLD).open(legacy)).toBe(PLAIN);
    const rotating = new SecretBox(NEW, OLD);
    expect(rotating.state(legacy)).toBe('legacy');
    expect(rotating.open(legacy)).toBe(PLAIN);
  });

  it('durante la rotación abre lo anterior y lo vuelve a sellar con la actual', () => {
    const before = new SecretBox(OLD).seal(PLAIN);
    const rotating = new SecretBox(NEW, OLD);
    expect(rotating.state(before)).toBe('previous');
    const after = rotating.reseal(before);
    expect(rotating.state(after)).toBe('current');
    // Ya sin la anterior, lo recifrado se sigue leyendo y lo viejo no.
    const done = new SecretBox(NEW);
    expect(done.open(after)).toBe(PLAIN);
    expect(() => done.open(before)).toThrow('secret_key_unknown');
    expect(() => done.open(sealV1(OLD, PLAIN))).toThrow('secret_key_unknown');
  });

  it('rechaza un valor alterado', () => {
    const box = new SecretBox(NEW);
    const sealed = box.seal(PLAIN);
    const raw = Buffer.from(sealed.split(':')[2]!, 'base64');
    raw.writeUInt8(raw.readUInt8(raw.length - 1) ^ 1, raw.length - 1);
    expect(() => box.open(`v2:${box.currentKeyId}:${raw.toString('base64')}`)).toThrow();
  });
});
