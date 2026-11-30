import { usePreciosPedido } from "@/hooks/usePreciosPedido";
import { subtotalPedido } from "@/lib/subtotalPedido";
import { formatCOP } from "@/lib/cartera";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ShoppingBag,
  Trash2,
  CheckCircle2,
  Eye,
  EyeOff,
  Package,
  Minus,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch as SwitchPrimitive } from "radix-ui";
import { clientesService } from "@/services/clientesService";
import { rentabilidadService, roundMoney } from "@/services/rentabilidadService";
import { useAuth } from "@/context/AuthContext";
import { usePedido } from "@/context/PedidoContext";
import { normalize } from "@/lib/catalog";
import type { Cliente, Producto } from "@/types/schemas";
function CartThumb({ name, url }: { name: string; url?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="order-line-thumb" aria-hidden="true">
      {url && !failed ? (
        <img
          src={url}
          alt={name}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <Package size={16} strokeWidth={1.6} />
      )}
    </span>
  );
}

export default function Carrito({
  products,
  images = {},
  loading,
  onCreated,
}: {
  products: Producto[];
  images?: Record<string, string>;
  loading: boolean;
  onCreated: () => void;
}) {
  const { user, perfil } = useAuth();
  const isAdmin = perfil?.rol === "ADMIN";
  const autoOneDriveKey = user ? `ariza:auto-onedrive:${user.id}` : "";
  const pedido = usePedido(),
    navigate = useNavigate();
  const [clientes, setClientes] = useState<Cliente[]>([]),
    [search, setSearch] = useState(""),
    [error, setError] = useState<string | null>(null),
    [cargando, setCargando] = useState(true),
    [attempt, setAttempt] = useState(0),
    [review, setReview] = useState(false),
    [autoOneDrive, setAutoOneDrive] = useState<boolean>(() => {
      if (!autoOneDriveKey) return false;
      try {
        return localStorage.getItem(autoOneDriveKey) === "1";
      } catch {
        return false;
      }
    }),
    [mostrarGanancia, setMostrarGanancia] = useState(false),
    [costosMap, setCostosMap] = useState<Map<string, number> | null>(null),
    [cargandoCostos, setCargandoCostos] = useState(false);

  useEffect(() => {
    if (!isAdmin || !mostrarGanancia || costosMap !== null) return;
    let live = true;
    setCargandoCostos(true);
    rentabilidadService
      .listarCostosProducto()
      .then((res) => {
        if (!live) return;
        const map = new Map<string, number>();
        for (const item of res.data ?? []) {
          map.set(item.producto_id, item.costo_llegada);
        }
        setCostosMap(map);
        setCargandoCostos(false);
      })
      .catch(() => {
        if (!live) return;
        setCostosMap(new Map());
        setCargandoCostos(false);
      });
    return () => {
      live = false;
    };
  }, [isAdmin, mostrarGanancia, costosMap]);
  useEffect(() => {
    let active = true;
    setCargando(true);
    setError(null);
    clientesService
      .listarClientes()
      .then((result) => {
        if (active) {
          setClientes((result.data ?? []).filter((x) => x.activo));
          setError(result.error);
          setCargando(false);
        }
      })
      .catch(() => {
        if (active) {
          setError("No pudimos cargar los clientes.");
          setCargando(false);
        }
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const cliente = clientes.find((x) => x.id === pedido.cliente),
    blocked = pedido.enviando || pedido.incierto;
  const invalid = pedido.lineas.some((line) => {
    const product = products.find((x) => x.id === line.producto.id),
      quantity = Number(line.cantidad);
    return (
      !product ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > product.stock_actual ||
      Math.abs(quantity * 100 - Math.round(quantity * 100)) > 1e-7
    );
  });
  const precios = usePreciosPedido(cliente?.id ?? "");
  let estimate: ReturnType<typeof subtotalPedido> | null = null;
  let estimateError: string | null = null;
  if (cliente && precios.data && !invalid && !loading) {
    try {
      estimate = subtotalPedido(cliente, pedido.lineas, products, precios.data);
    } catch (e) {
      estimateError =
        e instanceof Error ? e.message : "No se pudo calcular el subtotal.";
    }
  }
  const valid =
    !!cliente &&
    !invalid &&
    pedido.lineas.length > 0 &&
    !loading &&
    !cargando &&
    !error &&
    !!estimate;

  let gananciaPedido: {
    ganancia: number;
    margenPct: number | null;
    lineasConCosto: number;
    lineasSinCosto: number;
    porProducto: Map<string, number | null>;
  } | null = null;

  if (isAdmin && estimate && costosMap) {
    let subtotalCosteado = 0;
    let costoTotal = 0;
    let lineasConCosto = 0;
    let lineasSinCosto = 0;
    const porProducto = new Map<string, number | null>();

    for (const line of pedido.lineas) {
      const imp = estimate.detalle.get(line.producto.id);
      const costoUnitario = costosMap.get(line.producto.id);
      const qty = Number(line.cantidad);
      if (imp && costoUnitario !== undefined && Number.isFinite(qty) && qty > 0) {
        const costoLinea = roundMoney(costoUnitario * qty);
        const ganLinea = roundMoney(imp.subtotal - costoLinea);
        porProducto.set(line.producto.id, ganLinea);
        subtotalCosteado = roundMoney(subtotalCosteado + imp.subtotal);
        costoTotal = roundMoney(costoTotal + costoLinea);
        lineasConCosto++;
      } else {
        porProducto.set(line.producto.id, null);
        lineasSinCosto++;
      }
    }

    const ganancia = roundMoney(subtotalCosteado - costoTotal);
    const margenPct =
      subtotalCosteado > 0
        ? roundMoney((ganancia / subtotalCosteado) * 100)
        : null;

    gananciaPedido = {
      ganancia,
      margenPct,
      lineasConCosto,
      lineasSinCosto,
      porProducto,
    };
  }
  return (
    <aside
      id="pedido-en-curso"
      className="order-cart"
      aria-label="Pedido en curso"
    >
      <div className="order-title">
        <ShoppingBag size={20} />
        <div>
          <span className="eyebrow">VENTA NUEVA</span>
          <h2>Pedido en curso</h2>
        </div>
        <span className="order-count">{pedido.lineas.length}</span>
      </div>
      {pedido.creada && (
        <div className="order-success" role="status">
          <CheckCircle2 size={18} />
          Remisión creada.{" "}
          <Link to={`/remisiones/${pedido.creada}`}>Ver detalle</Link>
        </div>
      )}
      <fieldset disabled={blocked} className="order-fields">
        <Label htmlFor="buscar-cliente">Cliente</Label>
        <Input
          id="buscar-cliente"
          placeholder="Buscar cliente…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Seleccionar cliente"
          value={pedido.cliente}
          onChange={(e) => {
            pedido.setCliente(e.target.value);
            setReview(false);
          }}
          disabled={blocked || cargando || !!error}
        >
          <option value="">
            {cargando ? "Cargando clientes…" : "Selecciona un cliente"}
          </option>
          {clientes
            .filter(
              (x) =>
                x.id === pedido.cliente ||
                normalize(x.nombre_tienda).includes(normalize(search)),
            )
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.nombre_tienda}
              </option>
            ))}
        </select>
        {!cargando && !error && !clientes.length && (
          <p>No hay clientes activos disponibles.</p>
        )}
        {error && (
          <div role="alert" className="error-box">
            {error}
            <Button
              type="button"
              variant="outline"
              onClick={() => setAttempt((x) => x + 1)}
            >
              Reintentar clientes
            </Button>
          </div>
        )}
        {cliente && (
          <p className="order-client-info">
            {cliente.tipo_cliente === "TIENDA" ? "Tienda" : "Distribuidor"}
            {cliente.en_mora ? " · Cliente en mora" : ""}
          </p>
        )}
        <div className="order-lines">
          {!pedido.lineas.length ? (
            <div className="order-empty">
              <ShoppingBag size={28} />
              <p>Tu próximo pedido empieza aquí.</p>
              <small>Agrega productos desde el catálogo.</small>
            </div>
          ) : (
            pedido.lineas.map((line) => {
              const product = products.find((x) => x.id === line.producto.id);
              const importe = estimate?.detalle.get(line.producto.id);
              const imgPath = product?.imagen_path ?? line.producto.imagen_path;
              const imgUrl = imgPath ? images[imgPath] : undefined;
              return (
                <div className="order-line" key={line.producto.id}>
                  <span className="order-line-head">
                    <CartThumb name={line.producto.nombre} url={imgUrl} />
                    <span className="order-line-info">
                      <strong>{line.producto.nombre}</strong>
                      <small>
                        {line.producto.sku} ·{" "}
                        {product
                          ? `${product.stock_actual} disponibles`
                          : "Producto no disponible"}
                      </small>
                    </span>
                  </span>
                  {importe && (
                    <small className="order-line-price">
                      {formatCOP(importe.precio)} por unidad ·{" "}
                      {importe.especial ? "Precio especial" : "Precio base"}
                      <br />
                      Subtotal: {formatCOP(importe.subtotal)}
                      {isAdmin && (
                        <>
                          <br />
                          Ganancia:{" "}
                          {!mostrarGanancia ? (
                            <strong>$ ****</strong>
                          ) : cargandoCostos ? (
                            "Calculando…"
                          ) : gananciaPedido?.porProducto.get(line.producto.id) !=
                            null ? (
                            <strong
                              className={
                                (gananciaPedido.porProducto.get(
                                  line.producto.id,
                                ) ?? 0) >= 0
                                  ? "profit-positive"
                                  : "profit-negative"
                              }
                            >
                              {(gananciaPedido.porProducto.get(
                                line.producto.id,
                              ) ?? 0) >= 0
                                ? "+"
                                : ""}
                              {formatCOP(
                                gananciaPedido.porProducto.get(
                                  line.producto.id,
                                ) ?? 0,
                              )}
                            </strong>
                          ) : (
                            "Sin costo registrado"
                          )}
                        </>
                      )}
                    </small>
                  )}
                  <div>
                    <div className="order-qty-stepper">
                      <button
                        type="button"
                        className="qty-step-btn"
                        aria-label={`Restar unidad de ${line.producto.nombre}`}
                        disabled={
                          blocked ||
                          (Number.isFinite(Number(line.cantidad)) &&
                            Number(line.cantidad) <= 1)
                        }
                        onClick={() => {
                          const curr = Number(line.cantidad);
                          const next =
                            !Number.isFinite(curr) || curr <= 2
                              ? 1
                              : roundMoney(curr - 1);
                          pedido.cantidad(line.producto.id, String(next));
                          setReview(false);
                        }}
                      >
                        <Minus size={14} />
                      </button>
                      <Label
                        className="sr-only"
                        htmlFor={`qty-${line.producto.id}`}
                      >
                        Cantidad de {line.producto.nombre}
                      </Label>
                      <Input
                        id={`qty-${line.producto.id}`}
                        type="number"
                        min="1"
                        step="1"
                        max={product?.stock_actual}
                        value={line.cantidad}
                        onChange={(e) => {
                          pedido.cantidad(line.producto.id, e.target.value);
                          setReview(false);
                        }}
                      />
                      <button
                        type="button"
                        className="qty-step-btn"
                        aria-label={`Sumar unidad de ${line.producto.nombre}`}
                        disabled={
                          blocked ||
                          (!!product &&
                            Number.isFinite(Number(line.cantidad)) &&
                            Number(line.cantidad) >= product.stock_actual)
                        }
                        onClick={() => {
                          const curr = Number(line.cantidad);
                          const base =
                            !Number.isFinite(curr) || curr < 0 ? 0 : curr;
                          const rawNext = roundMoney(base + 1);
                          const clamped = product
                            ? Math.min(product.stock_actual, rawNext)
                            : rawNext;
                          pedido.cantidad(
                            line.producto.id,
                            String(Math.max(1, clamped)),
                          );
                          setReview(false);
                        }}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="order-line-remove"
                      aria-label={`Quitar ${line.producto.nombre}`}
                      onClick={() => {
                        pedido.quitar(line.producto.id);
                        setReview(false);
                      }}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <Label htmlFor="tipo-pago">Forma de pago</Label>
        <select
          id="tipo-pago"
          value={pedido.pago}
          onChange={(e) => {
            pedido.setPago(e.target.value as "CONTADO" | "CREDITO");
            setReview(false);
          }}
        >
          <option value="CONTADO">Contado</option>
          <option value="CREDITO">Crédito · Cartera</option>
        </select>
        <div className="order-iva">
          <Label htmlFor="aplica-iva">Aplicar IVA</Label>
          <SwitchPrimitive.Root
            id="aplica-iva"
            checked={pedido.iva}
            onCheckedChange={(value) => {
              pedido.setIva(value);
              setReview(false);
            }}
            className="iva-switch"
          >
            <SwitchPrimitive.Thumb />
          </SwitchPrimitive.Root>
        </div>
        {isAdmin && (
          <div className="order-iva">
            <Label htmlFor="auto-onedrive">Guardar PDF en OneDrive</Label>
            <SwitchPrimitive.Root
              id="auto-onedrive"
              checked={autoOneDrive}
              onCheckedChange={(value) => {
                setAutoOneDrive(value);
                if (autoOneDriveKey) {
                  try {
                    localStorage.setItem(autoOneDriveKey, value ? "1" : "0");
                  } catch {
                    // Ignorar errores de almacenamiento local
                  }
                }
              }}
              className="iva-switch"
            >
              <SwitchPrimitive.Thumb />
            </SwitchPrimitive.Root>
          </div>
        )}
      </fieldset>
      <div
        className="order-subtotal"
        aria-label="Resumen del importe del pedido"
        aria-live="polite"
      >
        <small>Subtotal estimado · sin IVA</small>
        <strong data-testid="pedido-subtotal">
          {estimate ? formatCOP(estimate.subtotal) : "—"}
        </strong>
        {isAdmin && (
          <div className="order-profit-row">
            <div>
              <small>Ganancia estimada del pedido</small>
              <span
                className={`order-profit-value ${
                  mostrarGanancia &&
                  gananciaPedido &&
                  gananciaPedido.lineasConCosto > 0
                    ? gananciaPedido.ganancia >= 0
                      ? "profit-positive"
                      : "profit-negative"
                    : ""
                }`}
                data-testid="pedido-ganancia"
              >
                {!mostrarGanancia
                  ? "$ ****"
                  : !estimate
                    ? "—"
                    : cargandoCostos
                      ? "Calculando…"
                      : !gananciaPedido || gananciaPedido.lineasConCosto === 0
                        ? "Sin costo registrado"
                        : `${gananciaPedido.ganancia >= 0 ? "+" : ""}${formatCOP(gananciaPedido.ganancia)}${
                            gananciaPedido.margenPct !== null
                              ? ` (${gananciaPedido.margenPct.toLocaleString("es-CO", { maximumFractionDigits: 1 })}%)`
                              : ""
                          }`}
              </span>
              {mostrarGanancia &&
                gananciaPedido &&
                gananciaPedido.lineasConCosto > 0 &&
                gananciaPedido.lineasSinCosto > 0 && (
                  <small className="order-profit-note">
                    Falta costo en {gananciaPedido.lineasSinCosto} ref.
                  </small>
                )}
            </div>
            <button
              type="button"
              className="order-profit-toggle"
              aria-label={
                mostrarGanancia
                  ? "Ocultar ganancia del pedido"
                  : "Mostrar ganancia del pedido"
              }
              onClick={() => setMostrarGanancia((v) => !v)}
            >
              {mostrarGanancia ? <EyeOff size={14} /> : <Eye size={14} />}
              <span>{mostrarGanancia ? "Ocultar" : "Ver"}</span>
            </button>
          </div>
        )}
        {!cliente ? (
          <p>Selecciona un cliente para consultar sus precios.</p>
        ) : precios.loading ? (
          <p>Consultando precios del cliente…</p>
        ) : precios.error || estimateError ? (
          <p role="alert">{precios.error ?? estimateError}</p>
        ) : invalid ? (
          <p>Corrige las cantidades para ver el subtotal.</p>
        ) : (
          <p>
            {pedido.iva
              ? "IVA no incluido en este subtotal."
              : "Pedido sin IVA."}{" "}
            El importe definitivo se confirma al registrar la remisión.
          </p>
        )}
        {cliente && (
          <Button
            variant="ghost"
            disabled={blocked || precios.loading}
            onClick={() => {
              setReview(false);
              precios.refresh();
            }}
          >
            Actualizar precios del pedido
          </Button>
        )}
      </div>{" "}
      {invalid && !loading && (
        <p role="alert" className="error-box">
          Revisa las cantidades: deben ser positivas, tener hasta dos decimales
          y no superar las existencias.
        </p>
      )}
      {pedido.error && (
        <div role="alert" className="error-box">
          {pedido.error}
        </div>
      )}
      {pedido.incierto ? (
        <div className="warning-box">
          No podemos confirmar si el pedido se registró. Para evitar duplicados,
          revisa las remisiones antes de iniciar otro pedido.
          <Button asChild variant="outline">
            <Link to="/remisiones">Revisar historial</Link>
          </Button>
        </div>
      ) : (
        <>
          {review && valid && (
            <div className="order-review">
              <strong>¿Registrar esta venta?</strong>
              <span className="review-subtotal">
                Subtotal estimado:{" "}
                {estimate ? formatCOP(estimate.subtotal) : "—"}
              </span>
              <p>
                {cliente?.nombre_tienda} · {pedido.lineas.length} referencias ·{" "}
                {pedido.pago === "CONTADO" ? "Contado" : "Crédito"} ·{" "}
                {pedido.iva ? "Con IVA" : "Sin IVA"}
                {isAdmin && autoOneDrive
                  ? " · Guardado automático en OneDrive"
                  : ""}
                . Al confirmar se descontará el stock
                {pedido.pago === "CREDITO"
                  ? " y se actualizará la cartera"
                  : ""}
                .
              </p>
            </div>
          )}
          <Button
            className="w-full"
            disabled={!valid || blocked}
            onClick={async () => {
              if (!review) {
                setReview(true);
                return;
              }
              const id = await pedido.confirmar();
              setReview(false);
              if (id) {
                onCreated();
                navigate(`/remisiones/${id}`, {
                  state:
                    isAdmin && autoOneDrive
                      ? { autoGuardarOneDrive: true }
                      : undefined,
                });
              }
            }}
          >
            {pedido.enviando
              ? "Registrando venta…"
              : review
                ? "Confirmar venta"
                : "Revisar pedido"}
          </Button>
          {review && !blocked && (
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => setReview(false)}
            >
              Seguir editando
            </Button>
          )}
        </>
      )}
    </aside>
  );
}
