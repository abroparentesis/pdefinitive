import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Engine } from '../../src/engine/engine';
import { FIXTURES, OUT_DIR, ROOT, expect, openPdf, test, waitPainted } from './base';

type Harness = { __harness: { engine: Engine; docId: () => number | null } };
const RECT = { left: 72, bottom: 715, right: 330, top: 770 };

test('CA3: Highlight on page 1, incremental save to a copy and reopening', async ({ page }, info) => {
  // Los tests nunca tocan fixtures/: trabajan sobre una copia en un temporal.
  const tempDir = mkdtempSync(join(tmpdir(), 'pdefinitive-'));
  try {
    const original = join(tempDir, 'varias-paginas.pdf');
    copyFileSync(join(FIXTURES, 'varias-paginas.pdf'), original);
    const originalBytes = readFileSync(original);

    await page.goto('/?harness');
    await openPdf(page, original);
    await waitPainted(page, 1);

    // API del motor sobre la app que corre: el resaltado, aplicado a los bytes guardados (D-02).
    const saved = await page.evaluate(
      async ({ rect }) => {
        const { engine, docId } = (window as unknown as Harness).__harness;
        const id = docId()!;
        const highlight = {
          subtype: 'Highlight' as const,
          name: 'pdefinitive-h0',
          color: { r: 255, g: 220, b: 0 },
          quads: [rect],
        };
        return Array.from(await engine.saveChanges(id, [{ kind: 'create', page: 0, annotation: highlight }]));
      },
      { rect: RECT },
    );
    const annotated = Buffer.from(saved);

    // Incremental: el original, intacto, al principio; los cambios, detrás.
    expect(annotated.length).toBeGreaterThan(originalBytes.length);
    expect(annotated.subarray(0, originalBytes.length).equals(originalBytes)).toBe(true);

    const copy = join(tempDir, 'varias-paginas-annotated.pdf');
    writeFileSync(copy, annotated);

    // Reabrir la copia en la app: la anotación existe.
    await openPdf(page, copy);
    await expect(page.getByRole('banner')).toContainText('varias-paginas-annotated.pdf');
    await waitPainted(page, 1);
    const annotations = await page.evaluate(async () => {
      const { engine, docId } = (window as unknown as Harness).__harness;
      return engine.annotations(docId()!, 0);
    });
    expect(annotations.map((a) => a.subtype)).toEqual(['Highlight']);

    // Lector independiente (pdf.js, solo desarrollo).
    const task = getDocument({
      data: new Uint8Array(readFileSync(copy)),
      standardFontDataUrl: join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/',
    });
    const inPdfjs = await (await (await task.promise).getPage(1)).getAnnotations();
    await task.destroy();
    const highlight = inPdfjs.find((a) => a.subtype === 'Highlight');
    expect(highlight, 'pdf.js ve el Highlight').toBeDefined();
    expect(Array.from(highlight!.color)).toEqual([255, 220, 0]);
    expect(highlight!.quadPoints).toBeTruthy();

    // Copia para que el mantenedor la abra en Edge.
    mkdirSync(OUT_DIR, { recursive: true });
    const target =
      info.project.name === 'chromium' ? 'h0-anotado.pdf' : `h0-anotado-${info.project.name}.pdf`;
    copyFileSync(copy, join(OUT_DIR, target));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
