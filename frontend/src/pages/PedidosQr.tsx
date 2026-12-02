import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import QRCode from "qrcode";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Plus,
  QrCode,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch as SwitchPrimitive } from "radix-ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  catalogoQrService,
  type PedidoWebCompleto,
} from "@/services/catalogoQrService";
import { clientesService } from "@/services/clientesService";
import { productosService } from "@/services/productosService";
import { rentabilidadService } from "@/services/rentabilidadService";
import { formatCOP } from "@/lib/cartera";
import type {
  Cliente,
  CostoProducto,
  EnlaceCatalogo,
  Producto,
} from "@/types/schemas";

function urlParaToken(token: string): string {
  return `${window.location.origin}/pedir/${token}`;
}

export default function PedidosQr() {
  const { user, perfil } = useAuth();
  const isAdmin = perfil?.rol === "ADMIN";
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const activeTab =
    params.get("vista") === "enlaces" && isAdmin ? "enlaces" : "pedidos";

  const [pedidos, setPedidos] = useState<PedidoWebCompleto[]>([]);
  const [enlaces, setEnlaces] = useState<EnlaceCatalogo[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [costos, setCostos] = useState<CostoProducto[]>([]);
  const [qrUrls, setQrUrls] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [estadoFiltro, setEstadoFiltro] = useState("PENDIENTE");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sheet crear nuevo enlace QR
  const [nuevoOpen, setNuevoOpen] = useState(false);
  const [modoEnlace, setModoEnlace] = useState<"GENERAL" | "CLIENTE">(
    "GENERAL",
  );
  const [nombreEnlace, setNombreEnlace] = useState("");
  const [tipoPrecioEnlace, setTipoPrecioEnlace] = useState<
    "TIENDA" | "DISTRIBUIDOR"
  >("TIENDA");
  const [clienteEnlaceId, setClienteEnlaceId] = useState("");
  const [creatingEnlace, setCreatingEnlace] = useState(false);
  const [enlaceFormErr, setEnlaceFormErr] = useState<string | null>(null);

  // Sheet aprobar/revisar pedido web
  const [reviewOrder, setReviewOrder] = useState<PedidoWebCompleto | null>(
    null,
  );
  const [selectedClientId, setSelectedClientId] = useState("");
  const [tipoPago, setTipoPago] = useState<"CONTADO" | "CREDITO">("CONTADO");
  const [aplicaIva, setAplicaIva] = useState(true);
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [processingOrder, setProcessingOrder] = useState(false);
  const [orderErr, setOrderErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);

    Promise.all([
      catalogoQrService.listarPedidosWeb(),
      isAdmin
        ? catalogoQrService.listarEnlaces()
        : Promise.resolve({ data: [], error: null }),
      clientesService.listarClientes(),
      productosService.listarProductos(),
      isAdmin
        ? rentabilidadService.listarCostosProducto()
        : Promise.resolve({ data: [], error: null }),
    ])
      .then(([pedRes, enlRes, cliRes, prodRes, costosRes]) => {
        if (!live) return;
        setPedidos(pedRes.data ?? []);
        setEnlaces(enlRes.data ?? []);
        setClientes((cliRes.data ?? []).filter((c) => c.activo));
        setProductos(prodRes.data ?? []);
        setCostos(costosRes.data ?? []);
        setError(pedRes.error ?? enlRes.error ?? null);
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setError("No pudimos consultar los pedidos y enlaces QR.");
        setLoading(false);
      });

    return () => {
      live = false;
    };
  }, [attempt, isAdmin]);

  // Generar imágenes QR en memoria para cada enlace
  useEffect(() => {
    let live = true;
    async function buildQrs() {
      const next: Record<string, string> = {};
      for (const enl of enlaces) {
        try {
          next[enl.id] = await QRCode.toDataURL(urlParaToken(enl.token), {
            width: 320,
            margin: 2,
            color: { dark: "#0b4370", light: "#ffffff" },
          });
        } catch {
          // Ignorar errores puntuales de QR
        }
      }
      if (live) setQrUrls(next);
    }
    if (enlaces.length > 0) void buildQrs();
    else setQrUrls({});
    return () => {
      live = false;
    };
  }, [enlaces]);

  const clienteMap = useMemo(
    () => new Map(clientes.map((c) => [c.id, c])),
    [clientes],
  );
  const prodMap = useMemo(
    () => new Map(productos.map((p) => [p.id, p])),
    [productos],
  );
  const costoMap = useMemo(
    () => new Map(costos.map((c) => [c.producto_id, c.costo_llegada])),
    [costos],
  );

  const profitPreview = useMemo(() => {
    if (!isAdmin || !reviewOrder) return null;
    let ventaSinIva = 0;
    let ventaCosteada = 0;
    let costoTotal = 0;
    let sinCostoCount = 0;
    let lineasActivas = 0;

    for (const d of reviewOrder.detalles) {
      const qty = Math.max(0, Number(cantidades[d.producto_id] ?? d.cantidad) || 0);
      if (qty <= 0) continue;
      lineasActivas += 1;
      const sub = d.precio_unitario * qty;
      ventaSinIva += sub;
      const costoUnit = costoMap.get(d.producto_id);
      if (costoUnit !== undefined) {
        ventaCosteada += sub;
        costoTotal += costoUnit * qty;
      } else {
        sinCostoCount += 1;
      }
    }

    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const venta = round2(ventaSinIva);
    const costo = round2(costoTotal);
    const ganancia = round2(ventaCosteada - costoTotal);
    const margenPct =
      ventaCosteada > 0 ? round2((ganancia / ventaCosteada) * 100) : null;

    return {
      venta,
      costo,
      ganancia,
      margenPct,
      sinCostoCount,
      lineasActivas,
      tieneCostos: ventaCosteada > 0,
    };
  }, [isAdmin, reviewOrder, cantidades, costoMap]);

  const pendientesCount = pedidos.filter(
    (p) => p.pedido.estado === "PENDIENTE",
  ).length;

  const pedidosFiltrados = pedidos.filter((p) =>
    estadoFiltro === "TODOS" ? true : p.pedido.estado === estadoFiltro,
  );

  function setTab(vista: "pedidos" | "enlaces") {
    setParams(vista === "enlaces" ? { vista: "enlaces" } : {});
  }

  function abrirRevision(item: PedidoWebCompleto) {
    setReviewOrder(item);
    setSelectedClientId(item.pedido.cliente_id ?? "");
    setTipoPago("CONTADO");
    setAplicaIva(true);
    setOrderErr(null);
    const mapCant: Record<string, string> = {};
    for (const d of item.detalles) {
      mapCant[d.producto_id] = String(d.cantidad);
    }
    setCantidades(mapCant);
  }

  async function handleCrearEnlace(e: FormEvent) {
    e.preventDefault();
    if (creatingEnlace) return;
    setEnlaceFormErr(null);

    let clienteIdFinal: string | null = null;
    let tipoFinal = tipoPrecioEnlace;
    let nombreFinal = nombreEnlace.trim();

    if (modoEnlace === "CLIENTE") {
      const cli = clienteMap.get(clienteEnlaceId);
      if (!cli) {
        setEnlaceFormErr("Selecciona el cliente para este QR personalizado.");
        return;
      }
      clienteIdFinal = cli.id;
      tipoFinal = cli.tipo_cliente;
      if (!nombreFinal) nombreFinal = `Catálogo ${cli.nombre_tienda}`;
    } else if (!nombreFinal) {
      nombreFinal =
        tipoFinal === "DISTRIBUIDOR"
          ? "Catálogo Distribuidores"
          : "Catálogo Tiendas";
    }

    setCreatingEnlace(true);
    const res = await catalogoQrService.crearEnlace({
      nombre: nombreFinal,
      tipo_precio: tipoFinal,
      cliente_id: clienteIdFinal,
      creado_por: user?.id,
    });
    setCreatingEnlace(false);

    if (res.error) {
      setEnlaceFormErr(res.error);
      return;
    }

    setNuevoOpen(false);
    setNombreEnlace("");
    setClienteEnlaceId("");
    setAttempt((x) => x + 1);
  }

  async function handleAprobar(e: FormEvent) {
    e.preventDefault();
    if (!reviewOrder || processingOrder) return;
    setOrderErr(null);

    if (!selectedClientId) {
      setOrderErr("Selecciona el cliente del ERP al que se le facturará esta remisión.");
      return;
    }

    const items = reviewOrder.detalles
      .map((d) => ({
        producto_id: d.producto_id,
        cantidad: Number((cantidades[d.producto_id] ?? "0").replace(",", ".")),
      }))
      .filter((x) => Number.isFinite(x.cantidad) && x.cantidad > 0);

    if (items.length === 0) {
      setOrderErr("Debe haber al menos un producto con cantidad mayor a 0.");
      return;
    }

    setProcessingOrder(true);
    const res = await catalogoQrService.aprobarYCrearRemision({
      pedidoWebId: reviewOrder.pedido.id,
      clienteId: selectedClientId,
      tipoPago,
      aplicaIva,
      items,
      userId: user?.id,
    });
    setProcessingOrder(false);

    if (res.error || !res.data) {
      setOrderErr(res.error ?? "No se pudo crear la remisión.");
      return;
    }

    setReviewOrder(null);
    navigate(`/remisiones/${res.data.remisionId}`);
  }

  async function handleRechazar() {
    if (!reviewOrder || processingOrder) return;
    setProcessingOrder(true);
    setOrderErr(null);
    const res = await catalogoQrService.rechazarPedido(
      reviewOrder.pedido.id,
      user?.id,
    );
    setProcessingOrder(false);
    if (res.error) {
      setOrderErr(res.error);
      return;
    }
    setReviewOrder(null);
    setAttempt((x) => x + 1);
  }

  function descargarQrPng(enl: EnlaceCatalogo) {
    const dataUrl = qrUrls[enl.id];
    if (!dataUrl) return;
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `QR_${enl.nombre.replace(/[^a-zA-Z0-9_-]+/g, "_")}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  async function copiarEnlace(enl: EnlaceCatalogo) {
    try {
      await navigator.clipboard.writeText(urlParaToken(enl.token));
      setCopiedId(enl.id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignorar si el navegador bloquea portapapeles
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">VENTAS / CATÁLOGO COMPARTIBLE</span>
          <h1>Pedidos y códigos QR.</h1>
          <p>
            Comparte tu catálogo con el precio exacto que elijas y aprueba en un
            clic los pedidos enviados por tus clientes.
          </p>
        </div>
        <div className="order-actions">
          <Button
            variant="outline"
            aria-label="Actualizar pedidos QR"
            disabled={loading}
            onClick={() => setAttempt((x) => x + 1)}
          >
            <RefreshCw size={16} />
          </Button>
          {isAdmin && (
            <Button onClick={() => setNuevoOpen(true)}>
              <Plus size={16} />
              Nuevo enlace / QR
            </Button>
          )}
        </div>
      </div>

      <div
        className="rentabilidad-tabs"
        role="tablist"
        aria-label="Secciones de pedidos QR"
      >
        <button
          type="button"
          role="tab"
          className="rentabilidad-tab"
          aria-selected={activeTab === "pedidos"}
          onClick={() => setTab("pedidos")}
        >
          Pedidos recibidos ({pendientesCount} pendientes)
        </button>
        {isAdmin && (
          <button
            type="button"
            role="tab"
            className="rentabilidad-tab"
            aria-selected={activeTab === "enlaces"}
            onClick={() => setTab("enlaces")}
          >
            Enlaces y códigos QR ({enlaces.length})
          </button>
        )}
      </div>

      {loading ? (
        <div className="empty-state" role="status">
          Cargando pedidos y códigos QR…
        </div>
      ) : error ? (
        <div className="empty-state" role="alert">
          <p>{error}</p>
          <Button onClick={() => setAttempt((x) => x + 1)}>
            Reintentar consulta
          </Button>
        </div>
      ) : activeTab === "pedidos" ? (
        <section className="catalog-panel">
          <div className="catalog-panel-heading">
            <div>
              <h2>Solicitudes desde el catálogo QR</h2>
              <p>
                Revisa cada pedido recibido y apruébalo para convertirlo en
                remisión oficial.
              </p>
            </div>
            <select
              aria-label="Filtrar pedidos por estado"
              className="recordatorio-select"
              style={{ maxWidth: 210 }}
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value)}
            >
              <option value="PENDIENTE">Pendientes por aprobar</option>
              <option value="APROBADO">Aprobados</option>
              <option value="RECHAZADO">Rechazados</option>
              <option value="TODOS">Todos</option>
            </select>
          </div>

          {!pedidosFiltrados.length ? (
            <div className="empty-state">
              <QrCode size={34} />
              <h3>No hay pedidos en este estado</h3>
              <p>
                Cuando un cliente envíe un pedido desde tu catálogo QR aparecerá
                aquí con alerta automática.
              </p>
            </div>
          ) : (
            <div className="order-table-wrap">
              <table className="order-table rentabilidad-table">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Cliente</th>
                    <th>Productos</th>
                    <th>Subtotal est.</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {pedidosFiltrados.map((item) => {
                    const p = item.pedido;
                    return (
                      <tr key={p.id}>
                        <td className="rentabilidad-card-head">
                          <strong>#PW-{p.consecutivo}</strong>
                          <small className="muted block">
                            {p.created_at.toLocaleString("es-CO", {
                              timeZone: "America/Bogota",
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                          </small>
                        </td>
                        <td data-label="Cliente">
                          <strong>{p.nombre_cliente}</strong>
                          <small className="muted block">
                            Lista: {p.tipo_precio}
                            {p.telefono_cliente ? ` · ${p.telefono_cliente}` : ""}
                          </small>
                          {p.notas && (
                            <small className="muted block">“{p.notas}”</small>
                          )}
                        </td>
                        <td data-label="Productos">
                          <strong>
                            {item.detalles.length}{" "}
                            {item.detalles.length === 1
                              ? "referencia"
                              : "referencias"}
                          </strong>
                          <small className="muted block">
                            {item.detalles
                              .slice(0, 2)
                              .map(
                                (d) =>
                                  `${d.cantidad}× ${prodMap.get(d.producto_id)?.nombre ?? "Producto"}`,
                              )
                              .join(", ")}
                            {item.detalles.length > 2 ? "…" : ""}
                          </small>
                        </td>
                        <td data-label="Subtotal est.">
                          <strong>{formatCOP(p.subtotal_estimado)}</strong>
                        </td>
                        <td data-label="Estado">
                          <span
                            className={`remision-status ${
                              p.estado === "APROBADO"
                                ? "pagada"
                                : p.estado === "RECHAZADO"
                                  ? "anulada"
                                  : "pendiente"
                            }`}
                          >
                            {p.estado}
                          </span>
                        </td>
                        <td className="rentabilidad-card-actions">
                          {p.estado === "PENDIENTE" ? (
                            <Button
                              size="sm"
                              onClick={() => abrirRevision(item)}
                            >
                              <Check size={15} />
                              Revisar y aprobar
                            </Button>
                          ) : p.remision_id ? (
                            <Button asChild variant="outline" size="sm">
                              <Link to={`/remisiones/${p.remision_id}`}>
                                Ver remisión
                              </Link>
                            </Button>
                          ) : (
                            <span className="muted">Procesado</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="catalog-panel" style={{ padding: 24 }}>
          <div className="catalog-panel-heading" style={{ padding: "0 0 18px" }}>
            <div>
              <h2>Enlaces y códigos QR activos</h2>
              <p>
                Descarga el QR o copia el enlace para compartirlo por WhatsApp.
                Puedes pausar cualquier enlace cuando quieras.
              </p>
            </div>
          </div>

          {!enlaces.length ? (
            <div className="empty-state">
              <QrCode size={36} />
              <h3>Aún no has creado códigos QR</h3>
              <p>
                Crea un QR general para Tiendas o Distribuidores, o uno
                personalizado para un cliente con precios especiales.
              </p>
              <Button onClick={() => setNuevoOpen(true)}>
                <Plus size={16} />
                Crear mi primer QR
              </Button>
            </div>
          ) : (
            <div className="qr-cards-grid">
              {enlaces.map((enl) => {
                const cli = enl.cliente_id
                  ? clienteMap.get(enl.cliente_id)
                  : null;
                return (
                  <article key={enl.id} className="qr-card">
                    <div className="qr-card-head">
                      <div>
                        <span className="eyebrow">
                          {cli ? "QR CLIENTE ESPECIAL" : `QR LISTA ${enl.tipo_precio}`}
                        </span>
                        <h3>{enl.nombre}</h3>
                        <small className="muted">
                          {cli
                            ? `Cliente: ${cli.nombre_tienda} (${cli.tipo_cliente})`
                            : `Muestra únicamente precio ${enl.tipo_precio}`}
                        </small>
                      </div>
                      <SwitchPrimitive.Root
                        aria-label={`Activar o pausar ${enl.nombre}`}
                        checked={enl.activo}
                        onCheckedChange={async (checked) => {
                          await catalogoQrService.toggleEnlaceActivo(
                            enl.id,
                            checked,
                          );
                          setAttempt((x) => x + 1);
                        }}
                        className="iva-switch"
                      >
                        <SwitchPrimitive.Thumb />
                      </SwitchPrimitive.Root>
                    </div>

                    <div className="qr-image-box">
                      {qrUrls[enl.id] ? (
                        <img
                          src={qrUrls[enl.id]}
                          alt={`Código QR para ${enl.nombre}`}
                        />
                      ) : (
                        <QrCode size={64} />
                      )}
                    </div>

                    <div className="qr-card-actions">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => descargarQrPng(enl)}
                      >
                        <Download size={14} />
                        Descargar QR
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void copiarEnlace(enl)}
                      >
                        <Copy size={14} />
                        {copiedId === enl.id ? "¡Copiado!" : "Copiar link"}
                      </Button>
                      <Button asChild variant="outline" size="sm">
                        <a
                          href={urlParaToken(enl.token)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink size={14} />
                          Abrir
                        </a>
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        className="qr-delete-btn"
                        aria-label={`Eliminar enlace ${enl.nombre}`}
                        onClick={async () => {
                          await catalogoQrService.eliminarEnlace(enl.id);
                          setAttempt((x) => x + 1);
                        }}
                      >
                        <Trash2 size={14} />
                        Eliminar
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Sheet crear nuevo enlace / QR */}
      <Sheet
        open={nuevoOpen}
        onOpenChange={(open) => !open && !creatingEnlace && setNuevoOpen(false)}
      >
        <SheetContent className="abono-sheet recordatorio-sheet">
          <SheetHeader>
            <span className="eyebrow">CATÁLOGO COMPARTIBLE</span>
            <SheetTitle>Nuevo enlace / QR</SheetTitle>
            <SheetDescription>
              Elige si este QR es general para un tipo de precio o personalizado
              para un cliente con sus precios especiales.
            </SheetDescription>
          </SheetHeader>
          <div className="abono-body">
            <form className="recordatorio-form" onSubmit={handleCrearEnlace}>
              <div className="recordatorio-field">
                <Label htmlFor="qr-modo">Tipo de enlace</Label>
                <select
                  id="qr-modo"
                  className="recordatorio-select"
                  value={modoEnlace}
                  onChange={(e) =>
                    setModoEnlace(e.target.value as "GENERAL" | "CLIENTE")
                  }
                >
                  <option value="GENERAL">
                    General por lista de precio (Tienda / Distribuidor)
                  </option>
                  <option value="CLIENTE">
                    Personalizado para un cliente (con precios especiales)
                  </option>
                </select>
              </div>

              {modoEnlace === "GENERAL" ? (
                <div className="recordatorio-field">
                  <Label htmlFor="qr-precio">Precio que verá el cliente</Label>
                  <select
                    id="qr-precio"
                    className="recordatorio-select"
                    value={tipoPrecioEnlace}
                    onChange={(e) =>
                      setTipoPrecioEnlace(
                        e.target.value as "TIENDA" | "DISTRIBUIDOR",
                      )
                    }
                  >
                    <option value="TIENDA">Precio Tienda</option>
                    <option value="DISTRIBUIDOR">Precio Distribuidor</option>
                  </select>
                </div>
              ) : (
                <div className="recordatorio-field">
                  <Label htmlFor="qr-cliente">Cliente específico</Label>
                  <select
                    id="qr-cliente"
                    className="recordatorio-select"
                    required
                    value={clienteEnlaceId}
                    onChange={(e) => setClienteEnlaceId(e.target.value)}
                  >
                    <option value="">Selecciona un cliente…</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre_tienda} ({c.tipo_cliente})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="recordatorio-field">
                <Label htmlFor="qr-nombre">Nombre identificador</Label>
                <Input
                  id="qr-nombre"
                  placeholder={
                    modoEnlace === "CLIENTE"
                      ? "Ej. Catálogo Tienda El Sol"
                      : "Ej. QR Lista Tiendas 2026"
                  }
                  value={nombreEnlace}
                  disabled={creatingEnlace}
                  onChange={(e) => setNombreEnlace(e.target.value)}
                />
              </div>

              {enlaceFormErr && (
                <p className="error-box" role="alert">
                  {enlaceFormErr}
                </p>
              )}

              <div className="recordatorio-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={creatingEnlace}
                  onClick={() => setNuevoOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={creatingEnlace}>
                  {creatingEnlace ? "Generando…" : "Generar QR"}
                </Button>
              </div>
            </form>
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet aprobar / convertir pedido en Remisión */}
      <Sheet
        open={!!reviewOrder}
        onOpenChange={(open) =>
          !open && !processingOrder && setReviewOrder(null)
        }
      >
        <SheetContent className="abono-sheet recordatorio-sheet">
          <SheetHeader>
            <span className="eyebrow">APROBACIÓN DE PEDIDO</span>
            <SheetTitle>
              {reviewOrder
                ? `Pedido #PW-${reviewOrder.pedido.consecutivo}`
                : "Revisar pedido"}
            </SheetTitle>
            <SheetDescription>
              {reviewOrder
                ? `Enviado por ${reviewOrder.pedido.nombre_cliente}${reviewOrder.pedido.telefono_cliente ? ` · ${reviewOrder.pedido.telefono_cliente}` : ""}. Al aprobar se creará la remisión oficial y se descontará el inventario.`
                : ""}
            </SheetDescription>
          </SheetHeader>
          {reviewOrder && (
            <div className="abono-body">
              <form className="recordatorio-form" onSubmit={handleAprobar}>
                <div className="recordatorio-field">
                  <Label htmlFor="apr-cliente">Cliente en el ERP</Label>
                  <select
                    id="apr-cliente"
                    className="recordatorio-select"
                    required
                    value={selectedClientId}
                    disabled={processingOrder}
                    onChange={(e) => setSelectedClientId(e.target.value)}
                  >
                    <option value="">Selecciona un cliente…</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre_tienda} ({c.tipo_cliente})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="recordatorio-row-2col">
                  <div className="recordatorio-field">
                    <Label htmlFor="apr-pago">Forma de pago</Label>
                    <select
                      id="apr-pago"
                      className="recordatorio-select"
                      value={tipoPago}
                      disabled={processingOrder}
                      onChange={(e) =>
                        setTipoPago(e.target.value as "CONTADO" | "CREDITO")
                      }
                    >
                      <option value="CONTADO">Contado</option>
                      <option value="CREDITO">Crédito · Cartera</option>
                    </select>
                  </div>
                  <div
                    className="recordatorio-field"
                    style={{ justifyContent: "center" }}
                  >
                    <Label htmlFor="apr-iva">Aplicar IVA</Label>
                    <div className="order-iva" style={{ marginTop: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {aplicaIva ? "Con IVA" : "Sin IVA"}
                      </span>
                      <SwitchPrimitive.Root
                        id="apr-iva"
                        checked={aplicaIva}
                        disabled={processingOrder}
                        onCheckedChange={setAplicaIva}
                        className="iva-switch"
                      >
                        <SwitchPrimitive.Thumb />
                      </SwitchPrimitive.Root>
                    </div>
                  </div>
                </div>

                <div className="recordatorio-field">
                  <Label>Productos solicitados</Label>
                  <div className="public-cart-list">
                    {reviewOrder.detalles.map((d) => {
                      const prod = prodMap.get(d.producto_id);
                      return (
                        <div key={d.id} className="public-cart-row">
                          <div style={{ flex: 1 }}>
                            <strong>{prod?.nombre ?? d.producto_id}</strong>
                            <small className="muted block">
                              {formatCOP(d.precio_unitario)} c/u
                              {prod
                                ? ` · Stock actual: ${prod.stock_actual}`
                                : ""}
                            </small>
                          </div>
                          <Input
                            type="number"
                            min="0"
                            step="1"
                            style={{ width: 82, height: 36 }}
                            value={cantidades[d.producto_id] ?? String(d.cantidad)}
                            disabled={processingOrder}
                            onChange={(e) =>
                              setCantidades((prev) => ({
                                ...prev,
                                [d.producto_id]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {isAdmin && profitPreview && profitPreview.lineasActivas > 0 && (
                  <div className="qr-profit-box">
                    <div className="qr-profit-head">
                      <span className="eyebrow">RENTABILIDAD ESTIMADA (ADMIN)</span>
                      {profitPreview.margenPct !== null && (
                        <span
                          className={`qr-profit-pill ${
                            profitPreview.ganancia >= 0 ? "pos" : "neg"
                          }`}
                        >
                          Margen {profitPreview.margenPct.toFixed(1)}%
                        </span>
                      )}
                    </div>
                    <div className="qr-profit-grid">
                      <div>
                        <small>Venta sin IVA</small>
                        <strong>{formatCOP(profitPreview.venta)}</strong>
                      </div>
                      <div>
                        <small>Costo llegada</small>
                        <strong>
                          {profitPreview.tieneCostos
                            ? formatCOP(profitPreview.costo)
                            : "Sin costo"}
                        </strong>
                      </div>
                      <div>
                        <small>Ganancia est.</small>
                        <strong
                          className={
                            !profitPreview.tieneCostos
                              ? ""
                              : profitPreview.ganancia >= 0
                                ? "qr-profit-pos"
                                : "qr-profit-neg"
                          }
                        >
                          {profitPreview.tieneCostos
                            ? formatCOP(profitPreview.ganancia)
                            : "—"}
                        </strong>
                      </div>
                    </div>
                    {profitPreview.sinCostoCount > 0 && (
                      <small className="qr-profit-note">
                        {profitPreview.sinCostoCount}{" "}
                        {profitPreview.sinCostoCount === 1
                          ? "producto sin costo de llegada."
                          : "productos sin costo de llegada."}{" "}
                        <Link to="/rentabilidad">Configurar en Rentabilidad</Link>
                      </small>
                    )}
                  </div>
                )}

                {reviewOrder.pedido.notas && (
                  <div className="warning-box" style={{ margin: 0 }}>
                    <strong>Nota del cliente:</strong>{" "}
                    {reviewOrder.pedido.notas}
                  </div>
                )}

                {orderErr && (
                  <p className="error-box" role="alert">
                    {orderErr}
                  </p>
                )}

                <div className="recordatorio-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={processingOrder}
                    onClick={() => void handleRechazar()}
                  >
                    <X size={14} />
                    Rechazar
                  </Button>
                  <Button type="submit" disabled={processingOrder}>
                    <Check size={15} />
                    {processingOrder
                      ? "Creando remisión…"
                      : "Aprobar y crear remisión"}
                  </Button>
                </div>
              </form>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
