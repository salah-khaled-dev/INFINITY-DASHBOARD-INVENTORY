import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { computeBalances } from '../../lib/calculations/ledger';
import type { Milli } from '../../lib/calculations/quantity';
import { requestPersistentStorage } from '../../lib/storage/idb';
import { buildInitialCatalog, METER_UNIT_ID } from './data/catalog';
import { localInventoryRepository, type InventoryRepository } from './data/repository';
import { postMovement } from './domain/posting';
import {
  newId,
  prepareMovement,
  productHasMovements,
  validateProductInput,
  type MovementDraft,
  type MovementResult,
  type ProductInput,
} from './domain/operations';
import type { Category, InventoryData, Movement, Product, QuantityEntry, Unit } from './types';

type Status = 'loading' | 'ready' | 'error';

export type ActionResult<T = void> = { ok: true; value: T } | { ok: false; error: string; field?: string };

export interface OpeningInput {
  quantity: Milli;
  entry: QuantityEntry;
  occurredAt: number;
}

interface InventoryContextValue {
  status: Status;
  loadError: string | null;
  data: InventoryData;
  balances: Map<string, Milli>;
  unitsById: Map<string, Unit>;
  categoriesById: Map<string, Category>;
  productsById: Map<string, Product>;
  meterUnitId: string;
  reload: () => Promise<void>;
  recordMovement: (draft: MovementDraft) => Promise<MovementResult>;
  createProduct: (input: ProductInput, opening?: OpeningInput | null) => Promise<ActionResult<Product>>;
  updateProduct: (id: string, input: ProductInput) => Promise<ActionResult<Product>>;
  setProductActive: (id: string, active: boolean) => Promise<ActionResult>;
  removeProduct: (id: string) => Promise<ActionResult>;
  saveCategory: (input: { id?: string; name: string }) => Promise<ActionResult<Category>>;
  removeCategory: (id: string) => Promise<ActionResult>;
  saveUnit: (input: { id?: string; name: string; symbol: string; allowsFraction: boolean }) => Promise<ActionResult<Unit>>;
  removeUnit: (id: string) => Promise<ActionResult>;
  restore: (data: InventoryData) => Promise<ActionResult>;
}

const EMPTY: InventoryData = { units: [], categories: [], products: [], movements: [] };

const InventoryContext = createContext<InventoryContextValue | null>(null);

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'تعذر حفظ البيانات على هذا الجهاز. تحقق من مساحة التخزين ثم أعد المحاولة.';
}

export function InventoryProvider({ children, repository = localInventoryRepository }: { children: ReactNode; repository?: InventoryRepository }) {
  const repo = repository;
  const [status, setStatus] = useState<Status>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<InventoryData>(EMPTY);
  // Latest data for async actions, so two quick saves never validate against stale state.
  const dataRef = useRef<InventoryData>(EMPTY);
  const busy = useRef<Promise<unknown>>(Promise.resolve());

  const commit = useCallback((next: InventoryData) => {
    dataRef.current = next;
    setData(next);
  }, []);

  /** Serialises writes: each action sees the result of the previous one. */
  const serial = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const run = busy.current.then(fn, fn);
    busy.current = run.catch(() => undefined);
    return run;
  }, []);

  const reload = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      let loaded = await repo.load();
      const seededAt = await repo.getMeta<number>('seededAt');
      if (!seededAt && loaded.products.length === 0 && loaded.units.length === 0) {
        const catalog = buildInitialCatalog();
        await repo.seed(catalog);
        loaded = await repo.load();
      }
      commit(loaded);
      setStatus('ready');
      void requestPersistentStorage();
    } catch (err) {
      setLoadError(errorMessage(err));
      setStatus('error');
    }
  }, [commit, repo]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Re-reads storage without the loading screen (used when another tab changed the data). */
  const refreshQuietly = useCallback(async () => {
    try {
      commit(await repo.load());
    } catch {
      // keep what is on screen; the next write re-checks against storage anyway
    }
  }, [commit, repo]);

  /**
   * Posts a movement. Order: validate (pure) → insert inside one transaction that
   * re-checks the stored history → only then update the screen. A failed or rejected
   * write changes nothing; a repeated submission of the same form id is posted once.
   */
  const recordMovement = useCallback(
    (draft: MovementDraft) =>
      serial(async (): Promise<MovementResult> => {
        const { result, appended, refresh } = await postMovement(repo, dataRef.current, draft);
        if (appended) {
          const current = dataRef.current;
          commit({ ...current, movements: [...current.movements, appended] });
        }
        // Storage holds movements this screen had not seen (another tab): load the current history.
        if (refresh) await refreshQuietly();
        return result;
      }),
    [commit, serial, repo, refreshQuietly],
  );

  const createProduct = useCallback(
    (input: ProductInput, opening?: OpeningInput | null) =>
      serial(async (): Promise<ActionResult<Product>> => {
        const current = dataRef.current;
        const check = validateProductInput(current, input, null, METER_UNIT_ID);
        if (!check.ok) return { ok: false, error: check.error, field: check.field };
        const now = Date.now();
        const product: Product = {
          id: newId(),
          name: input.name.trim(),
          categoryId: input.categoryId,
          unitId: input.unitId,
          rollMode: input.rollMode,
          rollLength: input.rollMode === 'fixed' ? input.rollLength : null,
          minStock: input.minStock,
          active: input.active,
          notes: input.notes.trim(),
          createdAt: now,
          updatedAt: now,
        };
        let openingMovement: Movement | undefined;
        if (opening && opening.quantity > 0) {
          const prepared = prepareMovement(
            { ...current, products: [...current.products, { ...product, active: true }] },
            { productId: product.id, type: 'opening', quantity: opening.quantity, entry: opening.entry, occurredAt: opening.occurredAt },
            now,
          );
          if (!prepared.ok) return { ok: false, error: prepared.error, field: 'opening' };
          openingMovement = prepared.movement;
        }
        try {
          await repo.saveProduct(product, openingMovement);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({
          ...current,
          products: [...current.products, product],
          movements: openingMovement ? [...current.movements, openingMovement] : current.movements,
        });
        return { ok: true, value: product };
      }),
    [commit, serial],
  );

  const updateProduct = useCallback(
    (id: string, input: ProductInput) =>
      serial(async (): Promise<ActionResult<Product>> => {
        const current = dataRef.current;
        const existing = current.products.find((p) => p.id === id);
        if (!existing) return { ok: false, error: 'الصنف غير موجود.' };
        const check = validateProductInput(current, input, existing, METER_UNIT_ID);
        if (!check.ok) return { ok: false, error: check.error, field: check.field };
        const product: Product = {
          ...existing,
          name: input.name.trim(),
          categoryId: input.categoryId,
          unitId: input.unitId,
          rollMode: input.rollMode,
          rollLength: input.rollMode === 'fixed' ? input.rollLength : null,
          minStock: input.minStock,
          active: input.active,
          notes: input.notes.trim(),
          updatedAt: Date.now(),
        };
        try {
          await repo.saveProduct(product);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({ ...current, products: current.products.map((p) => (p.id === id ? product : p)) });
        return { ok: true, value: product };
      }),
    [commit, serial],
  );

  const setProductActive = useCallback(
    (id: string, active: boolean) =>
      serial(async (): Promise<ActionResult> => {
        const current = dataRef.current;
        const existing = current.products.find((p) => p.id === id);
        if (!existing) return { ok: false, error: 'الصنف غير موجود.' };
        const product = { ...existing, active, updatedAt: Date.now() };
        try {
          await repo.saveProduct(product);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({ ...current, products: current.products.map((p) => (p.id === id ? product : p)) });
        return { ok: true, value: undefined };
      }),
    [commit, serial],
  );

  const removeProduct = useCallback(
    (id: string) =>
      serial(async (): Promise<ActionResult> => {
        const current = dataRef.current;
        if (productHasMovements(current, id)) {
          return { ok: false, error: 'لا يمكن حذف صنف له حركات مسجلة. يمكنك إيقافه بدلًا من ذلك.' };
        }
        try {
          await repo.deleteProduct(id);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({ ...current, products: current.products.filter((p) => p.id !== id) });
        return { ok: true, value: undefined };
      }),
    [commit, serial],
  );

  const saveCategory = useCallback(
    (input: { id?: string; name: string }) =>
      serial(async (): Promise<ActionResult<Category>> => {
        const current = dataRef.current;
        const name = input.name.trim();
        if (name.length < 2) return { ok: false, error: 'اكتب اسم التصنيف.' };
        if (current.categories.some((c) => c.id !== input.id && c.name.trim() === name)) {
          return { ok: false, error: 'يوجد تصنيف بنفس الاسم.' };
        }
        const existing = input.id ? current.categories.find((c) => c.id === input.id) : undefined;
        const category: Category = existing
          ? { ...existing, name }
          : { id: newId(), name, order: current.categories.length + 1, createdAt: Date.now() };
        try {
          await repo.saveCategory(category);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({
          ...current,
          categories: existing
            ? current.categories.map((c) => (c.id === category.id ? category : c))
            : [...current.categories, category],
        });
        return { ok: true, value: category };
      }),
    [commit, serial],
  );

  const removeCategory = useCallback(
    (id: string) =>
      serial(async (): Promise<ActionResult> => {
        const current = dataRef.current;
        const used = current.products.filter((p) => p.categoryId === id).length;
        if (used > 0) return { ok: false, error: `لا يمكن حذف التصنيف لأنه مستخدم في ${used} صنف. انقل الأصناف أولًا.` };
        try {
          await repo.deleteCategory(id);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({ ...current, categories: current.categories.filter((c) => c.id !== id) });
        return { ok: true, value: undefined };
      }),
    [commit, serial],
  );

  const saveUnit = useCallback(
    (input: { id?: string; name: string; symbol: string; allowsFraction: boolean }) =>
      serial(async (): Promise<ActionResult<Unit>> => {
        const current = dataRef.current;
        const name = input.name.trim();
        const symbol = input.symbol.trim() || name;
        if (name.length < 2) return { ok: false, error: 'اكتب اسم الوحدة.' };
        if (symbol.length > 8) return { ok: false, error: 'الاختصار طويل؛ 8 أحرف كحد أقصى.' };
        if (current.units.some((u) => u.id !== input.id && u.name.trim() === name)) {
          return { ok: false, error: 'توجد وحدة بنفس الاسم.' };
        }
        const existing = input.id ? current.units.find((u) => u.id === input.id) : undefined;
        if (existing && existing.allowsFraction && !input.allowsFraction) {
          const usedWithFraction = current.movements.some((m) => {
            const p = current.products.find((pp) => pp.id === m.productId);
            return p?.unitId === existing.id && m.quantity % 1000 !== 0;
          });
          if (usedWithFraction) return { ok: false, error: 'توجد حركات مسجلة بكسور لهذه الوحدة، فلا يمكن منع الكسور.' };
        }
        const unit: Unit = existing
          ? { ...existing, name, symbol, allowsFraction: input.allowsFraction }
          : { id: newId(), name, symbol, allowsFraction: input.allowsFraction, builtIn: false, createdAt: Date.now() };
        try {
          await repo.saveUnit(unit);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({
          ...current,
          units: existing ? current.units.map((u) => (u.id === unit.id ? unit : u)) : [...current.units, unit],
        });
        return { ok: true, value: unit };
      }),
    [commit, serial],
  );

  const removeUnit = useCallback(
    (id: string) =>
      serial(async (): Promise<ActionResult> => {
        const current = dataRef.current;
        const unit = current.units.find((u) => u.id === id);
        if (!unit) return { ok: false, error: 'الوحدة غير موجودة.' };
        if (unit.builtIn) return { ok: false, error: 'هذه وحدة أساسية ولا يمكن حذفها.' };
        if (current.products.some((p) => p.unitId === id)) return { ok: false, error: 'الوحدة مستخدمة في أصناف، ولا يمكن حذفها.' };
        try {
          await repo.deleteUnit(id);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit({ ...current, units: current.units.filter((u) => u.id !== id) });
        return { ok: true, value: undefined };
      }),
    [commit, serial],
  );

  const restore = useCallback(
    (next: InventoryData) =>
      serial(async (): Promise<ActionResult> => {
        try {
          await repo.replaceAll(next);
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
        commit(next);
        return { ok: true, value: undefined };
      }),
    [commit, serial],
  );

  const value = useMemo<InventoryContextValue>(() => {
    return {
      status,
      loadError,
      data,
      balances: computeBalances(data.movements),
      unitsById: new Map(data.units.map((u) => [u.id, u])),
      categoriesById: new Map(data.categories.map((c) => [c.id, c])),
      productsById: new Map(data.products.map((p) => [p.id, p])),
      meterUnitId: METER_UNIT_ID,
      reload,
      recordMovement,
      createProduct,
      updateProduct,
      setProductActive,
      removeProduct,
      saveCategory,
      removeCategory,
      saveUnit,
      removeUnit,
      restore,
    };
  }, [
    status,
    loadError,
    data,
    reload,
    recordMovement,
    createProduct,
    updateProduct,
    setProductActive,
    removeProduct,
    saveCategory,
    removeCategory,
    saveUnit,
    removeUnit,
    restore,
  ]);

  return <InventoryContext.Provider value={value}>{children}</InventoryContext.Provider>;
}

export function useInventory(): InventoryContextValue {
  const ctx = useContext(InventoryContext);
  if (!ctx) throw new Error('useInventory must be used inside InventoryProvider');
  return ctx;
}
