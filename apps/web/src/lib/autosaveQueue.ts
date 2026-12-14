import { ApiRequestError } from "./api";
import type { Question } from "../types";

export type FailedSave = { question: Question; message: string };

export type FlushResult = {
  /** Ids the server accepted. */
  saved: string[];
  /**
   * Rejected before sending (over a limit) or by the server (a 4xx). These are NOT re-queued
   * automatically: retrying the same payload cannot succeed, so the editor keeps them local,
   * shows the reason and waits for an edit or the Retry button. This is what stops autosave looping.
   */
  failed: Map<string, FailedSave>;
  /** Network failure: this question and everything after it stay queued for the next online flush. */
  requeue: Question[];
};

/**
 * Sends one batch of edited questions. A rejected question never blocks the ones after it
 * (previously the first failure threw and every later edit stayed unsaved behind it).
 */
export async function flushBatch(
  batch: Question[],
  deps: {
    save: (question: Question) => Promise<unknown>;
    /** Returns a message when the question must not be sent, else null. */
    validate: (question: Question) => string | null;
    describe: (err: unknown, question: Question) => string;
  },
): Promise<FlushResult> {
  const result: FlushResult = { saved: [], failed: new Map(), requeue: [] };
  for (let i = 0; i < batch.length; i++) {
    const question = batch[i]!;
    const problem = deps.validate(question);
    if (problem) {
      result.failed.set(question.id, { question, message: problem });
      continue;
    }
    try {
      await deps.save(question);
      result.saved.push(question.id);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        result.failed.set(question.id, { question, message: deps.describe(err, question) });
        continue;
      }
      result.requeue.push(...batch.slice(i));
      break;
    }
  }
  return result;
}
