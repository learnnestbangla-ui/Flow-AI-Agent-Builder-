import { createStore } from './store.js';
import { seedDb } from './seed.js';
import { buildApp } from './app.js';
import { config, validateRuntimeConfig } from './config.js';

validateRuntimeConfig();
const store = await createStore(() => seedDb() as any);
const { app } = await buildApp(store);
await app.listen({ port: config.port, host: config.host });
console.log(`[flowpro] API listening on http://${config.host}:${config.port} (store=${store.kind}, demo=${config.demoMode})`);
