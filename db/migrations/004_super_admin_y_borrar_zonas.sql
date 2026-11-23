-- 004: super admin protegido y borrado de zonas con reservas.
--
--   * admin.super_admin: la cuenta de administrador que nadie puede eliminar, desactivar ni
--     cambiar de tipo, y que solo ella misma puede editar (users-service lo hace cumplir).
--     Hay a lo sumo uno (índice único parcial) y su fila de `admin` nunca queda 'eliminado'
--     (CHECK): cambiarle el tipo falla en la base aunque algún código se salte la regla.
--   * reservas.id_zona pasa a ON DELETE SET NULL: borrar una zona conserva sus reservas como
--     historial, sin zona. zonas_controladores y horario_zona ya se borraban en cascada.
--
-- ANTES DE CORRERLA cambia el correo del paso c por el del admin que será el super admin.
-- Si todavía no hay super admin y ese correo no es de un admin, la migración falla y no
-- cambia nada.
--
-- Idempotente: se puede correr más de una vez (el paso c no hace nada si ya hay super admin).
-- Aplícala ANTES de desplegar users-service (lee la columna nueva) y zones-service.

BEGIN;

-- a) Super admin.
ALTER TABLE admin ADD COLUMN IF NOT EXISTS super_admin BOOLEAN NOT NULL DEFAULT false;

-- Uno solo: todas las filas con super_admin indexan el mismo valor.
CREATE UNIQUE INDEX IF NOT EXISTS ux_admin_un_super_admin ON admin ((true)) WHERE super_admin;

-- Su fila de admin nunca se marca 'eliminado', que es lo que pasa al cambiarle el tipo.
ALTER TABLE admin DROP CONSTRAINT IF EXISTS ck_admin_super_admin_vigente;
ALTER TABLE admin ADD CONSTRAINT ck_admin_super_admin_vigente
  CHECK (NOT super_admin OR estado <> 'eliminado');

-- b) Borrar una zona deja sus reservas sin zona. La llave se busca en el catálogo porque su
--    nombre depende de cómo se creó la tabla.
DO $$
DECLARE
  llave RECORD;
BEGIN
  FOR llave IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'reservas'::regclass AND contype = 'f'
       AND confrelid = 'zonas_azules'::regclass
  LOOP
    EXECUTE format('ALTER TABLE reservas DROP CONSTRAINT %I', llave.conname);
  END LOOP;
END $$;

ALTER TABLE reservas ADD CONSTRAINT reservas_id_zona_fkey
  FOREIGN KEY (id_zona) REFERENCES zonas_azules (id) ON DELETE SET NULL ON UPDATE CASCADE;

-- c) Quién es el super admin. Solo corre mientras no haya uno.
DO $$
DECLARE
  correo CONSTANT TEXT := 'admin@gmail.com';  -- <- el correo del admin que será super admin
  elegido UUID;
BEGIN
  IF EXISTS (SELECT 1 FROM admin WHERE super_admin) THEN
    RETURN;
  END IF;

  -- Tiene que ser admin hoy: fila de admin vigente y ningún otro tipo vigente (si tuviera,
  -- ganaría ese tipo; ver tipoUsuarioSql en users-service).
  SELECT u.id INTO elegido
    FROM usuarios u
    JOIN admin a ON a.id = u.id AND a.estado <> 'eliminado'
   WHERE lower(u.email) = lower(correo)
     AND NOT EXISTS (SELECT 1 FROM conductores c
                      WHERE c.id = u.id AND c.estado IS DISTINCT FROM 'eliminado')
     AND NOT EXISTS (SELECT 1 FROM controladores c
                      WHERE c.id = u.id AND c.estado IS DISTINCT FROM 'eliminado');

  IF elegido IS NULL THEN
    RAISE EXCEPTION 'Ningún admin tiene el correo "%". Cambia el correo del paso c de esta migración.', correo;
  END IF;

  UPDATE admin SET super_admin = true WHERE id = elegido;
  -- Que pueda entrar: la app no deja iniciar sesión a las cuentas inactivas o eliminadas.
  UPDATE usuarios SET estado = 'activo', fecha_actualizacion = now()
   WHERE id = elegido AND estado <> 'activo';
END $$;

COMMIT;
