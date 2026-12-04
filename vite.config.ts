import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function swPrecachePlugin(): Plugin {
  return {
    name: 'vk4-sw-precache',
    apply: 'build',
    writeBundle(options) {
      const outDir = options.dir || 'dist';
      const assetsDir = path.join(outDir, 'assets');
      const assetUrls: string[] = [];
      if (fs.existsSync(assetsDir)) {
        for (const entry of fs.readdirSync(assetsDir)) {
          assetUrls.push(`./assets/${entry}`);
        }
      }
      const cacheName = `vk4-viewer-${Date.now()}`;
      const coreAssets = [
        './',
        './index.html',
        './manifest.webmanifest',
        './icon.svg',
        ...assetUrls,
      ];
      const swContent = `const CACHE_NAME = '${cacheName}';
const CORE_ASSETS = ${JSON.stringify(coreAssets, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vk4-viewer-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html', { ignoreSearch: true, cacheName: CACHE_NAME }))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { cacheName: CACHE_NAME }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});
`;
      fs.writeFileSync(path.join(outDir, 'sw.js'), swContent, 'utf8');
    },
  };
}

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === 'singlefile';
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      ...(isSingleFile ? [viteSingleFile()] : [swPrecachePlugin()]),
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
