import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Cifrado simétrico de secretos guardados en la base (certificados y ticket de ARCA, credenciales
 * de pago, secretos de webhooks): AES-256-GCM con claves derivadas de las variables de entorno.
 *
 * Llavero de rotación (docs/09 §7):
 * - se sella siempre con la clave **actual**;
 * - se abre con la actual o con la **anterior** (`*_SECRET_KEY_PREVIOUS`), que sólo se acepta para
 *   leer mientras dura la rotación. `ops:reseal` pasa lo guardado a la actual.
 *
 * Formatos:
 * - `v2:<kid>:` + base64(iv · tag · texto cifrado). `kid` identifica la clave sin revelarla.
 * - `v1:` + base64(…): formato anterior a la rotación, sin `kid`. Se sigue leyendo.
 */

interface Key {
  id: string;
  bytes: Buffer;
}

const IV = 12;
const TAG = 16;

function derive(secret: string): Key {
  const bytes = createHash('sha256').update(secret, 'utf8').digest();
  // Huella pública de la clave: no permite recuperarla (hash de su derivación, con dominio propio).
  const id = createHash('sha256').update('commerce-secret-box:kid:').update(bytes).digest('hex');
  return { id: id.slice(0, 16), bytes };
}

export type SealState = 'current' | 'previous' | 'legacy';

export class SecretBox {
  private readonly current: Key;
  private readonly previous?: Key;

  constructor(currentSecret: string, previousSecret?: string) {
    this.current = derive(currentSecret);
    if (previousSecret) {
      const previous = derive(previousSecret);
      if (previous.id !== this.current.id) this.previous = previous;
    }
  }

  /** Huella de la clave actual (para informes; no es secreta). */
  get currentKeyId(): string {
    return this.current.id;
  }

  seal(plain: string): string {
    const iv = randomBytes(IV);
    const cipher = createCipheriv('aes-256-gcm', this.current.bytes, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const raw = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
    return `v2:${this.current.id}:${raw}`;
  }

  open(sealed: string): string {
    if (sealed.startsWith('v2:')) {
      const sep = sealed.indexOf(':', 3);
      if (sep < 0) throw new Error('secret_format');
      const key = this.keyById(sealed.slice(3, sep));
      if (!key) throw new Error('secret_key_unknown');
      return decrypt(key, sealed.slice(sep + 1));
    }
    if (sealed.startsWith('v1:')) {
      // Sin `kid`: la etiqueta de autenticación de GCM indica cuál de las claves es la correcta.
      for (const key of this.keys()) {
        try {
          return decrypt(key, sealed.slice(3));
        } catch {
          // probar la siguiente
        }
      }
      throw new Error('secret_key_unknown');
    }
    throw new Error('secret_format');
  }

  /** Con qué clave está sellado un valor, sin abrirlo (salvo `v1`, que no lo dice). */
  state(sealed: string): SealState {
    if (sealed.startsWith('v2:')) {
      const id = sealed.slice(3, sealed.indexOf(':', 3));
      return id === this.current.id ? 'current' : 'previous';
    }
    return 'legacy';
  }

  /** Vuelve a sellar con la clave actual. Falla si ninguna clave del llavero lo abre. */
  reseal(sealed: string): string {
    return this.seal(this.open(sealed));
  }

  private keyById(id: string): Key | undefined {
    return this.keys().find((k) => k.id === id);
  }

  private keys(): Key[] {
    return this.previous ? [this.current, this.previous] : [this.current];
  }
}

function decrypt(key: Key, base64: string): string {
  const raw = Buffer.from(base64, 'base64');
  if (raw.length < IV + TAG) throw new Error('secret_format');
  const decipher = createDecipheriv('aes-256-gcm', key.bytes, raw.subarray(0, IV));
  decipher.setAuthTag(raw.subarray(IV, IV + TAG));
  return Buffer.concat([decipher.update(raw.subarray(IV + TAG)), decipher.final()]).toString(
    'utf8',
  );
}
