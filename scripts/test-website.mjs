import { createServer } from 'node:http';
import { readFile, stat, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, extname, sep } from 'node:path';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { publishedVersion as version } from '../website/content.mjs';

const root = resolve('website/dist');
// electron-builder uses platform-specific architecture names in artifact macros.
const repo = 'https://github.com/mr-lexus/RuntimeHell';
const downloadBase = `${repo}/releases/download/v${version}/`;
const expectedDownloads = ['win-x64.exe', 'mac-arm64.dmg', 'mac-arm64.zip', 'mac-x64.dmg', 'mac-x64.zip', 'linux-x86_64.AppImage', 'linux-amd64.deb']
  .map((platform) => `${downloadBase}RuntimeHell-${version}-${platform}`);
const output = resolve('.rhbuild/website');
await mkdir(output, { recursive: true });
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (!path.startsWith('/RuntimeHell/')) { response.writeHead(404).end(); return; }
    let file = resolve(root, path.slice('/RuntimeHell/'.length));
    if (file !== root && !file.startsWith(root + sep)) { response.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
    const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[extname(file)] ?? 'text/plain';
    response.writeHead(200, { 'Content-Type': type }).end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}/RuntimeHell/`;
const profile = await mkdtemp(resolve(tmpdir(), 'rh-site-qa-'));
const entry = resolve('scripts/website-preview.cjs');
let browser;
try {
  browser = await electron.launch({ args: [entry, `--user-data-dir=${join(profile, 'normal')}`] });
  const page = await browser.firstWindow();
  for (const lang of ['en', 'ru']) {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width > 700 ? 1000 : 844 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      page.removeAllListeners('pageerror');
      page.removeAllListeners('response');
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
      await page.goto(base + (lang === 'ru' ? 'ru/' : ''), { waitUntil: 'networkidle' });
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      assert.equal(await page.locator('h1').count(), 1);
      assert.equal(await page.locator('.download-card').count(), 4);
      assert.deepEqual(await page.locator('.download-card a').evaluateAll((links) => links.map((link) => link.href)), expectedDownloads);
      const downloadLabels = await page.locator('.download-card a[aria-label]').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
      assert.equal(new Set(downloadLabels).size, 7);
      assert.equal(await page.locator('.download-links a').getAttribute('href'), downloadBase + 'SHA256SUMS.txt');
      assert.equal(await page.locator('#release .release-notes').getAttribute('href'), `${repo}/releases/tag/v${version}`);
      assert.ok((await page.locator('#release h2').innerText()).includes(`v${version}`));
      assert.equal(await page.locator('.release-highlights li').count(), 3);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${lang}/${width}: horizontal overflow`);
      for (const image of await page.locator('img[src]').all()) {
        await image.scrollIntoViewIfNeeded();
        await image.evaluate((element) => element.decode());
      }
      await page.locator('.hero-screen [data-lightbox]').click();
      await page.locator('dialog[open]').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await page.locator('summary').first().click();
      assert.equal(await page.locator('details[open]').count(), 1);
      for (const link of await page.locator('a[href^="#"]').all()) {
        const href = await link.getAttribute('href');
        assert.equal(await page.locator(href).count(), 1, `missing ${href}`);
      }
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: resolve(output, `${lang}-${width}.png`), fullPage: true });
      assert.deepEqual(errors, []);
      const other = lang === 'en' ? 'ru' : 'en';
      await page.locator(`.languages a[lang="${other}"]`).click();
      assert.equal(await page.locator('html').getAttribute('lang'), other);
    }
  }
  const noJs = await electron.launch({ args: [entry, '--no-js', `--user-data-dir=${join(profile, 'no-js')}`] });
  try {
    const fallback = await noJs.firstWindow();
    await fallback.goto(base);
    assert.equal(await fallback.locator('h1').isVisible(), true);
    assert.deepEqual(await fallback.locator('.download-card a:visible').evaluateAll((links) => links.map((link) => link.href)), expectedDownloads);
  } finally { await noJs.close(); }
  console.log('PASS: EN/RU, desktop/mobile, assets, no overflow, downloads, anchors, language switch, screenshot dialog, keyboard Escape, FAQ and no-JS fallback.');
  console.log(`Visual QA: ${output}`);
} finally {
  server.close();
  try { await browser?.close(); }
  finally { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
