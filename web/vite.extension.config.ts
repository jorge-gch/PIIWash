import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const extensionRoot = path.resolve(repoRoot, 'extension');
const extensionOutDir = path.resolve(extensionRoot, 'dist');

/**
 * Copies the Manifest V3 descriptor and local PNG icons into `extension/dist/`
 * so the folder can be loaded directly as an unpacked extension in Chrome/Edge/Firefox.
 */
function copyExtensionManifestAndIcons(): Plugin {
  return {
    name: 'piiwash-extension-assets',
    apply: 'build',
    closeBundle() {
      fs.mkdirSync(extensionOutDir, { recursive: true });
      fs.copyFileSync(
        path.join(extensionRoot, 'manifest.json'),
        path.join(extensionOutDir, 'manifest.json'),
      );

      const iconsOut = path.join(extensionOutDir, 'icons');
      fs.mkdirSync(iconsOut, { recursive: true });
      for (const file of ['icon-192.png', 'icon-512.png']) {
        fs.copyFileSync(
          path.join(__dirname, 'public/icons', file),
          path.join(iconsOut, file),
        );
      }
    },
  };
}

export default defineConfig({
  root: __dirname,
  publicDir: false,
  base: './',
  plugins: [react(), tailwindcss(), copyExtensionManifestAndIcons()],
  build: {
    outDir: extensionOutDir,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: path.join(__dirname, 'popup.html'),
      },
    },
  },
});
