import { defineConfig } from 'vite';

const pokerServer = { target: 'http://127.0.0.1:3001', changeOrigin: false };

export default defineConfig({
  server: {
    proxy: {
      '/api': pokerServer,
      '/health': pokerServer,
      '/socket.io': { ...pokerServer, ws: true },
    },
  },
});
