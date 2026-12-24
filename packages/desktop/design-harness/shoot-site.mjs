// Takes the website's pictures of the app (docs/public/app) from the `site-*`
// scenes, light and dark, one per beat: with the harness's Vite server
// running, node design-harness/shoot-site.mjs [scene…]
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve(import.meta.dirname, '../../../docs/public/app');
mkdirSync(out, { recursive: true });
// How many beats each scene has, the rows to open in it, in order, and, where
// they are not the usual ones, its scene, its only step and its height.
const SCENES = {
  society: { beats: 5, open: [/Show \d+ more/] },
  script: { beats: 4, open: ['Worked for', 'GPT proves, Grok refutes'] },
  tidy: { beats: 5 },
  agents: { beats: 4 },
  approve: { beats: 1, step: 9 },
  first: { beats: 4 },
  lean: { beats: 1, step: 9 },
  subscriptions: {
    beats: 1,
    scene: 'settings-subscriptions',
    height: 872,
  },
};
const only = process.argv.slice(2);
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });

async function shoot(
  name,
  { beats, open = [], scene = `site-${name}`, step: fixed, height },
  colorScheme,
) {
  const page = await browser.newPage({
    viewport: { width: 1300, height: 900 },
    deviceScaleFactor: 2,
    colorScheme,
    timezoneId: 'Asia/Shanghai',
  });
  // Beside the scenes' timestamps, as in shoot.mjs.
  await page.clock.setFixedTime(10_000_000);
  page.on('pageerror', (e) => console.error(name, e.message));
  for (let step = 1; step <= beats; step++) {
    await page.goto(
      `http://localhost:5178/?scene=${scene}&step=${fixed ?? step}`,
      {
        waitUntil: 'networkidle',
      },
    );
    await page.locator('#frame').waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    for (const text of open) {
      const row = page.locator('progress-app').getByText(text).first();
      if (await row.count()) await row.click({ timeout: 2000 });
      await page.waitForTimeout(250);
    }
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    const box = await page.locator('#frame').boundingBox();
    const png = await page.screenshot({
      clip: { ...box, height: height ?? box.height },
    });
    const webp = await page.evaluate(async (data) => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
      );
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      const blob = await canvas.convertToBlob({
        type: 'image/webp',
        quality: 0.85,
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }, png.toString('base64'));
    writeFileSync(
      resolve(out, `${name}-${step}-${colorScheme}.webp`),
      Uint8Array.from(webp),
    );
  }
  await page.close();
}

await Promise.all(
  Object.entries(SCENES)
    .filter(([name]) => !only.length || only.includes(name))
    .flatMap(([name, scene]) =>
      ['light', 'dark'].map((scheme) => shoot(name, scene, scheme)),
    ),
);
await browser.close();
