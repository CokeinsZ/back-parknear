import { ForbiddenException } from '@nestjs/common';
import type { UpdateUserDto } from './dto/update-user.dto';
import type {
  UserRecord,
  UsersRepository,
} from './repositories/users.repository';
import { UsersService, type Solicitante } from './users.service';

function usuario(cambios: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'admin-1',
    documento_identidad: '1000',
    primer_nombre: 'Ana',
    segundo_nombre: null,
    primer_apellido: 'Gómez',
    segundo_apellido: null,
    email: 'ana@zoneup.test',
    contrasena: 'hash',
    celular: '3000000000',
    estado: 'activo',
    fecha_creacion: new Date(),
    fecha_actualizacion: new Date(),
    tipo_usuario: 'admin',
    super_admin: false,
    ...cambios,
  };
}

const superAdmin = usuario({
  id: 'super-1',
  documento_identidad: '1',
  super_admin: true,
});
const elSuperAdmin: Solicitante = { id: 'super-1', tipo_usuario: 'admin' };
const otroAdmin: Solicitante = { id: 'admin-2', tipo_usuario: 'admin' };

/** El servicio con un repositorio falso donde `existente` es el usuario que se edita. */
function crear(existente: UserRecord) {
  const repositorio = {
    findByDocumento: jest.fn(() => Promise.resolve(existente)),
    updateByDocumento: jest.fn((_documento: string, campos: object) =>
      Promise.resolve({ ...existente, ...campos }),
    ),
  };
  const servicio = new UsersService(repositorio as unknown as UsersRepository);
  return { servicio, repositorio };
}

/** Lo que responde el servicio cuando lo rechaza, o null si lo dejó pasar. */
async function rechazo(promesa: Promise<unknown>) {
  try {
    await promesa;
    return null;
  } catch (error) {
    if (!(error instanceof ForbiddenException)) throw error;
    return error.getResponse() as { codigo?: string; message: string };
  }
}

describe('UsersService: super admin', () => {
  const protegido: unknown = expect.objectContaining({
    codigo: 'SUPER_ADMIN_PROTEGIDO',
  });

  it.each<[string, UpdateUserDto]>([
    ['eliminarlo', { estado: 'eliminado' }],
    ['desactivarlo', { estado: 'inactivo' }],
    ['cambiarle el tipo', { tipo_usuario: 'conductor' }],
    ['cambiarle la contraseña', { contrasena: 'otra-clave' }],
    ['cambiarle el correo', { email: 'yo@zoneup.test' }],
  ])('otro admin no puede %s', async (_caso, cambios) => {
    const { servicio, repositorio } = crear(superAdmin);

    expect(await rechazo(servicio.update('1', cambios, otroAdmin))).toEqual(
      protegido,
    );
    expect(repositorio.updateByDocumento).not.toHaveBeenCalled();
  });

  it.each<[string, UpdateUserDto]>([
    ['eliminarse', { estado: 'eliminado' }],
    ['desactivarse', { estado: 'inactivo' }],
    ['marcarse no verificado', { estado: 'no_verificado' }],
    ['dejar de ser admin', { tipo_usuario: 'controlador' }],
  ])('el super admin no puede %s', async (_caso, cambios) => {
    const { servicio, repositorio } = crear(superAdmin);

    expect(await rechazo(servicio.update('1', cambios, elSuperAdmin))).toEqual(
      protegido,
    );
    expect(repositorio.updateByDocumento).not.toHaveBeenCalled();
  });

  it('el super admin edita sus propios datos, y reenviar su tipo y estado no cambia nada', async () => {
    const { servicio, repositorio } = crear(superAdmin);

    const actualizado = await servicio.update(
      '1',
      { primer_nombre: 'Ana María', estado: 'activo', tipo_usuario: 'admin' },
      elSuperAdmin,
    );

    expect(repositorio.updateByDocumento).toHaveBeenCalledTimes(1);
    expect(actualizado).toMatchObject({
      primer_nombre: 'Ana María',
      super_admin: true,
    });
    expect(actualizado).not.toHaveProperty('contrasena');
  });

  it('un admin común se sigue pudiendo eliminar', async () => {
    const { servicio, repositorio } = crear(usuario());

    const actualizado = await servicio.update(
      '1000',
      { estado: 'eliminado' },
      otroAdmin,
    );

    expect(repositorio.updateByDocumento).toHaveBeenCalledTimes(1);
    expect(actualizado).toMatchObject({
      estado: 'eliminado',
      super_admin: false,
    });
  });

  it('un conductor sigue sin poder tocar al super admin, con el mensaje de siempre', async () => {
    const { servicio } = crear(superAdmin);
    const conductor: Solicitante = {
      id: 'conductor-1',
      tipo_usuario: 'conductor',
    };

    expect(
      await rechazo(servicio.update('1', { primer_nombre: 'X' }, conductor)),
    ).toEqual(
      expect.objectContaining({
        message: 'Solo puedes modificar tu propia cuenta',
      }),
    );
  });
});
