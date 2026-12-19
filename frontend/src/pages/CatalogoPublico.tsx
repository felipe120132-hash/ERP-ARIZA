import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import {
  CheckCircle2,
  Minus,
  Package,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import BrandLogo from "@/components/BrandLogo";
import ThemeToggle from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  catalogoQrService,
  type CatalogoPublicoData,
  type PedidoPublicoCreado,
  type ProductoPublico,
} from "@/services/catalogoQrService";
import { obtenerImagenes } from "@/services/imagenesService";
import { formatCOP } from "@/lib/cartera";
import { normalize } from "@/lib/catalog";

function PublicProductImage({
  producto,
  url,
  onZoom,
}: {
  producto: ProductoPublico;
  url?: string;
  onZoom: (info: { url: string; nombre: string; sku: string }) => void;
}) {
  const [failed, setFailed] = useState(false);

  if (url && !failed) {
    return (
      <button
        type="button"
        className="public-card-media has-photo"
        onClick={() => onZoom({ url, nombre: producto.nombre, sku: producto.sku })}
        aria-label={`Ampliar foto de ${producto.nombre}`}
      >
        <img
          src={url}
          alt={producto.nombre}
          loading="lazy"
          onError={() => setFailed(true)}
        />
        <span className="public-zoom-hint" aria-hidden="true">
          <ZoomIn size={14} />
        </span>
      </button>
    );
  }

  return (
    <div
      className={`public-card-media empty category-${producto.categoria.length % 4}`}
      aria-hidden="true"
    >
      <Package size={40} strokeWidth={1.2} />
      <span>Sin imagen</span>
    </div>
  );
}

export default function CatalogoPublico() {
  const { token } = useParams();
  const [data, setData] = useState<CatalogoPublicoData | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const [zoomPhoto, setZoomPhoto] = useState<{
    url: string;
    nombre: string;
    sku: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [categoria, setCategoria] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const [nombreCliente, setNombreCliente] = useState("");
  const [telefono, setTelefono] = useState("");
  const [notas, setNotas] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState<PedidoPublicoCreado | null>(
    null,
  );

  useEffect(() => {
    if (!token) {
      setError("Enlace de catálogo no válido.");
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setError(null);
    catalogoQrService
      .obtenerCatalogoPublico(token)
      .then((res) => {
        if (!live) return;
        setData(res.data);
        setError(res.error);
        setLoading(false);
        const paths = (res.data?.productos ?? [])
          .map((p) => p.imagen_path)
          .filter((p): p is string => Boolean(p));
        if (paths.length > 0) {
          void obtenerImagenes(paths).then((urls) => {
            if (live) setImages(urls);
          });
        } else {
          setImages({});
        }
      })
      .catch(() => {
        if (!live) return;
        setError("No pudimos abrir este catálogo. Verifica tu conexión.");
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [token]);

  const productos = data?.productos ?? [];
  const categorias = useMemo(
    () => [...new Set(productos.map((p) => p.categoria))].sort(),
    [productos],
  );

  const filtrados = useMemo(() => {
    const qNorm = normalize(query);
    return productos.filter((p) => {
      const okQ =
        !qNorm ||
        normalize(p.nombre).includes(qNorm) ||
        normalize(p.sku).includes(qNorm);
      const okCat = !categoria || p.categoria === categoria;
      return okQ && okCat;
    });
  }, [productos, query, categoria]);

  const prodMap = useMemo(
    () => new Map<string, ProductoPublico>(productos.map((p) => [p.id, p])),
    [productos],
  );

  const cartLines = useMemo(() => {
    const out: Array<{ producto: ProductoPublico; cantidad: number; subtotal: number }> = [];
    for (const [pid, qty] of Object.entries(cart)) {
      const p = prodMap.get(pid);
      if (p && qty > 0) {
        out.push({
          producto: p,
          cantidad: qty,
          subtotal: Math.round(p.precio * qty * 100) / 100,
        });
      }
    }
    return out;
  }, [cart, prodMap]);

  const totalUnidades = cartLines.reduce((acc, l) => acc + l.cantidad, 0);
  const subtotalPedido =
    Math.round(cartLines.reduce((acc, l) => acc + l.subtotal, 0) * 100) / 100;

  function setQty(productId: string, nextQty: number) {
    setCart((prev) => {
      const next = { ...prev };
      if (nextQty <= 0) delete next[productId];
      else next[productId] = nextQty;
      return next;
    });
  }

  async function enviarPedido(e: FormEvent) {
    e.preventDefault();
    if (!token || !data || sending || cartLines.length === 0) return;

    if (data.enlace.requiere_datos_cliente && nombreCliente.trim().length < 2) {
      setSendError("Por favor escribe tu nombre o el nombre de tu tienda.");
      return;
    }

    setSending(true);
    setSendError(null);

    const res = await catalogoQrService.crearPedidoPublico({
      token,
      nombre_cliente: data.enlace.requiere_datos_cliente
        ? nombreCliente.trim()
        : undefined,
      telefono: telefono.trim() || undefined,
      notas: notas.trim() || undefined,
      items: cartLines.map((l) => ({
        producto_id: l.producto.id,
        cantidad: l.cantidad,
      })),
    });

    setSending(false);
    if (res.error || !res.data) {
      setSendError(res.error ?? "No pudimos enviar tu pedido. Intenta nuevamente.");
      return;
    }

    setConfirmado(res.data);
    setCart({});
    setNotas("");
    setCheckoutOpen(false);
  }

  if (loading) {
    return (
      <div className="public-shell">
        <div className="public-center-card" role="status">
          <BrandLogo />
          <h2>Cargando catálogo…</h2>
          <p>Un momento mientras preparamos tus precios vigentes.</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="public-shell">
        <div className="public-center-card" role="alert">
          <BrandLogo />
          <h2>Catálogo no disponible</h2>
          <p>{error ?? "Este enlace ya no se encuentra activo."}</p>
        </div>
      </div>
    );
  }

  if (confirmado) {
    return (
      <div className="public-shell">
        <div className="public-center-card" role="status">
          <CheckCircle2 size={46} color="#168a4c" />
          <span className="eyebrow">DISTRIBUCIONES ARIZA</span>
          <h2>¡Pedido #PW-{confirmado.consecutivo} enviado!</h2>
          <p>
            Recibimos tu solicitud por un subtotal estimado de{" "}
            <strong>{formatCOP(confirmado.subtotal_estimado)}</strong> (antes de
            IVA). Nuestro equipo ya tiene la alerta en el sistema para confirmar
            y despachar tu pedido.
          </p>
          <Button
            onClick={() => {
              setConfirmado(null);
            }}
          >
            Hacer otro pedido
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="public-shell">
      <header className="public-header">
        <div className="public-header-inner">
          <div className="brand">
            <BrandLogo />
            <div>
              <strong>Distribuciones Ariza</strong>
              <small>
                {data.enlace.cliente_nombre
                  ? `CATÁLOGO PARA ${data.enlace.cliente_nombre.toUpperCase()}`
                  : `CATÁLOGO · ${data.enlace.nombre.toUpperCase()}`}
              </small>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ThemeToggle compact className="public-theme-btn" />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCheckoutOpen(true)}
              disabled={cartLines.length === 0}
            >
              <ShoppingBag size={16} />
              Mi pedido ({cartLines.length})
            </Button>
          </div>
        </div>
      </header>

      <main className="public-main">
        <div className="public-toolbar">
          <div className="search-field" style={{ flex: 1 }}>
            <Search size={17} />
            <Input
              aria-label="Buscar producto"
              placeholder="Buscar producto o código…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label="Filtrar por categoría"
            className="recordatorio-select"
            style={{ maxWidth: 220 }}
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
          >
            <option value="">Todas las categorías</option>
            {categorias.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {!filtrados.length ? (
          <div className="empty-state">
            <Package size={32} />
            <h3>No encontramos productos</h3>
            <p>Prueba buscando con otro nombre o categoría.</p>
          </div>
        ) : (
          <div className="public-grid">
            {filtrados.map((prod) => {
              const qty = cart[prod.id] ?? 0;
              const imgUrl = prod.imagen_path ? images[prod.imagen_path] : undefined;
              return (
                <article
                  key={prod.id}
                  className={`public-card ${!prod.disponible ? "public-card-out" : ""}`}
                >
                  <PublicProductImage
                    producto={prod}
                    url={imgUrl}
                    onZoom={setZoomPhoto}
                  />
                  <div className="public-card-top">
                    <span className="eyebrow">
                      {prod.sku} · {prod.categoria}
                    </span>
                    <span
                      className={`public-avail ${prod.disponible ? "ok" : "out"}`}
                    >
                      {prod.disponible ? "Disponible" : "Agotado"}
                    </span>
                  </div>
                  <h3>{prod.nombre}</h3>
                  <div className="public-card-bottom">
                    <div>
                      <strong className="public-price">
                        {formatCOP(prod.precio)}
                      </strong>
                      <small className="muted block">Precio base sin IVA</small>
                    </div>
                    {!prod.disponible ? (
                      <Button variant="outline" size="sm" disabled>
                        Agotado
                      </Button>
                    ) : qty === 0 ? (
                      <Button
                        size="sm"
                        onClick={() => setQty(prod.id, 1)}
                        aria-label={`Agregar ${prod.nombre}`}
                      >
                        <Plus size={15} />
                        Agregar
                      </Button>
                    ) : (
                      <div className="order-qty-stepper">
                        <button
                          type="button"
                          className="qty-step-btn"
                          aria-label={`Restar ${prod.nombre}`}
                          onClick={() => setQty(prod.id, qty - 1)}
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={qty}
                          aria-label={`Cantidad de ${prod.nombre}`}
                          onChange={(e) => {
                            const val = Math.max(0, Math.floor(Number(e.target.value) || 0));
                            setQty(prod.id, val);
                          }}
                        />
                        <button
                          type="button"
                          className="qty-step-btn"
                          aria-label={`Sumar ${prod.nombre}`}
                          onClick={() => setQty(prod.id, qty + 1)}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {cartLines.length > 0 && (
        <div className="public-floating-bar">
          <div>
            <small>
              {cartLines.length}{" "}
              {cartLines.length === 1 ? "referencia" : "referencias"} ·{" "}
              {totalUnidades} und.
            </small>
            <strong>{formatCOP(subtotalPedido)}</strong>
          </div>
          <Button onClick={() => setCheckoutOpen(true)}>
            <ShoppingBag size={16} />
            Revisar y enviar pedido
          </Button>
        </div>
      )}

      <Sheet
        open={checkoutOpen}
        onOpenChange={(open) => !open && !sending && setCheckoutOpen(false)}
      >
        <SheetContent className="abono-sheet recordatorio-sheet">
          <SheetHeader>
            <span className="eyebrow">SOLICITUD DE PEDIDO</span>
            <SheetTitle>Tu pedido ({cartLines.length})</SheetTitle>
            <SheetDescription>
              {data.enlace.cliente_nombre
                ? `Pedido para ${data.enlace.cliente_nombre}. Revisa las cantidades antes de enviarlo.`
                : "Revisa tus productos y deja tus datos para confirmar el despacho."}
            </SheetDescription>
          </SheetHeader>
          <div className="abono-body">
            <form className="recordatorio-form" onSubmit={enviarPedido}>
              <div className="public-cart-list">
                {cartLines.map((line) => {
                  const thumb = line.producto.imagen_path
                    ? images[line.producto.imagen_path]
                    : undefined;
                  return (
                    <div key={line.producto.id} className="public-cart-row">
                      <div className="public-cart-row-left">
                        {thumb && (
                          <img
                            src={thumb}
                            alt=""
                            className="public-cart-thumb"
                            loading="lazy"
                          />
                        )}
                        <div>
                          <strong>{line.producto.nombre}</strong>
                          <small className="muted block">
                            {formatCOP(line.producto.precio)} × {line.cantidad} ={" "}
                            <strong>{formatCOP(line.subtotal)}</strong>
                          </small>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Quitar ${line.producto.nombre}`}
                        onClick={() => setQty(line.producto.id, 0)}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </div>
                  );
                })}
              </div>

              <div className="order-subtotal" style={{ margin: 0 }}>
                <small>Subtotal estimado (sin IVA)</small>
                <strong>{formatCOP(subtotalPedido)}</strong>
              </div>

              {data.enlace.requiere_datos_cliente && (
                <>
                  <div className="recordatorio-field">
                    <Label htmlFor="pub-nombre">Tu nombre o tienda</Label>
                    <Input
                      id="pub-nombre"
                      required
                      minLength={2}
                      maxLength={160}
                      placeholder="Ej. Acuario El Sol"
                      value={nombreCliente}
                      disabled={sending}
                      onChange={(e) => setNombreCliente(e.target.value)}
                    />
                  </div>
                  <div className="recordatorio-field">
                    <Label htmlFor="pub-tel">Teléfono / WhatsApp (opcional)</Label>
                    <Input
                      id="pub-tel"
                      maxLength={40}
                      placeholder="Ej. 300 123 4567"
                      value={telefono}
                      disabled={sending}
                      onChange={(e) => setTelefono(e.target.value)}
                    />
                  </div>
                </>
              )}

              <div className="recordatorio-field">
                <Label htmlFor="pub-notas">Notas para tu pedido (opcional)</Label>
                <textarea
                  id="pub-notas"
                  className="recordatorio-textarea"
                  rows={3}
                  maxLength={500}
                  placeholder="Ej. Entregar en la tarde, enviar factura…"
                  value={notas}
                  disabled={sending}
                  onChange={(e) => setNotas(e.target.value)}
                />
              </div>

              {sendError && (
                <p className="error-box" role="alert">
                  {sendError}
                </p>
              )}

              <div className="recordatorio-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={sending}
                  onClick={() => setCheckoutOpen(false)}
                >
                  Seguir viendo
                </Button>
                <Button
                  type="submit"
                  disabled={sending || cartLines.length === 0}
                >
                  {sending ? "Enviando…" : "Enviar pedido"}
                </Button>
              </div>
            </form>
          </div>
        </SheetContent>
      </Sheet>

      {zoomPhoto && (
        <div
          className="public-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Foto de ${zoomPhoto.nombre}`}
          onClick={() => setZoomPhoto(null)}
        >
          <div
            className="public-lightbox-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="public-lightbox-head">
              <div>
                <span className="eyebrow">{zoomPhoto.sku}</span>
                <h3>{zoomPhoto.nombre}</h3>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Cerrar vista ampliada"
                onClick={() => setZoomPhoto(null)}
              >
                <X size={18} />
              </Button>
            </div>
            <div className="public-lightbox-img-wrap">
              <img src={zoomPhoto.url} alt={zoomPhoto.nombre} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
