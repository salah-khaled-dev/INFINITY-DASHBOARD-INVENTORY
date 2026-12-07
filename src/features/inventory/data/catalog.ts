import { toMilli } from '../../../lib/calculations/quantity';
import type { Category, InventoryData, Product, Unit } from '../types';

/**
 * Starting catalogue for INFINITY BRIGHT. Products only — no balances are invented.
 * Units of the care materials are sensible defaults and can be changed in the app.
 */

export const METER_UNIT_ID = 'meter';

function unit(id: string, name: string, symbol: string, allowsFraction: boolean, createdAt: number): Unit {
  return { id, name, symbol, allowsFraction, builtIn: true, createdAt };
}

export function buildInitialCatalog(now: number = Date.now()): InventoryData {
  const units: Unit[] = [
    unit(METER_UNIT_ID, 'متر', 'م', true, now),
    unit('liter', 'لتر', 'لتر', true, now + 1),
    unit('bottle', 'عبوة', 'عبوة', false, now + 2),
    unit('piece', 'قطعة', 'قطعة', false, now + 3),
    unit('kilogram', 'كيلوجرام', 'كجم', true, now + 4),
    unit('box', 'كرتون', 'كرتون', false, now + 5),
  ];

  const categories: Category[] = [
    { id: 'cat-ppf', name: 'أفلام الحماية PPF', order: 1, createdAt: now },
    { id: 'cat-tint', name: 'أفلام التظليل', order: 2, createdAt: now },
    { id: 'cat-care', name: 'مواد العناية والكيماويات', order: 3, createdAt: now },
  ];

  let order = 0;
  const product = (
    id: string,
    name: string,
    categoryId: string,
    unitId: string,
    rollMode: Product['rollMode'],
    rollLength: number | null,
  ): Product => {
    order += 1;
    return {
      id,
      name,
      categoryId,
      unitId,
      rollMode,
      rollLength: rollLength === null ? null : toMilli(rollLength),
      minStock: 0,
      active: true,
      notes: '',
      createdAt: now + order,
      updatedAt: now + order,
    };
  };

  const products: Product[] = [
    product('ppf-glossy', 'PPF لامع', 'cat-ppf', METER_UNIT_ID, 'fixed', 15),
    product('ppf-matte', 'PPF مطفي', 'cat-ppf', METER_UNIT_ID, 'fixed', 15),
    product('ppf-colored', 'PPF ألوان', 'cat-ppf', METER_UNIT_ID, 'flexible', null),
    product('tint-01', 'تظليل درجة 01', 'cat-tint', METER_UNIT_ID, 'fixed', 30),
    product('tint-02', 'تظليل درجة 02', 'cat-tint', METER_UNIT_ID, 'fixed', 30),
    product('tint-03', 'تظليل درجة 03', 'cat-tint', METER_UNIT_ID, 'fixed', 30),
    product('nano-ceramic', 'نانو سيراميك', 'cat-care', 'bottle', 'none', null),
    product('polish', 'بوليش', 'cat-care', 'bottle', 'none', null),
    product('chemicals', 'كيماويات', 'cat-care', 'liter', 'none', null),
    product('alcohol', 'كحول', 'cat-care', 'liter', 'none', null),
  ];

  return { units, categories, products, movements: [] };
}
