/**
 * Email behind an interface (SPEC.md Tech stack). Development and tests use the console
 * transport; production plugs in a transactional provider (DECISIONS D13).
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

const sent: Mail[] = ((globalThis as { __sentMail?: Mail[] }).__sentMail ??= []);

/** Logs the message; keeps the last 50 so tests can read links from them. */
export const consoleMailer: Mailer = {
  async send(mail) {
    sent.push(mail);
    if (sent.length > 50) sent.shift();
    console.log(
      JSON.stringify({
        level: "info",
        msg: "email (console transport)",
        to: mail.to,
        subject: mail.subject,
      }),
    );
  },
};

export function sentMail(): readonly Mail[] {
  return sent;
}

export const mailer: Mailer = consoleMailer;
