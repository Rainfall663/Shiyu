import 'reflect-metadata';
import { createNestApp } from './bootstrap.js';

const app = await createNestApp();
await app.listen(Number(process.env.API_PORT || 3000), process.env.API_HOST || '127.0.0.1');
