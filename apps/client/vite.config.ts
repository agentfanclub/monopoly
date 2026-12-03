import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), 'VITE_');
  const { env: processEnv } = process;
  const socketUrl = fileEnv.VITE_SOCKET_URL || processEnv.VITE_SOCKET_URL || '';

  return {
    plugins: [react()],
    define: {
      __SOCKET_URL__: JSON.stringify(socketUrl),
    },
    server: {
      port: 5173,
      proxy: {
        '/api': 'http://localhost:8080',
        '/mcp': 'http://localhost:8080',
        '/skill.md': 'http://localhost:8080',
        '/openapi.json': 'http://localhost:8080',
        '/healthz': 'http://localhost:8080',
        '/socket.io': {
          target: 'http://localhost:8080',
          ws: true,
        },
      },
    },
    build: {
      outDir: 'dist',
    },
  };
});
