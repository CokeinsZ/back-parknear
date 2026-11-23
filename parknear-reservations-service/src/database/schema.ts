import { sql } from 'drizzle-orm';
import {
  decimal,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  serial,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const estadoUsuarioEnum = pgEnum('estado_usuario', [
  'activo',
  'no_verificado',
  'inactivo',
  'eliminado',
]);

export const estadoReservaEnum = pgEnum('estado_reserva', [
  'activa',
  'pendiente',
  'cancelada',
  'completada',
]);

export const estadoZonaEnum = pgEnum('estado_zona', [
  'operativa',
  'mantenimiento',
  'inactiva',
]);

export const metodoPagoEnum = pgEnum('metodo_pago', ['efectivo', 'mercadopago']);
export const estadoPagoEnum = pgEnum('estado_pago', [
  'pendiente',
  'aprobado',
  'rechazado',
  'reembolzado',
]);

export const usuarios = pgTable('usuarios', {
  id: uuid('id').primaryKey().default(sql`uuid_generate_v7()`),
  documento_identidad: varchar('documento_identidad', { length: 20 }).notNull(),
  primer_nombre: varchar('primer_nombre', { length: 32 }).notNull(),
  segundo_nombre: varchar('segundo_nombre', { length: 32 }),
  primer_apellido: varchar('primer_apellido', { length: 32 }).notNull(),
  segundo_apellido: varchar('segundo_apellido', { length: 32 }),
  email: varchar('email', { length: 255 }).notNull(),
  contrasena: varchar('contrasena', { length: 255 }).notNull(),
  celular: varchar('celular', { length: 13 }).notNull(),
  estado: estadoUsuarioEnum('estado').notNull().default('inactivo'),
  fecha_creacion: timestamp('fecha_creacion', { mode: 'date' }).notNull().defaultNow(),
  fecha_actualizacion: timestamp('fecha_actualizacion', {
    mode: 'date',
  })
    .notNull()
    .defaultNow(),
});

export const conductores = pgTable('conductores', {
  id: uuid('id')
    .primaryKey()
    .references(() => usuarios.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
  puntos_fidelidad: integer('puntos_fidelidad').notNull().default(0),
  estado: estadoUsuarioEnum('estado').notNull(),
});

export const vehiculos = pgTable('vehiculos', {
  placa: varchar('placa', { length: 10 }).primaryKey(),
  id_conductor: uuid('id_conductor').references(() => conductores.id, {
    onDelete: 'restrict',
    onUpdate: 'cascade',
  }),
  marca: varchar('marca', { length: 32 }),
  color: varchar('color', { length: 32 }),
});

export const controladores = pgTable('controladores', {
  id: uuid('id')
    .primaryKey()
    .references(() => usuarios.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
  estado: estadoUsuarioEnum('estado'),
});


export const zonasAzules = pgTable('zonas_azules', {
  id: serial('id').primaryKey(),
  latitud: decimal('latitud', { precision: 9, scale: 6 }).notNull(),
  longitud: decimal('longitud', { precision: 9, scale: 6 }).notNull(),
  indicaciones: text('indicaciones'),
  capacidad: integer('capacidad').notNull().default(0),
  capacidad_total: integer('capacidad_total').notNull().default(0),
  estado: estadoZonaEnum('estado').notNull().default('operativa'),
});

/** Zonas que atiende cada controlador: solo ve y gestiona las reservas de estas zonas. */
export const zonasControladores = pgTable(
  'zonas_controladores',
  {
    id_zona: integer('id_zona')
      .notNull()
      .references(() => zonasAzules.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    id_controlador: uuid('id_controlador')
      .notNull()
      .references(() => controladores.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.id_zona, table.id_controlador] })],
);

export const reservas = pgTable('reservas', {
  id: serial('id').primaryKey(),
  id_conductor: uuid('id_conductor').references(() => conductores.id, {
    onDelete: 'restrict',
    onUpdate: 'cascade',
  }),
  /** null si la zona se borró: la reserva se conserva como historial (migración 004). */
  id_zona: integer('id_zona').references(() => zonasAzules.id, {
    onDelete: 'set null',
    onUpdate: 'cascade',
  }),
  id_vehiculo: varchar('id_vehiculo', { length: 10 }).references(() => vehiculos.placa, {
    onDelete: 'set null',
    onUpdate: 'cascade',
  }),
  /** Llegada confirmada por el encargado. null = no ha llegado. */
  fecha_real_inicio: timestamp('fecha_real_inicio', { mode: 'date' }),
  fecha_fin: timestamp('fecha_fin', { mode: 'date' }),
  precio: decimal('precio', { precision: 7, scale: 2 }).notNull().default('0'),
  estado: estadoReservaEnum('estado').notNull().default('pendiente'),
  fecha_creacion: timestamp('fecha_creacion', { mode: 'date' }).notNull().defaultNow(),
  fecha_actualizacion: timestamp('fecha_actualizacion', { mode: 'date' }).notNull().defaultNow(),
});

/**
 * Reservas que ocupan un cupo ahora mismo (vista de db/migrations/001_cupos_calculados.sql).
 * Es la única definición de "en curso": en camino (sin llegada, dentro de los 15 minutos) o
 * parqueada (con llegada, antes de `fecha_fin`). Solo lectura.
 */
export const reservasEnCurso = pgView('reservas_en_curso', {
  id: integer('id').notNull(),
  id_zona: integer('id_zona'),
  id_vehiculo: varchar('id_vehiculo', { length: 10 }),
  id_conductor: uuid('id_conductor'),
  estado: estadoReservaEnum('estado').notNull(),
}).existing(); // existing(): drizzle-kit no intenta crearla

/**
 * Teléfonos donde cada usuario recibe avisos push (db/migrations/003_notificaciones_push.sql).
 * Los registra auth-service; aquí solo se leen y se borran los que Expo ya no reconoce.
 */
export const dispositivosPush = pgTable('dispositivos_push', {
  token: varchar('token', { length: 255 }).primaryKey(),
  id_usuario: uuid('id_usuario')
    .notNull()
    .references(() => usuarios.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  fecha_actualizacion: timestamp('fecha_actualizacion', { mode: 'date' })
    .notNull()
    .default(sql`(now() at time zone 'utc')`),
});

/**
 * Avisos programados que el job ya envió (db/migrations/003_notificaciones_push.sql). La llave
 * impide repetirlos; incluye la fecha de referencia, así que extender una reserva genera otro.
 */
export const avisosReserva = pgTable(
  'avisos_reserva',
  {
    id_reserva: integer('id_reserva')
      .notNull()
      .references(() => reservas.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    tipo: varchar('tipo', { length: 32 }).notNull(),
    referencia: timestamp('referencia', { mode: 'date' }).notNull(),
    enviado_en: timestamp('enviado_en', { mode: 'date' })
      .notNull()
      .default(sql`(now() at time zone 'utc')`),
  },
  (table) => [primaryKey({ columns: [table.id_reserva, table.tipo, table.referencia] })],
);
