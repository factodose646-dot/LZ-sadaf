import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'local-audio-manifest',
        configureServer(server) {
          server.middlewares.use('/audio/manifest.json', (_req, res) => {
            const audioDir = path.resolve(__dirname, 'public/audio');
            let files: string[] = [];
            try {
              if (fs.existsSync(audioDir)) {
                files = fs
                  .readdirSync(audioDir)
                  .filter((name) => /\.(ogg|mp3)$/i.test(name));
              }
            } catch {
              files = [];
            }
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({files}));
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const audioDir = path.resolve(__dirname, 'public/audio');
          const distAudioDir = path.resolve(__dirname, 'dist/audio');
          let files: string[] = [];
          try {
            if (fs.existsSync(audioDir)) {
              files = fs
                .readdirSync(audioDir)
                .filter((name) => /\.(ogg|mp3)$/i.test(name));
            }
            if (fs.existsSync(path.resolve(__dirname, 'dist'))) {
              fs.mkdirSync(distAudioDir, {recursive: true});
              fs.writeFileSync(
                path.join(distAudioDir, 'manifest.json'),
                JSON.stringify({files}, null, 2)
              );
            }
          } catch {
            // Ignore filesystem write issues
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
