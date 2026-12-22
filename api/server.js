// Vercel entry point: one function serves the REST API and the /ws upgrade.
import { server, useErrors } from '../server/app.js';

useErrors();
export default server;
