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
  storage: {
    /** Where attachments live: a folder (default) or an S3-compatible bucket when S3_BUCKET is set. */
    dir: env('STORAGE_DIR', './data/files'),
    s3: {
      bucket: process.env.S3_BUCKET || '',
      region: env('S3_REGION', 'us-east-1'),
      /** For S3-compatible services (R2, MinIO, Spaces…); empty for AWS. */
      endpoint: process.env.S3_ENDPOINT || '',
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
      /** MinIO and some others need path-style URLs. */
      forcePathStyle: env('S3_FORCE_PATH_STYLE', 'false') === 'true',
    },
    maxUploadMb: Number(env('MAX_UPLOAD_MB', '25')),
  },
  /** Sign in with Google: an OAuth client from Google Cloud Console. Off unless both are set. */
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  },
  webhooks: {
    /**
     * Whether webhooks may point at private and local addresses (10.x,
     * 192.168.x, localhost…). Fine on your own server, where n8n may sit next
     * to Drippy; turn it off on a shared, multi-tenant server.
     */
    allowPrivate: env('WEBHOOK_ALLOW_PRIVATE', 'true') === 'true',
    timeoutMs: 10_000,
  },
  /**
   * New accounts must confirm their email before they create a workspace or
   * accept an invite. On by default when email can be sent.
   */
  requireEmailVerification: env('REQUIRE_EMAIL_VERIFICATION', smtpUrl ? 'true' : 'false') === 'true',
};
