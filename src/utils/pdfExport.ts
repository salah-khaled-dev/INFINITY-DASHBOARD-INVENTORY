// html2canvas-pro: same API as html2canvas, but understands the oklch() colours
// that Tailwind CSS v4 generates (the original library throws on them).
import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';

/**
 * Exports all A4 sheet nodes matching `.ib-a4-sheet` inside `containerElement`
 * into a high-resolution A4 PDF. Each page is a raster image of the rendered sheet
 * (exact Arabic shaping and the unmodified logo), so its text is not selectable;
 * the browser's print → "Save as PDF" path produces vector text.
 */
export async function exportContainerToPdf(
  containerElement: HTMLElement,
  fileName: string,
): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  const sheetElements = Array.from(
    containerElement.querySelectorAll<HTMLElement>('.ib-a4-sheet'),
  );

  if (sheetElements.length === 0) {
    throw new Error('لم يتم العثور على صفحات قابلة للتصدير.');
  }

  // Each sheet keeps its own orientation (portrait 794×1123 px, landscape 1123×794 px).
  const isLandscape = (el: HTMLElement) => el.classList.contains('ib-a4-landscape');
  const pdf = new jsPDF({
    orientation: isLandscape(sheetElements[0]) ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  // Render inside an isolated off-screen wrapper at fixed A4 pixel sizes so
  // screen responsiveness or zoom never distorts the exported PDF layout.
  const stagingHost = document.createElement('div');
  stagingHost.style.position = 'fixed';
  stagingHost.style.left = '-10000px';
  stagingHost.style.top = '0';
  stagingHost.style.width = '1123px';
  stagingHost.style.background = '#ffffff';
  stagingHost.style.zIndex = '-1';
  stagingHost.setAttribute('dir', 'rtl');
  document.body.appendChild(stagingHost);

  try {
    for (let i = 0; i < sheetElements.length; i += 1) {
      const landscape = isLandscape(sheetElements[i]);
      const widthPx = landscape ? 1123 : 794;
      const heightPx = landscape ? 794 : 1123;
      const clonedSheet = sheetElements[i].cloneNode(true) as HTMLElement;
      clonedSheet.style.width = `${widthPx}px`;
      clonedSheet.style.minHeight = `${heightPx}px`;
      clonedSheet.style.height = `${heightPx}px`;
      clonedSheet.style.boxShadow = 'none';
      clonedSheet.style.margin = '0';
      stagingHost.innerHTML = '';
      stagingHost.appendChild(clonedSheet);

      // Ensure images inside cloned sheet are decoded before capture
      const imgs = Array.from(clonedSheet.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
              }),
        ),
      );

      const canvas = await html2canvas(clonedSheet, {
        scale: 2.2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        width: widthPx,
        height: heightPx,
        windowWidth: widthPx,
        logging: false,
      });

      const imgData = canvas.toDataURL('image/png');
      if (i > 0) {
        pdf.addPage('a4', landscape ? 'landscape' : 'portrait');
      }
      const [w, h] = landscape ? [297, 210] : [210, 297];
      pdf.addImage(imgData, 'PNG', 0, 0, w, h, undefined, 'FAST');
    }

    const safeFileName = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
    pdf.save(safeFileName);
  } finally {
    document.body.removeChild(stagingHost);
  }
}
