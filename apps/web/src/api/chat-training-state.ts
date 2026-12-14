import { TrainingStateResponseSchema } from "@openpond/contracts/training";

export { TrainingStateResponseSchema };
export const ChatTrainingStateSchema = TrainingStateResponseSchema.pick({ sources: true, creations: true });
