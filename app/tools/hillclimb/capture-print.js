// Screenshots of the Print tab for design-hillclimb: demo badge, fixed clock, two phone sizes.
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  const manifest = { screen: 'Print tab (home)', images: [] };
  for (const vp of [{ w: 390, h: 844, tag: 'phone' }, { w: 360, h: 740, tag: 'small' }]) {
    const p = await b.newPage({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1 });
    await p.clock.install({ time: new Date('2026-12-28T10:30:00') }); await p.clock.resume();
    await p.goto('http://localhost:8765/', { waitUntil: 'networkidle' });
    await p.waitForTimeout(2000);
    await p.getByText('Look around with a demo badge').click();
    await p.waitForTimeout(12000);
    // dismiss nothing; scroll the main list in steps
    const steps = vp.tag === 'phone' ? 4 : 1;
    for (let i = 0; i < steps; i++) {
      const name = `${vp.tag}-${String(i + 1).padStart(2, '0')}.png`;
      await p.screenshot({ path: `${out}/${name}` });
      manifest.images.push({ file: name, state: i === 0 ? 'opened, top of the tab' : `scrolled down, part ${i + 1}`, language: 'English', theme: 'light (only theme)', window: `${vp.w}x${vp.h} phone`, shows: 'Print tab of a phone that just added a demo badge with nothing printed yet' });
      await p.mouse.move(vp.w / 2, vp.h / 2);
      await p.mouse.wheel(0, vp.h * 0.7);
      await p.waitForTimeout(2500);
    }
    await p.close();
  }
  fs.writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
  await b.close();
})();
