import nodemailer, { Transporter } from 'nodemailer';
import { env, isEmailConfigured } from '../config/env';

export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
}

let cachedTransporter: Transporter | null = null;
let hasWarned = false;

function getTransporter(): Transporter {
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      // 465 is the conventional implicit-TLS port; everything else (587,
      // 25, ...) uses STARTTLS instead. Same convention nodemailer's own
      // docs recommend rather than requiring a separate env var for it.
      secure: env.smtpPort === 465,
      auth: { user: env.smtpUser, pass: env.smtpPass },
    });
  }
  return cachedTransporter;
}

/**
 * Sends one email, best-effort. Mirrors sendPushToUser's graceful-degrade
 * shape: if SMTP isn't configured (see isEmailConfigured()), this logs and
 * no-ops instead of throwing — a weekly digest failing to send must never
 * take down the cron job or any request path that (indirectly) calls it.
 * Errors from the actual send are caught and logged, never rethrown, for
 * the same reason.
 */
export async function sendEmail(payload: EmailPayload): Promise<void> {
  if (!isEmailConfigured()) {
    if (!hasWarned) {
      hasWarned = true;
      // eslint-disable-next-line no-console
      console.warn(
        '[email] WARNING: SMTP_HOST/SMTP_USER/SMTP_PASS are not set. Email delivery is disabled ' +
          '(sendEmail() is a no-op) until configured.'
      );
    }
    return;
  }

  try {
    await getTransporter().sendMail({
      from: env.smtpFrom,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[email] Failed to send email:', (error as Error).message);
  }
}
