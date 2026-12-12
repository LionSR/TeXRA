/**
 * The approval policy in the user's words. Each policy's label and
 * description, and the order selectors list them in, are the setting row's
 * (`APPROVAL_POLICY_SETTING.choices`), so `/config`, `/approval` and the
 * settings view list the same choices; this file words the lines around
 * them.
 */
import { Record as EffectRecord } from 'effect';

import {
  APPROVAL_POLICY_SETTING,
  type ApprovalPolicy,
} from '@texra-ai/worldline/schemas';

const choices = APPROVAL_POLICY_SETTING.choices;

/** The policies as a selector lists them, typed by policy. */
export const APPROVAL_POLICY_OPTIONS = Object.freeze(
  EffectRecord.keys(choices).map((value) =>
    Object.freeze({ value, ...choices[value] }),
  ),
);

/** The policy's user-facing name, the same on every surface. */
export function approvalPolicyLabel(policy: ApprovalPolicy): string {
  return choices[policy].label;
}

export function formatApprovalPolicy(policy: ApprovalPolicy): string {
  return choices[policy].description;
}

/** The line that states a policy and whose it is: the project's stored
 *  policy, or the one this chat was launched with (`/approval`). */
export const APPROVAL_POLICY_LINE = Object.freeze({
  project: (policy: ApprovalPolicy) =>
    `Project approval policy: ${formatApprovalPolicy(policy)}`,
  chat: (policy: ApprovalPolicy) =>
    `Approval mode: ${formatApprovalPolicy(policy)}`,
});
