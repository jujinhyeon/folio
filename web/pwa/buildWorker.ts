import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build, type Manifest, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

export function offlineReaderWorker(): Plugin {
  let output: string;
  return {
    name: 'folio-offline-reader',
    apply: 'build',
    configResolved(config) {
      output = path.resolve(config.root, config.build.outDir);
    },
    writeBundle: {
      order: 'post',
      async handler() {
        const [html, manifestJson, worker] = await Promise.all([
          readFile(path.join(output, 'offline.html'), 'utf8'),
          readFile(path.join(output, 'assets/manifest.json'), 'utf8'),
          readFile(new URL('./worker.js', import.meta.url), 'utf8'),
        ]);
        const manifest: Manifest = JSON.parse(manifestJson);
        const seen = new Set<string>();
        const files = new Set<string>();
        function collect(key: string, dynamic: boolean) {
          if (seen.has(key)) return;
          seen.add(key);
          const chunk = manifest[key];
          for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(file);
          for (const dependency of [...(chunk.imports ?? []), ...(dynamic ? chunk.dynamicImports ?? [] : [])]) collect(dependency, dynamic);
        }
        collect('offline.html', true);
        const required = new Set(files);
        collect('index.html', false);
        const shell: Record<string, string> = {};
        const assets: Record<string, string> = {};
        for (const file of [...files].sort()) {
          const bytes = await readFile(path.join(output, file));
          (required.has(file) ? assets : shell)['/' + file] = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
        }
        const background = await build({
          configFile: false, publicDir: false, logLevel: 'silent',
          resolve: { conditions: ['worker', 'module', 'browser', 'production'] },
          build: {
            write: false, target: 'es2022',
            lib: { entry: fileURLToPath(new URL('./background.ts', import.meta.url)), name: 'FolioBackground', formats: ['iife'] },
          },
        });
        const result = Array.isArray(background) ? background[0] : background;
        if (!('output' in result)) throw new Error('Missing background worker');
        const runtime = result.output[0].code;
        const version = createHash('sha256').update(html).update(JSON.stringify({ assets, shell })).digest('hex');
        await writeFile(path.join(output, 'sw.js'), 'const READER = ' + JSON.stringify({ version, html, assets, shell }) + ';\n' + worker + '\n' + runtime);
      },
    },
  };
}
