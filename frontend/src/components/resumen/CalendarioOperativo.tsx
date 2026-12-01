import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react";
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
import { useAuth } from "@/context/AuthContext";
import {
  calendarioService,
  etiquetaCategoriaEvento,
  hoyBogota,
  type DatosCalendarioMes,
  type TipoItemCalendario,
} from "@/services/calendarioService";
import { formatCOP } from "@/lib/cartera";
import type { CategoriaEventoCalendario } from "@/types/schemas";

const DIAS_SEMANA = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function moverMes(mesYYYYMM: string, delta: number): string {
  const [yStr, mStr] = mesYYYYMM.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function nombreMes(mesYYYYMM: string): string {
  const [yStr, mStr] = mesYYYYMM.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 15));
  const txt = new Intl.DateTimeFormat("es-CO", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(d);
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function formatearFechaLarga(fechaYYYYMMDD: string): string {
  const [yStr, mStr, dStr] = fechaYYYYMMDD.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr), 12));
  const txt = new Intl.DateTimeFormat("es-CO", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function construirCeldasMes(mesYYYYMM: string): Array<string | null> {
  const [yStr, mStr] = mesYYYYMM.split("-");
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const firstDay = new Date(Date.UTC(year, monthIdx, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  // Lunes = 0 ... Domingo = 6
  const startOffset = (firstDay.getUTCDay() + 6) % 7;

  const cells: Array<string | null> = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(`${mesYYYYMM}-${String(day).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export default function CalendarioOperativo({
  refreshSignal,
}: {
  refreshSignal: number;
}) {
  const { user } = useAuth();
  const hoy = hoyBogota();
  const [mes, setMes] = useState(() => hoy.slice(0, 7));
  const [diaSeleccionado, setDiaSeleccionado] = useState(hoy);
  const [filtro, setFiltro] = useState<"TODO" | TipoItemCalendario>("TODO");

  const [datos, setDatos] = useState<DatosCalendarioMes | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  // Sheet para crear recordatorio
  const [modalAbierto, setModalAbierto] = useState(false);
  const [fechaForm, setFechaForm] = useState(hoy);
  const [tituloForm, setTituloForm] = useState("");
  const [categoriaForm, setCategoriaForm] =
    useState<CategoriaEventoCalendario>("GENERAL");
  const [notaForm, setNotaForm] = useState("");
  const [guardandoForm, setGuardandoForm] = useState(false);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [busyRecordatorioId, setBusyRecordatorioId] = useState<string | null>(
    null,
  );
  const [accionError, setAccionError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setCargando(true);
    setError(null);
    calendarioService
      .obtenerMes(mes)
      .then((res) => {
        if (!live) return;
        setDatos(res.data);
        setError(res.error);
        setCargando(false);
      })
      .catch(() => {
        if (!live) return;
        setError("No pudimos cargar el calendario operativo.");
        setCargando(false);
      });
    return () => {
      live = false;
    };
  }, [mes, refreshSignal, reloadCount]);

  const celdas = construirCeldasMes(mes);
  const resumenDia = datos?.dias[diaSeleccionado];
  const itemsDia = (resumenDia?.items ?? []).filter(
    (it) => filtro === "TODO" || it.tipo === filtro,
  );

  function irAMes(nuevoMes: string) {
    setMes(nuevoMes);
    setDiaSeleccionado(
      nuevoMes === hoy.slice(0, 7) ? hoy : `${nuevoMes}-01`,
    );
  }

  function abrirNuevoRecordatorio() {
    setFechaForm(diaSeleccionado);
    setTituloForm("");
    setCategoriaForm("GENERAL");
    setNotaForm("");
    setErrorForm(null);
    setModalAbierto(true);
  }

  async function guardarRecordatorio(e: FormEvent) {
    e.preventDefault();
    if (guardandoForm) return;
    setGuardandoForm(true);
    setErrorForm(null);

    const res = await calendarioService.crearRecordatorio(
      {
        fecha: fechaForm,
        titulo: tituloForm,
        categoria: categoriaForm,
        descripcion: notaForm.trim() || null,
      },
      user?.id,
    );

    setGuardandoForm(false);
    if (res.error) {
      setErrorForm(res.error);
      return;
    }

    setModalAbierto(false);
    const mesEvento = fechaForm.slice(0, 7);
    setDiaSeleccionado(fechaForm);
    if (mesEvento !== mes) {
      setMes(mesEvento);
    } else {
      setReloadCount((x) => x + 1);
    }
  }

  async function alternarRecordatorio(id: string, completadoActual: boolean) {
    if (busyRecordatorioId) return;
    setBusyRecordatorioId(id);
    setAccionError(null);
    const res = await calendarioService.toggleCompletado(id, !completadoActual);
    setBusyRecordatorioId(null);
    if (res.error) {
      setAccionError(res.error);
      return;
    }
    setReloadCount((x) => x + 1);
  }

  async function borrarRecordatorio(id: string) {
    if (busyRecordatorioId) return;
    setBusyRecordatorioId(id);
    setAccionError(null);
    const res = await calendarioService.eliminarRecordatorio(id);
    setBusyRecordatorioId(null);
    if (res.error) {
      setAccionError(res.error);
      return;
    }
    setReloadCount((x) => x + 1);
  }

  return (
    <section
      className="catalog-panel calendario-section"
      aria-label="Calendario operativo"
    >
      <div className="catalog-panel-heading calendario-heading">
        <div>
          <span className="eyebrow">AGENDA Y MOVIMIENTOS</span>
          <h2>
            <CalendarDays size={19} style={{ display: "inline", marginRight: 8, verticalAlign: "-3px" }} />
            Calendario operativo
          </h2>
          <p>
            Consulta ventas, abonos, movimientos de inventario, gastos y
            recordatorios por fecha.
          </p>
        </div>
        <div className="calendario-controls">
          <div className="calendario-month-nav">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Mes anterior"
              onClick={() => irAMes(moverMes(mes, -1))}
            >
              <ChevronLeft size={16} />
            </Button>
            <strong className="calendario-month-label">{nombreMes(mes)}</strong>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Mes siguiente"
              onClick={() => irAMes(moverMes(mes, 1))}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setMes(hoy.slice(0, 7));
              setDiaSeleccionado(hoy);
            }}
          >
            Hoy
          </Button>
          <Button type="button" size="sm" onClick={abrirNuevoRecordatorio}>
            <Plus size={15} />
            Recordatorio
          </Button>
        </div>
      </div>

      {error && (
        <p className="error-box" role="alert" style={{ margin: "0 24px 16px" }}>
          {error}
        </p>
      )}

      <div className="calendario-layout">
        <div className="calendario-grid-box">
          <div className="calendario-weekdays" aria-hidden="true">
            {DIAS_SEMANA.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="calendario-days" role="grid" aria-label={nombreMes(mes)}>
            {celdas.map((fecha, idx) => {
              if (!fecha) {
                return <div key={`empty-${idx}`} className="calendario-cell empty" />;
              }
              const diaNum = Number(fecha.slice(8, 10));
              const info = datos?.dias[fecha];
              const isSelected = fecha === diaSeleccionado;
              const isToday = fecha === hoy;
              const hasActividad = !!info && info.items.length > 0;

              return (
                <button
                  key={fecha}
                  type="button"
                  aria-label={`${diaNum} de ${nombreMes(mes)}`}
                  aria-pressed={isSelected}
                  className={`calendario-cell${isSelected ? " selected" : ""}${isToday ? " today" : ""}${hasActividad ? " has-activity" : ""}`}
                  onClick={() => setDiaSeleccionado(fecha)}
                >
                  <span className="calendario-day-num">{diaNum}</span>
                  {info && (
                    <span className="calendario-dots" aria-hidden="true">
                      {info.ventasCount > 0 && <i className="dot-venta" />}
                      {info.abonosCount > 0 && <i className="dot-abono" />}
                      {info.inventarioCount > 0 && <i className="dot-inv" />}
                      {info.gastosCount > 0 && <i className="dot-gasto" />}
                      {info.recordatoriosPendientes > 0 && (
                        <i className="dot-rec" />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="calendario-legend">
            <span>
              <i className="dot-venta" /> Ventas
            </span>
            <span>
              <i className="dot-abono" /> Abonos
            </span>
            <span>
              <i className="dot-inv" /> Inventario
            </span>
            <span>
              <i className="dot-gasto" /> Gastos
            </span>
            <span>
              <i className="dot-rec" /> Recordatorios
            </span>
          </div>
        </div>

        <aside className="calendario-detail" aria-label="Detalle del día seleccionado">
          <div className="calendario-detail-head">
            <div>
              <span className="eyebrow">MOVIMIENTOS DEL DÍA</span>
              <h3>{formatearFechaLarga(diaSeleccionado)}</h3>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={abrirNuevoRecordatorio}
            >
              <Plus size={14} />
              Agendar
            </Button>
          </div>

          <div className="calendario-day-kpis">
            <div>
              <small>Ventas</small>
              <strong>
                {resumenDia ? formatCOP(resumenDia.ventasTotal) : "$ 0,00"}
              </strong>
            </div>
            <div>
              <small>Abonos</small>
              <strong>
                {resumenDia ? formatCOP(resumenDia.abonosTotal) : "$ 0,00"}
              </strong>
            </div>
            <div>
              <small>Gastos</small>
              <strong>
                {resumenDia ? formatCOP(resumenDia.gastosTotal) : "$ 0,00"}
              </strong>
            </div>
          </div>

          {(() => {
            const contado = resumenDia?.ventasContadoTotal ?? 0;
            const credito = resumenDia?.ventasCreditoTotal ?? 0;
            const ef = resumenDia?.abonosEfectivo ?? 0;
            const tr = resumenDia?.abonosTransferencia ?? 0;
            const bc = resumenDia?.abonosBancolombia ?? 0;
            const ingresosCaja = contado + (resumenDia?.abonosTotal ?? 0);
            const gastosDia = resumenDia?.gastosTotal ?? 0;
            const balanceCaja = ingresosCaja - gastosDia;

            return (
              <div
                className="calendario-caja"
                aria-label="Cuadre de caja del día"
              >
                <div className="calendario-caja-head">
                  <div>
                    <span className="eyebrow">CUADRE DE CAJA DEL DÍA</span>
                    <strong>Ingresos: {formatCOP(ingresosCaja)}</strong>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <small>Balance neto (Ingresos − Gastos)</small>
                    <strong
                      className={
                        balanceCaja > 0
                          ? "profit-positive"
                          : balanceCaja < 0
                            ? "profit-negative"
                            : ""
                      }
                    >
                      {balanceCaja >= 0 ? "+" : ""}
                      {formatCOP(balanceCaja)}
                    </strong>
                  </div>
                </div>
                <div className="calendario-caja-grid">
                  <div>
                    <small>Contado (ventas)</small>
                    <span>{formatCOP(contado)}</span>
                  </div>
                  <div>
                    <small>Abonos Efectivo</small>
                    <span>{formatCOP(ef)}</span>
                  </div>
                  <div>
                    <small>Abonos Transferencia</small>
                    <span>{formatCOP(tr)}</span>
                  </div>
                  <div>
                    <small>Abonos Bancolombia</small>
                    <span>{formatCOP(bc)}</span>
                  </div>
                </div>
                {credito > 0 && (
                  <small className="calendario-caja-credit">
                    Ventas a crédito (cartera, no entran a caja hoy):{" "}
                    <strong>{formatCOP(credito)}</strong>
                  </small>
                )}
              </div>
            );
          })()}

          <div className="calendario-filters" role="tablist" aria-label="Filtrar movimientos del día">
            {(
              [
                ["TODO", "Todo"],
                ["RECORDATORIO", "Agenda"],
                ["VENTA", "Ventas"],
                ["ABONO", "Abonos"],
                ["INVENTARIO", "Inventario"],
                ["GASTO", "Gastos"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filtro === key}
                className="calendario-filter-pill"
                onClick={() => setFiltro(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {accionError && (
            <p className="error-box" role="alert" style={{ marginBottom: 10 }}>
              {accionError}
            </p>
          )}

          {cargando ? (
            <div className="calendario-empty" role="status">
              Cargando movimientos del mes…
            </div>
          ) : !itemsDia.length ? (
            <div className="calendario-empty">
              <p>No hay registros en esta fecha para el filtro seleccionado.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={abrirNuevoRecordatorio}
              >
                <Plus size={14} />
                Agregar recordatorio en este día
              </Button>
            </div>
          ) : (
            <ul className="calendario-feed">
              {itemsDia.map((item) => (
                <li
                  key={item.id}
                  className={`calendario-item tipo-${item.tipo.toLowerCase()}${
                    item.recordatorio?.completado ? " done" : ""
                  }`}
                >
                  {item.recordatorio ? (
                    <button
                      type="button"
                      className={`calendario-check${item.recordatorio.completado ? " checked" : ""}`}
                      aria-label={
                        item.recordatorio.completado
                          ? `Marcar «${item.titulo}» como pendiente`
                          : `Marcar «${item.titulo}» como completado`
                      }
                      disabled={busyRecordatorioId === item.recordatorio.id}
                      onClick={() =>
                        void alternarRecordatorio(
                          item.recordatorio!.id,
                          item.recordatorio!.completado,
                        )
                      }
                    >
                      {item.recordatorio.completado && <Check size={12} />}
                    </button>
                  ) : (
                    <span className={`calendario-item-dot dot-${item.tipo === "VENTA" ? "venta" : item.tipo === "ABONO" ? "abono" : item.tipo === "INVENTARIO" ? "inv" : "gasto"}`} />
                  )}

                  <div className="calendario-item-body">
                    <div className="calendario-item-top">
                      <strong>{item.titulo}</strong>
                      {item.estadoBadge && (
                        <span
                          className={`calendario-badge tono-${item.estadoTono ?? "neutro"}`}
                        >
                          {item.estadoBadge}
                        </span>
                      )}
                    </div>
                    <small>
                      {item.hora ? `${item.hora} · ` : ""}
                      {item.subtitulo}
                    </small>
                    {typeof item.monto === "number" && (
                      <span className="calendario-item-amount">
                        {formatCOP(item.monto)}
                      </span>
                    )}
                  </div>

                  {item.recordatorio ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Eliminar recordatorio ${item.titulo}`}
                      disabled={busyRecordatorioId === item.recordatorio.id}
                      onClick={() => void borrarRecordatorio(item.recordatorio!.id)}
                    >
                      <Trash2 size={15} />
                    </Button>
                  ) : (
                    item.enlace && (
                      <Link
                        to={item.enlace}
                        className="calendario-item-link"
                        aria-label={`Abrir detalle de ${item.titulo}`}
                      >
                        <ArrowUpRight size={16} />
                      </Link>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <Sheet
        open={modalAbierto}
        onOpenChange={(open) => !open && !guardandoForm && setModalAbierto(false)}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Nuevo recordatorio</SheetTitle>
            <SheetDescription>
              Agenda un cobro, llegada de proveedor, pago o tarea importante en
              el calendario.
            </SheetDescription>
          </SheetHeader>
          <form className="finance-form" onSubmit={guardarRecordatorio}>
            {datos && !datos.recordatoriosDisponibles && (
              <div className="warning-box" role="status" style={{ margin: 0 }}>
                Para guardar recordatorios, ejecuta primero la migración{" "}
                <code>database/migrations/011_eventos_calendario.sql</code> en
                Supabase.
              </div>
            )}
            <Label htmlFor="cal-fecha">Fecha</Label>
            <Input
              id="cal-fecha"
              type="date"
              required
              value={fechaForm}
              disabled={guardandoForm}
              onChange={(e) => setFechaForm(e.target.value)}
            />
            <Label htmlFor="cal-categoria">Tipo de recordatorio</Label>
            <select
              id="cal-categoria"
              value={categoriaForm}
              disabled={guardandoForm}
              onChange={(e) =>
                setCategoriaForm(e.target.value as CategoriaEventoCalendario)
              }
              style={{
                height: 42,
                borderRadius: 10,
                border: "1px solid #dce1e7",
                padding: "0 10px",
                background: "#fff",
              }}
            >
              {(
                Object.entries(etiquetaCategoriaEvento) as Array<
                  [CategoriaEventoCalendario, string]
                >
              ).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
            <Label htmlFor="cal-titulo">Título</Label>
            <Input
              id="cal-titulo"
              required
              minLength={2}
              maxLength={160}
              placeholder="Ej. Cobrar saldo a Tienda El Sol / Llega pedido"
              value={tituloForm}
              disabled={guardandoForm}
              onChange={(e) => setTituloForm(e.target.value)}
            />
            <Label htmlFor="cal-nota">Nota o detalle (opcional)</Label>
            <textarea
              id="cal-nota"
              rows={3}
              maxLength={500}
              placeholder="Detalles adicionales…"
              value={notaForm}
              disabled={guardandoForm}
              onChange={(e) => setNotaForm(e.target.value)}
              style={{
                width: "100%",
                borderRadius: 10,
                border: "1px solid #dce1e7",
                padding: 10,
                font: "inherit",
                resize: "vertical",
              }}
            />
            {errorForm && (
              <p className="error-box" role="alert">
                {errorForm}
              </p>
            )}
            <div className="order-actions">
              <Button
                type="button"
                variant="outline"
                disabled={guardandoForm}
                onClick={() => setModalAbierto(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={guardandoForm}>
                {guardandoForm ? "Guardando…" : "Guardar recordatorio"}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </section>
  );
}
