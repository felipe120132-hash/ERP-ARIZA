import { z } from "zod";
import { supabase } from "./supabaseClient";
import { parsearErrorSupabase, type ServiceResponse } from "./errorHandler";
import {
  productoSchema,
  alertaStockSchema,
  type Producto,
  type AlertaStock,
} from "../types/schemas";

export const productosService = {
  /**
   * Obtiene los productos ordenados por SKU, con orden numérico natural.
   */
  async listarProductos(): Promise<ServiceResponse<Producto[]>> {
    try {
      const { data, error } = await supabase
        .from("productos")
        .select("*")
        .order("sku")
        .order("id");

      if (error) {
        return { data: null, error: parsearErrorSupabase(error) };
      }

      const parseResult = z.array(productoSchema).safeParse(data);
      if (!parseResult.success) {
        return {
          data: null,
          error: `Error de validación en productos: ${parseResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
        };
      }

      return { data: parseResult.data.sort((a, b) => a.sku.localeCompare(b.sku, "es", { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id)), error: null };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },

  /**
   * Obtiene las alertas de stock calculadas por la vista `vista_alertas_stock`.
   * Permite filtrar opcionalmente por semáforo ('ROJO' | 'AMARILLO' | 'VERDE').
   */
  async listarAlertasStock(
    semaforo?: "ROJO" | "AMARILLO" | "VERDE",
  ): Promise<ServiceResponse<AlertaStock[]>> {
    try {
      let query = supabase.from("vista_alertas_stock").select("*");

      if (semaforo) {
        query = query.eq("semaforo", semaforo);
      }

      const { data, error } = await query;

      if (error) {
        return { data: null, error: parsearErrorSupabase(error) };
      }

      const parseResult = z.array(alertaStockSchema).safeParse(data);
      if (!parseResult.success) {
        return {
          data: null,
          error: `Error de validación en alertas de stock: ${parseResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
        };
      }

      return { data: parseResult.data, error: null };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },

  /**
   * Obtiene un producto individual por su ID.
   */
  async obtenerProductoPorId(id: string): Promise<ServiceResponse<Producto>> {
    try {
      const { data, error } = await supabase
        .from("productos")
        .select("*")
        .eq("id", id)
        .single();

      if (error) {
        return { data: null, error: parsearErrorSupabase(error) };
      }

      const parseResult = productoSchema.safeParse(data);
      if (!parseResult.success) {
        return {
          data: null,
          error: `Error de validación en producto: ${parseResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
        };
      }

      return { data: parseResult.data, error: null };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },

  /**
   * Guarda el orden personalizado del catálogo en bloque (solo ADMIN).
   */
  async guardarOrdenCatalogo(
    ordenIds: string[],
  ): Promise<ServiceResponse<{ actualizados: number }>> {
    try {
      const { data, error } = await supabase.rpc("guardar_orden_catalogo", {
        p_orden_ids: ordenIds,
      });

      if (error) {
        const msg = String(error.message ?? "");
        const code = String((error as { code?: string }).code ?? "");
        if (
          code === "PGRST202" ||
          code === "42883" ||
          msg.includes("guardar_orden_catalogo")
        ) {
          return {
            data: null,
            error:
              "Aún falta aplicar la migración 013_orden_catalogo_productos.sql en Supabase para guardar el orden personalizado.",
          };
        }
        return { data: null, error: parsearErrorSupabase(error) };
      }

      const parsed = z
        .object({ actualizados: z.number().int().nonnegative() })
        .safeParse(data);
      if (!parsed.success) {
        return { data: { actualizados: ordenIds.length }, error: null };
      }
      return { data: parsed.data, error: null };
    } catch (err) {
      return { data: null, error: parsearErrorSupabase(err) };
    }
  },
};
