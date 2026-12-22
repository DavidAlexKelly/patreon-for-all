-- Tables owned by Better Auth. Column names must stay as they are.
create table "user" (id text primary key, name text not null, email text not null unique, "emailVerified" boolean not null, image text,
  "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now(), "twoFactorEnabled" boolean);
create table session (id text primary key, "expiresAt" timestamptz not null, token text not null unique, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null,
  "ipAddress" text, "userAgent" text, "userId" text not null references "user" (id) on delete cascade);
create table account (id text primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" (id) on delete cascade,
  "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, scope text, password text,
  "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null);
create table verification (id text primary key, identifier text not null, value text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
create table "twoFactor" (id text primary key, secret text not null, "backupCodes" text not null, "userId" text not null references "user" (id) on delete cascade,
  verified boolean, "failedVerificationCount" integer, "lockedUntil" timestamptz);
create table passkey (id text primary key, name text, "publicKey" text not null, "userId" text not null references "user" (id) on delete cascade, "credentialID" text not null, counter integer not null,
  "deviceType" text not null, "backedUp" boolean not null, transports text, "createdAt" timestamptz, aaguid text);
create table "rateLimit" (id text primary key, key text not null unique, count integer not null, "lastRequest" bigint not null);
create index on session ("userId");
create index on account ("userId");
create index on verification (identifier);
create index on "twoFactor" ("userId");
create index on passkey ("userId");
create index on passkey ("credentialID");
