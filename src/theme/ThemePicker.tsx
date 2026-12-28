/**
 * Theme picker for the app shell: the Select atom with System (follow the OS), Light, Dark and
 * High contrast. Hosts that theme the page themselves (embedded) leave it out.
 */
import { Select } from '../components/ui/select';
import { THEME_LABELS } from './choice';
import type { ThemeName } from './generated/themes';
import { useTheme } from './ThemeProvider';

const NAMES = Object.keys(THEME_LABELS) as ThemeName[];

export function ThemePicker({ disabled }: { disabled?: boolean }) {
  const { picked, setTheme } = useTheme();
  return (
    <Select
      label="Theme"
      options={NAMES.map((n) => THEME_LABELS[n])}
      value={picked ? THEME_LABELS[picked] : null}
      allLabel="System"
      disabled={disabled}
      onChange={(label) => setTheme(NAMES.find((n) => THEME_LABELS[n] === label) ?? null)}
    />
  );
}
