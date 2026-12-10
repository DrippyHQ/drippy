import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends email over SMTP when SMTP_URL is set. Without it, each email is
 * written to the log (so a self-hoster can still copy a link out of it)
 * and kept in memory for the tests.
 */
let transport: Transporter | null | undefined;
const getTransport = () => (transport ??= config.mail.smtpUrl ? nodemailer.createTransport(config.mail.smtpUrl) : null);

/** The last emails written instead of sent, newest last. Tests read this. */
export const outbox: Mail[] = [];

export const mailEnabled = () => !!config.mail.smtpUrl;

export async function sendMail(mail: Mail) {
  const t = getTransport();
  if (!t) {
    outbox.push(mail);
    if (outbox.length > 100) outbox.shift();
    if (process.env.NODE_ENV !== 'test')
      console.info(`[mail] SMTP_URL is not set, so this email was not sent.\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    return;
  }
  await t.sendMail({ from: config.mail.from, ...mail });
}

/**
 * Sends without making the request wait, and logs a failure instead of
 * failing the request: a slow or broken mail server must not break sign-up.
 */
export function sendMailInBackground(mail: Mail, log: { error: (o: unknown, m?: string) => void } = console) {
  sendMail(mail).catch((err) => log.error(err, `could not send email to ${mail.to}`));
}
