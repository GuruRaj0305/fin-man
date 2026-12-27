import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from './app';
import type { Env } from './types';

const app = createApp(env as Env);
app.listen(3000);
export default httpServerHandler({ port: 3000 });
