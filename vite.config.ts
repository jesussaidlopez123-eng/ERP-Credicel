import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import { googleSheetProxyPlugin } from './src/lib/googleSheetProxy';
import payjoyHandler from './api/payjoy';

const payjoyPlugin = {
  name: 'payjoy-api',
  configureServer(server: { middlewares: { use: (fn: any) => void } }) {
    server.middlewares.use((req: any, res: any, next: () => void) => {
      if ((req.url || '').split('?')[0] !== '/api/payjoy') return next();
      void payjoyHandler(req, res);
    });
  }
};

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), googleSheetProxyPlugin(), payjoyPlugin],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 43127,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
