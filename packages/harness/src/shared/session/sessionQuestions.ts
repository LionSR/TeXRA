/**
 * The shape of a session's questions: whether anyone here can answer one,
 * and those waiting on a person here. Built by `sessionQuestions`
 * (`agent/runtime/waitingQuestions.ts`); its tag is `Questions`
 * (`shared/session/runHistory.ts`).
 */

import type {
  RequestDecision,
  RunId,
  UserQuestionRequest,
} from '@shared/schemas';
import type { Effect } from 'effect';

/**
 * The questions the runs held here wait on a person for. A waiting question
 * lives in this process alone ({@link ask}), as in Codex and opencode:
 * nothing of it is stored, so a call that was waiting when its process
 * exited asks again only if it runs again.
 */
export interface SessionQuestions {
  /**
   * Whether anyone here can answer: an attached host with an answer handler
   * can, one that says it cannot ask cannot, and otherwise the session's open
   * says (`answeredFromView`).
   */
  readonly answerable: boolean;
  /**
   * Put the questions of run `runId` to a person, and wait for the answer:
   * they get a fresh id, and the session view lists them until they are
   * answered or their asker is interrupted. Denied where nobody can answer.
   */
  ask(
    runId: RunId,
    request: UserQuestionRequest,
  ): Effect.Effect<RequestDecision>;
  /**
   * Give the questions waiting under `requestId` of `runId` their answer:
   * false when none waits under that id, or one was given already.
   */
  answer(
    runId: RunId,
    requestId: string,
    decision: RequestDecision,
  ): Effect.Effect<boolean>;
}
