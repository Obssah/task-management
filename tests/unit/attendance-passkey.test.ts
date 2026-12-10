/** SPEC.md §15.3: a passkey check is bound to this site, one challenge and user verification. */
import { describe, expect, it } from "vitest";
import {
  assertionOptions,
  registrationOptions,
  site,
  verifyAssertion,
  verifyRegistration,
  type StoredCredential,
} from "@/server/attendance/passkey";
import { Phone } from "../support/phone";

const SITE = site("http://localhost:3000");
const USER = {
  id: "0f0e0d0c-0b0a-4908-8706-050403020100",
  email: "sara@example.com",
  name: "Sara",
};

async function registered(phone = new Phone()) {
  const options = await registrationOptions(SITE, USER, []);
  const made = await verifyRegistration(SITE, options.challenge, phone.register(options));
  if (!made) throw new Error("registration failed");
  return { phone, credential: made as StoredCredential };
}

describe("attendance passkeys", () => {
  it("reads the site from APP_URL", () => {
    expect(site("https://orcaflow.example.com/some/path")).toEqual({
      rpID: "orcaflow.example.com",
      origin: "https://orcaflow.example.com",
    });
  });

  it("asks for the phone itself with user verification, and excludes known phones", async () => {
    const options = await registrationOptions(SITE, USER, [
      { credentialId: "abc", transports: ["internal"] },
    ]);
    expect(options.authenticatorSelection).toMatchObject({
      authenticatorAttachment: "platform",
      userVerification: "required",
    });
    expect(options.rp.id).toBe("localhost");
    expect(options.excludeCredentials).toEqual([
      expect.objectContaining({ id: "abc", transports: ["internal"] }),
    ]);
  });

  it("registers a phone and then accepts its answer to a challenge", async () => {
    const { phone, credential } = await registered();
    expect(credential.credentialId).toBe(phone.credentialId.toString("base64url"));
    expect(credential.transports).toEqual(["internal"]);
    const options = await assertionOptions(SITE, credential);
    expect(options.userVerification).toBe("required");
    const ok = await verifyAssertion(SITE, options.challenge, credential, phone.assert(options));
    expect(ok?.counter).toBeGreaterThan(credential.counter);
  });

  it("refuses a registration for another challenge, another site, or without verification", async () => {
    const options = await registrationOptions(SITE, USER, []);
    const phone = new Phone();
    expect(await verifyRegistration(SITE, "another-challenge", phone.register(options))).toBeNull();
    expect(
      await verifyRegistration(
        SITE,
        options.challenge,
        new Phone({ origin: "https://evil.example" }).register(options),
      ),
    ).toBeNull();
    expect(
      await verifyRegistration(
        SITE,
        options.challenge,
        new Phone({ userVerified: false }).register(options),
      ),
    ).toBeNull();
    expect(await verifyRegistration(SITE, options.challenge, { nonsense: true })).toBeNull();
  });

  it("refuses an answer from another phone, to another challenge, or replayed", async () => {
    const { phone, credential } = await registered();
    const options = await assertionOptions(SITE, credential);

    // A colleague's phone answering with its own key.
    const other = new Phone();
    const forged = {
      ...other.assert(options),
      id: credential.credentialId,
      rawId: credential.credentialId,
    };
    expect(await verifyAssertion(SITE, options.challenge, credential, forged)).toBeNull();

    const answer = phone.assert(options);
    expect(await verifyAssertion(SITE, "another-challenge", credential, answer)).toBeNull();

    const first = await verifyAssertion(SITE, options.challenge, credential, answer);
    expect(first).not.toBeNull();
    // The same answer again, against the stored counter: a replay.
    expect(
      await verifyAssertion(
        SITE,
        options.challenge,
        { ...credential, counter: first!.counter },
        answer,
      ),
    ).toBeNull();
    expect(await verifyAssertion(SITE, options.challenge, credential, null)).toBeNull();
  });

  it("refuses an answer given without fingerprint, face or screen lock", async () => {
    // The passkey was made properly; later the phone answers without verifying its owner.
    const { phone, credential } = await registered();
    (phone as unknown as { opts: { userVerified: boolean } }).opts.userVerified = false;
    const options = await assertionOptions(SITE, credential);
    expect(
      await verifyAssertion(SITE, options.challenge, credential, phone.assert(options)),
    ).toBeNull();
  });
});
