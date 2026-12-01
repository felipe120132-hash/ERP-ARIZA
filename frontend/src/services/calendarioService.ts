import { z } from "zod";
import { supabase } from "./supabaseClient";
import { parsearErrorSupabase, type ServiceResponse } from "./errorHandler";
import {
  abonoCarteraSchema,
  categoriaEventoCalendarioSchema,
  eventoCalendarioSchema,
  gastoSchema,
  kardexSchema,
  remisionSchema,
  type CategoriaEventoCalendario,
  type EventoCalendario,
} from "../types/schemas";

export type TipoItemCalendario =
  | "VENTA"
  | "ABONO"
  | "INVENTARIO"
  | "GASTO"
  | "RECORDATORIO";

export interface ItemCalendario {
  id: string;
  fecha: string; // YYYY-MM-DD (America/Bogota)
  hora: string | null;
  tipo: TipoItemCalendario;
  titulo: string;
  subtitulo: string;
  monto?: number | null;
  enlace?: string;
  estadoBadge?: string;
  estadoTono?: "verde" | "amarillo" | "rojo" | "azul" | "neutro";
  recordatorio?: EventoCalendario;
}

export interface ResumenDiaCalendario {
  fecha: string;
  ventasTotal: number;
  ventasContadoTotal: number;
  ventasCreditoTotal: number;
  ventasCount: number;
  abonosTotal: number;
  abonosEfectivo: number;
  abonosTransferencia: number;
  abonosBancolombia: number;
  abonosCount: number;
  inventarioCount: number;
  gastosTotal: number;
  gastosCount: number;
  recordatoriosPendientes: number;
  recordatoriosTotal: number;
  items: ItemCalendario[];
}

export interface DatosCalendarioMes {
  mes: string; // YYYY-MM
  dias: Record<string, ResumenDiaCalendario>;
  recordatoriosDisponibles: boolean;
}

export const CrearEventoCalendarioSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Selecciona una fecha válida."),
  titulo: z
    .string()
    .trim()
    .min(2, "Escribe un título de al menos 2 caracteres.")
    .max(160, "El título no puede superar 160 caracteres."),
  descripcion: z
    .string()
    .trim()
    .max(500, "La nota no puede superar 500 caracteres.")
    .nullable()
    .optional(),
  categoria: categoriaEventoCalendarioSchema.default("GENERAL"),
});

export type CrearEventoCalendarioInput = z.infer<
  typeof CrearEventoCalendarioSchema
>;

export function hoyBogota(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function fechaBogota(date: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function horaBogota(date: Date): string {
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function rangoMesBogota(mesYYYYMM: string): {
  inicioIso: string;
  finIso: string;
  inicioFecha: string;
  finFecha: string;
} {
  const [yStr, mStr] = mesYYYYMM.split("-");
  const y = Number(yStr);
  const m = Number(mStr); // 1..12
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const inicioFecha = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const finFecha = `${String(nextY).padStart(4, "0")}-${String(nextM).padStart(2, "0")}-01`;
  return {
    inicioIso: `${inicioFecha}T00:00:00-05:00`,
    finIso: `${finFecha}T00:00:00-05:00`,
    inicioFecha,
    finFecha,
  };
}

function traducirErrorTablaEventos(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const err = error as { code?: string | number; message?: string };
    const code = String(err.code ?? "");
    const msg = (err.message ?? "").toLowerCase();
    if (
      code === "42P01" ||
      code === "PGRST205" ||
      msg.includes("eventos_calendario")
    ) {
      return "Falta ejecutar la migración database/migrations/011_eventos_calendario.sql en Supabase para guardar recordatorios.";
    }
  }
  return parsearErrorSupabase(error);
}

function crearDiaVacio(fecha: string): ResumenDiaCalendario {
  return {
    fecha,
    ventasTotal: 0,
    ventasContadoTotal: 0,
    ventasCreditoTotal: 0,
    ventasCount: 0,
    abonosTotal: 0,
    abonosEfectivo: 0,
    abonosTransferencia: 0,
    abonosBancolombia: 0,
    abonosCount: 0,
    inventarioCount: 0,
    gastosTotal: 0,
    gastosCount: 0,
    recordatoriosPendientes: 0,
    recordatoriosTotal: 0,
    items: [],
  };
}

export const etiquetaCategoriaEvento: Record<
  CategoriaEventoCalendario,
  string
> = {
  COBRO: "Cobro",
  PROVEEDOR: "Proveedor",
  PAGO: "Pago",
  GENERAL: "Recordatorio",
};

export const calendarioService = {
  /**
   * Obtiene todos los movimientos operativos y recordatorios del mes (YYYY-MM).
   * Tolerante a fallos parciales para no bloquear el resto del tablero Resumen.
   */
  async obtenerMes(
    mesYYYYMM: string,
  ): Promise<ServiceResponse<DatosCalendarioMes>> {
    try {
      if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(mesYYYYMM)) {
        return { data: null, error: "Mes de consulta inválido." };
      }

      const { inicioIso, finIso, inicioFecha, finFecha } =
        rangoMesBogota(mesYYYYMM);

      const [remRes, aboRes, karRes, gasRes, evRes, cliRes, prodRes] =
        await Promise.all([
          supabase
            .from("remisiones")
            .select("*")
            .gte("fecha", inicioIso)
            .lt("fecha", finIso)
            .order("fecha", { ascending: false }),
          supabase
            .from("abonos_cartera")
            .select("*")
            .gte("fecha", inicioIso)
            .lt("fecha", finIso)
            .order("fecha", { ascending: false }),
          supabase
            .from("kardex")
            .select("*")
            .gte("created_at", inicioIso)
            .lt("created_at", finIso)
            .order("created_at", { ascending: false })
            .limit(300),
          supabase
            .from("gastos")
            .select("*")
            .gte("created_at", inicioIso)
            .lt("created_at", finIso)
            .order("created_at", { ascending: false }),
          supabase
            .from("eventos_calendario")
            .select("*")
            .gte("fecha", inicioFecha)
            .lt("fecha", finFecha)
            .order("completado", { ascending: true })
            .order("created_at", { ascending: true }),
          supabase.from("clientes").select("id,nombre_tienda"),
          supabase.from("productos").select("id,nombre,sku"),
        ]);

      const clienteNombre = new Map<string, string>();
      if (!cliRes.error && Array.isArray(cliRes.data)) {
        for (const c of cliRes.data as Array<{
          id?: string;
          nombre_tienda?: string;
        }>) {
          if (c.id && c.nombre_tienda) clienteNombre.set(c.id, c.nombre_tienda);
        }
      }

      const productoNombre = new Map<string, { nombre: string; sku: string }>();
      if (!prodRes.error && Array.isArray(prodRes.data)) {
        for (const p of prodRes.data as Array<{
          id?: string;
          nombre?: string;
          sku?: string;
        }>) {
          if (p.id && p.nombre) {
            productoNombre.set(p.id, {
              nombre: p.nombre,
              sku: p.sku ?? "",
            });
          }
        }
      }

      const dias: Record<string, ResumenDiaCalendario> = {};
      const getDia = (fecha: string) => {
        if (!dias[fecha]) dias[fecha] = crearDiaVacio(fecha);
        return dias[fecha];
      };

      // 1. Remisiones (ventas)
      if (!remRes.error && Array.isArray(remRes.data)) {
        const parsed = z.array(remisionSchema).safeParse(remRes.data);
        if (parsed.success) {
          for (const rem of parsed.data) {
            const diaKey = fechaBogota(rem.fecha);
            if (!diaKey.startsWith(mesYYYYMM)) continue;
            const bucket = getDia(diaKey);
            if (rem.estado !== "ANULADA") {
              bucket.ventasTotal += rem.total;
              bucket.ventasCount += 1;
              if (rem.tipo_pago === "CONTADO") {
                bucket.ventasContadoTotal += rem.total;
              } else {
                bucket.ventasCreditoTotal += rem.total;
              }
            }
            bucket.items.push({
              id: `venta-${rem.id}`,
              fecha: diaKey,
              hora: horaBogota(rem.fecha),
              tipo: "VENTA",
              titulo: `Remisión #${rem.consecutivo} · ${clienteNombre.get(rem.cliente_id) ?? "Cliente"}`,
              subtitulo: `${rem.tipo_pago === "CREDITO" ? "Crédito" : "Contado"}${rem.aplica_iva ? " · Con IVA" : " · Sin IVA"}`,
              monto: rem.total,
              enlace: `/remisiones/${rem.id}`,
              estadoBadge: rem.estado,
              estadoTono:
                rem.estado === "PAGADA"
                  ? "verde"
                  : rem.estado === "ANULADA"
                    ? "rojo"
                    : "amarillo",
            });
          }
        }
      }

      // 2. Abonos de cartera
      if (!aboRes.error && Array.isArray(aboRes.data)) {
        const parsed = z.array(abonoCarteraSchema).safeParse(aboRes.data);
        if (parsed.success) {
          for (const abo of parsed.data) {
            const diaKey = fechaBogota(abo.fecha);
            if (!diaKey.startsWith(mesYYYYMM)) continue;
            const bucket = getDia(diaKey);
            bucket.abonosTotal += abo.monto;
            bucket.abonosCount += 1;
            if (abo.metodo_pago === "EFECTIVO") {
              bucket.abonosEfectivo += abo.monto;
            } else if (abo.metodo_pago === "TRANSFERENCIA") {
              bucket.abonosTransferencia += abo.monto;
            } else if (abo.metodo_pago === "BANCOLOMBIA") {
              bucket.abonosBancolombia += abo.monto;
            }
            bucket.items.push({
              id: `abono-${abo.id}`,
              fecha: diaKey,
              hora: horaBogota(abo.fecha),
              tipo: "ABONO",
              titulo: `Abono · ${clienteNombre.get(abo.cliente_id) ?? "Cliente"}`,
              subtitulo: `Método: ${abo.metodo_pago}`,
              monto: abo.monto,
              enlace: `/cartera/${abo.cliente_id}`,
              estadoBadge: "Abono",
              estadoTono: "verde",
            });
          }
        }
      }

      // 3. Movimientos de inventario (Kardex)
      if (!karRes.error && Array.isArray(karRes.data)) {
        const parsed = z.array(kardexSchema).safeParse(karRes.data);
        if (parsed.success) {
          for (const mov of parsed.data) {
            const diaKey = fechaBogota(mov.created_at);
            if (!diaKey.startsWith(mesYYYYMM)) continue;
            const bucket = getDia(diaKey);
            bucket.inventarioCount += 1;
            const prod = productoNombre.get(mov.producto_id);
            const cantStr = `${mov.tipo_movimiento === "AJUSTE" && mov.cantidad > 0 ? "+" : ""}${mov.cantidad.toLocaleString("es-CO")} und.`;
            bucket.items.push({
              id: `inv-${mov.id}`,
              fecha: diaKey,
              hora: horaBogota(mov.created_at),
              tipo: "INVENTARIO",
              titulo: `${prod?.nombre ?? "Producto"} (${cantStr})`,
              subtitulo:
                mov.observacion?.trim() ||
                `Stock resultante: ${mov.stock_resultante.toLocaleString("es-CO")} und.`,
              enlace: `/inventario/${mov.producto_id}`,
              estadoBadge:
                mov.tipo_movimiento === "ENTRADA"
                  ? "Entrada"
                  : mov.tipo_movimiento === "SALIDA"
                    ? "Salida"
                    : "Ajuste",
              estadoTono:
                mov.tipo_movimiento === "ENTRADA"
                  ? "verde"
                  : mov.tipo_movimiento === "SALIDA"
                    ? "azul"
                    : "amarillo",
            });
          }
        }
      }

      // 4. Gastos operacionales
      if (!gasRes.error && Array.isArray(gasRes.data)) {
        const parsed = z.array(gastoSchema).safeParse(gasRes.data);
        if (parsed.success) {
          for (const g of parsed.data) {
            const diaKey = fechaBogota(g.created_at);
            if (!diaKey.startsWith(mesYYYYMM)) continue;
            const bucket = getDia(diaKey);
            bucket.gastosTotal += g.monto;
            bucket.gastosCount += 1;
            bucket.items.push({
              id: `gasto-${g.id}`,
              fecha: diaKey,
              hora: horaBogota(g.created_at),
              tipo: "GASTO",
              titulo: g.concepto,
              subtitulo: `${g.categoria} · ${g.recurrente ? "Recurrente" : "Puntual"}`,
              monto: g.monto,
              enlace: `/finanzas?mes=${mesYYYYMM}`,
              estadoBadge: "Gasto",
              estadoTono: "rojo",
            });
          }
        }
      }

      // 5. Recordatorios / tareas manuales (eventos_calendario)
      let recordatoriosDisponibles = true;
      if (evRes.error) {
        const msg = (evRes.error.message ?? "").toLowerCase();
        const code = String(evRes.error.code ?? "");
        if (
          code === "42P01" ||
          code === "PGRST205" ||
          msg.includes("eventos_calendario")
        ) {
          recordatoriosDisponibles = false;
        }
      } else if (Array.isArray(evRes.data)) {
        const parsed = z.array(eventoCalendarioSchema).safeParse(evRes.data);
        if (parsed.success) {
          for (const ev of parsed.data) {
            const bucket = getDia(ev.fecha);
            bucket.recordatoriosTotal += 1;
            if (!ev.completado) bucket.recordatoriosPendientes += 1;
            bucket.items.unshift({
              id: `rec-${ev.id}`,
              fecha: ev.fecha,
              hora: null,
              tipo: "RECORDATORIO",
              titulo: ev.titulo,
              subtitulo:
                ev.descripcion?.trim() ||
                etiquetaCategoriaEvento[ev.categoria],
              estadoBadge: ev.completado
                ? "Completado"
                : etiquetaCategoriaEvento[ev.categoria],
              estadoTono: ev.completado ? "neutro" : "azul",
              recordatorio: ev,
            });
          }
        }
      }

      return {
        data: { mes: mesYYYYMM, dias, recordatoriosDisponibles },
        error: null,
      };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },

  async crearRecordatorio(
    input: CrearEventoCalendarioInput,
    userId?: string,
  ): Promise<ServiceResponse<EventoCalendario>> {
    try {
      const validation = CrearEventoCalendarioSchema.safeParse(input);
      if (!validation.success) {
        return {
          data: null,
          error:
            validation.error.issues[0]?.message ??
            "Revisa los datos del recordatorio.",
        };
      }

      const payload = {
        fecha: validation.data.fecha,
        titulo: validation.data.titulo,
        descripcion: validation.data.descripcion?.trim() || null,
        categoria: validation.data.categoria,
        creado_por: userId ?? null,
      };

      const { data, error } = await supabase
        .from("eventos_calendario")
        .insert(payload)
        .select("*")
        .single();

      if (error) {
        return { data: null, error: traducirErrorTablaEventos(error) };
      }

      const parsed = eventoCalendarioSchema.safeParse(data);
      if (!parsed.success) {
        return {
          data: null,
          error: "Error al validar el recordatorio guardado.",
        };
      }

      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorTablaEventos(err) };
    }
  },

  async toggleCompletado(
    id: string,
    completado: boolean,
  ): Promise<ServiceResponse<EventoCalendario>> {
    try {
      const { data, error } = await supabase
        .from("eventos_calendario")
        .update({ completado, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("*")
        .single();

      if (error) {
        return { data: null, error: traducirErrorTablaEventos(error) };
      }

      const parsed = eventoCalendarioSchema.safeParse(data);
      if (!parsed.success) {
        return {
          data: null,
          error: "Error al actualizar el recordatorio.",
        };
      }

      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorTablaEventos(err) };
    }
  },

  async eliminarRecordatorio(
    id: string,
  ): Promise<ServiceResponse<{ id: string }>> {
    try {
      const { error } = await supabase
        .from("eventos_calendario")
        .delete()
        .eq("id", id);

      if (error) {
        return { data: null, error: traducirErrorTablaEventos(error) };
      }

      return { data: { id }, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorTablaEventos(err) };
    }
  },
};
