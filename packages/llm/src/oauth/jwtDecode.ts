/**
 * Unverified JWT payload helpers for subscription OAuth (display claims /
 * proactive refresh only — never authorization decisions).
 *
 * Tokens are assumed to come from the provider token endpoint over TLS; we
 * decode the middle segment and validate through a schema at the boundary.
 */
import { Effect, Option, Schema, Struct } from 'effect';
import type { SubscriptionTokenResponse } from './subscriptionCoordinator.js';

/**
 * An optional field of a provider's reply where a value of another shape
 * reads as absent instead of failing the whole reply. For display claims and
 * hints only: a field the flow cannot continue without stays strict.
 */
export const absentWhenInvalid = <S extends Schema.Top>(schema: S) =>
  Schema.optional(schema).pipe(
    Schema.catchDecoding(() => Effect.succeed(Option.some(undefined))),
  );

/** Non-empty string claim; any other shape degrades to undefined. */
export const NonEmptyJwtClaim = absentWhenInvalid(Schema.NonEmptyString);

/** An access token's life when neither its grant nor the token states one. */
const DEFAULT_EXPIRES_IN_SEC = 3600;

const ExpiryClaimSchema = Schema.Struct({
  exp: absentWhenInvalid(Schema.Finite),
});

/**
 * When an access token expires, in ms since epoch: the earlier of the
 * grant's `expires_in`, counted from `nowMs`, and the token's own `exp`.
 */
export function tokenExpiry(
  grant: {
    readonly access_token: string;
    readonly expires_in?: number | null | undefined;
  },
  nowMs: number,
): number {
  const exp = decodeClaims(grant.access_token, ExpiryClaimSchema)?.exp;
  const granted =
    grant.expires_in ??
    (exp === undefined ? DEFAULT_EXPIRES_IN_SEC : Number.POSITIVE_INFINITY);
  return Math.min(
    nowMs + granted * 1000,
    exp === undefined ? Number.POSITIVE_INFINITY : Math.trunc(exp) * 1000,
  );
}

/**
 * Decode a JWT's middle base64url segment as JSON and parse it with `schema`.
 * Undefined on any structural or schema failure; never throws.
 */
function decodeClaims<T>(
  token: string,
  schema: Schema.Codec<T, unknown>,
): T | undefined {
  const claims = /^[^.]*\.([^.]*)\.[^.]*$/.exec(token)?.[1];
  if (claims === undefined) return undefined;
  return Option.getOrUndefined(
    Schema.decodeUnknownOption(Schema.fromJsonString(schema))(
      Buffer.from(claims, 'base64url').toString('utf-8'),
    ),
  );
}

/**
 * The claims of a grant's two tokens, from the ID token first, field by
 * field. A token that does not decode states none.
 */
export function grantClaims<T extends object>(
  tokens: SubscriptionTokenResponse,
  schema: Schema.Codec<T, unknown>,
): Partial<T> {
  const claims: Partial<T> = { ...decodeClaims(tokens.access_token, schema) };
  const id: Partial<T> = decodeClaims(tokens.id_token ?? '', schema) ?? {};
  for (const claim of Struct.keys(id))
    claims[claim] = id[claim] ?? claims[claim];
  return claims;
}
