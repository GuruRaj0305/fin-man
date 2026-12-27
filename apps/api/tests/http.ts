import supertest from 'supertest';
import { createApp } from '../src/app';
import type { Env } from '../src/types';

// Keep the fetch-style assertions while sending requests through Express's HTTP stack.
export async function request(
  input: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  env: Env,
): Promise<Response> {
  const url = new URL(input);
  const method = (init.method ?? 'GET').toLowerCase();
  if (!['get', 'head', 'post', 'put', 'patch', 'delete', 'options'].includes(method))
    throw new Error(`Unsupported test method: ${method}`);
  const agent = supertest(createApp(env));
  const pending = agent[method as 'get' | 'head' | 'post' | 'put' | 'patch' | 'delete' | 'options'](
    `${url.pathname}${url.search}`,
  ).set(init.headers ?? {});
  if (init.body !== undefined) pending.send(init.body);
  const response = await pending;
  const headers = new Headers();
  for (const [key, value] of Object.entries(response.headers)) {
    if (Array.isArray(value)) value.forEach((part) => headers.append(key, part));
    else if (value !== undefined) headers.set(key, String(value));
  }
  return new Response(method === 'head' || response.status === 204 ? null : response.text, {
    status: response.status,
    headers,
  });
}
