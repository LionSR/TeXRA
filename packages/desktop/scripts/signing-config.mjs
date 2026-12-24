// Names the Electron Builder config the installer job packages with:
//
//   node packages/desktop/scripts/signing-config.mjs <mac|win>
//
// With every credential of the platform set it is the signed config, with
// none the unsigned one. Some but not all is a mistake and fails, as does any
// missing one when TEXRA_REQUIRE_DESKTOP_SIGNING is 1.
import { appendFileSync } from 'node:fs';
import process from 'node:process';

const CREDENTIALS = {
  mac: [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'APPLE_API_KEY',
    'APPLE_API_KEY_ID',
    'APPLE_API_ISSUER',
  ],
  win: [
    'TEXRA_WINDOWS_AZURE_TRUSTED_SIGNING_PUBLISHER_NAME',
    'TEXRA_WINDOWS_AZURE_TRUSTED_SIGNING_ENDPOINT',
    'TEXRA_WINDOWS_AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME',
    'TEXRA_WINDOWS_AZURE_TRUSTED_SIGNING_ACCOUNT_NAME',
    'AZURE_TENANT_ID',
    'AZURE_CLIENT_ID',
    'AZURE_CLIENT_SECRET',
  ],
};

const names = CREDENTIALS[process.argv[2]];
if (!names) throw new Error('Usage: signing-config.mjs <mac|win>');

const missing = names.filter((name) => !process.env[name]);
const signed = missing.length === 0;
const required = process.env.TEXRA_REQUIRE_DESKTOP_SIGNING === '1';
if (!signed && (required || missing.length < names.length)) {
  console.error(
    `Desktop signing is incomplete. Missing: ${missing.join(', ')}`,
  );
  process.exit(1);
}

console.log(signed ? 'Signing this build.' : 'Packaging unsigned.');
if (process.env.GITHUB_OUTPUT) {
  const config = signed
    ? 'electron-builder.signed.config.mjs'
    : 'electron-builder.yml';
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `signed=${signed}\nelectron_builder_config=${config}\n`,
  );
}
