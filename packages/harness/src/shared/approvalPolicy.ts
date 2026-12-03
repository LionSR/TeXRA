import { Result, Schema, SchemaGetter } from 'effect';

/** The project's approval policies: `ask` asks a person before a gated
 *  operation, `yolo` approves it. */
export const APPROVAL_POLICIES = Object.freeze(['ask', 'yolo'] as const);
/** One of {@link APPROVAL_POLICIES}, as stored. */
export const ApprovalPolicySchema = Schema.Literals(APPROVAL_POLICIES);
/** One of {@link APPROVAL_POLICIES}. */
export type ApprovalPolicy = typeof ApprovalPolicySchema.Type;
/**
 * The tolerant input form of {@link ApprovalPolicySchema}: the one place
 * a hand-written spelling (` Yolo `) is trimmed and lowercased before the
 * enum. Reached only through {@link parseApprovalPolicy}, which every
 * reader of typed-in text — the app's `<NAMESPACE>_APPROVAL_POLICY`, `--approval-policy`,
 * `/approval`, the settings dropdown — calls. Persisted config values keep the
 * strict enum: the `approvalPolicy` catalog row validates the stored
 * value for every host and warns when it no longer parses, and the
 * dropdown's options are derived from that same literal list.
 */
const ApprovalPolicyInputSchema = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((raw) => raw.trim().toLowerCase()),
    encode: SchemaGetter.passthrough(),
  }),
  Schema.decodeTo(ApprovalPolicySchema),
);
/** What a project that set no policy runs under: its agents' commands and
 *  edits run without asking. A person narrows it to `ask`. */
export const APPROVAL_POLICY_DEFAULT: ApprovalPolicy = 'yolo';
/** A typed-in policy, trimmed and lowercased, or `undefined` when it is
 *  neither `ask` nor `yolo`. */
export function parseApprovalPolicy(input: string): ApprovalPolicy | undefined {
  const parsed = Schema.decodeUnknownResult(ApprovalPolicyInputSchema)(input);
  return Result.getOrUndefined(parsed);
}
