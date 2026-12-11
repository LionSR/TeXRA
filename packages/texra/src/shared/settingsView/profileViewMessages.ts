/**
 * Schema definitions for the settings view's profile page.
 *
 * Outbound: Backend → Frontend (the `profile` page of the host state)
 */
import { Schema } from 'effect';
import { CredentialOriginSchema } from '@texra-ai/llm';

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
  warning: Schema.optional(Schema.String),
  link: Schema.optional(
    Schema.Struct({ url: Schema.String, label: Schema.String }),
  ),
  value: Schema.Boolean,
});
export type ProviderSetting = typeof ProviderSettingSchema.Type;

const ProviderKeyStatusSchema = Schema.Struct({
  provider: Schema.String,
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
// Outbound message schemas (backend → frontend)
// ============================================================

/** The provider keys the profile lists. */
export const ProfilePageSchema = Schema.Array(ProviderKeyStatusSchema);
