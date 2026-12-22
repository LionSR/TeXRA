/**
 * What a live view may draw, as its sandbox hands it to the page: a tree of
 * these nodes in JSON, decoded once (`viewRealm.ts`). The view's code wrote
 * it, so a node is data the page draws with its own controls, never markup.
 */

import { Schema } from 'effect';

/** The number of the function a control calls with its new value. */
const Handler = Schema.optionalKey(Schema.Int);
const Label = Schema.optionalKey(Schema.String);
const Range = Schema.Tuple([Schema.Finite, Schema.Finite]);

const PlotSeriesSchema = Schema.Struct({
  label: Label,
  /** A `null` height is a gap: the function has no finite value there. */
  points: Schema.Array(
    Schema.Tuple([Schema.Finite, Schema.NullOr(Schema.Finite)]),
  ),
});
export type PlotSeries = typeof PlotSeriesSchema.Type;

const PlotAreaSchema = Schema.Struct({
  tag: Schema.Literal('PlotArea'),
  x: Schema.optionalKey(Range),
  y: Schema.optionalKey(Range),
  xLabel: Label,
  yLabel: Label,
  lines: Schema.Array(PlotSeriesSchema),
  dots: Schema.Array(PlotSeriesSchema),
});
export type PlotArea = typeof PlotAreaSchema.Type;

const LeafSchema = Schema.Union([
  Schema.String,
  Schema.Struct({ tag: Schema.Literal('Markdown'), text: Schema.String }),
  Schema.Struct({
    tag: Schema.Literal('Slider'),
    label: Label,
    min: Schema.Finite,
    max: Schema.Finite,
    step: Schema.optionalKey(Schema.Finite),
    value: Schema.Finite,
    onChange: Handler,
  }),
  Schema.Struct({
    tag: Schema.Literal('Select'),
    label: Label,
    options: Schema.Array(Schema.String),
    value: Schema.String,
    onChange: Handler,
  }),
  Schema.Struct({
    tag: Schema.Literal('Switch'),
    label: Label,
    checked: Schema.Boolean,
    onChange: Handler,
  }),
  Schema.Struct({
    tag: Schema.Literal('Button'),
    children: Schema.Array(Schema.String),
    onClick: Handler,
  }),
  PlotAreaSchema,
]);

export type ViewNode =
  | typeof LeafSchema.Type
  | {
      readonly tag: 'Column' | 'Row';
      readonly children: readonly ViewNode[];
    };

const ViewNodeSchema: Schema.Codec<ViewNode, unknown> = Schema.Union([
  LeafSchema,
  Schema.Struct({
    tag: Schema.Literals(['Column', 'Row']),
    children: Schema.Array(Schema.suspend(() => ViewNodeSchema)),
  }),
]);

/** One rendering of a view, from the JSON text its sandbox writes. */
export const ViewTreeSchema = Schema.fromJsonString(
  Schema.Array(ViewNodeSchema),
);
