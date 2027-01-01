import { Data, Struct } from 'effect';

/** Where a run's model may come from, highest precedence first (the
 *  table's order is the precedence), and what happens when that candidate
 *  cannot run: a model a person named is refused; a configured or
 *  remembered one falls back with a notice; a default falls back silently.
 *  The one table of both. */
const RUN_MODEL_REASONS = {
  'explicit-override': 'reject',
  environment: 'reject',
  'command-config': 'notice',
  history: 'notice',
  'parent-run': 'notice',
  'builtin-default': 'silent',
  'access-list-default': 'silent',
} as const satisfies Record<string, 'reject' | 'notice' | 'silent'>;

/** Where a candidate model came from, which decides its precedence. */
export type RunModelDecisionReason = keyof typeof RUN_MODEL_REASONS;

const PRECEDENCE = Struct.keys(RUN_MODEL_REASONS);

/** One place a run's model may come from; an empty `model` is skipped. */
export interface RunModelCandidate {
  readonly model: string | null | undefined;
  readonly reason: RunModelDecisionReason;
}

/**
 * The model a run takes and why. `Fallback` runs another model than the one
 * its candidate named and carries the sentence that tells the person;
 * `Unavailable` names the candidate that cannot run and has nothing to fall
 * back to. A caller matches every case.
 */
export type RunModelDecision = Data.TaggedEnum<{
  Chosen: {
    readonly model: string;
    readonly reason: RunModelDecisionReason;
  };
  Fallback: {
    readonly model: string;
    readonly reason: RunModelDecisionReason;
    /** The model that was asked for and is not available. */
    readonly from: string;
    readonly notice: string;
  };
  Unavailable: {
    readonly model: string;
    readonly reason: RunModelDecisionReason;
  };
}>;

const { Chosen, Fallback, Unavailable } = Data.taggedEnum<RunModelDecision>();

/**
 * A run's model from its candidates: the highest-precedence one decides
 * alone, and when `isRunnable` refuses it, the access-list default replaces
 * it, with a notice or silently, unless a person named it. `null` when no
 * candidate names a model.
 */
export function decideRunModel(
  candidates: readonly RunModelCandidate[],
  isRunnable: (model: string) => boolean = () => true,
): RunModelDecision | null {
  const ordered = candidates
    .flatMap(({ model, reason }) => {
      const named = model?.trim();
      return named ? [{ model: named, reason }] : [];
    })
    .toSorted(
      (left, right) =>
        PRECEDENCE.indexOf(left.reason) - PRECEDENCE.indexOf(right.reason),
    );
  const fallback = ordered.find(
    (candidate) =>
      candidate.reason === 'access-list-default' && isRunnable(candidate.model),
  );
  // The highest-precedence candidate that is not the access-list default
  // decides alone; the access-list default is only ever the fallback.
  const primary = ordered.find(
    (candidate) => candidate.reason !== 'access-list-default',
  );
  if (!primary) return fallback ? Chosen(fallback) : null;
  if (isRunnable(primary.model)) return Chosen(primary);
  const mode = RUN_MODEL_REASONS[primary.reason];
  if (mode === 'reject' || !fallback) return Unavailable(primary);
  if (mode === 'silent') return Chosen(fallback);
  return Fallback({
    ...fallback,
    from: primary.model,
    notice: `Model "${primary.model}" is not available. Using "${fallback.model}" instead.`,
  });
}
