import nodemailer, { type Transporter } from 'nodemailer';
import { IS_PRODUCTION, SMTP } from '../env';

/**
 * Sends the site's few emails (verify address, reset password, report alerts). SMTP so any
 * provider works. Without SMTP_HOST: dev prints the message to the log (links included, so
 * the flows can be tried locally); production logs that it could not send.
 */
let transporter: Transporter | null = null;
if (SMTP.host) {
  transporter = nodemailer.createTransport({
    host: SMTP.host,
    port: SMTP.port,
    secure: SMTP.port === 465,
    auth: SMTP.user ? { user: SMTP.user, pass: SMTP.pass } : undefined,
    // Don't hang a request on a slow mail server.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

export function mailConfigured(): boolean {
  return transporter !== null;
}

export interface Mail {
  to: string;
  subject: string;
  /** Plain text; kept simple so it reads the same in every mail client. */
  text: string;
}

/** Send, never throwing: a mail failure must not break the request that triggered it. */
export async function sendMail(mail: Mail): Promise<boolean> {
  if (!transporter) {
    if (IS_PRODUCTION) console.warn(`[mail] not configured — could not send "${mail.subject}"`);
    else console.log(`[mail] (dev, not sent) to=${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n[mail] ---`);
    return false;
  }
  try {
    await transporter.sendMail({ from: SMTP.from, to: mail.to, subject: mail.subject, text: mail.text });
    return true;
  } catch (e) {
    console.error('[mail] send failed:', e instanceof Error ? e.message : e);
    return false;
  }
}
