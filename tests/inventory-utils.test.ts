import { describe, expect, it } from 'vitest';
import { neutralizeSheetFormula } from '@/lib/sanitize';
import { createFrameSchema, createLensSchema, stockUpdateSchema } from '@/lib/validators';
import {
  classifyStockStatus,
  computeStockTransition,
  generateNextFrameTypeId,
  isFrameTypeReferenced,
  isSkuGloballyUnique,
  mergeLensVarieties,
} from '@/services/inventory.service';

describe('inventory pure rules (FR-LENS, FR-FRAME, DR-01 to 03, DR-06)', () => {
  it('classifies stock status accurately (FR-LENS-05)', () => {
    expect(classifyStockStatus(0, 5)).toBe('OUT_OF_STOCK');
    expect(classifyStockStatus(0, 0)).toBe('OUT_OF_STOCK');
    expect(classifyStockStatus(1, 5)).toBe('LOW_STOCK');
    expect(classifyStockStatus(5, 5)).toBe('LOW_STOCK');
    expect(classifyStockStatus(6, 5)).toBe('IN_STOCK');
    expect(classifyStockStatus(1, 0)).toBe('IN_STOCK');
  });

  it('enforces global case-insensitive SKU uniqueness across lenses and frames (DR-01)', () => {
    const lenses = ['LNS-ARC-001', 'LNS-BLC-001'];
    const frames = ['FRM-ACE-104'];

    expect(isSkuGloballyUnique('lns-arc-001', lenses, frames)).toBe(false);
    expect(isSkuGloballyUnique('frm-ace-104', lenses, frames)).toBe(false);
    expect(isSkuGloballyUnique('  LNS-AF-160 ', lenses, frames)).toBe(true);
  });

  it('computes RESTOCK and ADJUSTMENT transitions and skips zero-delta logs', () => {
    expect(computeStockTransition(4, 'RESTOCK', 6)).toEqual({
      nextQty: 10,
      deltaQty: 6,
      reason: 'RESTOCK',
      changed: true,
    });
    expect(computeStockTransition(10, 'ADJUSTMENT', 7)).toEqual({
      nextQty: 7,
      deltaQty: -3,
      reason: 'ADJUSTMENT',
      changed: true,
    });
    expect(computeStockTransition(10, 'ADJUSTMENT', 10)).toEqual({
      nextQty: 10,
      deltaQty: 0,
      reason: 'ADJUSTMENT',
      changed: false,
    });

    expect(() => computeStockTransition(5, 'RESTOCK', 0)).toThrow();
    expect(() => computeStockTransition(5, 'RESTOCK', -2)).toThrow();
    expect(() => computeStockTransition(5, 'ADJUSTMENT', -1)).toThrow();
    expect(() => computeStockTransition(5, 'ADJUSTMENT', 2.5)).toThrow();
  });

  it('checks Frame_Type references including archived frames (DR-03)', () => {
    const frames = [{ type_id: 'FTYPE-001' }, { type_id: 'FTYPE-003' }];
    expect(isFrameTypeReferenced('FTYPE-001', frames)).toBe(true);
    expect(isFrameTypeReferenced('FTYPE-002', frames)).toBe(false);
  });

  it('generates sequential FTYPE-NNN identifiers', () => {
    expect(generateNextFrameTypeId([])).toBe('FTYPE-001');
    expect(generateNextFrameTypeId(['FTYPE-001', 'FTYPE-009'])).toBe('FTYPE-010');
  });

  it('merges standard and custom lens varieties cleanly (FR-LENS-01, 02)', () => {
    const merged = mergeLensVarieties([
      { variety: 'ARC' },
      { variety: 'Anti-Fatigue' },
      { variety: 'anti-fatigue' },
    ]);
    expect(merged).toContain('ARC');
    expect(merged).toContain('Progressive');
    expect(merged.filter((v) => v.toLowerCase() === 'anti-fatigue').length).toBe(1);
  });

  it('validates inventory Zod schemas and uppercases SKUs', () => {
    const parsedLens = createLensSchema.parse({
      sku_code: '  lns-af-160 ',
      variety: 'Anti-Fatigue',
      spec_index: '1.60',
      unit_price: 2500,
      stock_qty: 4,
      min_alert: 2,
    });
    expect(parsedLens.sku_code).toBe('LNS-AF-160');

    expect(
      createFrameSchema.safeParse({
        sku_code: 'FRM-BAD',
        type_id: 'FTYPE-001',
        model_name: 'Model X',
        unit_price: -10,
      }).success,
    ).toBe(false);

    expect(stockUpdateSchema.safeParse({ mode: 'RESTOCK', qty: 0 }).success).toBe(false);
    expect(stockUpdateSchema.safeParse({ mode: 'ADJUSTMENT', qty: -1 }).success).toBe(false);
    expect(stockUpdateSchema.safeParse({ mode: 'ADJUSTMENT', qty: 1.5 }).success).toBe(false);
  });

  it('neutralises spreadsheet formula injection prefixes (NFR-SEC-03)', () => {
    expect(neutralizeSheetFormula('=CMD()')).toBe("'=CMD()");
    expect(neutralizeSheetFormula('+123')).toBe("'+123");
    expect(neutralizeSheetFormula('-123')).toBe("'-123");
    expect(neutralizeSheetFormula('@SUM')).toBe("'@SUM");
    expect(neutralizeSheetFormula('Normal Name')).toBe('Normal Name');
  });
});
