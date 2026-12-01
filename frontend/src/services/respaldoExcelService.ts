import { z } from "zod";
import { supabase } from "./supabaseClient";
import { parsearErrorSupabase, type ServiceResponse } from "./errorHandler";
import {
  abonoCarteraSchema,
  alertaStockSchema,
  clienteSchema,
  costoProductoSchema,
  detalleRemisionSchema,
  eventoCalendarioSchema,
  gastoSchema,
  precioClienteSchema,
  productoSchema,
  remisionSchema,
} from "../types/schemas";
import { descargarLibroExcel, type HojaExcel } from "../lib/xlsxExport";
import { roundMoney } from "./rentabilidadService";

async function consultarTodoPaginado<T>(
  tabla: string,
  schema: z.ZodType<T>,
  orderCol = "id",
  ascending = true,
  maxPaginas = 20,
): Promise<{ rows: T[]; error: string | null }> {
  const all: T[] = [];
  const pageSize = 1000;

  for (let page = 0; page < maxPaginas; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from(tabla)
      .select("*")
      .order(orderCol, { ascending })
      .range(from, to);

    if (error) {
      return { rows: all, error: parsearErrorSupabase(error) };
    }
    if (!Array.isArray(data) || data.length === 0) break;

    const parsed = z.array(schema).safeParse(data);
    if (!parsed.success) {
      return {
        rows: all,
        error: `Error al validar datos de ${tabla}.`,
      };
    }

    all.push(...parsed.data);
    if (data.length < pageSize) break;
  }

  return { rows: all, error: null };
}

function fmtFechaColombia(d: Date): string {
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function fechaArchivoBogota(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export const respaldoExcelService = {
  /**
   * Genera y descarga un libro Excel (.xlsx) completo de respaldo y operación en contingencia.
   */
  async descargarRespaldoOperativo(options: {
    isAdmin: boolean;
    nombreUsuario?: string;
  }): Promise<ServiceResponse<{ nombreArchivo: string; totalHojas: number }>> {
    try {
      const { isAdmin, nombreUsuario } = options;

      const [
        prodRes,
        alertRes,
        cliRes,
        precEspRes,
        remRes,
        detRemRes,
        abonosRes,
        costosRes,
        gastosRes,
        eventosRes,
      ] = await Promise.all([
        consultarTodoPaginado("productos", productoSchema, "sku", true),
        consultarTodoPaginado("vista_alertas_stock", alertaStockSchema, "sku", true),
        consultarTodoPaginado("clientes", clienteSchema, "nombre_tienda", true),
        consultarTodoPaginado("precios_cliente", precioClienteSchema, "created_at", false),
        consultarTodoPaginado("remisiones", remisionSchema, "consecutivo", false),
        consultarTodoPaginado("detalles_remision", detalleRemisionSchema, "created_at", false),
        consultarTodoPaginado("abonos_cartera", abonoCarteraSchema, "fecha", false),
        isAdmin
          ? consultarTodoPaginado("costos_producto", costoProductoSchema, "producto_id", true)
          : Promise.resolve({ rows: [], error: null }),
        isAdmin
          ? consultarTodoPaginado("gastos", gastoSchema, "mes_referencia", false)
          : Promise.resolve({ rows: [], error: null }),
        isAdmin
          ? consultarTodoPaginado("eventos_calendario", eventoCalendarioSchema, "fecha", true)
          : Promise.resolve({ rows: [], error: null }),
      ]);

      // Productos y clientes son esenciales para el respaldo operativo
      if (prodRes.error) return { data: null, error: prodRes.error };
      if (cliRes.error) return { data: null, error: cliRes.error };
      if (remRes.error) return { data: null, error: remRes.error };

      const productos = prodRes.rows.sort(
        (a, b) =>
          a.sku.localeCompare(b.sku, "es", {
            numeric: true,
            sensitivity: "base",
          }) || a.id.localeCompare(b.id),
      );
      const clientes = cliRes.rows;
      const remisiones = remRes.rows;
      const detalles = detRemRes.rows;
      const abonos = abonosRes.rows;
      const preciosEspeciales = precEspRes.rows;
      const costos = costosRes.rows;
      const gastos = gastosRes.rows;
      const eventos = eventosRes.rows;

      const alertaMap = new Map(alertRes.rows.map((a) => [a.id, a.semaforo]));
      const costoMap = new Map(costos.map((c) => [c.producto_id, c.costo_llegada]));
      const prodMap = new Map(productos.map((p) => [p.id, p]));
      const cliMap = new Map(clientes.map((c) => [c.id, c]));
      const remMap = new Map(remisiones.map((r) => [r.id, r]));

      // Métricas generales de respaldo
      const ahora = new Date();
      const ultimoConsecutivo = remisiones.reduce(
        (max, r) => (r.consecutivo > max ? r.consecutivo : max),
        0,
      );
      const totalUnidadesStock = roundMoney(
        productos.reduce((acc, p) => acc + (p.activo ? p.stock_actual : 0), 0),
      );
      const valorInventarioCosto = roundMoney(
        productos.reduce((acc, p) => {
          const c = costoMap.get(p.id);
          return p.activo && c !== undefined ? acc + p.stock_actual * c : acc;
        }, 0),
      );
      const carteraTotal = roundMoney(
        clientes.reduce((acc, c) => acc + c.saldo_cartera, 0),
      );
      const clientesEnMora = clientes.filter(
        (c) => c.en_mora && c.saldo_cartera > 0,
      ).length;

      const resumenRows: Array<[string, string | number]> = [
        ["Fecha y hora de descarga (Colombia)", fmtFechaColombia(ahora)],
        ["Generado por", nombreUsuario ?? (isAdmin ? "Administrador" : "Vendedor")],
        ["Último consecutivo de remisión registrado", ultimoConsecutivo],
        [
          "Siguiente consecutivo sugerido en contingencia",
          ultimoConsecutivo + 1,
        ],
        ["Total referencias en catálogo", productos.length],
        [
          "Referencias activas",
          productos.filter((p) => p.activo).length,
        ],
        ["Unidades totales en inventario activo", totalUnidadesStock],
        ["Clientes registrados", clientes.length],
        ["Cartera total pendiente (COP)", carteraTotal],
        ["Clientes con saldo en mora", clientesEnMora],
        ["Total remisiones en historial", remisiones.length],
      ];

      if (isAdmin) {
        resumenRows.splice(7, 0, [
          "Valor inventario costeado a precio de llegada (COP)",
          valorInventarioCosto,
        ]);
      }

      const hojas: HojaExcel[] = [
        {
          name: "Resumen_Respaldo",
          columns: [
            { header: "Indicador / Dato de Contingencia", width: 46 },
            { header: "Valor Actual", width: 32 },
          ],
          rows: resumenRows,
        },
        {
          name: "Catalogo_e_Inventario",
          columns: [
            { header: "SKU", width: 14 },
            { header: "Producto", width: 34 },
            { header: "Categoría", width: 18 },
            { header: "Origen", width: 14 },
            { header: "Stock Actual", width: 15, isCurrency: true },
            { header: "Stock Mínimo", width: 15, isCurrency: true },
            { header: "Alerta Stock", width: 15 },
            { header: "Precio Tienda (COP)", width: 20, isCurrency: true },
            { header: "Precio Distribuidor (COP)", width: 24, isCurrency: true },
            ...(isAdmin
              ? [
                  { header: "Costo Llegada (COP)", width: 20, isCurrency: true },
                  { header: "Ganancia Tienda (COP)", width: 22, isCurrency: true },
                  {
                    header: "Ganancia Distribuidor (COP)",
                    width: 25,
                    isCurrency: true,
                  },
                ]
              : []),
            { header: "IVA (%)", width: 10, isInteger: true },
            { header: "Activo", width: 10 },
          ],
          rows: productos.map((p) => {
            const sem = alertaMap.get(p.id);
            const etiquetaSem =
              sem === "ROJO"
                ? "CRÍTICO"
                : sem === "AMARILLO"
                  ? "POR AGOTARSE"
                  : sem === "VERDE"
                    ? "DISPONIBLE"
                    : "—";
            const costo = costoMap.get(p.id);
            const ganTienda =
              costo !== undefined ? roundMoney(p.precio_tienda - costo) : null;
            const ganDist =
              costo !== undefined
                ? roundMoney(p.precio_distribuidor - costo)
                : null;

            return [
              p.sku,
              p.nombre,
              p.categoria,
              p.origen ?? "",
              p.stock_actual,
              p.stock_minimo,
              etiquetaSem,
              p.precio_tienda,
              p.precio_distribuidor,
              ...(isAdmin ? [costo ?? null, ganTienda, ganDist] : []),
              p.tasa_iva,
              p.activo,
            ];
          }),
        },
        {
          name: "Clientes_y_Cartera",
          columns: [
            { header: "Nombre Tienda / Cliente", width: 34 },
            { header: "Tipo Cliente", width: 16 },
            { header: "Contacto", width: 22 },
            { header: "Teléfono / WhatsApp", width: 20 },
            { header: "Dirección", width: 32 },
            { header: "Saldo Cartera (COP)", width: 22, isCurrency: true },
            { header: "En Mora", width: 12 },
            { header: "Activo", width: 10 },
          ],
          rows: clientes.map((c) => [
            c.nombre_tienda,
            c.tipo_cliente,
            c.contacto ?? "",
            c.telefono ?? "",
            c.direccion ?? "",
            c.saldo_cartera,
            c.en_mora,
            c.activo,
          ]),
        },
        {
          name: "Precios_Especiales",
          columns: [
            { header: "Cliente", width: 32 },
            { header: "SKU", width: 14 },
            { header: "Producto", width: 32 },
            { header: "Precio Especial (COP)", width: 22, isCurrency: true },
            { header: "Precio Base Tienda (COP)", width: 23, isCurrency: true },
            {
              header: "Precio Base Distribuidor (COP)",
              width: 27,
              isCurrency: true,
            },
            ...(isAdmin
              ? [
                  { header: "Costo Llegada (COP)", width: 20, isCurrency: true },
                  {
                    header: "Ganancia Acuerdo (COP)",
                    width: 23,
                    isCurrency: true,
                  },
                ]
              : []),
          ],
          rows: preciosEspeciales.map((pe) => {
            const cli = cliMap.get(pe.cliente_id);
            const prod = prodMap.get(pe.producto_id);
            const costo = costoMap.get(pe.producto_id);
            const gan =
              costo !== undefined
                ? roundMoney(pe.precio_especial - costo)
                : null;
            return [
              cli?.nombre_tienda ?? pe.cliente_id,
              prod?.sku ?? "",
              prod?.nombre ?? pe.producto_id,
              pe.precio_especial,
              prod?.precio_tienda ?? null,
              prod?.precio_distribuidor ?? null,
              ...(isAdmin ? [costo ?? null, gan] : []),
            ];
          }),
        },
        {
          name: "Remisiones",
          columns: [
            { header: "Consecutivo #", width: 15, isInteger: true },
            { header: "Fecha", width: 22 },
            { header: "Cliente", width: 32 },
            { header: "Tipo Pago", width: 14 },
            { header: "Estado", width: 14 },
            { header: "Subtotal sin IVA (COP)", width: 22, isCurrency: true },
            { header: "IVA (COP)", width: 16, isCurrency: true },
            { header: "Total (COP)", width: 18, isCurrency: true },
            { header: "Enlace PDF OneDrive", width: 38 },
          ],
          rows: remisiones.map((r) => [
            r.consecutivo,
            fmtFechaColombia(r.fecha),
            cliMap.get(r.cliente_id)?.nombre_tienda ?? r.cliente_id,
            r.tipo_pago,
            r.estado,
            r.subtotal,
            r.iva,
            r.total,
            r.pdf_url ?? "",
          ]),
        },
        {
          name: "Detalle_Remisiones",
          columns: [
            { header: "Consecutivo #", width: 15, isInteger: true },
            { header: "Fecha", width: 22 },
            { header: "Cliente", width: 30 },
            { header: "Estado Remisión", width: 16 },
            { header: "SKU", width: 14 },
            { header: "Producto", width: 32 },
            { header: "Cantidad", width: 13, isCurrency: true },
            { header: "Precio Unitario (COP)", width: 22, isCurrency: true },
            { header: "Subtotal Línea (COP)", width: 22, isCurrency: true },
            { header: "IVA Línea (COP)", width: 18, isCurrency: true },
          ],
          rows: detalles.map((d) => {
            const rem = remMap.get(d.remision_id);
            const prod = prodMap.get(d.producto_id);
            const cli = rem ? cliMap.get(rem.cliente_id) : undefined;
            return [
              rem?.consecutivo ?? null,
              rem ? fmtFechaColombia(rem.fecha) : fmtFechaColombia(d.created_at),
              cli?.nombre_tienda ?? "",
              rem?.estado ?? "",
              prod?.sku ?? "",
              prod?.nombre ?? d.producto_id,
              d.cantidad,
              d.precio_unitario,
              d.subtotal_linea,
              d.iva_linea,
            ];
          }),
        },
        {
          name: "Abonos_Cartera",
          columns: [
            { header: "Fecha", width: 22 },
            { header: "Cliente", width: 32 },
            { header: "Remisión Asociada #", width: 20 },
            { header: "Monto Abonado (COP)", width: 22, isCurrency: true },
            { header: "Método de Pago", width: 18 },
          ],
          rows: abonos.map((a) => {
            const rem = a.remision_id ? remMap.get(a.remision_id) : undefined;
            return [
              fmtFechaColombia(a.fecha),
              cliMap.get(a.cliente_id)?.nombre_tienda ?? a.cliente_id,
              rem ? `#${rem.consecutivo}` : "Abono general",
              a.monto,
              a.metodo_pago,
            ];
          }),
        },
      ];

      if (isAdmin) {
        hojas.push({
          name: "Gastos_Operacionales",
          columns: [
            { header: "Mes Referencia", width: 16 },
            { header: "Concepto", width: 34 },
            { header: "Categoría", width: 20 },
            { header: "Monto (COP)", width: 20, isCurrency: true },
            { header: "Recurrente", width: 13 },
            { header: "Fecha Registro", width: 22 },
          ],
          rows: gastos.map((g) => [
            g.mes_referencia,
            g.concepto,
            g.categoria,
            g.monto,
            g.recurrente,
            fmtFechaColombia(g.created_at),
          ]),
        });

        if (eventos.length > 0) {
          hojas.push({
            name: "Agenda_Calendario",
            columns: [
              { header: "Fecha", width: 15 },
              { header: "Tipo", width: 16 },
              { header: "Título", width: 36 },
              { header: "Completado", width: 14 },
              { header: "Detalle / Nota", width: 40 },
            ],
            rows: eventos.map((ev) => [
              ev.fecha,
              ev.categoria,
              ev.titulo,
              ev.completado,
              ev.descripcion ?? "",
            ]),
          });
        }
      }

      // Hoja vacía lista para operar manualmente si no hay conexión al ERP
      hojas.push({
        name: "Plantilla_Contingencia",
        columns: [
          { header: "Fecha", width: 16 },
          { header: "Consecutivo Provisional", width: 24 },
          { header: "Cliente / Tienda", width: 30 },
          { header: "Tipo (VENTA o ABONO)", width: 22 },
          { header: "Pago (CONTADO/CREDITO/EFECTIVO/TRANSF)", width: 36 },
          { header: "SKU", width: 14 },
          { header: "Producto", width: 30 },
          { header: "Cantidad", width: 13 },
          { header: "Precio Unitario / Monto", width: 24 },
          { header: "Subtotal", width: 18 },
          { header: "Observaciones (para cargar luego al ERP)", width: 38 },
        ],
        rows: [
          [
            fechaArchivoBogota(),
            `PROV-${ultimoConsecutivo + 1}`,
            "Ejemplo: Tienda Central (borra esta fila al usar)",
            "VENTA",
            "CONTADO",
            productos[0]?.sku ?? "100",
            productos[0]?.nombre ?? "Producto ejemplo",
            1,
            productos[0]?.precio_tienda ?? 0,
            productos[0]?.precio_tienda ?? 0,
            "Anote aquí operaciones hechas sin sistema",
          ],
        ],
      });

      const nombreArchivo = `Respaldo_ArizaERP_${fechaArchivoBogota()}.xlsx`;
      descargarLibroExcel(nombreArchivo, hojas);

      return {
        data: { nombreArchivo, totalHojas: hojas.length },
        error: null,
      };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },
};
