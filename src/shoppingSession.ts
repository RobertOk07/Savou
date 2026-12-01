import { decodeDraft, emptyDraft, encodeDraft, type Draft, type Product } from './productDraft.ts';
import { isFuelCategory, isFuelUnit } from './fuel.ts';

export const vehiclesEnabled = process.env.EXPO_PUBLIC_SAVOU_VEHICLES === '1';
export type ShoppingMode = 'estimate' | 'compare';
type SavedResult = { mode: ShoppingMode; draft: Draft };
export type ShoppingSession = Record<ShoppingMode, Draft> & { saved: SavedResult[] };

export function consumerProduct(product: Product) {
  return vehiclesEnabled || !(isFuelCategory(product.category) || isFuelUnit(product.energyUnit) || isFuelCategory(product.catalogue?.category));
}

export function emptyShoppingSession(): ShoppingSession {
  return { estimate: emptyDraft(), compare: emptyDraft(), saved: [] };
}

export function saveResult(session: ShoppingSession, mode: ShoppingMode, draft: Draft): ShoppingSession {
  if (!draft.products.length && !draft.editor) return session;
  const key = encodeDraft(draft);
  if (session.saved.some((item) => item.mode === mode && encodeDraft(item.draft) === key)) return session;
  return { ...session, saved: [{ mode, draft }, ...session.saved] };
}

export function decodeShoppingSession(raw: string | null, legacy: string | null): ShoppingSession {
  let session = emptyShoppingSession();
  if (raw !== null) {
    try {
      const data = JSON.parse(raw);
      session = {
        estimate: decodeDraft(data.estimate ?? null),
        compare: decodeDraft(data.compare ?? null),
        saved: Array.isArray(data.saved) ? data.saved.flatMap((item: { mode?: ShoppingMode; draft?: string } | null) =>
          item?.mode === 'compare' || item?.mode === 'estimate' ? [{ mode: item.mode, draft: decodeDraft(item.draft ?? null) }] : []) : [],
      };
    } catch {
      // A damaged session can be reopened as an empty workspace.
    }
  } else {
    const draft = decodeDraft(legacy);
    const mode = draft.products.length > 1 || draft.editor?.index === 1 ? 'compare' : 'estimate';
    session[mode] = draft;
  }

  for (const mode of ['estimate', 'compare'] as const) {
    const draft = session[mode];
    const products = draft.products.filter(consumerProduct);
    const validEditor = !draft.editor || consumerProduct(draft.editor.product);
    if (products.length !== draft.products.length || !validEditor) {
      session = saveResult(session, mode, draft);
      const editor = validEditor && draft.editor
        ? { ...draft.editor, index: draft.products.slice(0, draft.editor.index).filter(consumerProduct).length as 0 | 1 }
        : null;
      session[mode] = { ...draft, products, editor };
    }
  }
  return session;
}

export function encodeShoppingSession(session: ShoppingSession): string {
  return JSON.stringify({
    estimate: encodeDraft(session.estimate),
    compare: encodeDraft(session.compare),
    saved: session.saved.map(({ mode, draft }) => ({ mode, draft: encodeDraft(draft) })),
  });
}
