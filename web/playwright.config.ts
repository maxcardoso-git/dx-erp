import { defineConfig } from '@playwright/test';

const baseURL = 'http://localhost:4173';

export default defineConfig({
  testDir: 'tests/browser',
  use: { baseURL, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', screenshot: 'only-on-failure' },
  projects: [
    { name: 'computador', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'celular', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  // A Web montada, como vai na imagem. O Backend é simulado em cada teste.
  webServer: { command: 'npm run build && npx vite preview --port 4173 --strictPort', url: baseURL },
});
