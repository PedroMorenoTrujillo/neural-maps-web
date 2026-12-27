import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const modules = new URL('../dist/', import.meta.url);

export function browserCoverage(directory) {
  if (!directory) return undefined;
  const core = new URL('./', import.meta.resolve('@neural-maps/core'));
  const reports = [];
  const mapUrl = /^(?:\/maps\/)([a-z\d_/-]+\.js)$/i;
  const coreUrl = /^(?:\/core\/)([a-z\d_/-]+\.js)$/i;
  const imports = { '@neural-maps/core': '/core/index.js' };
  const { exports } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const [subpath, entry] of Object.entries(exports)) {
    if (entry.import?.startsWith('./dist/')) {
      const specifier = subpath === '.' ? '@neural-maps/web' : '@neural-maps/web/' + subpath.slice(2);
      imports[specifier] = '/maps/' + entry.import.slice('./dist/'.length);
    }
  }
  const importMap = '<script type="importmap">' + JSON.stringify({ imports }) + '</script>';
  async function asset(path) {
    const mapFile = mapUrl.exec(path)?.[1];
    const coreFile = coreUrl.exec(path)?.[1];
    if (mapFile) return readFile(new URL(mapFile, modules));
    if (coreFile) return readFile(new URL(coreFile, core));
    return undefined;
  }
  return {
    importMap,
    asset,
    external: ['@neural-maps/web', '@neural-maps/web/*', '@neural-maps/core'],
    document(markup) {
      const module = markup.indexOf('<script type="module"');
      if (module === -1) throw new Error('Coverage fixture requires a module script');
      return markup.slice(0, module) + importMap + markup.slice(module);
    },
    async start(page, origin) {
      if (origin) {
        await page.route(url => url.origin === origin && Boolean(mapUrl.test(url.pathname) || coreUrl.test(url.pathname)), async route => {
          const path = new URL(route.request().url()).pathname;
          await route.fulfill({ status: 200, contentType: 'text/javascript', body: await asset(path) });
        });
      }
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
    },
    async stop(page) {
      const entries = await page.coverage.stopJSCoverage();
      const result = [];
      for (const { url, scriptId, source, functions } of entries) {
        if (!url) continue;
        const path = new URL(url).pathname;
        const mapFile = mapUrl.exec(path)?.[1];
        const coreFile = coreUrl.exec(path)?.[1];
        if (!mapFile && !coreFile) continue;
        const disk = mapFile ? new URL(mapFile, modules) : new URL(coreFile, core);
        if (source !== await readFile(disk, 'utf8')) throw new Error('Browser coverage source mismatch for ' + path);
        result.push({ url: disk.href, scriptId, functions });
      }
      if (!result.some(entry => entry.url.startsWith(modules.href))) throw new Error('Chromium no instrumentó módulos de Maps Web');
      reports.push(result);
    },
    async write() {
      await mkdir(directory, { recursive: true });
      for (const [index, result] of reports.entries()) {
        await writeFile(join(directory, `coverage-chromium-${process.pid}-${index}.json`), JSON.stringify({ result }));
      }
    },
  };
}
