import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === 'singlefile';
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      ...(isSingleFile ? [viteSingleFile()] : []),
    ],
    define: {
      __SINGLE_FILE_BUILD__: JSON.stringify(isSingleFile),
    },
    worker: {
      format: 'es',
    },
    build: {
      outDir: isSingleFile ? 'dist-single' : 'dist',
      emptyOutDir: true,
      assetsInlineLimit: isSingleFile ? 100000000 : 4096,
      rollupOptions: isSingleFile
        ? undefined
        : {
            output: {
              manualChunks: {
                three: ['three'],
              },
            },
          },
    },
  };
});
