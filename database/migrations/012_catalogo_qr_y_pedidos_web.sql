-- ==========================================================================
-- Migración 012: Catálogo Compartible por QR y Bandeja de Pedidos Web
-- ==========================================================================
-- Permite compartir el catálogo mediante enlaces/códigos QR con acceso
-- exclusivo al precio autorizado (Tienda, Distribuidor o Cliente con precios
-- especiales) y recibir solicitudes de pedido con alerta en el ERP para
-- aprobarlas y convertirlas en remisión oficial en 1 clic.
--
-- SEGURIDAD:
--   - El rol anon mantiene 0 permisos sobre todas las tablas.
--   - El acceso público funciona ÚNICAMENTE a través de dos RPCs
--     SECURITY DEFINER validadas por token activo:
--       1. obtener_catalogo_publico(p_token)
--       2. crear_pedido_publico(p_token, p_nombre_cliente, p_telefono, p_notas, p_items)
--   - Nunca expone costos de llegada, existencias exactas ni otros precios.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Tabla: enlaces_catalogo (tokens revocables para QR / enlaces)
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.enlaces_catalogo (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token       TEXT NOT NULL UNIQUE CHECK (char_length(trim(token)) BETWEEN 8 AND 64),
  nombre      TEXT NOT NULL CHECK (char_length(trim(nombre)) BETWEEN 2 AND 120),
  tipo_precio TEXT NOT NULL CHECK (tipo_precio IN ('TIENDA', 'DISTRIBUIDOR')),
  cliente_id  UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  activo      BOOLEAN NOT NULL DEFAULT TRUE,
  creado_por  UUID REFERENCES public.perfiles(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.enlaces_catalogo IS
  'Enlaces y códigos QR revocables para compartir el catálogo con un tipo de precio o cliente específico.';

CREATE INDEX IF NOT EXISTS idx_enlaces_catalogo_token ON public.enlaces_catalogo(token);
CREATE INDEX IF NOT EXISTS idx_enlaces_catalogo_cliente_id ON public.enlaces_catalogo(cliente_id);

-- --------------------------------------------------------------------------
-- 2. Tabla: pedidos_web (solicitudes recibidas desde QR pendientes de aprobar)
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pedidos_web (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consecutivo       BIGSERIAL NOT NULL,
  enlace_id         UUID REFERENCES public.enlaces_catalogo(id) ON DELETE SET NULL,
  cliente_id        UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  tipo_precio       TEXT NOT NULL CHECK (tipo_precio IN ('TIENDA', 'DISTRIBUIDOR')),
  nombre_cliente    TEXT NOT NULL CHECK (char_length(trim(nombre_cliente)) BETWEEN 2 AND 160),
  telefono_cliente  TEXT CHECK (telefono_cliente IS NULL OR char_length(telefono_cliente) <= 40),
  notas             TEXT CHECK (notas IS NULL OR char_length(notas) <= 500),
  subtotal_estimado NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal_estimado >= 0),
  estado            TEXT NOT NULL DEFAULT 'PENDIENTE'
                    CHECK (estado IN ('PENDIENTE', 'APROBADO', 'RECHAZADO')),
  remision_id       UUID REFERENCES public.remisiones(id) ON DELETE SET NULL,
  procesado_por     UUID REFERENCES public.perfiles(id),
  procesado_en      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.pedidos_web IS
  'Solicitudes de pedido enviadas por clientes desde el catálogo QR, pendientes de revisión y aprobación en el ERP.';

CREATE INDEX IF NOT EXISTS idx_pedidos_web_estado ON public.pedidos_web(estado);
CREATE INDEX IF NOT EXISTS idx_pedidos_web_created_at ON public.pedidos_web(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pedidos_web_cliente_id ON public.pedidos_web(cliente_id);

-- --------------------------------------------------------------------------
-- 3. Tabla: detalles_pedido_web (líneas del pedido web)
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.detalles_pedido_web (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_web_id   UUID NOT NULL REFERENCES public.pedidos_web(id) ON DELETE CASCADE,
  producto_id     UUID NOT NULL REFERENCES public.productos(id),
  cantidad        NUMERIC(12,2) NOT NULL CHECK (cantidad > 0),
  precio_unitario NUMERIC(12,2) NOT NULL CHECK (precio_unitario >= 0),
  subtotal_linea  NUMERIC(12,2) NOT NULL CHECK (subtotal_linea >= 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_detalles_pedido_web_pedido_id
  ON public.detalles_pedido_web(pedido_web_id);

-- --------------------------------------------------------------------------
-- 4. Seguridad RLS y Privilegios
-- --------------------------------------------------------------------------

ALTER TABLE public.enlaces_catalogo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enlaces_catalogo FORCE ROW LEVEL SECURITY;

ALTER TABLE public.pedidos_web ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos_web FORCE ROW LEVEL SECURITY;

ALTER TABLE public.detalles_pedido_web ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detalles_pedido_web FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.enlaces_catalogo FROM anon, PUBLIC;
REVOKE ALL ON public.pedidos_web FROM anon, PUBLIC;
REVOKE ALL ON public.detalles_pedido_web FROM anon, PUBLIC;
REVOKE ALL ON SEQUENCE public.pedidos_web_consecutivo_seq FROM anon, PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.enlaces_catalogo TO authenticated;
GRANT SELECT, UPDATE ON public.pedidos_web TO authenticated;
GRANT SELECT ON public.detalles_pedido_web TO authenticated;

-- Enlaces QR: solo ADMIN gestiona
DROP POLICY IF EXISTS enlaces_catalogo_admin_all ON public.enlaces_catalogo;
CREATE POLICY enlaces_catalogo_admin_all
  ON public.enlaces_catalogo
  FOR ALL
  TO authenticated
  USING (public.obtener_rol_actual() = 'ADMIN')
  WITH CHECK (public.obtener_rol_actual() = 'ADMIN');

-- Pedidos web: ADMIN y VENDEDOR activos pueden consultar y gestionar aprobación
DROP POLICY IF EXISTS pedidos_web_auth_select ON public.pedidos_web;
CREATE POLICY pedidos_web_auth_select
  ON public.pedidos_web
  FOR SELECT
  TO authenticated
  USING (public.obtener_rol_actual() IN ('ADMIN', 'VENDEDOR'));

DROP POLICY IF EXISTS pedidos_web_auth_update ON public.pedidos_web;
CREATE POLICY pedidos_web_auth_update
  ON public.pedidos_web
  FOR UPDATE
  TO authenticated
  USING (public.obtener_rol_actual() IN ('ADMIN', 'VENDEDOR'))
  WITH CHECK (public.obtener_rol_actual() IN ('ADMIN', 'VENDEDOR'));

DROP POLICY IF EXISTS detalles_pedido_web_auth_select ON public.detalles_pedido_web;
CREATE POLICY detalles_pedido_web_auth_select
  ON public.detalles_pedido_web
  FOR SELECT
  TO authenticated
  USING (public.obtener_rol_actual() IN ('ADMIN', 'VENDEDOR'));

-- --------------------------------------------------------------------------
-- 5. RPC Pública 1: obtener_catalogo_publico(p_token)
-- --------------------------------------------------------------------------
-- Retorna únicamente el catálogo activo con el precio autorizado para el token
-- y disponibilidad booleana (sin existencias exactas ni costos).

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
      ORDER BY p.categoria, p.sku, p.nombre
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

-- --------------------------------------------------------------------------
-- 6. RPC Pública 2: crear_pedido_publico(...)
-- --------------------------------------------------------------------------
-- Recalcula precios en servidor según el token, registra la solicitud en
-- pedidos_web + detalles_pedido_web sin descontar stock hasta aprobación.

CREATE OR REPLACE FUNCTION public.crear_pedido_publico(
  p_token          TEXT,
  p_nombre_cliente TEXT DEFAULT NULL,
  p_telefono       TEXT DEFAULT NULL,
  p_notas          TEXT DEFAULT NULL,
  p_items          JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_enlace         RECORD;
  v_cliente        RECORD;
  v_nombre_final   TEXT;
  v_tel_final      TEXT;
  v_pedido_id      UUID;
  v_consecutivo    BIGINT;
  v_subtotal_total NUMERIC(12,2) := 0;
  v_item           JSONB;
  v_prod_id        UUID;
  v_cantidad       NUMERIC(12,2);
  v_prod           RECORD;
  v_precio_esp     NUMERIC(12,2);
  v_precio_final   NUMERIC(12,2);
  v_sub_linea      NUMERIC(12,2);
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

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un producto antes de enviar el pedido.';
  END IF;

  IF jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'El pedido supera el máximo de 100 referencias por solicitud.';
  END IF;

  IF v_enlace.cliente_id IS NOT NULL THEN
    SELECT c.nombre_tienda, c.telefono
      INTO v_cliente
      FROM public.clientes c
     WHERE c.id = v_enlace.cliente_id;
    v_nombre_final := COALESCE(NULLIF(trim(p_nombre_cliente), ''), v_cliente.nombre_tienda, v_enlace.nombre);
    v_tel_final    := COALESCE(NULLIF(trim(p_telefono), ''), v_cliente.telefono);
  ELSE
    v_nombre_final := trim(COALESCE(p_nombre_cliente, ''));
    v_tel_final    := NULLIF(trim(COALESCE(p_telefono, '')), '');
    IF length(v_nombre_final) < 2 THEN
      RAISE EXCEPTION 'Por favor escribe tu nombre o el nombre de tu tienda.';
    END IF;
  END IF;

  INSERT INTO public.pedidos_web (
    enlace_id,
    cliente_id,
    tipo_precio,
    nombre_cliente,
    telefono_cliente,
    notas,
    subtotal_estimado,
    estado
  )
  VALUES (
    v_enlace.id,
    v_enlace.cliente_id,
    v_enlace.tipo_precio,
    left(v_nombre_final, 160),
    left(v_tel_final, 40),
    NULLIF(left(trim(COALESCE(p_notas, '')), 500), ''),
    0,
    'PENDIENTE'
  )
  RETURNING id, consecutivo INTO v_pedido_id, v_consecutivo;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id  := (v_item->>'producto_id')::UUID;
    v_cantidad := ROUND((v_item->>'cantidad')::NUMERIC, 2);

    IF v_prod_id IS NULL OR v_cantidad IS NULL OR v_cantidad <= 0 THEN
      RAISE EXCEPTION 'Todos los productos deben tener una cantidad mayor a cero.';
    END IF;

    SELECT p.id, p.precio_tienda, p.precio_distribuidor, p.activo
      INTO v_prod
      FROM public.productos p
     WHERE p.id = v_prod_id;

    IF NOT FOUND OR NOT v_prod.activo THEN
      RAISE EXCEPTION 'Uno de los productos seleccionados ya no está disponible.';
    END IF;

    v_precio_esp := NULL;
    IF v_enlace.cliente_id IS NOT NULL THEN
      SELECT pe.precio_especial
        INTO v_precio_esp
        FROM public.precios_cliente pe
       WHERE pe.cliente_id = v_enlace.cliente_id
         AND pe.producto_id = v_prod_id;
    END IF;

    v_precio_final := COALESCE(
      v_precio_esp,
      CASE
        WHEN v_enlace.tipo_precio = 'DISTRIBUIDOR' THEN v_prod.precio_distribuidor
        ELSE v_prod.precio_tienda
      END
    );

    v_sub_linea := ROUND(v_precio_final * v_cantidad, 2);
    v_subtotal_total := v_subtotal_total + v_sub_linea;

    INSERT INTO public.detalles_pedido_web (
      pedido_web_id,
      producto_id,
      cantidad,
      precio_unitario,
      subtotal_linea
    )
    VALUES (
      v_pedido_id,
      v_prod_id,
      v_cantidad,
      v_precio_final,
      v_sub_linea
    );
  END LOOP;

  UPDATE public.pedidos_web
     SET subtotal_estimado = v_subtotal_total
   WHERE id = v_pedido_id;

  RETURN jsonb_build_object(
    'pedido_id',         v_pedido_id,
    'consecutivo',       v_consecutivo,
    'subtotal_estimado', v_subtotal_total
  );
END;
$$;

-- Permitir a anon únicamente invocar estas dos funciones seguras por token
GRANT USAGE ON SCHEMA public TO anon;
REVOKE EXECUTE ON FUNCTION public.obtener_catalogo_publico(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.obtener_catalogo_publico(TEXT) TO anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.crear_pedido_publico(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crear_pedido_publico(TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;

-- --------------------------------------------------------------------------
-- 7. Lectura controlada de fotos de productos para el Catálogo QR (Storage)
-- --------------------------------------------------------------------------
-- Permite firmar URLs temporales únicamente para fotos de productos activos
-- y solo mientras exista al menos un enlace de catálogo QR activo.

CREATE OR REPLACE FUNCTION public.puede_ver_imagen_catalogo(p_object_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_object_name IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.productos p
        WHERE p.activo = TRUE
          AND p.imagen_path = p_object_name
     )
     AND EXISTS (
       SELECT 1
         FROM public.enlaces_catalogo e
        WHERE e.activo = TRUE
     );
$$;

REVOKE EXECUTE ON FUNCTION public.puede_ver_imagen_catalogo(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.puede_ver_imagen_catalogo(TEXT) TO anon, authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'storage'
       AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "storage_productos_select_anon_catalogo" ON storage.objects;
    CREATE POLICY "storage_productos_select_anon_catalogo"
      ON storage.objects
      FOR SELECT
      TO anon
      USING (
        bucket_id = 'productos-imagenes'
        AND public.puede_ver_imagen_catalogo(name)
      );
  END IF;
END $$;
