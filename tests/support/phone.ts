/**
 * A software phone for tests: makes and uses a passkey the way a real authenticator does
 * (ES256 key, "none" attestation), so the server's real verification runs.
 */
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

/** Authenticator data flags. */
const UP = 0x01;
const UV = 0x04;
const AT = 0x40;

export interface PhoneOptions {
  origin?: string;
  /** False: the phone answers without fingerprint, face or screen lock. */
  userVerified?: boolean;
}

export class Phone {
  readonly credentialId = randomBytes(32);
  private readonly key: KeyObject;
  private readonly publicKey: KeyObject;
  private counter = 0;

  constructor(private readonly opts: PhoneOptions = {}) {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = pair.privateKey;
    this.publicKey = pair.publicKey;
  }

  private get origin() {
    return this.opts.origin ?? "http://localhost:3000";
  }

  private authData(rpID: string, attested: boolean): Buffer {
    const flags = UP | (this.opts.userVerified === false ? 0 : UV) | (attested ? AT : 0);
    const head = Buffer.alloc(37);
    sha256(rpID).copy(head, 0);
    head[32] = flags;
    head.writeUInt32BE(++this.counter, 33);
    if (!attested) return head;
    const jwk = this.publicKey.export({ format: "jwk" });
    const cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]),
    );
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credentialId.length);
    return Buffer.concat([head, Buffer.alloc(16), len, this.credentialId, cose]);
  }

  private clientData(type: string, challenge: string) {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }),
    );
  }

  /** Answer `generateRegistrationOptions`. */
  register(options: { challenge: string; rp: { id?: string } }) {
    const authData = this.authData(options.rp.id ?? "localhost", true);
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, never>>([
        ["fmt", "none"],
        ["attStmt", new Map<string, never>()],
        ["authData", new Uint8Array(authData)],
      ]),
    );
    return {
      id: b64(this.credentialId),
      rawId: b64(this.credentialId),
      type: "public-key" as const,
      authenticatorAttachment: "platform" as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(this.clientData("webauthn.create", options.challenge)),
        attestationObject: b64(attestationObject),
        transports: ["internal" as const],
      },
    };
  }

  /** Answer `generateAuthenticationOptions`. */
  assert(options: { challenge: string; rpId?: string }) {
    const authData = this.authData(options.rpId ?? "localhost", false);
    const clientData = this.clientData("webauthn.get", options.challenge);
    const signature = createSign("sha256")
      .update(Buffer.concat([authData, sha256(clientData)]))
      .sign(this.key);
    return {
      id: b64(this.credentialId),
      rawId: b64(this.credentialId),
      type: "public-key" as const,
      authenticatorAttachment: "platform" as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientData),
        authenticatorData: b64(authData),
        signature: b64(signature),
      },
    };
  }
}

/** A tiny valid JPEG header followed by filler, for punch photos. */
export function jpeg(bytes = 4000): string {
  const data = Buffer.alloc(bytes, 0x11);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(data, 0);
  Buffer.from([0xff, 0xd9]).copy(data, bytes - 2);
  return data.toString("base64");
}
