// Dev only (npm run dev, port 4178): serves the Vue page with hot reload and sends the board's own routes to the board server on 4177.
// The board itself is the built page (npm run build, then server.mjs serves next/dist on 4177); do not leave this running.
// The board server only answers requests whose Host and Origin are its own (lib/origin.mjs), so the proxy rewrites both.
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const UPSTREAM = process.env.BOARD_UPSTREAM || 'http://127.0.0.1:4177';
const viaBoard = {
  target: UPSTREAM,
  changeOrigin: true, // Host becomes the board's own
  configure(proxy) {
    proxy.on('proxyReq', (proxyReq, req) => { if (req.headers.origin) proxyReq.setHeader('origin', UPSTREAM); });
  },
};

export default defineConfig({
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 4178,
    strictPort: true,
    proxy: { '/api': viaBoard, '/inbox': viaBoard }, // /api/events is the live stream (SSE) and passes through unbuffered
  },
});
