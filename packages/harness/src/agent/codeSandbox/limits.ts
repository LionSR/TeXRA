// The QuickJS limits every guest script runs under, shared by the code
// sandbox host and its worker. This module holds numbers only, so the worker
// bundle stays free of the host-side WASM bytes.

/** All the memory a script's QuickJS may take, its own state included. */
export const QUICKJS_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
export const QUICKJS_STACK_LIMIT_BYTES = 1 * 1024 * 1024;
/** Most operations one script may have outstanding at once. */
export const MAX_FANOUT = 4096;
/** Most characters their inputs and section titles may hold in all. They wait
 *  outside the guest's heap, whose limit does not count them, so they get as
 *  much again. */
export const MAX_OUTSTANDING_TEXT = QUICKJS_MEMORY_LIMIT_BYTES;
/**
 * Total time guest code may run across every step, apart from the wall
 * clock. A loop that never yields would otherwise hold its thread until the
 * whole-run deadline; waiting on the host is not guest time and never counts.
 */
export const GUEST_CPU_BUDGET_MS = 30_000;
/** The run-log tail a script result keeps: its last lines, each one line. */
export const RUN_LOG_MAX_LINES = 80;
export const RUN_LOG_MAX_LINE_LENGTH = 500;
