import { Data, Predicate, Struct } from 'effect';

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
  readonly model?: string | null;
  readonly reason: RunModelDecisionReason;
}

type NormalizedRunModelCandidate = RunModelCandidate & {
  readonly model: string;
};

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
    readonly from: {
      readonly model: string;
      readonly reason: RunModelDecisionReason;
    };
    readonly notice: string;
  };
  Unavailable: {
    readonly model: string;
    readonly reason: RunModelDecisionReason;
  };
}>;

const { Chosen, Fallback, Unavailable } = Data.taggedEnum<RunModelDecision>();

function normalizeCandidate(
  candidate: RunModelCandidate,
): NormalizedRunModelCandidate | null {
  const model = candidate.model?.trim();
  return model ? { ...candidate, model } : null;
}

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
    .map(normalizeCandidate)
    .filter(Predicate.isNotNullish)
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
  if (!primary) {
    return fallback
      ? Chosen({ model: fallback.model, reason: fallback.reason })
      : null;
  }
  if (isRunnable(primary.model)) {
    return Chosen({ model: primary.model, reason: primary.reason });
  }
  const mode = RUN_MODEL_REASONS[primary.reason];
  if (mode === 'reject' || !fallback) {
    return Unavailable({ model: primary.model, reason: primary.reason });
  }
  if (mode === 'silent') {
    return Chosen({ model: fallback.model, reason: fallback.reason });
  }
  return Fallback({
    model: fallback.model,
    reason: fallback.reason,
    from: { model: primary.model, reason: primary.reason },
    notice: `Model "${primary.model}" is not available. Using "${fallback.model}" instead.`,
  });
}
