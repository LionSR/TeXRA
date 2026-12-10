/**
 * Fires on meaningful progress of a child run, as the phrase its awaiting
 * call shows after the child's name: the model's first call (`started`), a
 * proposed plan and each completed turn's tally.
 */
export type SubagentProgressNotify = (phrase: string) => void;
