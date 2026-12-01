-- ==========================================================================
-- Migración 011: Calendario Operativo y Recordatorios (Exclusivo ADMIN)
-- ==========================================================================
-- Crea la tabla public.eventos_calendario para que los administradores
-- puedan agendar recordatorios, cobros, llegadas de proveedores y pagos
-- en fechas futuras o presentes dentro del Calendario de Resumen.
-- Seguridad: RLS activado y forzado, 0 permisos a anon, acceso exclusivo
-- al rol ADMIN mediante public.obtener_rol_actual() = 'ADMIN'.
-- ==========================================================================

CREATE TABLE IF NOT EXISTS public.eventos_calendario (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha       DATE NOT NULL,
  titulo      TEXT NOT NULL CHECK (char_length(trim(titulo)) BETWEEN 2 AND 160),
  descripcion TEXT CHECK (descripcion IS NULL OR char_length(descripcion) <= 500),
  categoria   TEXT NOT NULL DEFAULT 'GENERAL'
              CHECK (categoria IN ('COBRO', 'PROVEEDOR', 'PAGO', 'GENERAL')),
  completado  BOOLEAN NOT NULL DEFAULT FALSE,
  creado_por  UUID REFERENCES public.perfiles(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.eventos_calendario IS
  'Recordatorios y tareas operativas agendadas por administradores en el Calendario de Resumen.';

CREATE INDEX IF NOT EXISTS idx_eventos_calendario_fecha
  ON public.eventos_calendario(fecha);

CREATE INDEX IF NOT EXISTS idx_eventos_calendario_creado_por
  ON public.eventos_calendario(creado_por);

ALTER TABLE public.eventos_calendario ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eventos_calendario FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.eventos_calendario FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.eventos_calendario TO authenticated;

DROP POLICY IF EXISTS eventos_calendario_admin_all ON public.eventos_calendario;
CREATE POLICY eventos_calendario_admin_all
  ON public.eventos_calendario
  FOR ALL
  TO authenticated
  USING (public.obtener_rol_actual() = 'ADMIN')
  WITH CHECK (public.obtener_rol_actual() = 'ADMIN');
