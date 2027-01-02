import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from './app';
import type { Env } from './types';

const app = createApp(env as Env);
app.listen(3000);
const server = httpServerHandler({ port: 3000 });
export default {
  fetch(request, bindings, ctx) {
    if (!bindings.ADDITIONAL_APP_ORIGIN) return server.fetch!(request, bindings, ctx);
    // Service bindings preserve the public URL but may supply an internal Host.
    const forwarded = new Request<unknown, IncomingRequestCfProperties>(request);
    forwarded.headers.set('Host', new URL(request.url).host);
    return server.fetch!(forwarded, bindings, ctx);
  },
} satisfies ExportedHandler<Env>;
