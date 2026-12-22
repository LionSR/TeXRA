/**
 * Schema definitions for the settings view's profile page.
 *
 * Outbound: Backend → Frontend (the `profile` page of the host state)
 */
import { Schema } from 'effect';
import { API_KEY_PROVIDER_IDS, CredentialOriginSchema } from '@texra-ai/llm';

// ============================================================
// Data schemas
// ============================================================

/**
 * A native configuration toggle surfaced in a provider's expanded settings:
 * one Models tab control (a catalog row placed on the tab, `settingSurfaces.ts`
 * `surfaces.model`) with its runtime `value`.
 */
const ProviderSettingSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  description: Schema.String,
  link: Schema.optional(
    Schema.Struct({ url: Schema.String, label: Schema.String }),
  ),
  value: Schema.Boolean,
});
export type ProviderSetting = typeof ProviderSettingSchema.Type;

const ProviderKeyStatusSchema = Schema.Struct({
  provider: Schema.Literals(API_KEY_PROVIDER_IDS),
  displayName: Schema.String,
  /** The page that issues this provider's keys, on its region's platform. */
  keyUrl: Schema.String,
  status: CredentialOriginSchema,
  /** The provider's endpoint setting; null when it has none to set. */
  customEndpoint: Schema.NullOr(Schema.String),
  providerSettings: Schema.Array(ProviderSettingSchema),
});
export type ProviderKeyStatus = typeof ProviderKeyStatusSchema.Type;

// ============================================================
// The profile page
// ============================================================

/** The provider keys the profile lists. */
export const ProfilePageSchema = Schema.Array(ProviderKeyStatusSchema);
