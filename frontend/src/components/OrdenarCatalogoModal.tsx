import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  GripVertical,
  Package,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { comparePersonalizado, normalize } from "@/lib/catalog";
import { productosService } from "@/services/productosService";
import type { Producto } from "@/types/schemas";

interface OrdenarCatalogoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  products: Producto[];
  images: Record<string, string>;
  onSaved: () => void;
}

type DragState = {
  dragId: string;
  targetId: string | null;
  position: "before" | "after";
};

function moveInOrder(
  ids: string[],
  dragId: string,
  targetId: string,
  position: "before" | "after",
): string[] {
  if (dragId === targetId) return ids;
  const next = ids.filter((id) => id !== dragId);
  const targetIdx = next.indexOf(targetId);
  if (targetIdx === -1) return ids;
  const insertIdx = position === "after" ? targetIdx + 1 : targetIdx;
  next.splice(insertIdx, 0, dragId);
  return next;
}

export default function OrdenarCatalogoModal({
  open,
  onOpenChange,
  products,
  images,
  onSaved,
}: OrdenarCatalogoModalProps) {
  const initialIds = useMemo(
    () => [...products].sort(comparePersonalizado).map((p) => p.id),
    [products],
  );
  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );
  const categories = useMemo(
    () => [...new Set(products.map((p) => p.categoria))].sort(),
    [products],
  );

  const [orderIds, setOrderIds] = useState<string[]>(initialIds);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragRef = useRef<DragState | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const pointerYRef = useRef<number>(0);

  useEffect(() => {
    if (open) {
      setOrderIds(initialIds);
      setSearch("");
      setCategory("all");
      setError(null);
      setSaving(false);
      setDrag(null);
      dragRef.current = null;
    }
  }, [open, initialIds]);

  useEffect(() => {
    return () => {
      if (scrollFrameRef.current !== null) {
        cancelAnimationFrame(scrollFrameRef.current);
      }
    };
  }, []);

  const orderedProducts = useMemo(
    () =>
      orderIds
        .map((id) => productMap.get(id))
        .filter((p): p is Producto => Boolean(p)),
    [orderIds, productMap],
  );

  const visibleProducts = useMemo(() => {
    const term = normalize(search.trim());
    return orderedProducts.filter((product) => {
      if (category !== "all" && product.categoria !== category) return false;
      if (!term) return true;
      return normalize(`${product.nombre} ${product.sku}`).includes(term);
    });
  }, [orderedProducts, search, category]);

  const changedCount = useMemo(() => {
    let diff = 0;
    for (let i = 0; i < initialIds.length; i++) {
      if (initialIds[i] !== orderIds[i]) diff++;
    }
    return diff;
  }, [initialIds, orderIds]);

  function stopAutoScroll() {
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
  }

  function updateDropTarget(clientY: number, dragId: string) {
    let closestId: string | null = null;
    let closestPos: "before" | "after" = "before";
    let closestDist = Number.POSITIVE_INFINITY;

    for (const product of visibleProducts) {
      const el = rowRefs.current.get(product.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      const dist = Math.abs(clientY - mid);
      if (dist < closestDist) {
        closestDist = dist;
        closestId = product.id;
        closestPos = clientY < mid ? "before" : "after";
      }
    }

    const next: DragState = {
      dragId,
      targetId: closestId,
      position: closestPos,
    };
    dragRef.current = next;
    setDrag(next);
  }

  function runAutoScroll(dragId: string) {
    const container = listRef.current;
    if (!container || !dragRef.current) {
      stopAutoScroll();
      return;
    }
    const rect = container.getBoundingClientRect();
    const edge = 56;
    const y = pointerYRef.current;
    let delta = 0;
    if (y < rect.top + edge) {
      delta = -Math.ceil(((rect.top + edge - y) / edge) * 14);
    } else if (y > rect.bottom - edge) {
      delta = Math.ceil(((y - (rect.bottom - edge)) / edge) * 14);
    }
    if (delta !== 0) {
      container.scrollTop += delta;
      updateDropTarget(y, dragId);
    }
    scrollFrameRef.current = requestAnimationFrame(() => runAutoScroll(dragId));
  }

  function handlePointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    productId: string,
  ) {
    if (saving || visibleProducts.length < 2) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerYRef.current = event.clientY;
    const initial: DragState = {
      dragId: productId,
      targetId: productId,
      position: "before",
    };
    dragRef.current = initial;
    setDrag(initial);
    stopAutoScroll();
    scrollFrameRef.current = requestAnimationFrame(() =>
      runAutoScroll(productId),
    );
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = dragRef.current;
    if (!current) return;
    event.preventDefault();
    pointerYRef.current = event.clientY;
    updateDropTarget(event.clientY, current.dragId);
  }

  function finishDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = dragRef.current;
    stopAutoScroll();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (current && current.targetId && current.targetId !== current.dragId) {
      setOrderIds((prev) =>
        moveInOrder(prev, current.dragId, current.targetId!, current.position),
      );
      setError(null);
    }
    dragRef.current = null;
    setDrag(null);
  }

  function moveByStep(productId: string, direction: -1 | 1) {
    const idx = visibleProducts.findIndex((p) => p.id === productId);
    const neighbor = visibleProducts[idx + direction];
    if (!neighbor) return;
    setOrderIds((prev) =>
      moveInOrder(
        prev,
        productId,
        neighbor.id,
        direction < 0 ? "before" : "after",
      ),
    );
    setError(null);
  }

  function moveToTop(productId: string) {
    const firstVisible = visibleProducts[0];
    if (!firstVisible || firstVisible.id === productId) return;
    setOrderIds((prev) => moveInOrder(prev, productId, firstVisible.id, "before"));
    setError(null);
  }

  function applyBaseSort(mode: "sku" | "nombre") {
    setOrderIds((prev) => {
      const next = prev
        .map((id) => productMap.get(id))
        .filter((p): p is Producto => Boolean(p));
      if (mode === "sku") {
        next.sort(
          (a, b) =>
            a.sku.localeCompare(b.sku, "es", {
              numeric: true,
              sensitivity: "base",
            }) || a.id.localeCompare(b.id),
        );
      } else {
        next.sort(
          (a, b) =>
            a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" }) ||
            a.sku.localeCompare(b.sku, "es", {
              numeric: true,
              sensitivity: "base",
            }),
        );
      }
      return next.map((p) => p.id);
    });
    setError(null);
  }

  async function handleSave() {
    if (saving || orderIds.length === 0) return;
    setSaving(true);
    setError(null);
    const result = await productosService.guardarOrdenCatalogo(orderIds);
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    onSaved();
    onOpenChange(false);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <SheetContent className="order-sheet" side="right">
        <SheetHeader className="order-sheet-header">
          <SheetDescription>
            ORDEN PERSONALIZADO · {products.length} PRODUCTOS
          </SheetDescription>
          <SheetTitle>Organizar catálogo</SheetTitle>
          <p className="order-sheet-subtitle">
            Arrastra desde <GripVertical size={13} className="inline" /> o usa
            las flechas para definir el orden exacto. También aplica al catálogo
            público QR.
          </p>
        </SheetHeader>

        <div className="order-sheet-controls">
          <div className="order-sheet-search">
            <Search size={15} />
            <Input
              aria-label="Buscar producto para ordenar"
              placeholder="Buscar por nombre o SKU…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                aria-label="Limpiar búsqueda de orden"
                onClick={() => setSearch("")}
              >
                <X size={14} />
              </button>
            )}
          </div>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label="Filtrar categoría para ordenar">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las categorías</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="order-sheet-presets">
            <span>Base rápida:</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => applyBaseSort("sku")}
            >
              SKU (1–9)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => applyBaseSort("nombre")}
            >
              Nombre (A–Z)
            </Button>
          </div>
        </div>

        {error && (
          <div className="order-sheet-error" role="alert">
            {error}
          </div>
        )}

        <div
          className={`order-playlist${drag ? " is-dragging-active" : ""}`}
          ref={listRef}
          role="list"
          aria-label="Lista ordenable de productos"
        >
          {visibleProducts.length === 0 ? (
            <div className="order-playlist-empty">
              No hay productos que coincidan con el filtro.
            </div>
          ) : (
            visibleProducts.map((product, visibleIndex) => {
              const globalPos = orderIds.indexOf(product.id) + 1;
              const imgUrl = product.imagen_path
                ? images[product.imagen_path]
                : undefined;
              const isDragging = drag?.dragId === product.id;
              const isDropBefore =
                drag?.targetId === product.id &&
                drag.dragId !== product.id &&
                drag.position === "before";
              const isDropAfter =
                drag?.targetId === product.id &&
                drag.dragId !== product.id &&
                drag.position === "after";

              return (
                <div
                  key={product.id}
                  role="listitem"
                  ref={(el) => {
                    if (el) rowRefs.current.set(product.id, el);
                    else rowRefs.current.delete(product.id);
                  }}
                  className={[
                    "order-track",
                    isDragging ? "is-dragging" : "",
                    isDropBefore ? "is-drop-before" : "",
                    isDropAfter ? "is-drop-after" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <button
                    type="button"
                    className="order-grip"
                    aria-label={`Arrastrar ${product.nombre}`}
                    disabled={saving || visibleProducts.length < 2}
                    onPointerDown={(e) => handlePointerDown(e, product.id)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={finishDrag}
                    onPointerCancel={finishDrag}
                  >
                    <GripVertical size={17} />
                  </button>
                  <span className="order-pos">{globalPos}</span>
                  <div className="order-thumb" aria-hidden="true">
                    {imgUrl ? (
                      <img src={imgUrl} alt="" loading="lazy" />
                    ) : (
                      <Package size={16} strokeWidth={1.5} />
                    )}
                  </div>
                  <div className="order-track-meta">
                    <strong>{product.nombre}</strong>
                    <span>
                      {product.sku} · {product.categoria}
                    </span>
                  </div>
                  <div className="order-track-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Subir ${product.nombre}`}
                      disabled={saving || visibleIndex === 0}
                      onClick={() => moveByStep(product.id, -1)}
                    >
                      <ArrowUp size={14} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Bajar ${product.nombre}`}
                      disabled={
                        saving || visibleIndex === visibleProducts.length - 1
                      }
                      onClick={() => moveByStep(product.id, 1)}
                    >
                      <ArrowDown size={14} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Mover al inicio"
                      aria-label={`Mover ${product.nombre} al inicio`}
                      disabled={saving || visibleIndex === 0}
                      onClick={() => moveToTop(product.id)}
                    >
                      <ArrowUpToLine size={14} />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="order-sheet-footer">
          <span className="order-sheet-status">
            {changedCount === 0
              ? "Sin cambios pendientes"
              : `${changedCount} ${changedCount === 1 ? "posición modificada" : "posiciones modificadas"}`}
          </span>
          <div className="order-sheet-footer-actions">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={saving || orderIds.length === 0}
              onClick={() => void handleSave()}
            >
              {saving ? "Guardando…" : "Guardar orden"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
