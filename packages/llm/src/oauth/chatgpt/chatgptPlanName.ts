/**
 * Display names for the ChatGPT plans a sign-in can name, keyed by the
 * `chatgpt_plan_type` claim. An unlisted plan has no name, so a tier OpenAI
 * adds reads as a ChatGPT subscription and never as a raw wire word.
 */
const CHATGPT_PLAN_NAMES: Readonly<Record<string, string>> = Object.freeze({
  free: 'Free',
  plus: 'Plus',
  pro: 'Pro',
  team: 'Team',
  business: 'Business',
  edu: 'Edu',
  enterprise: 'Enterprise',
});

/** The display name of the ChatGPT plan a `chatgpt_plan_type` claim names, or
 *  undefined when it names none we know. */
export function chatgptPlanName(
  planType: string | undefined,
): string | undefined {
  return CHATGPT_PLAN_NAMES[planType?.trim().toLowerCase() ?? ''];
}
