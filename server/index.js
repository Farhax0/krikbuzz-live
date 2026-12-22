// Local and container entry point. On Vercel, api/server.js is used instead.
import path from 'node:path';
import express from 'express';
import { app, server, useErrors } from './app.js';
import { config } from './config.js';
import { init } from './db.js';

const dist = path.resolve(import.meta.dirname, '../dist');
app.use(express.static(dist));
app.get('/{*path}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
useErrors();
await init();
server.listen(config.port, () => console.log(`Krikbuzz Live on http://localhost:${config.port}`));
