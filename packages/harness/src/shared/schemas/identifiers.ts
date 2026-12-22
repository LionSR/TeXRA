import { Schema } from 'effect';

/**
 * The one id a run has: minted once at launch, assigned
 * at `run.start`, and the key of every fact about that run. Hex, 12 chars
 * as minted; a caller may bring a longer one, a UUID or a digest. It names
 * the run's directory, so it is lower case, which a file system that
 * ignores case cannot confuse, and short enough for a file name. Branded so
 * a string that was never minted as a run id cannot be passed for one.
 */
export const RunIdSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f][-0-9a-f]{5,63}$/),
).pipe(Schema.brand('RunId'));
/** A run's id ({@link RunIdSchema}). */
export type RunId = typeof RunIdSchema.Type;
/** Whether a string is a run id, as {@link RunIdSchema} reads it. */
export const isRunId = Schema.is(RunIdSchema);

/** Mint a run id: 12 lowercase hex chars (48 bits of entropy), the first
 *  digits of a random UUID, every one of which is random. The one minting
 *  site, so the brand is applied here and nowhere downstream. Any other
 *  random id is `crypto.randomUUID()`. */
export function generateRunId(): RunId {
  // cast: this is a minting site; the value is 12 hex digits by construction.
  return crypto.randomUUID().replaceAll('-', '').slice(0, 12) as RunId;
}

/**
 * A plugin fact's name, `plugin/kind`: the key of every map of a run's facts
 * (`RunView.facts`, its rows' `facts`, the plugins' fact kinds). Built only
 * by {@link factName}, so no reader spells the grammar; the stored kind of a
 * `plugin.fact` row is `plugin.fact/` and this name.
 */
export const FactNameSchema = Schema.String.pipe(Schema.brand('FactName'));
/** {@link FactNameSchema}'s value. */
export type FactName = typeof FactNameSchema.Type;

/** The name of the fact kind `plugin` declares as `kind`. */
export const factName = (fact: {
  readonly plugin: string;
  readonly kind: string;
}): FactName =>
  Schema.decodeUnknownSync(FactNameSchema)(`${fact.plugin}/${fact.kind}`);

/** A content address: the sha256 of a value's canonical JSON. */
export const Sha256Schema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/),
);
