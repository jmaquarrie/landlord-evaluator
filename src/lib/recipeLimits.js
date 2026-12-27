// Sizes a recipe has to fit, shared by the builder, the server and outside agents.
/** Steps in one recipe, counting the approvals added before each message. */
export const MAX_STEPS = 60;
/** People or things one "For each" step can work through. */
export const MAX_LIST = 50;
/** Times one step can run again when a recipe goes back to it. */
export const MAX_PASSES = 100;
