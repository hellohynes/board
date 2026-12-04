import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// The card playground. Port 4179, separate from the board (4177) and its dev server (4178).
export default defineConfig({
  plugins: [vue()],
  server: { host: '127.0.0.1', port: 4179, strictPort: true, fs: { allow: ['..'] } },
});
