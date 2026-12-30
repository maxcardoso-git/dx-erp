import { SystemStatus } from '../features/status/SystemStatus';
import { ThemeSelect } from './ThemeSelect';

export function App() {
  return (
    <>
      <header className="border-b border-divider bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
          <p className="font-heading text-section font-semibold text-title">
            Supply <span className="text-control text-muted">DXCA Tech</span>
          </p>
          <ThemeSelect />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <SystemStatus />
      </main>
    </>
  );
}
