import { join, resolve } from 'node:path';

/** The repository root, wherever the script is run from. Scripts must not use `process.cwd()`. */
export const ROOT = resolve(import.meta.dirname, '..', '..');
export const DASHBOARD_DIR = join(ROOT, 'dashboards');
export const FIXTURE_DIR = join(ROOT, 'public', 'data');
