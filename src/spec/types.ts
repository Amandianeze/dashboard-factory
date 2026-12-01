/** Convenience type exports derived from the Zod schema. Never hand-write spec types. */
import type { z } from 'zod';
import type {
  DashboardSpec as DashboardSpecSchema,
  D3Panel as D3PanelSchema,
  FlintPanel as FlintPanelSchema,
  TablePanel as TablePanelSchema,
  KpiPanel as KpiPanelSchema,
  PlotlyPanel as PlotlyPanelSchema,
  VegaLitePanel as VegaLitePanelSchema,
} from './schema';

export type {
  DashboardSpec,
  DatasetSpec,
  FieldType,
  FilterSpec,
  InteractionSpec,
  PanelSpec,
  Renderer,
} from './schema';
/** A spec as written in YAML, before defaults (empty `filters`, `interactions`) are filled in. */
export type DashboardSpecInput = z.input<typeof DashboardSpecSchema>;
export type KpiPanel = z.infer<typeof KpiPanelSchema>;
export type VegaLitePanel = z.infer<typeof VegaLitePanelSchema>;
export type D3Panel = z.infer<typeof D3PanelSchema>;
export type PlotlyPanel = z.infer<typeof PlotlyPanelSchema>;
export type FlintPanel = z.infer<typeof FlintPanelSchema>;
export type TablePanel = z.infer<typeof TablePanelSchema>;
