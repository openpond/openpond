import { compareExperiments, type verifyExperimentEvidence } from "@openpond/evals/experiments";
import type { ExperimentGraderPinSchema } from "openpond-sdk/experiments";
import type {z} from "zod";
/** Aggregate only sealed authorized evidence. Case bytes never enter the reply. */
export function experimentFeedbackSummary(input: {
  experimentId: string;
  executionManifestHash: string;
  total: number;
  graders: z.infer<typeof ExperimentGraderPinSchema>[];
  evidence: ReturnType<typeof verifyExperimentEvidence>;
}) {
  const { cases, metrics } = compareExperiments(input.evidence, input.evidence);
  const gradersByKey = new Map(input.graders.map(grader => [grader.feedbackKey, { passed: 0, graded: 0 }]));
  let passed = 0;
  let graded = 0;
  for (const item of cases) {
    let casePassed = true;
    let caseGraded = 0;
    for (const feedback of item.feedback) {
      const grader = gradersByKey.get(feedback.feedbackKey);
      if (!grader || feedback.baselinePassed === null) continue;
      grader.graded++;
      caseGraded++;
      if (feedback.baselinePassed) grader.passed++;
      else casePassed = false;
    }
    if (caseGraded > 0 && caseGraded === gradersByKey.size) {
      graded++;
      if (casePassed) passed++;
    }
  }
  const receipts = input.evidence.result.cases;
  // A missing receipt or field makes that total unknown, never zero.
  const sum = (key: "inputTokens" | "outputTokens" | "totalTokens" | "costUsd") => {
    if (!receipts.length || receipts.length !== input.total) return null;
    let total = 0;
    for (const row of receipts) {
      const amount = row.usage[key];
      if (amount == null) return null;
      total += amount;
    }
    return total;
  };
  const costUsd = sum("costUsd");
  return {
    costUsd,
    usage: {
      costUsd, inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), totalTokens: sum("totalTokens"),
    },
    experimentId: input.experimentId,
    executionManifestHash: input.executionManifestHash,
    manifest: { id: input.evidence.manifest.id, contentHash: input.evidence.manifest.contentHash },
    resultHash: input.evidence.result.contentHash,
    caseVerdicts: { passed, graded, total: input.total },
    graders: input.graders.map(grader => {
      const metric = metrics.find(item => item.feedbackKey === grader.feedbackKey);
      const mean = metric?.eligibleCount === input.total ? metric?.baseline ?? null : null;
      return {
        id: grader.id,
        name: grader.name ?? null,
        feedbackKey: grader.feedbackKey,
        release: grader.release,
        status: mean !== null ? "available" as const : "unavailable" as const,
        mean,
        count: metric?.eligibleCount ?? 0,
        total: input.total,
        verdicts: gradersByKey.get(grader.feedbackKey)!,
      };
    }),
  };
}

/** Bound retained reads across collection rows; failed reads are never cached. */
export function createFeedbackSummaryReader() {
  const cache=new Map<string,{expires:number;value:ReturnType<typeof experimentFeedbackSummary>}>();
  const pending=new Map<string,Promise<ReturnType<typeof experimentFeedbackSummary>>>();
  const waiting:Array<()=>void>=[];let active=0;
  return async(key:string,read:()=>Promise<ReturnType<typeof experimentFeedbackSummary>>)=> {
    const retained=cache.get(key);if(retained&&retained.expires>Date.now())return retained.value;
    const prior=pending.get(key);if(prior)return prior;
    const next=(async()=> {
      if(active>=4)await new Promise<void>(resolve=>waiting.push(resolve));else active++;
      try {const value=await read();cache.delete(key);cache.set(key,{value,expires:Date.now()+60_000});
        while(cache.size>100)cache.delete(cache.keys().next().value!);return value;
      } finally {const resume=waiting.shift();if(resume)resume();else active--;pending.delete(key);}
    })();pending.set(key,next);return next;
  };
}
