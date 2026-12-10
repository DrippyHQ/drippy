function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const smtpUrl = process.env.SMTP_URL || '';

export const config = {
  databaseUrl: env('DATABASE_URL', 'postgres://drippy:drippy@localhost:5432/drippy'),
  dbPoolSize: Number(env('DB_POOL_SIZE', '10')),
  port: Number(env('PORT', '3000')),
  host: env('HOST', '127.0.0.1'),
  /** Public URL of the app, used in links in emails and invites. */
  appUrl: env('APP_URL', 'http://localhost:5173'),
  /** Secure cookies need HTTPS; off for local development. */
  secureCookies: env('SECURE_COOKIES', 'false') === 'true',
  /** Built web app to serve, if any (set in the container image). */
  webDist: process.env.WEB_DIST,
  sessionDays: 30,
  /**
   * Encrypts two-factor secrets at rest (AES-256-GCM), so a database dump
   * alone does not reveal them. 32 or more random characters. Without it,
   * two-factor still works but secrets are stored unencrypted.
   */
  secretKey: process.env.DRIPPY_SECRET_KEY ?? '',
  mail: {
    /** smtp://user:pass@host:587 or smtps://…:465. Empty: emails are written to the log instead of sent. */
    smtpUrl,
    from: env('MAIL_FROM', 'Drippy <drippy@localhost>'),
  },
  /**
   * New accounts must confirm their email before they create a workspace or
   * accept an invite. On by default when email can be sent.
   */
  requireEmailVerification: env('REQUIRE_EMAIL_VERIFICATION', smtpUrl ? 'true' : 'false') === 'true',
};
