import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

export default defineConfig({
  site: 'https://telriot.github.io',
  base: '/nagano-cube',
  integrations: [react()],
});
