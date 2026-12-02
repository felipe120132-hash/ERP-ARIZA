import { z } from "zod";
import { supabase } from "./supabaseClient";
import { parsearErrorSupabase, type ServiceResponse } from "./errorHandler";
import { remisionesService } from "./remisionesService";
import {
  detallePedidoWebSchema,
  enlaceCatalogoSchema,
  pedidoWebSchema,
  type DetallePedidoWeb,
  type EnlaceCatalogo,
  type PedidoWeb,
} from "../types/schemas";

export const productoPublicoSchema = z.object({
  id: z.string(),
  sku: z.string(),
  nombre: z.string(),
  categoria: z.string(),
  tasa_iva: z.coerce.number().nonnegative(),
  imagen_path: z.string().nullable().optional().default(null),
  disponible: z.boolean(),
  precio: z.coerce.number().nonnegative(),
});
export type ProductoPublico = z.infer<typeof productoPublicoSchema>;

export const catalogoPublicoSchema = z.object({
  enlace: z.object({
    nombre: z.string(),
    tipo_precio: z.enum(["TIENDA", "DISTRIBUIDOR"]),
    cliente_nombre: z.string().nullable(),
    requiere_datos_cliente: z.boolean(),
  }),
  productos: z.array(productoPublicoSchema),
});
export type CatalogoPublicoData = z.infer<typeof catalogoPublicoSchema>;

export const pedidoPublicoCreadoSchema = z.object({
  pedido_id: z.string(),
  consecutivo: z.coerce.number().int(),
  subtotal_estimado: z.coerce.number().nonnegative(),
});
export type PedidoPublicoCreado = z.infer<typeof pedidoPublicoCreadoSchema>;

export interface PedidoWebCompleto {
  pedido: PedidoWeb;
  detalles: DetallePedidoWeb[];
}

function traducirErrorMigracionQr(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const err = error as { code?: string | number; message?: string };
    const code = String(err.code ?? "");
    const msg = (err.message ?? "").toLowerCase();
    if (
      code === "42P01" ||
      code === "PGRST205" ||
      code === "PGRST202" ||
      msg.includes("enlaces_catalogo") ||
      msg.includes("pedidos_web") ||
      msg.includes("obtener_catalogo_publico")
    ) {
      return "Falta ejecutar la migración database/migrations/012_catalogo_qr_y_pedidos_web.sql en Supabase para habilitar el Catálogo QR y los pedidos externos.";
    }
  }
  return parsearErrorSupabase(error);
}

function generarTokenSeguro(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

export const catalogoQrService = {
  // -------------------------------------------------------------------------
  // Endpoints PÚBLICOS (invocados por clientes sin sesión mediante token)
  // -------------------------------------------------------------------------
  async obtenerCatalogoPublico(
    token: string,
  ): Promise<ServiceResponse<CatalogoPublicoData>> {
    try {
      const { data, error } = await supabase.rpc("obtener_catalogo_publico", {
        p_token: token.trim(),
      });
      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      const parsed = catalogoPublicoSchema.safeParse(data);
      if (!parsed.success) {
        return {
          data: null,
          error: "No pudimos interpretar los datos del catálogo.",
        };
      }
      const sorted = {
        ...parsed.data,
        productos: [...parsed.data.productos].sort(
          (a, b) =>
            a.sku.localeCompare(b.sku, "es", {
              numeric: true,
              sensitivity: "base",
            }) || a.nombre.localeCompare(b.nombre, "es"),
        ),
      };
      return { data: sorted, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  async crearPedidoPublico(input: {
    token: string;
    nombre_cliente?: string;
    telefono?: string;
    notas?: string;
    items: Array<{ producto_id: string; cantidad: number }>;
  }): Promise<ServiceResponse<PedidoPublicoCreado>> {
    try {
      const { data, error } = await supabase.rpc("crear_pedido_publico", {
        p_token: input.token.trim(),
        p_nombre_cliente: input.nombre_cliente?.trim() || null,
        p_telefono: input.telefono?.trim() || null,
        p_notas: input.notas?.trim() || null,
        p_items: input.items,
      });
      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      const parsed = pedidoPublicoCreadoSchema.safeParse(data);
      if (!parsed.success) {
        return {
          data: null,
          error: "No pudimos confirmar el número de tu pedido.",
        };
      }
      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  // -------------------------------------------------------------------------
  // Gestión en el ERP (usuarios autenticados)
  // -------------------------------------------------------------------------
  async contarPedidosPendientes(): Promise<number> {
    try {
      const { count, error } = await supabase
        .from("pedidos_web")
        .select("id", { count: "exact", head: true })
        .eq("estado", "PENDIENTE");
      if (error || typeof count !== "number") return 0;
      return count;
    } catch {
      return 0;
    }
  },

  async listarEnlaces(): Promise<ServiceResponse<EnlaceCatalogo[]>> {
    try {
      const { data, error } = await supabase
        .from("enlaces_catalogo")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      const parsed = z.array(enlaceCatalogoSchema).safeParse(data);
      if (!parsed.success) {
        return { data: null, error: "Error de validación en enlaces QR." };
      }
      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  async crearEnlace(input: {
    nombre: string;
    tipo_precio: "TIENDA" | "DISTRIBUIDOR";
    cliente_id: string | null;
    creado_por?: string;
  }): Promise<ServiceResponse<EnlaceCatalogo>> {
    try {
      const nombreLimpio = input.nombre.trim();
      if (nombreLimpio.length < 2) {
        return {
          data: null,
          error: "Escribe un nombre descriptivo para el enlace QR.",
        };
      }

      const { data, error } = await supabase
        .from("enlaces_catalogo")
        .insert({
          token: generarTokenSeguro(),
          nombre: nombreLimpio,
          tipo_precio: input.tipo_precio,
          cliente_id: input.cliente_id,
          activo: true,
          creado_por: input.creado_por ?? null,
        })
        .select("*")
        .single();

      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      const parsed = enlaceCatalogoSchema.safeParse(data);
      if (!parsed.success) {
        return { data: null, error: "Error al validar el enlace creado." };
      }
      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  async toggleEnlaceActivo(
    id: string,
    activo: boolean,
  ): Promise<ServiceResponse<EnlaceCatalogo>> {
    try {
      const { data, error } = await supabase
        .from("enlaces_catalogo")
        .update({ activo, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("*")
        .single();
      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      const parsed = enlaceCatalogoSchema.safeParse(data);
      if (!parsed.success) {
        return { data: null, error: "Error al actualizar el enlace." };
      }
      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  async eliminarEnlace(id: string): Promise<ServiceResponse<{ id: string }>> {
    try {
      const { error } = await supabase
        .from("enlaces_catalogo")
        .delete()
        .eq("id", id);
      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      return { data: { id }, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  async listarPedidosWeb(): Promise<ServiceResponse<PedidoWebCompleto[]>> {
    try {
      const { data: pedidosRaw, error: pedErr } = await supabase
        .from("pedidos_web")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);

      if (pedErr) {
        return { data: null, error: traducirErrorMigracionQr(pedErr) };
      }

      const parsedPedidos = z.array(pedidoWebSchema).safeParse(pedidosRaw);
      if (!parsedPedidos.success) {
        return { data: null, error: "Error al validar pedidos web." };
      }

      const pedidos = parsedPedidos.data;
      if (pedidos.length === 0) {
        return { data: [], error: null };
      }

      const ids = pedidos.map((p) => p.id);
      const { data: detRaw, error: detErr } = await supabase
        .from("detalles_pedido_web")
        .select("*")
        .in("pedido_web_id", ids);

      if (detErr) {
        return { data: null, error: traducirErrorMigracionQr(detErr) };
      }

      const parsedDet = z.array(detallePedidoWebSchema).safeParse(detRaw ?? []);
      const detalles = parsedDet.success ? parsedDet.data : [];

      const detMap = new Map<string, DetallePedidoWeb[]>();
      for (const d of detalles) {
        const list = detMap.get(d.pedido_web_id);
        if (list) list.push(d);
        else detMap.set(d.pedido_web_id, [d]);
      }

      return {
        data: pedidos.map((pedido) => ({
          pedido,
          detalles: detMap.get(pedido.id) ?? [],
        })),
        error: null,
      };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },

  /**
   * Aprueba un pedido web convirtiéndolo en una Remisión oficial mediante `crear_remision`
   * y enlazando el ID de la remisión generada.
   */
  async aprobarYCrearRemision(input: {
    pedidoWebId: string;
    clienteId: string;
    tipoPago: "CONTADO" | "CREDITO";
    aplicaIva: boolean;
    items: Array<{ producto_id: string; cantidad: number }>;
    userId?: string;
  }): Promise<ServiceResponse<{ remisionId: string }>> {
    try {
      const remRes = await remisionesService.crearRemision({
        p_cliente_id: input.clienteId,
        p_tipo_pago: input.tipoPago,
        p_aplica_iva: input.aplicaIva,
        p_items: input.items,
      });

      if (remRes.error || !remRes.data) {
        return {
          data: null,
          error: remRes.error ?? "No se pudo crear la remisión.",
        };
      }

      const remisionId = remRes.data;

      await supabase
        .from("pedidos_web")
        .update({
          estado: "APROBADO",
          cliente_id: input.clienteId,
          remision_id: remisionId,
          procesado_por: input.userId ?? null,
          procesado_en: new Date().toISOString(),
        })
        .eq("id", input.pedidoWebId);

      return { data: { remisionId }, error: null };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },

  async rechazarPedido(
    pedidoWebId: string,
    userId?: string,
  ): Promise<ServiceResponse<boolean>> {
    try {
      const { error } = await supabase
        .from("pedidos_web")
        .update({
          estado: "RECHAZADO",
          procesado_por: userId ?? null,
          procesado_en: new Date().toISOString(),
        })
        .eq("id", pedidoWebId);
      if (error) {
        return { data: null, error: traducirErrorMigracionQr(error) };
      }
      return { data: true, error: null };
    } catch (err) {
      return { data: null, error: traducirErrorMigracionQr(err) };
    }
  },
};
