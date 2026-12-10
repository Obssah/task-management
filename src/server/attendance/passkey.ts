/**
 * Passkey checks for attendance (SPEC.md §15.3, D78). A thin layer over @simplewebauthn:
 * every check requires user verification (the phone's fingerprint, face or screen lock), is
 * bound to this site, and answers one challenge.
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";

export interface Site {
  /** The site's host name: a passkey made for it works nowhere else. */
  rpID: string;
  origin: string;
}

export function site(appUrl = process.env.APP_URL ?? "http://localhost:3000"): Site {
  const url = new URL(appUrl);
  return { rpID: url.hostname, origin: url.origin };
}

export interface StoredCredential {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
}

export function registrationOptions(
  s: Site,
  user: { id: string; email: string; name: string },
  existing: readonly Pick<StoredCredential, "credentialId" | "transports">[],
) {
  return generateRegistrationOptions({
    rpName: "OrcaFlow attendance",
    rpID: s.rpID,
    userID: new TextEncoder().encode(user.id),
    userName: user.email,
    userDisplayName: user.name,
    attestationType: "none",
    // The phone itself, unlocked by its owner: not a USB key that can be handed over.
    authenticatorSelection: {
      authenticatorAttachment: "platform",
      userVerification: "required",
      residentKey: "preferred",
    },
    excludeCredentials: existing.map((c) => ({
      id: c.credentialId,
      transports: c.transports as AuthenticatorTransport[],
    })),
  });
}

export interface NewCredential extends StoredCredential {
  /** True when the passkey is synced by the phone maker's account and so can exist on more than one device. */
  synced: boolean;
}

/** The credential to store, or null if the phone's answer does not check out. */
export async function verifyRegistration(
  s: Site,
  challenge: string,
  response: unknown,
): Promise<NewCredential | null> {
  try {
    const r = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: s.origin,
      expectedRPID: s.rpID,
      requireUserVerification: true,
    });
    if (!r.verified || !r.registrationInfo) return null;
    const { credential, credentialBackedUp, credentialDeviceType } = r.registrationInfo;
    return {
      credentialId: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? [],
      synced: credentialBackedUp || credentialDeviceType === "multiDevice",
    };
  } catch {
    return null;
  }
}

export function assertionOptions(s: Site, credential: StoredCredential) {
  return generateAuthenticationOptions({
    rpID: s.rpID,
    userVerification: "required",
    allowCredentials: [
      {
        id: credential.credentialId,
        transports: credential.transports as AuthenticatorTransport[],
      },
    ],
  });
}

/** The credential's new use counter, or null if the phone's answer does not check out. */
export async function verifyAssertion(
  s: Site,
  challenge: string,
  credential: StoredCredential,
  response: unknown,
): Promise<{ counter: number } | null> {
  try {
    const r = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: s.origin,
      expectedRPID: s.rpID,
      credential: {
        id: credential.credentialId,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports as AuthenticatorTransport[],
      },
      requireUserVerification: true,
    });
    if (!r.verified || !r.authenticationInfo.userVerified) return null;
    return { counter: r.authenticationInfo.newCounter };
  } catch {
    return null;
  }
}
