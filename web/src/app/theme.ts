import { useEffect, useState } from 'react';

export type ThemePreference = 'claro' | 'escuro' | 'sistema';

const STORAGE_KEY = 'supply:tema';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'escuro' || saved === 'sistema' ? saved : 'claro';
  } catch {
    return 'claro';
  }
}

function savePreference(preference: ThemePreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Sem armazenamento, a escolha vale até fechar a página.
  }
}

export function useTheme(): [ThemePreference, (preference: ThemePreference) => void] {
  const [preference, setPreference] = useState(readPreference);

  useEffect(() => {
    const system = matchMedia(DARK_QUERY);
    const apply = (): void => {
      const dark = preference === 'escuro' || (preference === 'sistema' && system.matches);
      document.documentElement.dataset['theme'] = dark ? 'dark' : 'light';
    };
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [preference]);

  return [
    preference,
    (next) => {
      savePreference(next);
      setPreference(next);
    },
  ];
}
