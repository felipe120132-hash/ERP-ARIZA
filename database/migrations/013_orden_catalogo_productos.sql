-- ==========================================================================
-- Migración 013: Orden personalizado del catálogo (estilo playlist)
-- Distribuciones Ariza - ERP Ariza One
-- ==========================================================================
-- Permite al ADMIN arrastrar y guardar manualmente el orden de los productos
-- tanto en el catálogo interno (/catalogo) como en el catálogo público QR.
-- ==========================================================================

-- 1. Columna orden_catalogo (nullable: productos sin orden manual caen al final por SKU)
ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS orden_catalogo INTEGER NULL;

CREATE INDEX IF NOT EXISTS idx_productos_orden_catalogo
  ON public.productos (orden_catalogo ASC NULLS LAST, sku ASC);

-- 2. RPC protegida para ADMIN: guardar el orden completo en una sola transacción
CREATE OR REPLACE FUNCTION public.guardar_orden_catalogo(
  p_orden_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total         INTEGER;
  v_unicos        INTEGER;
  v_actualizados  INTEGER;
BEGIN
  IF NOT es_admin_activo() THEN
    RAISE EXCEPTION 'Solo administradores activos pueden reordenar el catálogo.';
  END IF;

  v_total := COALESCE(array_length(p_orden_ids, 1), 0);
  IF v_total = 0 THEN
    RAISE EXCEPTION 'La lista de productos para ordenar no puede estar vacía.';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(p_orden_ids) AS id WHERE id IS NULL) THEN
    RAISE EXCEPTION 'La lista contiene identificadores de producto inválidos.';
  END IF;

  SELECT COUNT(DISTINCT id)
    INTO v_unicos
    FROM unnest(p_orden_ids) AS id;

  IF v_unicos <> v_total THEN
    RAISE EXCEPTION 'La lista contiene productos duplicados.';
  END IF;

  UPDATE public.productos p
     SET orden_catalogo = u.pos::INTEGER
    FROM unnest(p_orden_ids) WITH ORDINALITY AS u(id, pos)
   WHERE p.id = u.id;

  GET DIAGNOSTICS v_actualizados = ROW_COUNT;

  RETURN jsonb_build_object(
    'actualizados', v_actualizados
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guardar_orden_catalogo(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.guardar_orden_catalogo(UUID[]) TO authenticated;

-- 3. Actualizar obtener_catalogo_publico para respetar el orden personalizado
CREATE OR REPLACE FUNCTION public.obtener_catalogo_publico(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_enlace          RECORD;
  v_cliente_nombre  TEXT := NULL;
  v_productos       JSONB;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 8 THEN
    RAISE EXCEPTION 'Enlace de catálogo inválido.';
  END IF;

  SELECT e.id, e.nombre, e.tipo_precio, e.cliente_id, e.activo
    INTO v_enlace
    FROM public.enlaces_catalogo e
   WHERE e.token = trim(p_token);

  IF NOT FOUND OR NOT v_enlace.activo THEN
    RAISE EXCEPTION 'Este enlace de catálogo no existe o fue desactivado.';
  END IF;

  IF v_enlace.cliente_id IS NOT NULL THEN
    SELECT c.nombre_tienda
      INTO v_cliente_nombre
      FROM public.clientes c
     WHERE c.id = v_enlace.cliente_id;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id',          p.id,
        'sku',         p.sku,
        'nombre',      p.nombre,
        'categoria',   p.categoria,
        'tasa_iva',    p.tasa_iva,
        'imagen_path', p.imagen_path,
        'disponible',  (p.stock_actual > 0),
        'precio',      COALESCE(
                         pe.precio_especial,
                         CASE
                           WHEN v_enlace.tipo_precio = 'DISTRIBUIDOR' THEN p.precio_distribuidor
                           ELSE p.precio_tienda
                         END
                       )
      )
      ORDER BY p.orden_catalogo ASC NULLS LAST, p.categoria, p.sku, p.nombre
    ),
    '[]'::jsonb
  )
    INTO v_productos
    FROM public.productos p
    LEFT JOIN public.precios_cliente pe
      ON pe.producto_id = p.id
     AND pe.cliente_id  = v_enlace.cliente_id
   WHERE p.activo = TRUE;

  RETURN jsonb_build_object(
    'enlace', jsonb_build_object(
      'nombre',                 v_enlace.nombre,
      'tipo_precio',            v_enlace.tipo_precio,
      'cliente_nombre',         v_cliente_nombre,
      'requiere_datos_cliente', (v_enlace.cliente_id IS NULL)
    ),
    'productos', v_productos
  );
END;
$$;
