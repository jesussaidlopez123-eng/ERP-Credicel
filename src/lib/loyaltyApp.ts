import { normalizeRole } from './roles';

/** Programa de fidelidad que ya está en producción. CREDICEL no guarda otra copia. */
export const LOYALTY_APP_ORIGIN = 'https://programa-fidelidad.vercel.app';
export const LOYALTY_WINDOW_NAME = 'credicel-fidelidad';

export type LoyaltyFunctionId =
  | 'evidencias'
  | 'alta'
  | 'asistencia'
  | 'tablero'
  | 'registro'
  | 'regalos'
  | 'usuarios'
  | 'impresion';

export type LoyaltyAudience = 'cashier' | 'admin';

export type LoyaltyFunction = {
  id: LoyaltyFunctionId;
  label: string;
  path: string;
  who: string;
  summary: string;
  details: string[];
  audience: LoyaltyAudience;
};

export const LOYALTY_FUNCTIONS: LoyaltyFunction[] = [
  {
    id: 'evidencias',
    label: 'Evidencias',
    path: '/evidencias',
    who: 'Cajero',
    summary: 'Subir la foto de los premios ganados hoy.',
    details: [
      'Aparecen los premios del día que todavía no tienen foto.',
      'Al subirla, la foto queda en la ficha del cliente.'
    ],
    audience: 'cashier'
  },
  {
    id: 'alta',
    label: 'Alta',
    path: '/alta',
    who: 'Cajero',
    summary: 'Dar de alta al cliente con su tarjeta y los datos del equipo.',
    details: [
      'Escanea el código de la tarjeta nueva.',
      'Captura nombre, número, plataforma, modelo, IMEI, TAG/CURP, abono y semanas totales.'
    ],
    audience: 'cashier'
  },
  {
    id: 'asistencia',
    label: 'Recepción de abono',
    path: '/asistencia',
    who: 'Cajero',
    summary: 'Registrar el abono del cliente al escanear su tarjeta.',
    details: [
      'El lector USB o la cámara leen el código.',
      'Se marca puntual o tardío y se actualiza la racha.'
    ],
    audience: 'cashier'
  },
  {
    id: 'tablero',
    label: 'Tablero',
    path: '/',
    who: 'Administrador',
    summary: 'Ver asistencias de hoy, regalos pendientes y rachas.',
    details: [
      'Resume el día del programa de fidelidad.',
      'El ciclo y los días de gracia se ajustan en esta pantalla.'
    ],
    audience: 'admin'
  },
  {
    id: 'registro',
    label: 'Registro',
    path: '/customers',
    who: 'Administrador',
    summary: 'Lista de clientes con filtros y los datos de cada alta.',
    details: [
      'Filtros por usuario de alta, plataforma, plazo y búsqueda.',
      'Columnas: usuario de alta, fecha de alta, racha, abonos totales y semanas atrasadas.'
    ],
    audience: 'admin'
  },
  {
    id: 'regalos',
    label: 'Regalos',
    path: '/rewards',
    who: 'Administrador',
    summary: 'Configurar los premios y revisar los que ya se ganaron.',
    details: [
      'Cada regalo pide un número de marcas puntuales.',
      'La tabla de premios ganados muestra si ya se entregaron.'
    ],
    audience: 'admin'
  },
  {
    id: 'usuarios',
    label: 'Usuarios',
    path: '/usuarios',
    who: 'Administrador',
    summary: 'Administrar las cuentas del programa de fidelidad.',
    details: [
      'Alta, nombre y contraseña de sucursal y administrador.',
      'Estas cuentas son distintas a las de la caja CREDICEL.'
    ],
    audience: 'admin'
  },
  {
    id: 'impresion',
    label: 'Impresión y diseños',
    path: '/impresion-tarjetas',
    who: 'Administrador',
    summary: 'Imprimir lotes de tarjetas y elegir el diseño CREDICEL.',
    details: [
      'Elige cantidad, número inicial y el diseño de la tarjeta.',
      'Descarga el PDF para papel calcomanía.'
    ],
    audience: 'admin'
  }
];

const CASHIER_PATHS = ['/evidencias', '/alta', '/asistencia', '/login', '/print'];

export function loyaltyAudienceForRole(role?: string): LoyaltyAudience {
  return normalizeRole(role) === 'cashier' ? 'cashier' : 'admin';
}

export function loyaltyFunctionsForRole(role?: string): LoyaltyFunction[] {
  const audience = loyaltyAudienceForRole(role);
  return LOYALTY_FUNCTIONS.filter((item) => item.audience === audience);
}

export function loyaltyHomePathForRole(role?: string): string {
  return loyaltyAudienceForRole(role) === 'cashier' ? '/asistencia' : '/';
}

export function loyaltyAppUrl(path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${LOYALTY_APP_ORIGIN}${clean === '/' ? '/' : clean}`;
}

export function loyaltyFunctionById(id: LoyaltyFunctionId): LoyaltyFunction {
  const found = LOYALTY_FUNCTIONS.find((item) => item.id === id);
  if (!found) throw new Error(`Función de fidelidad desconocida: ${id}`);
  return found;
}

function normalizeLoyaltyPath(path: string): string {
  const raw = String(path || '/').trim() || '/';
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  if (withSlash.length > 1 && withSlash.endsWith('/')) return withSlash.slice(0, -1);
  return withSlash;
}

export function canOpenLoyaltyPath(role: string | undefined, path: string): boolean {
  const clean = normalizeLoyaltyPath(path);
  if (loyaltyAudienceForRole(role) === 'admin') {
    return LOYALTY_FUNCTIONS.some((item) => item.path === clean) || clean === '/login';
  }
  return CASHIER_PATHS.some((base) => clean === base || clean.startsWith(`${base}/`));
}

export function loyaltyPathForRole(role: string | undefined, path: string): string | null {
  return canOpenLoyaltyPath(role, path) ? normalizeLoyaltyPath(path) : null;
}
