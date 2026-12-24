/** Programa de fidelidad que ya está en producción. CREDICEL no guarda otra copia. */
export const LOYALTY_APP_ORIGIN = 'https://programa-fidelidad.vercel.app';
export const LOYALTY_WINDOW_NAME = 'credicel-fidelidad';

export type LoyaltyFunctionId = 'alta' | 'asistencia' | 'registro' | 'impresion';

export type LoyaltyFunction = {
  id: LoyaltyFunctionId;
  label: string;
  path: string;
  who: string;
  summary: string;
  details: string[];
};

export const LOYALTY_FUNCTIONS: LoyaltyFunction[] = [
  {
    id: 'alta',
    label: 'Alta',
    path: '/alta',
    who: 'Sucursal y administrador',
    summary: 'Dar de alta al cliente con su tarjeta y los datos del equipo.',
    details: [
      'Escanea el código de la tarjeta nueva.',
      'Captura nombre, número, plataforma, modelo, IMEI, TAG/CURP, abono y semanas totales.'
    ]
  },
  {
    id: 'asistencia',
    label: 'Recepción de abono',
    path: '/asistencia',
    who: 'Sucursal y administrador',
    summary: 'Registrar el abono del cliente al escanear su tarjeta.',
    details: [
      'El lector USB o la cámara leen el código.',
      'Se marca puntual o tardío y se actualiza la racha.'
    ]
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
    ]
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
    ]
  }
];

export function loyaltyAppUrl(path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${LOYALTY_APP_ORIGIN}${clean === '/' ? '/' : clean}`;
}

export function loyaltyFunctionById(id: LoyaltyFunctionId): LoyaltyFunction {
  const found = LOYALTY_FUNCTIONS.find((item) => item.id === id);
  if (!found) throw new Error(`Función de fidelidad desconocida: ${id}`);
  return found;
}
