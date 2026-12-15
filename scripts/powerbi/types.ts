/** Internal intermediate representation (IR) types for the Power BI (.pbip) importer. */
import type { FieldType } from '../../src/spec/schema';

export interface PbipPaths {
  pbipFile: string;
  projectName: string;
  reportDir: string;
  semanticModelDir: string;
}

export interface PbirPosition {
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
}

export type PbirProjectionKind =
  'Column' | 'Measure' | 'Aggregation' | 'Arithmetic' | 'NativeVisualCalculation' | 'Other';

export interface PbirProjection {
  bucket: string;
  kind: PbirProjectionKind;
  entity?: string;
  property?: string;
  queryRef: string;
  nativeQueryRef?: string;
  displayName?: string;
  aggregationFn?: number;
}

export interface PbirVisual {
  id: string;
  visualType: string;
  title?: string;
  isHidden: boolean;
  isGroup: boolean;
  position: PbirPosition;
  projections: PbirProjection[];
  singleSelect?: boolean;
}

export interface PbirPage {
  id: string;
  displayName: string;
  width: number;
  height: number;
  isTooltip: boolean;
  isHidden: boolean;
  visuals: PbirVisual[];
}

export type TmdlDataType =
  | 'string'
  | 'int64'
  | 'double'
  | 'dateTime'
  | 'decimal'
  | 'boolean'
  | 'binary'
  | 'variant'
  | 'unknown';

export interface TmdlColumn {
  name: string;
  table: string;
  dataType: TmdlDataType;
  formatString?: string;
  summarizeBy?: string;
  sourceColumn?: string;
  isHidden: boolean;
  isKey: boolean;
}

export interface TmdlMeasure {
  name: string;
  table: string;
  expression: string;
  formatString?: string;
  hasDynamicFormat: boolean;
  displayFolder?: string;
  isHidden: boolean;
}

export interface TmdlTable {
  name: string;
  isHidden: boolean;
  isPrivate: boolean;
  isCalculationGroup: boolean;
  columns: Map<string, TmdlColumn>;
  measures: Map<string, TmdlMeasure>;
}

export interface TmdlRelationship {
  name: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  isActive: boolean;
  fromCardinality: 'one' | 'many';
  toCardinality: 'one' | 'many';
  crossFilteringBehavior: 'oneDirection' | 'bothDirections' | 'automatic';
}

export interface TmdlModel {
  culture: string;
  tables: Map<string, TmdlTable>;
  relationships: TmdlRelationship[];
}

export type AggregateOp = 'sum' | 'mean' | 'min' | 'max' | 'count' | 'distinct';

/** What a Power BI aggregate asks for: `count` counts rows, `count-values` non-blank values. */
export type SourceAggregate = AggregateOp | 'count-values';

/** One hop of a join that matches at most one row: `fromColumn` → `toTable[toColumn]`. */
export interface JoinStep {
  fromColumn: string;
  toTable: string;
  toColumn: string;
}

export type DaxClassification =
  | {
      kind: 'placeholder';
      reason: string;
    }
  | {
      kind: 'simple';
      table: string;
      column: string;
      aggregate: SourceAggregate;
    }
  | {
      kind: 'unit-scaled';
      table: string;
      column: string;
      aggregate: SourceAggregate;
      reason: string;
    }
  | {
      kind: 'complex';
      reason: string;
      expression: string;
      tracedTable?: string;
      tracedColumn?: string;
    };

export interface ReportEntry {
  category: 'visual' | 'slicer' | 'measure' | 'layout' | 'format' | 'dataset';
  source: string;
  target?: string;
  detail: string;
}

export interface ImportReport {
  sourcePbip: string;
  pageId: string;
  pageName: string;
  canvas: { width: number; height: number };
  dashboardId: string;
  mapped: ReportEntry[];
  approximated: ReportEntry[];
  skipped: ReportEntry[];
  validationErrors: string[];
}

export interface DatasetColumnSpec {
  field: string;
  type: FieldType;
  sourceTable: string;
  sourceColumn: string;
  formatString?: string;
  isPlaceholderMeasure?: boolean;
  signed?: boolean;
  /**
   * Set for a COUNT, to the source column's type: the field is 1 where the source cell holds a
   * valid value, else null, so its sum is the count.
   */
  countsValuesOf?: FieldType;
  /** A panel counts this field's distinct values, so blanks need a note. */
  countedDistinct?: boolean;
}
