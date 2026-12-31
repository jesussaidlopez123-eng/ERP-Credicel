import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import { googleSheetProxyPlugin } from './src/lib/googleSheetProxy';
import payjoyHandler from './api/payjoy';
import operatorsHandler from './api/operators';
import whatsappHandler from './api/whatsapp';
import whatsappWebhook from './api/whatsapp-webhook';

const payjoyPlugin = {
  name: 'payjoy-api',
  configureServer(server: { middlewares: { use: (fn: any) => void } }) {
    server.middlewares.use((req: any, res: any, next: () => void) => {
      const route = (req.url || '').split('?')[0];
      if (route === '/api/payjoy') void payjoyHandler(req, res);
      else if (route === '/api/operators') void operatorsHandler(req, res);
      else if (route === '/api/whatsapp') void whatsappHandler(req, res);
      else if (route === '/api/whatsapp-webhook') void whatsappWebhook(req, res);
      else next();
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
