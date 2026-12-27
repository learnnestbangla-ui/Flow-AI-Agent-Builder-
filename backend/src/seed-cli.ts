import { createStore } from './store.js';
import { seedDb } from './seed.js';
const store = await createStore(() => seedDb() as any);
await store.reset(() => seedDb() as any);
console.log('[seed] demo workspace reset via', store.kind);
process.exit(0);
