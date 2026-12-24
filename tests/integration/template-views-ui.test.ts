import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { runElectron } from './electron-runner';

// Builder and Lista edit one draft: real React, React Flow and dnd-kit in Electron.
it.skipIf(process.platform === 'linux' && !process.env.DISPLAY)(
  'Builder e Lista modificano lo stesso draft, con selezione, storia e drag condivisi',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cash-template-views-'));
    try {
      await build({
        entryPoints: ['tests/fixtures/template-views-ui.tsx'],
        outfile: join(directory, 'fixture.js'),
        bundle: true,
        platform: 'browser',
        format: 'iife',
        globalName: 'Checks',
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"development"' },
      });
      await writeFile(
        join(directory, 'index.html'),
        '<div id="root"></div><link rel="stylesheet" href="styles.css">',
      );
      await promisify(execFile)(
        process.execPath,
        [
          resolve('node_modules/@tailwindcss/cli/dist/index.mjs'),
          '-i',
          'src/renderer/styles.css',
          '-o',
          join(directory, 'styles.css'),
          '--minify',
        ],
        { windowsHide: true, timeout: 30000 },
      );
      await writeFile(
        join(directory, 'runner.cjs'),
        String.raw`
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const profile = join(__dirname, 'electron-profile');
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 1400, show: false, webPreferences: { contextIsolation: false, backgroundThrottling: false, offscreen: true } });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const call = (name, ...args) => js('Checks.' + name + '(' + args.map((arg) => JSON.stringify(arg)).join(',') + ')');
  const info = () => call('info');
  const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (code, label) => {
    const deadline = Date.now() + 5000;
    while (!(await js(code))) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for ' + label);
      await wait(20);
    }
  };
  const center = (selector) => js('(() => { const e = document.querySelector(' + JSON.stringify(selector) + '); if (!e) throw new Error("Missing " + ' + JSON.stringify(selector) + '); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()');
  const handle = (id) => '[data-list-id="' + id + '"] [aria-label^="Trascina"]';
  const gap = (id) => '[data-list-gap="' + id + '"]';
  // On a loaded runner the first move can arrive before the sensor listens, or
  // the press can land while the list still moves: keep nudging the pointer and,
  // if no drag starts, release and press again on the handle's new position.
  const startDrag = async (source) => {
    for (let attempt = 1; ; attempt++) {
      // The list can be taller than the window: press only where the handle is visible.
      await js('document.querySelector(' + JSON.stringify(source) + ').scrollIntoView({ block: "center" })');
      await call('settle');
      const at = await center(source);
      win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
      win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
      const deadline = Date.now() + 1500;
      for (let nudge = 0; Date.now() < deadline; nudge++) {
        win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: at.x, y: at.y + 10 + (nudge % 2) });
        await wait(40);
        if (await js('!!document.querySelector("[data-dnd-dragging]")')) return at;
      }
      win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
      if (attempt === 3) {
        const seen = await js('(() => { const e = document.querySelector(' + JSON.stringify(source) + '); const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(' + at.x + ', ' + at.y + '); return JSON.stringify({ at: ' + JSON.stringify(at) + ', rect: [r.x, r.y, r.width, r.height], viewport: [innerWidth, innerHeight], hit: hit ? hit.outerHTML.slice(0, 160) : null, handleHit: !!hit && e.contains(hit) }); })()');
        throw new Error('Timed out waiting for drag start ' + seen);
      }
      await call('settle');
    }
  };
  const drag = async (source, target) => {
    const start = await startDrag(source);
    let end = await center(target);
    for (let i = 1; i <= 10; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: Math.round(start.x + (end.x - start.x) * i / 10), y: Math.round(start.y + (end.y - start.y) * i / 10) });
      await wait(20);
    }
    // Auto-scroll may move the list under a still pointer: follow the gap and
    // release only once it is the highlighted drop target and stays put.
    const deadline = Date.now() + 5000;
    let stable = 0;
    let jitter = 0;
    while (stable < 2) {
      end = await center(target);
      end.x += ++jitter % 2;
      win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', ...end });
      await wait(60);
      const now = await center(target);
      const active = await js('document.querySelector(' + JSON.stringify(target) + ').className.includes("before:bg-primary")');
      stable = active && now.y === end.y ? stable + 1 : 0;
      if (Date.now() > deadline) throw new Error('Timed out following drop target ' + target);
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...end });
    await until('!document.querySelector("[data-dnd-dragging], [data-dnd-dropping]")', 'drag end');
    await call('settle');
  };
  const parent = (snapshot, id) => snapshot.tree.find(([entry]) => entry === id)?.[1];
  try {
    await win.loadFile(join(__dirname, 'index.html'));
    await js(readFileSync(join(__dirname, 'fixture.js'), 'utf8'));
    const ids = await call('setup');
    const allIds = ids.outline.map(([id]) => id);

    // Builder first: every block on the canvas, nothing changed yet.
    let s = await info();
    assert.equal(s.view, 'Builder', 'Builder is the default view');
    assert.deepEqual([...s.nodes].sort(), [...allIds].sort(), 'builder shows every block');
    assert.equal(s.dirty, false);
    assert.equal(s.guarded, false, 'nothing to protect yet');
    // Links run downwards: no loop back above the block they leave.
    const upwards = await js('[...document.querySelectorAll(".react-flow__edge-path")].map((path) => path.getAttribute("d")).filter((d) => { const ys = d.match(/-?[\\d.]+/g).map(Number).filter((_, i) => i % 2); return ys.some((y, i) => i > 0 && y < ys[i - 1]); })');
    assert.deepEqual(upwards, [], 'links never go back up');

    // Real pointer on the canvas: menus open on mousedown, which the pan must not swallow.
    const click = async (selector) => {
      const at = await center(selector);
      win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
      win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
      win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
      await call('settle');
    };
    const escape = async (popup) => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      await until('!document.querySelector("' + popup + '")', 'popup closed');
    };
    await click('.react-flow__node-add button');
    await until('!!document.querySelector("[role=menu]")', 'insert menu from the canvas +');
    await escape('[role=menu]');
    await click('.react-flow__node[data-id="' + ids.config + '"] [aria-label^="Azioni per"]');
    await until('!!document.querySelector("[role=menu]")', 'block menu from the canvas');
    await escape('[role=menu]');
    // The wheel zooms instead of scrolling.
    const scale = () => js('new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")).transform).a');
    const before = await scale();
    win.webContents.sendInputEvent({ type: 'mouseWheel', ...(await center('.react-flow__pane')), deltaX: 0, deltaY: -120, canScroll: true });
    await until('new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")).transform).a !== ' + before, 'wheel zoom');
    assert.equal(await js('!!document.querySelector(".react-flow__attribution")'), false, 'no attribution');
    assert.equal((await info()).dirty, false, 'opening menus changes nothing');
    await click('.react-flow__node[data-id="' + ids.order + '"] button[aria-pressed]');
    assert.equal((await info()).selected, ids.order, 'pointer selects a block on the canvas');

    // A click opens or closes a block on the canvas.
    const block = (id) => '.react-flow__node[data-id="' + id + '"] button[aria-pressed]';
    const expanded = (id, value) => 'document.querySelector(' + JSON.stringify(block(id)) + ')?.getAttribute("aria-expanded") === "' + value + '"';
    // The options listed under a closed choice are part of the card too.
    const bottom = await js('(() => { const r = document.querySelector(' + JSON.stringify('.react-flow__node[data-id="' + ids.transfer + '"]') + ').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.bottom - 8) }; })()');
    win.webContents.sendInputEvent({ type: 'mouseMove', ...bottom });
    win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...bottom });
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...bottom });
    await until(expanded(ids.transfer, 'true'), 'click on the bottom of the card opens the choice');
    await click(block(ids.transfer));
    await until(expanded(ids.transfer, 'false'), 'click closes the choice');
    const settled = () => wait(300); // opening, closing and centering animate for 200ms
    await settled();

    // Dragging a block: a closed block held under it opens after a delay and
    // closes again once the pointer leaves it; over a + the flow previews the
    // move with the block dashed in its new place, and the drop keeps it.
    const grab = async (selector) => {
      const at = await center(selector);
      win.webContents.sendInputEvent({ type: 'mouseMove', ...at });
      win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
      win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: at.x, y: at.y + 10 });
      await until('!!document.querySelector("[data-dnd-dragging]")', 'builder drag start');
      return { x: at.x, y: at.y + 10 };
    };
    const glide = async (from, to) => {
      for (let i = 1; i <= 10; i++) {
        win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: Math.round(from.x + (to.x - from.x) * i / 10), y: Math.round(from.y + (to.y - from.y) * i / 10) });
        await wait(20);
      }
      return to;
    };
    let at = await grab(block(ids.config));
    at = await glide(at, await center(block(ids.transfer)));
    await until(expanded(ids.transfer, 'true'), 'held block opens');
    at = await glide(at, { x: 60, y: 120 });
    await until(expanded(ids.transfer, 'false'), 'left block closes');
    assert.equal(await js('!!document.querySelector("[data-dnd-dragging]")'), true, 'drag survives the close');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
    await until('!document.querySelector("[data-dnd-dragging], [data-dnd-dropping]")', 'drag canceled');
    assert.equal((await info()).dirty, false, 'canceled drag changes nothing');
    await settled();

    at = await grab(block(ids.config));
    const ghost = '.react-flow__node[data-id="' + ids.config + '"] > .border-dashed';
    assert.equal(await js('!!document.querySelector(' + JSON.stringify(ghost) + ')'), true, 'the block stays in the flow, dashed');
    at = await glide(at, await center(block(ids.transfer)));
    await until(expanded(ids.transfer, 'true'), 'held block opens to drop inside');
    await settled();
    at = await glide(at, await center('.react-flow__node[data-id="add:' + ids.yes + '::0"]'));
    await until('!!document.querySelector(' + JSON.stringify('.react-flow__node[data-id="add:' + ids.yes + '::1"]') + ')', 'preview puts the block inside the option');
    assert.equal((await info()).dirty, false, 'the preview is not an edit');
    await settled();
    win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
    await until('!document.querySelector("[data-dnd-dragging], [data-dnd-dropping]")', 'builder drop');
    await call('settle');
    await call('view', 'Lista');
    assert.equal(parent(await info(), ids.config), ids.transfer, 'dropped inside the option');
    await call('press', '[aria-label="Annulla modifica"]');
    assert.equal(parent(await info(), ids.config), null, 'undo the builder drop');
    await call('view', 'Builder');
    await click(block(ids.transfer));
    await until(expanded(ids.transfer, 'false'), 'choice closed again');

    // Canc deletes the selected card; undo brings it back.
    await click(block(ids.order));
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' });
    await until('!document.querySelector(' + JSON.stringify(block(ids.order)) + ')', 'Canc deletes the selected card');
    await call('press', '[aria-label="Annulla modifica"]');
    await until('!!document.querySelector(' + JSON.stringify(block(ids.order)) + ')', 'undo brings the card back');

    // Edit in the Builder, see it in the Lista with the same selection.
    await call('press', '.react-flow__node[data-id="' + ids.config + '"] button[aria-pressed]');
    await call('fill', '#step-description-' + ids.config, 'Configurazione PC');
    await call('view', 'Lista');
    s = await info();
    assert.equal(s.view, 'Lista');
    assert.deepEqual(s.tree, ids.outline, 'lista shows the same structure');
    assert.equal(s.titles[ids.config], 'Configurazione PC', 'builder edit visible in lista');
    assert.equal(s.selected, ids.config, 'selection survives the switch');
    assert.equal(s.dirty, true);
    assert.equal(s.guarded, true, 'the unsaved draft is announced to app and native side');

    // Between rows the + shows only under the pointer.
    const between = gap(ids.voce + '::1') + ' > div';
    const opacity = 'getComputedStyle(document.querySelector(' + JSON.stringify(between) + ')).opacity';
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1430, y: 1390 });
    await until(opacity + ' === "0"', 'gap + hidden at rest');
    win.webContents.sendInputEvent({ type: 'mouseMove', ...(await center(gap(ids.voce + '::1'))) });
    await until(opacity + ' === "1"', 'gap + shown on hover');

    // Canc deletes the selected row here too; undo brings it back.
    const row = '[data-list-id="' + ids.order + '"] button[aria-pressed]:not([aria-label^="Trascina"])';
    await click(row);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' });
    await until('!document.querySelector(' + JSON.stringify(row) + ')', 'Canc deletes the selected row');
    await call('press', '[aria-label="Annulla modifica"]');
    await until('!!document.querySelector(' + JSON.stringify(row) + ')', 'undo brings the row back');

    // Edit in the Lista: duplicate, move into a group, insert in a branch.
    await call('menu', ids.config, 'Duplica');
    s = await info();
    const copyId = s.tree[s.tree.findIndex(([id]) => id === ids.config) + 1][0];
    assert.ok(!allIds.includes(copyId), 'duplicate has a new id');
    assert.equal(s.titles[copyId], 'Configurazione PC');
    await call('menu', ids.config, 'Sposta in', 'Preparazione');
    s = await info();
    assert.equal(parent(s, ids.config), ids.prep, 'moved into the group');
    await call('insert', ids.condition + ':otherwise:0', 'Attività');
    s = await info();
    const added = s.tree.find(([id, owner]) => owner === ids.condition && id !== ids.copy)?.[0];
    assert.ok(added, 'inserted in the Altrimenti branch');
    assert.equal(s.selected, added, 'inserted block is selected');
    const listed = s.tree;

    // Back to the Builder: same blocks, same selection.
    await call('view', 'Builder');
    s = await info();
    assert.deepEqual([...s.nodes].sort(), listed.map(([id]) => id).sort(), 'lista edits visible in builder');
    assert.equal(s.selected, added);

    // One shared history: undo in the Builder, check in the Lista, redo.
    await call('press', '[aria-label="Annulla modifica"]');
    assert.ok(!(await info()).nodes.includes(added), 'undo in builder');
    await call('view', 'Lista');
    assert.ok(!(await info()).tree.some(([id]) => id === added), 'undo visible in lista');
    await call('press', '[aria-label="Ripeti modifica"]');
    assert.deepEqual((await info()).tree, listed, 'redo');

    // Switching views changes nothing and adds no history.
    for (let i = 0; i < 4; i++) {
      await call('view', 'Builder');
      await call('view', 'Lista');
    }
    s = await info();
    assert.deepEqual(s.tree, listed, 'repeated switches keep the draft');
    assert.equal(s.dirty, true);
    await call('press', '[aria-label="Annulla modifica"]');
    assert.ok(!(await info()).tree.some(([id]) => id === added), 'switches left no undo step');
    await call('press', '[aria-label="Ripeti modifica"]');

    // Drag a block out of the group to the end of the main list.
    const topLevel = listed.filter(([, owner]) => owner === null).length;
    await drag(handle(ids.order), gap(ids.voce + '::' + topLevel));
    s = await info();
    assert.equal(parent(s, ids.order), null, 'dragged out of the group');
    assert.equal(s.tree.filter(([, owner]) => owner === null).at(-1)[0], ids.order, 'dropped last');
    const afterDrag = s.tree;

    // A drop that would break a condition is refused with a message.
    await drag(handle(ids.transfer), gap(ids.condition + ':then:1'));
    s = await info();
    assert.deepEqual(s.tree, afterDrag, 'invalid drop changes nothing');
    assert.match(s.error ?? '', /Spostamento non valido/);
    await call('clearError');

    // The source template was never mutated; saving stores what the views show.
    assert.equal(s.sourceUnchanged, true, 'source template not mutated');
    await call('menu', added, 'Elimina');
    s = await info();
    assert.deepEqual(s.tree, afterDrag.filter(([id]) => id !== added), 'delete from lista');
    await call('pressText', 'Salva template');
    s = await info();
    assert.equal(s.error, null, 'draft is valid');
    assert.deepEqual(s.saved, s.tree, 'saved structure equals the lista');
    assert.equal(s.dirty, false);
    assert.equal(s.guarded, false, 'a saved draft needs no question');
    const screenshots = process.env.CASH_UI_SCREENSHOTS;
    if (screenshots) {
      mkdirSync(screenshots, { recursive: true });
      for (const name of ['Lista', 'Builder']) {
        await call('view', name);
        for (const dark of [false, true]) {
          await js('document.documentElement.classList.toggle("dark", ' + dark + '); Checks.settle()');
          await wait(400); // let color transitions finish
          writeFileSync(join(screenshots, 'template-' + name.toLowerCase() + '-' + (dark ? 'dark' : 'light') + '.png'), (await win.webContents.capturePage()).toPNG());
        }
      }
    }
    process.stdout.write('TEMPLATE_VIEWS_OK\n', () => app.exit(0));
  } catch (error) {
    process.stderr.write(String(error) + '\n' + JSON.stringify(await info().catch(() => ({}))) + '\n', () => app.exit(1));
  }
});
`,
      );
      const { stdout } = await runElectron(
        [join(directory, 'runner.cjs'), '--no-sandbox', '--disable-gpu'],
        60000,
      );
      expect(stdout).toContain('TEMPLATE_VIEWS_OK');
    } finally {
      if (resolve(directory).startsWith(resolve(tmpdir()) + sep))
        await rm(directory, { recursive: true, force: true });
    }
  },
  90000,
);
