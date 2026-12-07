import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildXlsx } from './xlsx';

describe('xlsx writer', () => {
  it('produces a valid zip container with RTL sheets', () => {
    const bytes = buildXlsx([
      { name: 'ملخص الأصناف', rows: [['الصنف', 'الوارد', 'الوحدة'], ['PPF لامع', 22.5, 'م'], ['كحول & <x>', 0.5, 'لتر']], widths: [20, 10, 8] },
      { name: 'الحركات', rows: [['النوع'], ['وارد']] },
    ]);
    // Local file header signature "PK\x03\x04" and end-of-central-directory "PK\x05\x06".
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const tail = bytes.slice(bytes.length - 22, bytes.length - 18);
    expect([...tail]).toEqual([0x50, 0x4b, 0x05, 0x06]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('rightToLeft="1"');
    expect(text).toContain('كحول &amp; &lt;x&gt;');
    // Optional: write the file so an external reader can verify it.
    if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
  });
});
