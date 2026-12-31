export interface Branch {
  id: string;
  name: string;
}

export type ModuleId = 'pos' | 'inventory' | 'purchases' | 'sales' | 'repairs' | 'executive' | 'credicelDashboard' | 'fidelidad' | 'settings';

export interface Operator {
  id: string;
  name: string;
  username: string;
  password?: string;
  branchIds: string[];
  role: 'admin' | 'cashier' | 'manager';
  /** Módulos que este usuario puede abrir. Si falta, se usan los del rol. */
  moduleIds?: ModuleId[];
  isMainAdmin?: boolean;
  createdAt?: string;
  /** Si tiene fecha, el usuario se dio de baja y no debe entrar ni resubirse. */
  removedAt?: string;
}

export type OperatorsUpdateResult = {
  removeError: string;
  /** Se quitó de la lista, pero su cuenta de Firebase Authentication sigue activa. */
  accountStillOpen: boolean;
};

export type NoticeUrgency = 'normal' | 'urgente';

export type MerchandiseReceiptSource = 'traspaso' | 'ingreso' | 'compra';

export type MerchandiseReceiptLine = {
  productName: string;
  quantity: number;
  imeis?: string[];
};

export type MerchandiseReceiptDetails = {
  source: MerchandiseReceiptSource;
  destBranchId: string;
  destBranchName: string;
  originBranchId?: string;
  originBranchName?: string;
  lines: MerchandiseReceiptLine[];
  status: 'pendiente' | 'confirmado';
  confirmedAt?: string;
  confirmedBy?: string;
  confirmedById?: string;
  movementIds?: string[];
};

export interface AppNotification {
  id: string;
  urgency: NoticeUrgency;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  authorName: string;
  branchId: string; // 'all' or specific branch id
  targetOperatorId?: string; // 'all' or specific operator id
  targetOperatorName?: string;
  type?: 'aviso' | 'pedido_stock' | 'gasto_reparacion' | 'agenda_tarea' | 'ingreso_mercancia';
  repairId?: string;
  agendaTaskId?: string;
  agendaDateKey?: string;
  requestDetails?: {
    productName: string;
    requestedQty: number;
    currentStock: number;
    status: 'pendiente' | 'en_camino' | 'cumplido';
  };
  receiptDetails?: MerchandiseReceiptDetails;
};

export interface PurchaseDraftItem {
  id: string;
  code?: string;
  productName: string;
  quantity: number;
  wholesalePrice: number;
  supplier?: string;
  notes?: string;
}

export interface PurchaseDraft {
  id: string;
  title: string;
  supplierName: string;
  createdAt: string;
  updatedAt: string;
  items: PurchaseDraftItem[];
  totalAmount: number;
  status: 'borrador' | 'enviado_proveedor' | 'pendiente' | 'entregado' | 'cancelado' | 'recibido';
  notes?: string;
  archivedAt?: string;
  deliveredAt?: string;
  inventoryApplied?: boolean;
  receivedBranchId?: string;
}

export interface BranchStockRequest {
  id: string;
  notificationId?: string;
  branchId: string;
  branchName: string;
  operatorName: string;
  productName: string;
  code?: string;
  currentStock: number;
  requestedQty: number;
  urgency: NoticeUrgency;
  notes?: string;
  createdAt: string;
  status: 'pendiente' | 'en_camino' | 'cumplido';
}

export interface ImeiTraceRecord {
  imei: string;
  productId: string;
  productName: string;
  productCode: string;
  branchId: string;
  branchName: string;
  status: 'disponible' | 'vendido' | 'baja';
  addedAt: string;
  soldAt?: string;
  soldTicketId?: string;
  soldBranchId?: string;
  soldOperatorName?: string;
  salePrice?: number;
  clientName?: string;
  supplier?: string;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  category: 'accesorio' | 'recarga' | 'equipo_credito' | 'servicio' | string;
  price: number; // Precio final
  costPrice?: number; // Precio inicial / costo de compra
  stock: number; // Stock total
  branchStock?: Record<string, number>; // Stock por sucursal e.g. { 'b-matriz': 10, 'b-navojoa': 5, 'b-huatabampo': 2 }
  branchImeiMap?: Record<string, string[]>; // IMEIs activos desglosados por sucursal e.g. { 'b-matriz': ['351234...'], 'b-navojoa': [...] }
  inventoryType?: 'accesorio' | 'equipo';
  color?: string;
  brand?: string;
  model?: string;
  imei?: string;
  imeiList?: string[];
  imeis?: string[];
  supplier?: string;
}

export interface CartItemMetadata {
  // For Airtime Recharges
  phoneNumber?: string;
  carrier?: string;
  rechargeAmount?: number;

  // For Equipment / Cell Phone Sales (Contado or Crédito) and later abonos
  saleType?: 'contado' | 'credito' | 'abono';
  creditAccountId?: string;
  clientName?: string;
  clientPhone?: string;
  deviceModel?: string;
  imei?: string;
  downPayment?: number; // Enganche
  fullPrice?: number;
  remainingBalance?: number;
  financingPlatform?: string; // e.g. PayJoy, Macropay, CrediCel, DMI, etc.
  installmentAmount?: number;
  totalWeeks?: number;
  loyaltyBarcode?: string;
  clientAddress?: string;
  tagCurp?: string;
  whatsappConsent?: boolean;
  /** Solo viaja en memoria hasta guardar la venta. No se queda en el ticket. */
  inePhotoDataUrl?: string;

  // For Repair Services
  repairId?: string;
  issueDescription?: string;
  repairType?: 'anticipo' | 'saldo_final' | 'pago_total' | 'recepcion_directa';
  advancePayment?: number;
  totalRepairCost?: number;
  pendingBalance?: number;
  passcodePattern?: string;
  receivedAt?: string;
  deliveredAt?: string;

  // For Phone Cases (Fundas)
  caseModel?: string; // e.g. iPhone 13 Pro Max, Samsung A54, Redmi Note 12, etc.

  /** Sucursal de donde salió el IMEI o las piezas (no siempre es la del ticket). */
  stockBranchId?: string;
}


export interface CreditAccount {
  id: string;
  clientName: string;
  clientPhone?: string;
  imei: string;
  deviceModel: string;
  fullPrice: number;
  downPayment: number;
  remainingBalance: number;
  financingPlatform: string;
  branchId: string;
  branchName?: string;
  operatorName: string;
  originTicketId: string;
  status: 'activo' | 'liquidado';
  createdAt: string;
  updatedAt: string;
}

export type RepairCostKind = 'refaccion' | 'mano_obra' | 'otro';

/** Paso de trabajo en taller: recepción, costo de refacción o entrega. */
export type RepairWorkStage = 'recibido' | 'costo_refaccion' | 'para_entrega';

/** Costo interno del taller (refacción, mano de obra). No es el precio al cliente. */
export interface RepairCostLine {
  id: string;
  kind: RepairCostKind;
  concept: string;
  amount: number;
  at: string;
  by: string;
}

export interface RepairRecord {
  id: string; // Folio e.g. REP-2908-K3M07
  clientName: string;
  clientPhone: string;
  deviceModel: string;
  passcodePattern?: string; // Pattern / PIN
  issueDescription: string;
  /** Precio cobrado al cliente. */
  totalCost: number;
  advancePayment: number;
  pendingBalance: number;
  /** Ciclo de caja: en taller o ya cobrado/entregado. "listo" viejo se lee como en_taller. */
  status: 'en_taller' | 'listo' | 'entregado' | 'cancelado' | 'eliminado';
  /** Dónde va el equipo hoy en el banco. Independiente de si caja ya puede cobrar. */
  workStage?: RepairWorkStage;
  receivedAt: string;
  deliveredAt?: string;
  /** Marcas ordenables. Las de arriba son para mostrar e imprimir. */
  receivedAtIso?: string;
  deliveredAtIso?: string;
  operatorName: string;
  deliveredByName?: string;
  branchId: string;
  deviceId?: string;
  deviceLabel?: string;
  /** Baja lógica: el registro se conserva para auditoría. */
  cancelledAt?: string;
  cancelledByName?: string;
  cancelReason?: string;
  /** Ticket con el que se liquidó el saldo. */
  deliveryTicketId?: string;
  /** Cambios de precio al cliente capturados desde admin o taller. */
  costUpdates?: {
    previousTotal: number;
    newTotal: number;
    at: string;
    by: string;
    note?: string;
  }[];
  /** Gastos internos del taller, aparte de la caja del día. */
  costLines?: RepairCostLine[];
  /** El técnico cerró el costo aunque no hubo compra de pieza (stock, garantía). */
  costCaptureSettledAt?: string;
  costCaptureSettledBy?: string;
}

export interface RepairPriceItem {
  id: string;
  brand: string;
  model: string;
  serviceName: string;
  category?: 'Pantalla' | 'Batería' | 'Centro de Carga' | 'Desbloqueo' | 'Otro' | string;
  price: number;
  estimatedTime?: string;
  notes?: string;
}

export interface CartItem {
  cartItemId: string;
  product: Product;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  metadata?: CartItemMetadata;
}

export type SaleItem = CartItem;

export type ExpenseKind = 'caja' | 'refaccion_taller';

export interface Expense {
  id: string;
  amount: number;
  concept: string;
  timestamp: string;
  date?: string;
  operatorName: string;
  branchId: string;
  sucursal_id?: string;
  sesion_caja_id?: string;
  corteXId?: string;
  corteXClosedAt?: string;
  /** Origen del movimiento. Falta = gasto de caja normal. */
  kind?: ExpenseKind;
  /** Folio de taller si este gasto nació de una refacción. */
  repairId?: string;
  /**
   * Si es false, cuenta en gastos/neto del Corte X pero no baja el efectivo esperado del cajón.
   * La refacción de taller se paga fuera de la caja de Matriz.
   */
  countsAsCashOut?: boolean;
}

export interface SaleTicket {
  id: string;
  folio?: string;
  timestamp: string;
  branchId: string;
  sucursal_id?: string;
  sesion_caja_id?: string;
  operatorName: string;
  items: CartItem[];
  total: number;
  paymentMethod: 'Efectivo' | 'Tarjeta' | 'Transferencia';
  cashReceived?: number;
  change?: number;
  corteXId?: string;
  corteXClosedAt?: string;
  estado?: 'COMPLETADA' | 'CANCELADA';
  /** IMEI de las líneas de equipo, para buscar el ticket en Trazar IMEI. */
  imeis?: string[];
  /** Admin cargó esta venta a un día/sucursal después, p. ej. al corte de ayer. */
  historicPost?: {
    postedAt: string;
    postedBy: string;
    saleDateKey: string;
  };
}

export interface SesionCaja {
  id: string; // e.g. SES-NAV-20260826-001
  sucursal_id: string;
  sucursal_nombre: string;
  operador_apertura: {
    uid: string;
    nombre: string;
  };
  /** Quien está cobrando ahora. Se actualiza si entra otro usuario al mismo turno. */
  operador_actual?: {
    uid: string;
    nombre: string;
  };
  operador_cierre?: {
    uid: string;
    nombre: string;
  };
  estado: 'ABIERTA' | 'CERRADA';
  fecha_apertura: string;
  fecha_cierre?: string;
  monto_inicial_efectivo: number;
  totales_calculados?: {
    ventas_total: number;
    ventas_efectivo: number;
    ventas_tarjeta: number;
    ventas_transferencia: number;
    gastos_efectivo: number;
    efectivo_esperado_cajon: number;
    conteo_transacciones: {
      tickets_venta: number;
      gastos: number;
    };
    desglose_categorias?: Record<string, number>;
  };
  arqueo_cierre?: {
    efectivo_contado_declarado: number;
    diferencia_sobrante_faltante: number;
    fondo_dejado_siguiente_turno: number;
    efectivo_retirado_entregar: number;
    notas_observaciones?: string;
  };
  auditoria?: {
    version?: string;
    ip?: string;
  };
}

export interface CorteXRecord {
  id: string; // CTX-XXXXXX or SES-XXXXXX
  timestamp: string;
  dateStr: string;
  timeStr: string;
  branchId: string;
  sucursal_id?: string;
  sesion_caja_id?: string;
  branchName: string;
  operatorName: string;
  initialCashFund: number;
  cashFundLeftForNextShift?: number;
  cashWithdrawn?: number;
  closingNotes?: string;
  cashSales: number;
  cardSales: number;
  transferSales: number;
  totalSales: number;
  totalExpenses: number;
  netIncome: number;
  expectedCashInDrawer: number;
  countedCash?: number;
  cashDifference?: number;
  ticketIds: string[];
  expenseIds: string[];
  ticketsSnapshot?: SaleTicket[];
  expensesSnapshot?: Expense[];
  reverted?: boolean;
  revertedAt?: string;
  breakdown: {
    accesoriosTotal: number;
    accesoriosCount: number;
    abonosTotal: number;
    abonosCount: number;
    enganchesTotal: number;
    enganchesCount: number;
    reparacionesTotal: number;
    reparacionesCount: number;
    recargasTotal: number;
    recargasCount: number;
  };
}

export interface AppState {
  isAuthenticated: boolean;
  currentBranch: Branch | null;
  currentOperator: Operator | null;
}

export type InventoryMovementType = 'ingreso' | 'traspaso' | 'ajuste' | 'venta' | 'baja' | 'creacion' | 'precio';

export interface InventoryMovement {
  id: string; // mov-xxxx
  timestamp: string; // ISO string (e.g. 2026-08-14T09:30:00.000Z)
  type: InventoryMovementType;
  productId: string;
  productCode: string;
  productName: string;
  category?: string;
  inventoryType?: 'accesorio' | 'equipo';
  quantity: number; // e.g. +5, -1, 5
  previousStock?: number;
  newStock?: number;
  sourceBranchId?: string;
  sourceBranchName?: string;
  targetBranchId?: string;
  targetBranchName?: string;
  operatorName: string;
  operatorId?: string;
  reason?: string;
  details: string;
  imeis?: string[];
  ticketId?: string;
  unitPrice?: number;
  costPrice?: number;
  oldPrice?: number;
  newPrice?: number;
  oldCostPrice?: number;
  newCostPrice?: number;
  /** Quién tecleó la contraseña para autorizar traspaso/ajuste. */
  authorizedByName?: string;
  authorizedByUsername?: string;
  authorizedById?: string;
  authorizedAt?: string;
  authorizationKind?: 'password';
  deviceId?: string;
  deviceLabel?: string;
}

export interface CredicelDashCheckItem {
  id: string;
  text: string;
  checked: boolean;
  struck: boolean;
  createdAt?: string;
}

export interface CredicelDashAttachment {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  size: number;
  storagePath?: string;
  downloadUrl?: string;
  hasLocal?: boolean;
  hasCloudBlob?: boolean;
}

export interface CredicelDashDoc {
  id: string;
  title: string;
  bodyHtml: string;
  items: CredicelDashCheckItem[];
  attachments: CredicelDashAttachment[];
  createdAt: string;
  updatedAt: string;
  authorName: string;
  authorId?: string;
    color?: string;
    pinned?: boolean;
    checklist?: boolean;
}

export interface AgendaTask {
  id: string;
  title: string;
  notes?: string;
  /** Día de la agenda en hora Sonora (YYYY-MM-DD). */
  dateKey: string;
  /** Alarma opcional HH:mm (hora Sonora). */
  alarmTime?: string;
  done: boolean;
  doneAt?: string;
  createdAt: string;
  updatedAt: string;
  authorName: string;
  authorId?: string;
}
