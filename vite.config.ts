import { defineConfig } from 'vitest/config';
import { loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Local development only: serve the Vercel function api/analyze.ts from the Vite dev server, so
 * `npm run dev` works with GEMINI_API_KEY in .env.local. The key stays on the server side; Vite
 * only exposes VITE_* variables to the browser.
 */
function localApi(env: Record<string, string>): Plugin {
  return {
    name: 'briefready-local-api',
    apply: 'serve',
    configureServer(server) {
      for (const key of ['GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_FALLBACK_MODEL']) {
        if (env[key] && !process.env[key]) process.env[key] = env[key];
      }
      server.middlewares.use('/api/analyze', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          const mod = (await server.ssrLoadModule('/api/analyze.ts')) as { POST: (r: Request) => Promise<Response> };
          const response = await mod.POST(
            new Request('http://localhost/api/analyze', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: Buffer.concat(chunks).toString('utf8'),
            }),
          );
          res.statusCode = response.status;
          response.headers.forEach((value, name) => res.setHeader(name, value));
          res.end(await response.text());
        } catch (e) {
          server.config.logger.error(`[api/analyze] ${e instanceof Error ? e.message : String(e)}`);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'the local AI route crashed' }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), localApi(loadEnv(mode, process.cwd(), 'GEMINI_'))],
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
}));
