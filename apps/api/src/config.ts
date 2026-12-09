function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const config = {
  databaseUrl: env('DATABASE_URL', 'postgres://drippy:drippy@localhost:5432/drippy'),
  dbPoolSize: Number(env('DB_POOL_SIZE', '10')),
  port: Number(env('PORT', '3000')),
  host: env('HOST', '0.0.0.0'),
  /** Public URL of the app, used in invite links. */
  appUrl: env('APP_URL', 'http://localhost:5173'),
  /** Secure cookies need HTTPS; off for local development. */
  secureCookies: env('SECURE_COOKIES', 'false') === 'true',
  /** Built web app to serve, if any (set in the container image). */
  webDist: process.env.WEB_DIST,
  sessionDays: 30,
  s3: {
    endpoint: process.env.S3_ENDPOINT,
    bucket: process.env.S3_BUCKET,
  },
};
