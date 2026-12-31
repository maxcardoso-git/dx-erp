// Escreve na saída o OpenAPI, de onde sai o cliente da Web. Uso: npm run openapi
import { createApp, type IdentityServices } from './app.js';

// As rotas são só descritas, nunca chamadas: nada aqui precisa de banco nem de chave.
const app = createApp({ isReady: async () => false, identity: {} as IdentityServices });
await app.ready();
console.log(JSON.stringify(app.swagger(), null, 2));
await app.close();
