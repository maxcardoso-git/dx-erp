import { useTheme, type ThemePreference } from './theme';

export function ThemeSelect() {
  const [preference, setPreference] = useTheme();
  return (
    <label className="flex items-center gap-2 text-control font-semibold">
      Tema
      <select
        value={preference}
        onChange={(event) => setPreference(event.target.value as ThemePreference)}
        className="min-h-11 rounded-control border border-control-border bg-surface px-3 text-base font-normal"
      >
        <option value="claro">Claro</option>
        <option value="escuro">Escuro</option>
        <option value="sistema">Do sistema</option>
      </select>
    </label>
  );
}
