-- People sign in with Google, Apple, a link by email or a passkey. No passwords are kept.
delete from account where "providerId" = 'credential';
drop table "twoFactor";
alter table "user" drop column "twoFactorEnabled";
-- How this session began, so the staff area can insist on a passkey.
alter table session add column method text not null default 'other';
