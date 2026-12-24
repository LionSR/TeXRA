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

const ProviderKeyStatusSchema = Schema.Struct({
  provider: Schema.String,
  displayName: Schema.String,
  /** The page that issues this provider's keys, on its region's platform. */
  keyUrl: Schema.String,
  status: CredentialOriginSchema,
});
export type ProviderKeyStatus = typeof ProviderKeyStatusSchema.Type;

// ============================================================
// The profile page
// ============================================================

/** The provider keys the profile lists. */
export const ProfilePageSchema = Schema.Array(ProviderKeyStatusSchema);
