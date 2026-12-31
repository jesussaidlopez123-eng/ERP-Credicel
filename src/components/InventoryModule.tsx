import React, { useState, useMemo, useRef, lazy } from 'react';
import { 
  Plus, 
  Search, 
  ArrowRightLeft, 
  Smartphone, 
  Headphones, 
  X, 
  PlusCircle, 
  AlertTriangle, 
  SlidersHorizontal, 
  CheckCircle2, 
  DollarSign, 
  Info, 
  Lock, 
  ShieldCheck, 
  History,
  ShieldAlert,
  AlertCircle,
  Check,
  Ban,
  Printer,
  Pencil,
  Tag,
  MoreHorizontal,
  Package,
  RotateCcw,
  ScanSearch
} from 'lucide-react';
import { Product, Branch, Operator, InventoryMovement, SaleTicket, CreditAccount } from '../types';
import { ACTIVE_BRANCHES, ALL_BRANCHES, getBranchDisplayName, liveOperatorBranchIds, normalizeBranchId } from '../data/initialBranches';
import {
  addImeisToProduct,
  applyEquipmentIntegrity,
  auditEquipmentInventory,
  collectProductImeis,
  collectSoldImeisFromHistory,
  findImeiKardexIngreso,
  findImeiOnCatalog,
  findSoldImeiTicket,
  imeisNotOnProduct,
  imeisAtBranch,
  imeisEqual,
  imeisGroupedByBranch,
  isEquipmentProduct,
  canonicalImei,
  imeiDigits,
  imeiForStorage,
  listHasImei,
  moveImeisOnProduct,
  normalizeImei,
  removeImeisFromProduct,
  toInventoryBranchId,
  unmappedImeis
} from '../lib/imeiInventory';
import {
  accessoryStockAt,
  addAccessoryStock,
  setAccessoryStock,
  moveAccessoryStock,
  removeAccessoryStock
} from '../lib/accessoryInventory';
import { isVirtualPosProduct, unassignedEquipmentCount } from '../lib/inventoryRules';
import LazyWhen from './LazyWhen';
import ProductSearchSelect from './ProductSearchSelect';
import InventoryIngresoConfirm, { type IngresoConfirmLine } from './InventoryIngresoConfirm';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { authorizeWithOperatorPassword } from '../lib/inventoryAuth';
import { canManageInventoryCatalog } from '../lib/inventoryAccess';
import { canReceiveInventory } from '../lib/operatorInventoryDelegation';
import {
  buildInventoryAuthStamp,
  stampInventoryMovementAuth,
  type InventoryAuthStamp
} from '../lib/inventoryAudit';
import { normalizeRole } from '../lib/roles';

const InventoryMovementsModal = lazy(() =>
  import('./InventoryMovementsModal').then((m) => ({ default: m.InventoryMovementsModal }))
);
const InventoryPrintModal = lazy(() => import('./InventoryPrintModal'));
const InventoryLabelsModal = lazy(() => import('./InventoryLabelsModal'));
const EditProductModal = lazy(() => import('./EditProductModal'));
const ImeiTraceModal = lazy(() => import('./ImeiTraceModal'));
const InventoryImeiCountModal = lazy(() => import('./InventoryImeiCountModal'));
const InventoryLoteModal = lazy(() => import('./InventoryLoteModal'));
const InventoryRestoreModal = lazy(() => import('./InventoryRestoreModal'));

interface InventoryModuleProps {
  products: Product[];
  onAddProduct: (product: Product) => void;
  onUpdateProduct: (product: Product) => void;
  onDeleteProduct: (id: string) => void;
  currentBranch?: Branch;
  currentOperator?: Operator;
  allBranches?: Branch[];
  inventoryMovements?: InventoryMovement[];
  salesTickets?: SaleTicket[];
  creditAccounts?: CreditAccount[];
  onRecordMovement?: (movement: Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement) => void;
  onCommitEquipmentIngreso?: (
    product: Product,
    base: Product | null | undefined,
    movements: Array<Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement>
  ) => void;
  onLoadOlderMovements?: () => void;
  movementsHasMore?: boolean;
  movementsLoading?: boolean;
}

function InventoryModule({
  products,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  currentBranch,
  currentOperator,
  allBranches = ALL_BRANCHES,
  inventoryMovements = [],
  salesTickets = [],
  creditAccounts = [],
  onRecordMovement,
  onCommitEquipmentIngreso,
  onLoadOlderMovements,
  movementsHasMore = false,
  movementsLoading = false
}: InventoryModuleProps) {
  // 1. Tab Principal: Accesorios vs Equipos
  const [activeInventoryTab, setActiveInventoryTab] = useState<'accesorio' | 'equipo'>('accesorio');

  // Search query
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery, 160);

  // Modal Impresión y Auditoría de Inventario
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printBranchId, setPrintBranchId] = useState<string>('all');
  const [isLabelsModalOpen, setIsLabelsModalOpen] = useState(false);
  const [labelTargetProduct, setLabelTargetProduct] = useState<Product | null>(null);
  const [loteKind, setLoteKind] = useState<'accesorio' | 'equipo' | null>(null);

  const handleOpenPrintModalForBranch = (branchId: string) => {
    setPrintBranchId(branchId);
    setIsPrintModalOpen(true);
  };

  // Modal 0: Historial de Movimientos de los últimos 15 días
  const [isMovementsModalOpen, setIsMovementsModalOpen] = useState(false);

  // Modals state
  // Modal 1: Ingresar (Agregar Stock / Nuevo Producto / Nuevo Equipo)
  const [isIngresarModalOpen, setIsIngresarModalOpen] = useState(false);
  const [ingresarMode, setIngresarMode] = useState<'existente' | 'nuevo'>('existente');
  const [ingresarSelectedProdId, setIngresarSelectedProdId] = useState<string>('');
  const [ingresarProductLocked, setIngresarProductLocked] = useState(false);
  const [ingresarBranchId, setIngresarBranchId] = useState<string>('');
  const [ingresarQuantity, setIngresarQuantity] = useState<string>('');
  // Form fields for new product / equipo
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newCostPrice, setNewCostPrice] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newSupplier, setNewSupplier] = useState('');

  // Modal Info Producto Detallado
  const [infoProduct, setInfoProduct] = useState<Product | null>(null);
  const [actionsProduct, setActionsProduct] = useState<Product | null>(null);

  // Modal Editar / Modificar Registro de Producto o Teléfono
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Modal 5: Capturar IMEIs al registrar equipos
  const [isImeiCaptureModalOpen, setIsImeiCaptureModalOpen] = useState(false);
  const [imeiInputs, setImeiInputs] = useState<string[]>([]);
  const [pendingEquipmentData, setPendingEquipmentData] = useState<{
    isExisting: boolean;
    selectedProdId?: string;
    code?: string;
    name?: string;
    costPrice?: number;
    price?: number;
    supplier?: string;
    branchId: string;
    qty: number;
  } | null>(null);
  const [ingresoConfirm, setIngresoConfirm] = useState<{
    kind: 'accesorio' | 'equipo';
    destBranchId: string;
    destBranchName: string;
    lines: IngresoConfirmLine[];
  } | null>(null);

  // Modal 6: Ver Lista Completa de IMEIs de un Producto
  const [viewingImeisProduct, setViewingImeisProduct] = useState<Product | null>(null);
  const [imeiSearchQuery, setImeiSearchQuery] = useState('');
  const [copiedImei, setCopiedImei] = useState<string | null>(null);
  const [isImeiTraceOpen, setIsImeiTraceOpen] = useState(false);
  const [isImeiCountOpen, setIsImeiCountOpen] = useState(false);
  const [traceInitialImei, setTraceInitialImei] = useState('');
  const [isKardexOpen, setIsKardexOpen] = useState(false);

  // Modal 2: Transferir
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [transferSelectedProdId, setTransferSelectedProdId] = useState<string>('');
  const [fromBranchId, setFromBranchId] = useState<string>('');
  const [toBranchId, setToBranchId] = useState<string>('');
  const [transferQuantity, setTransferQuantity] = useState<string>('');

  // Modal 2B: Selección de IMEIs para Traspaso
  const [isTransferImeiModalOpen, setIsTransferImeiModalOpen] = useState(false);
  const [selectedTransferImeis, setSelectedTransferImeis] = useState<string[]>([]);
  const [transferImeiScanInput, setTransferImeiScanInput] = useState('');
  const [pendingTransferData, setPendingTransferData] = useState<{
    product: Product;
    fromBranchId: string;
    toBranchId: string;
    qty: number;
  } | null>(null);

  // Modal 3: Ajustar (Mermas / Corrección)
  const [isAjustarModalOpen, setIsAjustarModalOpen] = useState(false);
  const [ajustarSelectedProdId, setAjustarSelectedProdId] = useState<string>('');
  const [ajustarBranchId, setAjustarBranchId] = useState<string>('');
  const [ajustarAction, setAjustarAction] = useState<'merma' | 'incremento' | 'conteo' | ''>('');
  const [ajustarQuantity, setAjustarQuantity] = useState<string>('');
  const [ajustarReason, setAjustarReason] = useState<string>('');

  // Modal 3B: Selección de IMEIs a dar de baja por Ajuste/Merma
  const [isAjustarImeiModalOpen, setIsAjustarImeiModalOpen] = useState(false);
  const [selectedAjustarImeis, setSelectedAjustarImeis] = useState<string[]>([]);
  const [ajustarImeiScanInput, setAjustarImeiScanInput] = useState('');
  const [pendingAjustarData, setPendingAjustarData] = useState<{
    product: Product;
    branchId: string;
    action: 'merma' | 'incremento';
    qty: number;
    reason: string;
  } | null>(null);

  // Modal 4: Cambiar Precios ($)
  const [isPriceModalOpen, setIsPriceModalOpen] = useState(false);
  const [priceSelectedProdId, setPriceSelectedProdId] = useState<string>('');
  const [editCostPrice, setEditCostPrice] = useState<string>('');
  const [editSalePrice, setEditSalePrice] = useState<string>('');

  // Modal de Confirmación de Seguridad (Contraseña para Traspasos y Ajustes)
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState(false);
  const [securityPassword, setSecurityPassword] = useState('');
  const [securityError, setSecurityError] = useState('');
  const [pendingSecurityCallback, setPendingSecurityCallback] = useState<{
    type: 'traspaso' | 'ajuste' | 'ingreso';
    title: string;
    description: string;
    execute: () => void;
  } | null>(null);
  const inventoryAuthStampRef = useRef<InventoryAuthStamp | null>(null);
  const canManageCatalog = canManageInventoryCatalog(currentOperator);
  const canReceive = canReceiveInventory(currentOperator);
  const ingresoBranches = canManageCatalog
    ? ACTIVE_BRANCHES
    : ACTIVE_BRANCHES.filter((b) => liveOperatorBranchIds(currentOperator?.branchIds).includes(b.id));

  const recordMovementAudited = (
    movement: Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement
  ) => {
    onRecordMovement?.(stampInventoryMovementAuth(movement, inventoryAuthStampRef.current));
  };

  const promptSecurityAuth = (
    type: 'traspaso' | 'ajuste' | 'ingreso',
    title: string,
    description: string,
    execute: () => void
  ) => {
    setPendingSecurityCallback({ type, title, description, execute });
    setSecurityPassword('');
    setSecurityError('');
    setIsSecurityModalOpen(true);
  };

  const handleConfirmSecurityAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const authError = await authorizeWithOperatorPassword(securityPassword, currentOperator);
    if (authError) {
      setSecurityError(authError);
      return;
    }
    inventoryAuthStampRef.current = buildInventoryAuthStamp(currentOperator);
    try {
      if (pendingSecurityCallback) {
        pendingSecurityCallback.execute();
      }
    } finally {
      inventoryAuthStampRef.current = null;
    }
    setIsSecurityModalOpen(false);
    setPendingSecurityCallback(null);
    setSecurityPassword('');
    setSecurityError('');
  };

  // Helper stock per branch: lo que el anaquel tiene asignado, para poder traspasar.
  const getBranchStock = (p: Product, branchId: string): number => {
    if (isEquipmentProduct(p)) {
      return imeisAtBranch(p, branchId).length;
    }
    return accessoryStockAt(p, branchId);
  };

  const orphanImeiCount = unassignedEquipmentCount(products);
  const equipmentAudit = useMemo(
    () => auditEquipmentInventory(products, salesTickets, inventoryMovements),
    [products, salesTickets, inventoryMovements]
  );
  const orphanProducts = useMemo(
    () =>
      (products || []).filter(
        (p) => isEquipmentProduct(p) && !isVirtualPosProduct(p) && unmappedImeis(p).length > 0
      ),
    [products]
  );

  const handleAssignImeisToBranch = (product: Product, rawImeis: string[], branchId: string) => {
    const dest = toInventoryBranchId(branchId);
    const unique = rawImeis.map((im) => imeiForStorage(im)).filter(Boolean);
    if (unique.length === 0) return;
    const updated = addImeisToProduct(product, dest, unique);
    const branchName = ALL_BRANCHES.find((b) => b.id === dest)?.name || dest;
    recordMovementAudited({
      type: 'ajuste',
      productId: product.id,
      productCode: product.code,
      productName: product.name,
      category: product.category,
      inventoryType: 'equipo',
      quantity: unique.length,
      targetBranchId: dest,
      targetBranchName: branchName,
      operatorName: currentOperator?.name || 'Admin',
      operatorId: currentOperator?.id,
      imeis: unique,
      reason: 'Asignación de IMEI sin sucursal',
      details: `Asignación de ${unique.length} IMEI(s) sin sucursal a ${branchName}`
    });
    onUpdateProduct(updated);
    if (viewingImeisProduct?.id === product.id) {
      setViewingImeisProduct(updated);
    }
  };

  const handlePurgeSoldListed = () => {
    const sold = collectSoldImeisFromHistory(salesTickets, inventoryMovements);
    const listedSold = equipmentAudit.issues.filter((i) => i.kind === 'sold_listed');
    if (listedSold.length === 0) return;
    promptSecurityAuth(
      'ajuste',
      'Quitar IMEI ya vendidos',
      `Se dan de baja del anaquel ${listedSold.length} IMEI que ya aparecen en tickets o en movimientos de venta. No se borra ningún celular que no esté vendido.`,
      () => {
        const { changed } = applyEquipmentIntegrity(products, sold);
        for (const next of changed) {
          const prev = products.find((p) => p.id === next.id);
          if (!prev) continue;
          const removed = collectProductImeis(prev).filter((im) => !listHasImei(collectProductImeis(next), im));
          if (removed.length === 0) continue;
          recordMovementAudited({
            type: 'ajuste',
            productId: next.id,
            productCode: next.code,
            productName: next.name,
            category: next.category,
            inventoryType: 'equipo',
            quantity: -removed.length,
            operatorName: currentOperator?.name || 'Admin',
            operatorId: currentOperator?.id,
            imeis: removed,
            reason: 'Auditoría de IMEI vendidos',
            details: `Auditoría: se quitan ${removed.length} IMEI ya vendidos de ${next.name}`
          });
          onUpdateProduct(next);
          if (viewingImeisProduct?.id === next.id) setViewingImeisProduct(next);
        }
      }
    );
  };

  const renderLockedProductCard = (
    prodId: string,
    tone: 'emerald' | 'blue' | 'amber' | 'indigo'
  ) => {
    const prod = products.find((p) => p.id === prodId);
    const tones: Record<typeof tone, string> = {
      emerald: 'bg-emerald-50 border-emerald-200 text-emerald-950',
      blue: 'bg-blue-50 border-blue-200 text-blue-950',
      amber: 'bg-amber-50 border-amber-200 text-amber-950',
      indigo: 'bg-indigo-50 border-indigo-200 text-indigo-950'
    };
    return (
      <div className={`rounded-xl border px-3 py-2.5 ${tones[tone]}`}>
        <p className="text-[10px] font-extrabold uppercase tracking-wide opacity-70 mb-0.5">
          Producto de esta acción
        </p>
        {prod ? (
          <p className="text-sm font-black leading-tight">
            [{prod.code}] {prod.name}
          </p>
        ) : (
          <p className="text-xs font-bold text-red-700">
            No se encontró el artículo seleccionado.
          </p>
        )}
      </div>
    );
  };

  // Natural sorting function (numeric alphanumeric ordering matching Module 1 / POS)
  const naturalProductSort = (a: Product, b: Product): number => {
    // Primary sort by product code naturally (e.g. CA-01, CA-02, CA-10, CE-01, FUN-01, etc.)
    const codeA = (a.code || '').trim();
    const codeB = (b.code || '').trim();

    const codeComparison = codeA.localeCompare(codeB, 'es', { numeric: true, sensitivity: 'base' });
    if (codeComparison !== 0) {
      return codeComparison;
    }

    // Secondary natural sort by name
    return (a.name || '').localeCompare(b.name || '', 'es', { numeric: true, sensitivity: 'base' });
  };

  // Products filtered ONLY by current active tab (Equipos vs Accesorios) for action modals
  const tabProducts = useMemo(() => {
    const list = products.filter((p) => {
      const pType = p.inventoryType || (p.category === 'equipo_credito' ? 'equipo' : 'accesorio');
      return pType === activeInventoryTab;
    });
    return list.sort(naturalProductSort);
  }, [products, activeInventoryTab]);

  // Filter products by Accesorios vs Equipos AND Search Query (including full IMEI matching)
  const filteredProducts = useMemo(() => {
    const q = debouncedSearch.toLowerCase().trim();
    const list = products.filter((p) => {
      const pType = p.inventoryType || (p.category === 'equipo_credito' ? 'equipo' : 'accesorio');

      if (!q) {
        return pType === activeInventoryTab;
      }

      const matchesName = p.name.toLowerCase().includes(q);
      const matchesCode = p.code.toLowerCase().includes(q);
      const matchesImeiDirect = p.imei?.toLowerCase().includes(q) || false;
      const matchesImeiList = p.imeiList?.some((im) => im.toLowerCase().includes(q)) || false;
      const matchesBranchImeiMap = p.branchImeiMap
        ? Object.values(p.branchImeiMap).some((arr) => arr.some((im) => im.toLowerCase().includes(q)))
        : false;

      const isImeiMatch = matchesImeiDirect || matchesImeiList || matchesBranchImeiMap;
      const matchesSearch = matchesName || matchesCode || isImeiMatch;

      // If query matches an IMEI, return true so the user can see the equipment regardless of current tab
      if (isImeiMatch) return true;

      return matchesSearch && pType === activeInventoryTab;
    });

    return list.sort(naturalProductSort);
  }, [products, debouncedSearch, activeInventoryTab]);

  // --- SISTEMA ANTI-DUPLICADOS (CÓDIGOS E IMEIS ESTRICTAMENTE ÚNICOS) ---

  // 1. Verificación de Código de Producto Único
  const checkDuplicateCode = (codeToTest: string, excludeProductId?: string) => {
    const clean = codeToTest.trim().toUpperCase();
    if (!clean) return { isDuplicate: false, conflictingProduct: undefined };

    const conflict = products.find(
      (p) => p.code.trim().toUpperCase() === clean && (!excludeProductId || p.id !== excludeProductId)
    );

    if (conflict) {
      return {
        isDuplicate: true,
        conflictingProduct: conflict
      };
    }
    return { isDuplicate: false, conflictingProduct: undefined };
  };

  // 2. Validación de IMEI: 15 dígitos. El lector puede mandar prefijo; se guarda el IMEI limpio.
  const validateImeiDigits = (imeiStr: string) => {
    const raw = (imeiStr || '').trim();
    const digits = imeiDigits(imeiStr);
    const clean = canonicalImei(imeiStr);
    const cleanDigits = imeiDigits(clean);
    if (!raw && !digits) {
      return {
        isValid: false,
        length: 0,
        isNumeric: false,
        errorType: 'empty' as const,
        message: 'Campo pendiente. Ingrese o escanee el IMEI.'
      };
    }

    if (!digits && !cleanDigits) {
      return {
        isValid: false,
        length: raw.length,
        isNumeric: false,
        errorType: 'non_numeric' as const,
        message: `El IMEI "${raw}" contiene caracteres no válidos. Solo debe contener números (0-9).`
      };
    }

    if (cleanDigits.length === 15) {
      return {
        isValid: true,
        length: 15,
        isNumeric: true,
        errorType: null,
        message:
          clean !== raw.replace(/\s+/g, '').toUpperCase()
            ? `Se guardará el IMEI de 15 dígitos: ${clean}`
            : 'IMEI válido (15 dígitos numéricos)'
      };
    }

    if (cleanDigits.length < 15) {
      return {
        isValid: false,
        length: cleanDigits.length,
        isNumeric: true,
        errorType: 'short' as const,
        message: `Longitud menor a 15 dígitos (${cleanDigits.length}/15). Faltan ${15 - cleanDigits.length} dígitos.`
      };
    }

    return {
      isValid: false,
      length: cleanDigits.length,
      isNumeric: true,
      errorType: 'long' as const,
      message: `No se pudo leer un IMEI de 15 dígitos (${cleanDigits.length} dígitos). Vuelva a escanear o escríbalo a mano.`
    };
  };

  const commitImeiInput = (idx: number, raw: string) => {
    const next = canonicalImei(raw);
    if (!next) return;
    setImeiInputs((prev) => {
      const copy = [...prev];
      if (copy[idx] === next) return prev;
      copy[idx] = next;
      return copy;
    });
  };

  // 3. Verificación de IMEI Único (tanto en el lote actual como en todo el inventario de todas las sucursales)
  const checkDuplicateImei = (
    imeiToTest: string,
    batch: string[],
    currentIndex: number
  ) => {
    const clean = normalizeImei(imeiToTest);
    if (!clean) {
      return {
        isDuplicate: false,
        isDuplicateInBatch: false,
        batchDuplicateIndex: -1,
        isDuplicateInSystem: false,
        soldAlready: false,
        conflictingProduct: undefined,
        conflictingBranchId: undefined,
        conflictingBranchName: undefined,
        conflictingTicketFolio: undefined
      };
    }

    const batchDuplicateIndex = batch.findIndex(
      (otherImei, idx) => idx !== currentIndex && imeisEqual(otherImei, clean)
    );
    const isDuplicateInBatch = batchDuplicateIndex !== -1;

    const catalogHit = findImeiOnCatalog(products, clean);
    const soldTicket = findSoldImeiTicket(salesTickets, clean);

    const conflictingProduct = catalogHit?.product;
    const conflictingBranchId = catalogHit?.branchId;
    const isDuplicateInSystem = Boolean(catalogHit || soldTicket);
    const branchName = conflictingBranchId
      ? getBranchDisplayName(conflictingBranchId)
      : soldTicket
        ? getBranchDisplayName(soldTicket.branchId)
        : undefined;

    return {
      isDuplicate: isDuplicateInBatch || isDuplicateInSystem,
      isDuplicateInBatch,
      batchDuplicateIndex,
      isDuplicateInSystem,
      soldAlready: Boolean(soldTicket),
      conflictingProduct,
      conflictingBranchId,
      conflictingBranchName: branchName,
      conflictingTicketFolio: soldTicket?.folio || soldTicket?.id
    };
  };

  const resetIngresarFields = () => {
    setIngresarSelectedProdId('');
    setIngresarProductLocked(false);
    setIngresarBranchId('');
    setIngresarQuantity('');
    setNewCode('');
    setNewName('');
    setNewCostPrice('');
    setNewPrice('');
    setNewSupplier('');
  };

  const closeProductPanels = () => {
    setInfoProduct(null);
    setActionsProduct(null);
  };

  const handleOpenNuevoProducto = () => {
    resetIngresarFields();
    setIngresarMode('existente');
    setIsIngresarModalOpen(true);
  };

  const handleOpenIngresarForProduct = (prodId: string) => {
    closeProductPanels();
    resetIngresarFields();
    setIngresarMode('existente');
    setIngresarSelectedProdId(prodId);
    setIngresarProductLocked(true);
    if (!canManageCatalog && ingresoBranches.length === 1) setIngresarBranchId(ingresoBranches[0].id);
    setIsIngresarModalOpen(true);
  };

  const handleConfirmIngresar = (e: React.FormEvent) => {
    e.preventDefault();

    if (!ingresarBranchId.trim()) {
      alert('Selecciona la sucursal destino. No se asume ninguna por defecto.');
      return;
    }

    const qty = parseInt(ingresarQuantity, 10);
    if (isNaN(qty) || qty <= 0) {
      alert('Ingresa una cantidad válida mayor a 0.');
      return;
    }

    if (activeInventoryTab === 'equipo') {
      // --- EQUIPOS FLOW ---
      if (ingresarMode === 'existente') {
        const selectedProd = products.find((p) => p.id === ingresarSelectedProdId);
        if (!selectedProd) {
          alert('Selecciona un modelo de equipo.');
          return;
        }

        setPendingEquipmentData({
          isExisting: true,
          selectedProdId: selectedProd.id,
          code: selectedProd.code,
          name: selectedProd.name,
          costPrice: selectedProd.costPrice,
          price: selectedProd.price,
          supplier: selectedProd.supplier,
          branchId: ingresarBranchId,
          qty: qty
        });

        setImeiInputs(Array(qty).fill(''));
        setIsIngresarModalOpen(false);
        setIsImeiCaptureModalOpen(true);
        return;
      } else {
        // Nuevo Modelo de Equipo Celular
        if (!newName.trim()) {
          alert('Ingresa el Modelo del equipo celular.');
          return;
        }

        const numCost = parseFloat(newCostPrice) || 0;
        const numPrice = parseFloat(newPrice) || 0;

        let generatedCode = newCode.trim() ? newCode.trim().toUpperCase() : '';

        // Validación estricta anti-duplicados de código para equipos
        if (generatedCode) {
          const codeDup = checkDuplicateCode(generatedCode);
          if (codeDup.isDuplicate && codeDup.conflictingProduct) {
            alert(
              `❌ CÓDIGO DE EQUIPO DUPLICADO:\n\nEl código "${generatedCode}" ya está registrado en el producto "${codeDup.conflictingProduct.name}" (ID: ${codeDup.conflictingProduct.id}).\n\nNo se permite duplicar códigos de productos. Por favor ingrese un código único o déjelo vacío para auto-generarlo.`
            );
            return;
          }
        } else {
          // Generación automática garantizando 0 colisiones
          const baseClean = newName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'EQ');
          let randomSuffix = Math.floor(100 + Math.random() * 900);
          generatedCode = `EQ-${baseClean}-${randomSuffix}`;
          while (checkDuplicateCode(generatedCode).isDuplicate) {
            randomSuffix = Math.floor(1000 + Math.random() * 9000);
            generatedCode = `EQ-${baseClean}-${randomSuffix}`;
          }
        }

        setPendingEquipmentData({
          isExisting: false,
          code: generatedCode,
          name: newName.trim(),
          costPrice: numCost,
          price: numPrice,
          supplier: newSupplier.trim(),
          branchId: ingresarBranchId,
          qty: qty
        });

        setImeiInputs(Array(qty).fill(''));
        setIsIngresarModalOpen(false);
        setIsImeiCaptureModalOpen(true);
        return;
      }
    } else {
      // --- ACCESORIOS FLOW ---
      if (ingresarMode === 'existente') {
        const prod = products.find(p => p.id === ingresarSelectedProdId);
        if (!prod) {
          alert('Selecciona un accesorio válido.');
          return;
        }

        const destBranch = toInventoryBranchId(ingresarBranchId);
        const branchName = ALL_BRANCHES.find(b => b.id === destBranch)?.name || destBranch;
        setIngresoConfirm({
          kind: 'accesorio',
          destBranchId: destBranch,
          destBranchName: branchName,
          lines: [{ name: prod.name, code: prod.code, qty, stockBefore: getBranchStock(prod, destBranch) }]
        });
        return;
      } else {
        // Crear nuevo accesorio e ingresar
        if (!newCode.trim()) {
          alert('Ingresa un Código para el nuevo accesorio.');
          return;
        }
        if (!newName.trim()) {
          alert('Ingresa un Nombre para el nuevo accesorio.');
          return;
        }

        const cleanCode = newCode.trim().toUpperCase();

        // Validación estricta anti-duplicados de código para accesorios
        const codeDup = checkDuplicateCode(cleanCode);
        if (codeDup.isDuplicate && codeDup.conflictingProduct) {
          alert(
            `❌ CÓDIGO DE PRODUCTO DUPLICADO:\n\nEl código "${cleanCode}" ya pertenece al producto existente:\n• "${codeDup.conflictingProduct.name}" (Categoría: ${codeDup.conflictingProduct.category})\n\nNo se permite duplicar códigos ni códigos de barra. Por favor asigne un código único.`
          );
          return;
        }

        const destBranch = toInventoryBranchId(ingresarBranchId);
        const branchName = ALL_BRANCHES.find(b => b.id === destBranch)?.name || destBranch;
        setIngresoConfirm({
          kind: 'accesorio',
          destBranchId: destBranch,
          destBranchName: branchName,
          lines: [{ name: newName.trim(), code: cleanCode, qty, isNew: true }]
        });
        return;
      }
    }
  };

  const commitAccessoryIngreso = () => {
    if (!ingresoConfirm || ingresoConfirm.kind !== 'accesorio') return;
    const qty = parseInt(ingresarQuantity, 10);
    if (isNaN(qty) || qty <= 0) return;
    const destBranch = toInventoryBranchId(ingresoConfirm.destBranchId);
    const branchName = ingresoConfirm.destBranchName;

    if (ingresarMode === 'existente') {
      const prod = products.find((p) => p.id === ingresarSelectedProdId);
      if (!prod) return;
      const updated = addAccessoryStock(prod, destBranch, qty);
      recordMovementAudited({
        type: 'ingreso',
        productId: prod.id,
        productCode: prod.code,
        productName: prod.name,
        category: prod.category,
        inventoryType: 'accesorio',
        quantity: qty,
        targetBranchId: destBranch,
        targetBranchName: branchName,
        operatorName: currentOperator?.name || 'Admin',
        operatorId: currentOperator?.id,
        details: `Ingreso de stock (+${qty} pza(s)) en ${branchName}`
      });
      onUpdateProduct(updated);
    } else {
      const cleanCode = newCode.trim().toUpperCase();
      const numCost = parseFloat(newCostPrice) || 0;
      const numPrice = parseFloat(newPrice) || 0;
      const newProd = addAccessoryStock(
        {
          id: `prod-${Date.now()}`,
          code: cleanCode,
          name: newName.trim(),
          category: 'accesorio',
          inventoryType: 'accesorio',
          supplier: newSupplier.trim(),
          costPrice: numCost,
          price: numPrice,
          stock: 0,
          branchStock: { 'b-matriz': 0, 'b-navojoa': 0, 'b-huatabampo': 0 },
          color: 'bg-slate-800 text-white'
        },
        destBranch,
        qty
      );
      recordMovementAudited({
        type: 'creacion',
        productId: newProd.id,
        productCode: newProd.code,
        productName: newProd.name,
        category: 'accesorio',
        inventoryType: 'accesorio',
        quantity: qty,
        targetBranchId: destBranch,
        targetBranchName: branchName,
        operatorName: currentOperator?.name || 'Admin',
        operatorId: currentOperator?.id,
        unitPrice: numPrice,
        costPrice: numCost,
        details: `Alta de nuevo accesorio e ingreso inicial de ${qty} pza(s) en ${branchName}`
      });
      onAddProduct(newProd);
    }

    setIngresoConfirm(null);
    setIsIngresarModalOpen(false);
  };

  const commitCapturedImeis = (finalImeis: string[]) => {
    if (!pendingEquipmentData) return;
    const { isExisting, selectedProdId, branchId, qty, name, code, costPrice, price, supplier } = pendingEquipmentData;
    const destBranch = toInventoryBranchId(ingresoConfirm?.destBranchId || branchId);
    const branchName =
      ingresoConfirm?.destBranchName || ALL_BRANCHES.find((b) => b.id === destBranch)?.name || destBranch;

    if (isExisting && selectedProdId) {
      const prod = products.find((p) => p.id === selectedProdId);
      if (!prod) return;
      const fresh = imeisNotOnProduct(prod, finalImeis);
      if (fresh.length === 0) {
        setIngresoConfirm(null);
        setIsImeiCaptureModalOpen(false);
        setPendingEquipmentData(null);
        setImeiInputs([]);
        return;
      }
      const updated = addImeisToProduct(prod, destBranch, fresh);
      const kardexImeis = fresh.filter((im) => !findImeiKardexIngreso(inventoryMovements, im));
      const movement =
        kardexImeis.length > 0
          ? {
              type: 'ingreso' as const,
              productId: prod.id,
              productCode: prod.code,
              productName: prod.name,
              category: prod.category,
              inventoryType: 'equipo' as const,
              quantity: kardexImeis.length,
              targetBranchId: destBranch,
              targetBranchName: branchName,
              operatorName: currentOperator?.name || 'Admin',
              operatorId: currentOperator?.id,
              imeis: kardexImeis,
              details: `Ingreso de ${kardexImeis.length} equipo(s) con captura de IMEIs en ${branchName}`
            }
          : null;
      if (onCommitEquipmentIngreso) {
        onCommitEquipmentIngreso(
          updated,
          prod,
          movement ? [stampInventoryMovementAuth(movement, inventoryAuthStampRef.current)] : []
        );
      } else {
        if (movement) recordMovementAudited(movement);
        onUpdateProduct(updated);
      }
    } else {
      const newProd = addImeisToProduct(
        {
          id: `prod-${Date.now()}`,
          code: code || `EQ-${Date.now()}`,
          name: name || 'Equipo Celular',
          category: 'equipo_credito',
          inventoryType: 'equipo',
          supplier: supplier || '',
          costPrice: costPrice || 0,
          price: price || 0,
          stock: 0,
          color: 'bg-blue-800 text-white'
        },
        destBranch,
        finalImeis
      );
      const createdMovement = {
        type: 'creacion' as const,
        productId: newProd.id,
        productCode: newProd.code,
        productName: newProd.name,
        category: 'equipo_credito',
        inventoryType: 'equipo' as const,
        quantity: qty,
        targetBranchId: destBranch,
        targetBranchName: branchName,
        operatorName: currentOperator?.name || 'Admin',
        operatorId: currentOperator?.id,
        unitPrice: price || 0,
        costPrice: costPrice || 0,
        imeis: finalImeis,
        details: `Alta de nuevo equipo celular e ingreso de ${qty} pza(s) con IMEIs en ${branchName}`
      };
      if (onCommitEquipmentIngreso) {
        onCommitEquipmentIngreso(newProd, null, [createdMovement]);
      } else {
        recordMovementAudited(createdMovement);
        onAddProduct(newProd);
      }
    }

    setIngresoConfirm(null);
    setIsImeiCaptureModalOpen(false);
    setPendingEquipmentData(null);
    setImeiInputs([]);
  };

  // --- HANDLER: CONFIRMAR Y GUARDAR IMEIS CAPTURADOS ---
  const handleSaveCapturedImeis = (e: React.FormEvent) => {
    e.preventDefault();

    if (!pendingEquipmentData) return;

    const finalImeis = imeiInputs.map((s) => imeiForStorage(s)).filter(Boolean);

    const { qty, name, code, branchId } = pendingEquipmentData;

    // 1. Strict quantity validation
    if (finalImeis.length !== qty) {
      alert(`❌ REGISTRO BLOQUEADO: Debes ingresar exactamente ${qty} número(s) de IMEI válidos para este registro (tienes ${finalImeis.length} completados). No se permiten equipos sin IMEI.`);
      return;
    }

    // 2. Validate format/length (Exact 15 digits numeric)
    for (const im of finalImeis) {
      const digitValidation = validateImeiDigits(im);
      if (!digitValidation.isValid) {
        alert(`❌ ERROR DE IMEI: ${digitValidation.message}`);
        return;
      }
    }

    // 3. Check internal duplicates in batch
    const uniqueSet = new Set(finalImeis);
    if (uniqueSet.size < finalImeis.length) {
      const duplicatesInBatch: string[] = [];
      finalImeis.forEach((im, idx) => {
        if (finalImeis.indexOf(im) !== idx && !duplicatesInBatch.includes(im)) {
          duplicatesInBatch.push(im);
        }
      });
      alert(`❌ DUPLICADO EN LOTE DETECTADO:\n\nHas ingresado los siguientes IMEIs repetidos en esta captura:\n• ${duplicatesInBatch.join(', ')}\n\nCada celular debe tener un IMEI 100% único.`);
      return;
    }

    // 4. Check external duplicates across entire system
    for (const im of finalImeis) {
      const dupCheck = checkDuplicateImei(im, finalImeis, -1);
      if (dupCheck.isDuplicateInSystem) {
        const soldNote = dupCheck.soldAlready
          ? `Ya se vendió en el ticket ${dupCheck.conflictingTicketFolio}. No se puede volver a ingresar.`
          : `Ya está en inventario:\n• Producto: "${dupCheck.conflictingProduct?.name || 'Equipo'}"\n• Ubicación: ${dupCheck.conflictingBranchName || 'Sistema'}`;
        alert(
          `❌ IMEI YA EXISTE EN EL SISTEMA:\n\nEl IMEI "${im}" no se puede registrar otra vez.\n${soldNote}\n\nLos IMEIs son identificadores únicos.`
        );
        return;
      }
    }

    const destBranch = toInventoryBranchId(branchId);
    const branchName = ALL_BRANCHES.find((b) => b.id === destBranch)?.name || destBranch;
    setIngresoConfirm({
      kind: 'equipo',
      destBranchId: destBranch,
      destBranchName: branchName,
      lines: [
        {
          name: name || 'Equipo Celular',
          code,
          qty: finalImeis.length,
          imeis: finalImeis,
          isNew: !pendingEquipmentData.isExisting
        }
      ]
    });
  };

  // --- HANDLER: TRANSFERIR (SUC ORIGEN, SUC DESTINO, MODELO Y CANTIDAD) ---
  const handleOpenTransfer = (prodId?: string) => {
    closeProductPanels();
    setTransferSelectedProdId(prodId || '');
    setFromBranchId('');
    setToBranchId('');
    setTransferQuantity('');
    setIsTransferModalOpen(true);
  };

  const handleConfirmTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find(p => p.id === transferSelectedProdId);
    if (!prod) {
      alert('Selecciona un modelo a transferir.');
      return;
    }

    if (!fromBranchId.trim()) {
      alert('Selecciona la sucursal origen. No se asume ninguna por defecto.');
      return;
    }

    if (!toBranchId.trim()) {
      alert('Selecciona la sucursal destino. No se asume ninguna por defecto.');
      return;
    }

    if (toInventoryBranchId(fromBranchId) === toInventoryBranchId(toBranchId)) {
      alert('La sucursal origen y la sucursal destino deben ser diferentes.');
      return;
    }

    const qty = parseInt(transferQuantity, 10);
    if (isNaN(qty) || qty <= 0) {
      alert('Ingresa una cantidad válida mayor a 0.');
      return;
    }

    const originId = toInventoryBranchId(fromBranchId);
    const destId = toInventoryBranchId(toBranchId);
    const originAvailable = getBranchStock(prod, originId);
    if (qty > originAvailable) {
      const originName = ALL_BRANCHES.find(b => b.id === originId)?.name;
      alert(`No hay suficiente inventario en ${originName}. Disponibles: ${originAvailable}`);
      return;
    }

    // Si es un equipo celular, abrir el modal de selección de IMEIs para el traspaso
    if (isEquipmentProduct(prod)) {
      setPendingTransferData({
        product: prod,
        fromBranchId,
        toBranchId,
        qty
      });
      setSelectedTransferImeis([]);
      setTransferImeiScanInput('');
      setIsTransferModalOpen(false);
      setIsTransferImeiModalOpen(true);
      return;
    }

    const fromName = ALL_BRANCHES.find(b => b.id === originId)?.name || originId;
    const toName = ALL_BRANCHES.find(b => b.id === destId)?.name || destId;

    promptSecurityAuth(
      'traspaso',
      `Traspaso: ${prod.name}`,
      `De ${fromName} ➔ ${toName} (${qty} pza(s))`,
      () => {
        const live = products.find((p) => p.id === prod.id) || prod;
        const available = getBranchStock(live, originId);
        if (qty > available) {
          alert(`No hay suficiente inventario en ${fromName}. Disponibles: ${available}`);
          return;
        }
        const updated = moveAccessoryStock(live, originId, destId, qty);
        recordMovementAudited({
          type: 'traspaso',
          productId: live.id,
          productCode: live.code,
          productName: live.name,
          category: live.category,
          inventoryType: live.inventoryType || 'accesorio',
          quantity: qty,
          sourceBranchId: originId,
          sourceBranchName: fromName,
          targetBranchId: destId,
          targetBranchName: toName,
          operatorName: currentOperator?.name || 'Admin',
          operatorId: currentOperator?.id,
          details: `Traspaso de ${qty} pza(s) de ${fromName} ➔ ${toName}`
        });

        onUpdateProduct(updated);
        setIsTransferModalOpen(false);
      }
    );
  };

  // --- HANDLER: GUARDAR TRASPASO CON IMEIS SELECCIONADOS ---
  const handleSaveTransferWithImeis = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTransferData) return;

    const { product, fromBranchId, toBranchId, qty } = pendingTransferData;

    if (selectedTransferImeis.length < qty) {
      alert(`Debes seleccionar o escanear exactamente ${qty} IMEI(s) para confirmar el traspaso.`);
      return;
    }

    const fromName = ALL_BRANCHES.find(b => b.id === fromBranchId)?.name || fromBranchId;
    const toName = ALL_BRANCHES.find(b => b.id === toBranchId)?.name || toBranchId;

    promptSecurityAuth(
      'traspaso',
      `Traspaso de Equipos con IMEI: ${product.name}`,
      `De ${fromName} ➔ ${toName} (${qty} IMEI(s))`,
      () => {
        const live = products.find((p) => p.id === product.id) || product;
        const missing = selectedTransferImeis.filter(
          (im) => !listHasImei(collectProductImeis(live), im)
        );
        if (missing.length > 0) {
          alert(
            `Esos IMEI ya no están en el anaquel (se vendieron o movieron): ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`
          );
          return;
        }
        const updated = moveImeisOnProduct(live, fromBranchId, toBranchId, selectedTransferImeis);
        recordMovementAudited({
          type: 'traspaso',
          productId: live.id,
          productCode: live.code,
          productName: live.name,
          category: live.category,
          inventoryType: 'equipo',
          quantity: qty,
          sourceBranchId: fromBranchId,
          sourceBranchName: fromName,
          targetBranchId: toBranchId,
          targetBranchName: toName,
          operatorName: currentOperator?.name || 'Admin',
          operatorId: currentOperator?.id,
          imeis: selectedTransferImeis,
          details: `Traspaso de ${qty} equipo(s) con IMEI de ${fromName} ➔ ${toName}`
        });

        onUpdateProduct(updated);
        setIsTransferImeiModalOpen(false);
        setPendingTransferData(null);
        setSelectedTransferImeis([]);
      }
    );
  };

  // --- HANDLER: AJUSTAR / MERMAS (MODELO, CANTIDAD, UBICACIÓN/SUCURSAL Y MOTIVO) ---
  const handleOpenAjustar = (prodId?: string) => {
    closeProductPanels();
    setAjustarSelectedProdId(prodId || '');
    setAjustarBranchId('');
    setAjustarAction('');
    setAjustarQuantity('');
    setAjustarReason('');
    setIsAjustarModalOpen(true);
  };

  const handleConfirmAjustar = (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find(p => p.id === ajustarSelectedProdId);
    if (!prod) {
      alert('Selecciona un modelo.');
      return;
    }

    if (!ajustarBranchId.trim()) {
      alert('Selecciona la sucursal. No se asume ninguna por defecto.');
      return;
    }

    if (ajustarAction !== 'merma' && ajustarAction !== 'incremento' && ajustarAction !== 'conteo') {
      alert('Elige merma, suma o dejar el anaquel en el conteo físico.');
      return;
    }

    if (!ajustarReason.trim()) {
      alert('Escribe el motivo del ajuste.');
      return;
    }

    const qty = parseInt(ajustarQuantity, 10);
    if (isNaN(qty) || qty <= 0) {
      alert('Ingresa una cantidad válida a ajustar.');
      return;
    }

    const destBranch = toInventoryBranchId(ajustarBranchId);
    const currentQtyInBranch = getBranchStock(prod, destBranch);

    if (isEquipmentProduct(prod) && ajustarAction === 'conteo') {
      alert('En equipos el conteo se hace con IMEI: use merma o sume equipos nuevos, no un número suelto.');
      return;
    }

    if (isEquipmentProduct(prod)) {
      if (ajustarAction === 'merma') {
        if (qty > currentQtyInBranch) {
          const branchName = ALL_BRANCHES.find(b => b.id === ajustarBranchId)?.name;
          alert(`No puedes restar más de las ${currentQtyInBranch} piezas disponibles en ${branchName}.`);
          return;
        }

        setPendingAjustarData({
          product: prod,
          branchId: ajustarBranchId,
          action: 'merma',
          qty,
          reason: ajustarReason
        });
        setSelectedAjustarImeis([]);
        setAjustarImeiScanInput('');
        setIsAjustarModalOpen(false);
        setIsAjustarImeiModalOpen(true);
        return;
      } else {
        // Incremento de stock de equipo -> Capturar IMEIs nuevos
        setPendingEquipmentData({
          isExisting: true,
          selectedProdId: prod.id,
          code: prod.code,
          name: prod.name,
          costPrice: prod.costPrice,
          price: prod.price,
          supplier: prod.supplier,
          branchId: ajustarBranchId,
          qty
        });
        setImeiInputs(Array(qty).fill(''));
        setIsAjustarModalOpen(false);
        setIsImeiCaptureModalOpen(true);
        return;
      }
    }

    if (ajustarAction === 'merma' && qty > currentQtyInBranch) {
      const branchName = ALL_BRANCHES.find(b => b.id === destBranch)?.name;
      alert(`No puedes restar más de las ${currentQtyInBranch} piezas disponibles en ${branchName}.`);
      return;
    }

    const actionText =
      ajustarAction === 'merma'
        ? 'Baja por Merma'
        : ajustarAction === 'conteo'
          ? 'Conteo físico'
          : 'Incremento de Stock';
    const branchName = ALL_BRANCHES.find(b => b.id === destBranch)?.name || destBranch;
    const previewDelta =
      ajustarAction === 'merma' ? -qty : ajustarAction === 'conteo' ? qty - currentQtyInBranch : qty;
    if (ajustarAction === 'conteo' && previewDelta === 0) {
      alert(`En ${branchName} ya hay ${qty} pza(s). No hay nada que ajustar.`);
      return;
    }
    const qtyLabel =
      ajustarAction === 'conteo'
        ? `Dejar en ${qty} (hoy ${currentQtyInBranch}, ${previewDelta > 0 ? '+' : ''}${previewDelta})`
        : `${qty} pza(s)`;

    promptSecurityAuth(
      'ajuste',
      `Ajuste (${actionText}): ${prod.name}`,
      `Sucursal: ${branchName} | ${qtyLabel} | Motivo: ${ajustarReason}`,
      () => {
        const live = products.find((p) => p.id === prod.id) || prod;
        const liveQty = getBranchStock(live, destBranch);
        if (ajustarAction === 'merma' && qty > liveQty) {
          alert(`No puedes restar más de las ${liveQty} piezas disponibles en ${branchName}.`);
          return;
        }
        const updated =
          ajustarAction === 'merma'
            ? removeAccessoryStock(live, destBranch, qty)
            : ajustarAction === 'conteo'
              ? setAccessoryStock(live, destBranch, qty)
              : addAccessoryStock(live, destBranch, qty);
        const delta =
          ajustarAction === 'merma' ? -qty : ajustarAction === 'conteo' ? qty - liveQty : qty;
        if (ajustarAction === 'conteo' && delta === 0) {
          alert(`En ${branchName} ya hay ${qty} pza(s). No hay nada que ajustar.`);
          return;
        }
        recordMovementAudited({
          type: 'ajuste',
          productId: live.id,
          productCode: live.code,
          productName: live.name,
          category: live.category,
          inventoryType: live.inventoryType || 'accesorio',
          quantity: delta,
          targetBranchId: destBranch,
          targetBranchName: branchName,
          operatorName: currentOperator?.name || 'Admin',
          operatorId: currentOperator?.id,
          reason: ajustarReason,
          details:
            ajustarAction === 'conteo'
              ? `Ajuste (Conteo físico): ${branchName} de ${liveQty} a ${qty} pza(s) (${delta > 0 ? '+' : ''}${delta}). Motivo: ${ajustarReason}`
              : `Ajuste (${actionText}): ${delta > 0 ? '+' : ''}${delta} pza(s) en ${branchName}. Motivo: ${ajustarReason}`
        });

        onUpdateProduct(updated);
        setIsAjustarModalOpen(false);
      }
    );
  };

  // --- HANDLER: GUARDAR MERMA/DAR DE BAJA IMEIS DE EQUIPOS ---
  const handleSaveAjustarMermaWithImeis = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingAjustarData) return;

    const { product, branchId, qty } = pendingAjustarData;

    if (selectedAjustarImeis.length < qty) {
      alert(`Debes seleccionar o escanear exactamente ${qty} IMEI(s) a dar de baja por merma.`);
      return;
    }

    const branchName = ALL_BRANCHES.find(b => b.id === branchId)?.name || branchId;

    promptSecurityAuth(
      'ajuste',
      `Baja de IMEIs por Merma: ${product.name}`,
      `Sucursal: ${branchName} | ${qty} IMEI(s) a eliminar del inventario`,
      () => {
        const live = products.find((p) => p.id === product.id) || product;
        const missing = selectedAjustarImeis.filter(
          (im) => !listHasImei(collectProductImeis(live), im)
        );
        if (missing.length > 0) {
          alert(
            `Esos IMEI ya no están en el anaquel (se vendieron o movieron): ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`
          );
          return;
        }
        const updated = removeImeisFromProduct(live, selectedAjustarImeis);
        recordMovementAudited({
          type: 'ajuste',
          productId: live.id,
          productCode: live.code,
          productName: live.name,
          category: live.category,
          inventoryType: 'equipo',
          quantity: -qty,
          targetBranchId: branchId,
          targetBranchName: branchName,
          operatorName: currentOperator?.name || 'Admin',
          operatorId: currentOperator?.id,
          reason: pendingAjustarData.reason || 'Baja de IMEIs por merma',
          imeis: selectedAjustarImeis,
          details: `Baja de ${qty} IMEI(s) por merma en ${branchName}. Motivo: ${pendingAjustarData.reason || 'Producto dañado / merma'}`
        });

        onUpdateProduct(updated);
        setIsAjustarImeiModalOpen(false);
        setPendingAjustarData(null);
        setSelectedAjustarImeis([]);
      }
    );
  };

  // --- HANDLER: CAMBIAR PRECIOS ($) ---
  const handleOpenPriceModal = (prodId?: string) => {
    closeProductPanels();
    if (prodId) {
      setPriceSelectedProdId(prodId);
      const prod = products.find((p) => p.id === prodId);
      setEditCostPrice(prod?.costPrice !== undefined ? prod.costPrice.toString() : '');
      setEditSalePrice(prod?.price !== undefined ? prod.price.toString() : '');
    } else {
      setPriceSelectedProdId('');
      setEditCostPrice('');
      setEditSalePrice('');
    }
    setIsPriceModalOpen(true);
  };

  const handleSelectProductForPriceChange = (prodId: string) => {
    setPriceSelectedProdId(prodId);
    const prod = products.find(p => p.id === prodId);
    if (prod) {
      setEditCostPrice(prod.costPrice !== undefined ? prod.costPrice.toString() : '');
      setEditSalePrice(prod.price !== undefined ? prod.price.toString() : '');
    } else {
      setEditCostPrice('');
      setEditSalePrice('');
    }
  };

  const handleConfirmPriceChange = (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find(p => p.id === priceSelectedProdId);
    if (!prod) {
      alert('Selecciona un artículo.');
      return;
    }

    const numCost = parseFloat(editCostPrice);
    const numPrice = parseFloat(editSalePrice);

    if (isNaN(numCost) || numCost < 0) {
      alert('Ingresa un Precio Inicial (Costo de Compra) válido mayor o igual a 0.');
      return;
    }
    if (isNaN(numPrice) || numPrice < 0) {
      alert('Ingresa un Precio Final (Precio de Venta) válido mayor o igual a 0.');
      return;
    }

    const updated: Product = {
      ...prod,
      costPrice: numCost,
      price: numPrice
    };

    recordMovementAudited({
      type: 'precio',
      productId: prod.id,
      productCode: prod.code,
      productName: prod.name,
      category: prod.category,
      inventoryType: prod.inventoryType,
      quantity: 0,
      operatorName: currentOperator?.name || 'Admin',
      operatorId: currentOperator?.id,
      oldCostPrice: prod.costPrice,
      newCostPrice: numCost,
      oldPrice: prod.price,
      newPrice: numPrice,
      details: `Cambio de Precios: Costo $${prod.costPrice?.toFixed(2) || '0.00'} ➔ $${numCost.toFixed(2)} | Venta $${prod.price?.toFixed(2) || '0.00'} ➔ $${numPrice.toFixed(2)}`
    });

    onUpdateProduct(updated);
    setIsPriceModalOpen(false);
  };

  // --- HANDLER: MODIFICAR / EDITAR REGISTRO DE PRODUCTO O CELULAR ---
  const handleSaveEditedProduct = (updatedProduct: Product) => {
    const original = products.find(p => p.id === updatedProduct.id);
    
    // Si cambiaron código, precios, nombre o proveedor, registrar movimiento de auditoría
    const codeChanged = original && original.code !== updatedProduct.code;
    const priceChanged = original && (original.price !== updatedProduct.price || original.costPrice !== updatedProduct.costPrice);
    const supplierChanged = original && original.supplier !== updatedProduct.supplier;
    const nameChanged = original && original.name !== updatedProduct.name;

    if (codeChanged || priceChanged || supplierChanged || nameChanged) {
      const detailsList: string[] = [];
      if (codeChanged) detailsList.push(`Código: "${original?.code}" ➔ "${updatedProduct.code}"`);
      if (nameChanged) detailsList.push(`Nombre: "${original?.name}" ➔ "${updatedProduct.name}"`);
      if (supplierChanged) detailsList.push(`Proveedor: "${original?.supplier || 'N/A'}" ➔ "${updatedProduct.supplier || 'N/A'}"`);
      if (priceChanged) {
        detailsList.push(`Costo $${original?.costPrice?.toFixed(2) || '0.00'} ➔ $${updatedProduct.costPrice?.toFixed(2) || '0.00'}`);
        detailsList.push(`Venta $${original?.price?.toFixed(2) || '0.00'} ➔ $${updatedProduct.price?.toFixed(2) || '0.00'}`);
      }

      recordMovementAudited({
        type: 'precio',
        productId: updatedProduct.id,
        productCode: updatedProduct.code,
        productName: updatedProduct.name,
        category: updatedProduct.category,
        inventoryType: updatedProduct.inventoryType,
        quantity: 0,
        operatorName: currentOperator?.name || 'Admin',
        operatorId: currentOperator?.id,
        oldCostPrice: original?.costPrice,
        newCostPrice: updatedProduct.costPrice,
        oldPrice: original?.price,
        newPrice: updatedProduct.price,
        details: `Modificación de Registro: ${detailsList.join(' | ')}`
      });
    }

    onUpdateProduct(updatedProduct);
    setEditingProduct(null);
  };

  return (
    <div className="h-full flex flex-col p-3 bg-slate-100 overflow-y-auto space-y-3">
      
      {/* BARRA SUPERIOR ORGANIZADA EN 2 NIVELES CON DISEÑO RESPONSIVO */}
      <div className="bg-white px-2.5 py-2 rounded-xl border border-slate-200 shrink-0">
        <div className="flex flex-col xl:flex-row xl:items-center gap-2">
          <div className="tool-seg shrink-0">
            <button
              type="button"
              data-active={activeInventoryTab === 'accesorio'}
              onClick={() => setActiveInventoryTab('accesorio')}
            >
              <Headphones className="w-3.5 h-3.5" />
              Accesorios
            </button>
            <button
              type="button"
              data-active={activeInventoryTab === 'equipo'}
              onClick={() => setActiveInventoryTab('equipo')}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Equipos
            </button>
          </div>

          <div className="relative flex-1 min-w-[12rem] max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Nombre, código o IMEI"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="tool-search"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
              >
                ✕
              </button>
            )}
          </div>

          <div className="tool-row xl:ml-auto">
            {canManageCatalog && (
              <button type="button" onClick={handleOpenNuevoProducto} className="tool-btn tool-btn-primary">
                <PlusCircle className="w-3.5 h-3.5" />
                Nuevo
              </button>
            )}
            {canManageCatalog && (
              <button type="button" onClick={() => setLoteKind(activeInventoryTab)} className="tool-btn">
                <Package className="w-3.5 h-3.5" />
                Paquete
              </button>
            )}
            <button type="button" onClick={() => setIsPrintModalOpen(true)} className="tool-btn">
              <Printer className="w-3.5 h-3.5" />
              Reporte
            </button>
            <button type="button" onClick={() => setIsMovementsModalOpen(true)} className="tool-btn">
              <History className="w-3.5 h-3.5" />
              Historial
              {inventoryMovements && inventoryMovements.length > 0 && (
                <span className="text-[10px] text-slate-500">{inventoryMovements.length}</span>
              )}
            </button>
            {activeInventoryTab === 'equipo' && (
              <button
                type="button"
                onClick={() => setIsImeiCountOpen(true)}
                className="tool-btn"
              >
                <ScanSearch className="w-3.5 h-3.5" />
                IMEI
              </button>
            )}
            {normalizeRole(currentOperator?.role) !== 'cashier' && (
              <button type="button" onClick={() => setIsKardexOpen(true)} className="tool-btn">
                <RotateCcw className="w-3.5 h-3.5" />
                Sucursales
              </button>
            )}
          </div>
        </div>
      </div>

      {orphanImeiCount > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 shadow-sm shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-start gap-3">
            <div className="flex items-start gap-2.5 flex-1 min-w-0">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold text-amber-950">
                  {orphanImeiCount} IMEI{orphanImeiCount === 1 ? '' : 's'} sin sucursal
                </p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {orphanProducts.slice(0, 6).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setActiveInventoryTab('equipo');
                        setViewingImeisProduct(p);
                        setImeiSearchQuery('');
                      }}
                      className="px-2 py-1 bg-white border border-amber-300 rounded-lg text-[10px] font-extrabold text-amber-950 hover:bg-amber-100 cursor-pointer"
                    >
                      {p.name} · {unmappedImeis(p).length}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeInventoryTab === 'equipo' && (
        <div className={`rounded-2xl px-4 py-3 shadow-sm shrink-0 border ${
          equipmentAudit.imeisSealed
            ? 'bg-emerald-50 border-emerald-200'
            : 'bg-white border-slate-200'
        }`}>
          <div className="flex flex-col lg:flex-row lg:items-start gap-3">
            <div className="flex-1 min-w-0">
              <p className={`text-xs font-semibold ${equipmentAudit.imeisSealed ? 'text-emerald-950' : 'text-slate-900'}`}>
                {equipmentAudit.imeisSealed
                  ? 'IMEI en orden'
                  : 'Descuadres'}
              </p>
              <div className="flex flex-wrap gap-1.5 mt-2">
                <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-800">
                  Matriz {equipmentAudit.totals['b-matriz']}
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[10px] font-extrabold text-slate-800">
                  Huatabampo {equipmentAudit.totals['b-huatabampo']}
                </span>
                {equipmentAudit.unassigned > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-amber-100 border border-amber-300 text-[10px] font-extrabold text-amber-950">
                    Sin sucursal {equipmentAudit.unassigned} · humano
                  </span>
                )}
                {equipmentAudit.soldListed > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-rose-100 border border-rose-200 text-[10px] font-extrabold text-rose-900">
                    Vendidos aún listados {equipmentAudit.soldListed} · sistema
                  </span>
                )}
                {equipmentAudit.duplicates > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-orange-100 border border-orange-200 text-[10px] font-extrabold text-orange-950">
                    Duplicados {equipmentAudit.duplicates} · humano
                  </span>
                )}
                {equipmentAudit.stockMismatches > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-300 text-[10px] font-extrabold text-slate-800">
                    Conteo ≠ IMEI {equipmentAudit.stockMismatches} · sistema
                  </span>
                )}
              </div>
              {equipmentAudit.issues.filter((i) => i.kind !== 'unassigned').slice(0, 4).length > 0 && (
                <ul className="mt-2 space-y-1">
                  {equipmentAudit.issues
                    .filter((i) => i.kind !== 'unassigned')
                    .slice(0, 4)
                    .map((issue, idx) => (
                      <li key={`${issue.kind}-${issue.imei || issue.productId}-${idx}`} className="text-[11px] font-semibold text-slate-700">
                        <span className={`mr-1 uppercase text-[9px] font-black ${
                          issue.origin === 'humano' ? 'text-amber-800' : 'text-rose-800'
                        }`}>
                          {issue.origin}
                        </span>
                        {issue.detail}
                      </li>
                    ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 shrink-0">
              {equipmentAudit.soldListed > 0 && (
                <button
                  type="button"
                  onClick={handlePurgeSoldListed}
                  className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-[11px] font-extrabold cursor-pointer"
                >
                  Quitar ya vendidos
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsKardexOpen(true)}
                className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl text-[11px] font-extrabold cursor-pointer"
              >
                Comparar kardex
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VISTA TABLA GENERAL DE INVENTARIO */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex-1 flex flex-col">
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900 text-white font-bold text-xs tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="p-3 w-32">1. CÓDIGO</th>
                  <th className="p-3">2. PRODUCTO</th>
                  {activeInventoryTab === 'equipo' && (
                    <th className="p-3 w-40 text-left bg-blue-950 text-amber-300">IMEI</th>
                  )}
                  <th className="p-3 text-right w-32">3. PRECIO INICIAL</th>
                  <th className="p-3 text-right w-32">4. PRECIO FINAL</th>
                  <th className="p-3 text-center w-32 bg-blue-950 border-l border-slate-800">
                    <div className="flex flex-col items-center justify-center gap-0.5">
                      <div className="flex items-center justify-center gap-1.5">
                        <span>MATRIZ</span>
                        {activeInventoryTab === 'equipo' && (
                          <span className="text-amber-300 font-black tabular-nums">{equipmentAudit.totals['b-matriz']}</span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenPrintModalForBranch('b-matriz');
                          }}
                          className="p-1 hover:bg-blue-800 text-blue-300 hover:text-amber-300 rounded transition-all cursor-pointer"
                          title="Imprimir inventario exclusivo de Matriz"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {activeInventoryTab === 'equipo' && (
                        <span className="text-[9px] font-extrabold text-blue-200 uppercase tracking-wide">
                          total {equipmentAudit.totals['b-matriz'] + equipmentAudit.totals['b-huatabampo']} equipos
                        </span>
                      )}
                    </div>
                  </th>
                  <th className="p-3 text-center w-32 bg-purple-950 border-r border-slate-800">
                    <div className="flex items-center justify-center gap-1.5">
                      <span>HUATABAMPO</span>
                      {activeInventoryTab === 'equipo' && (
                        <span className="text-amber-300 font-black tabular-nums">{equipmentAudit.totals['b-huatabampo']}</span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenPrintModalForBranch('b-huatabampo');
                        }}
                        className="p-1 hover:bg-purple-800 text-purple-300 hover:text-amber-300 rounded transition-all cursor-pointer"
                        title="Imprimir inventario exclusivo de Sucursal Huatabampo"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </th>
                  <th className="p-3 text-center w-24">TOTAL STOCK</th>
                  <th className="p-3 text-center w-28">ACCIONES</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={activeInventoryTab === 'equipo' ? 9 : 8} className="p-12 text-center text-slate-400">
                      No hay productos en el inventario de {activeInventoryTab}s.
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((p) => {
                    const matrizQty = getBranchStock(p, 'b-matriz');
                    const huatabampoQty = getBranchStock(p, 'b-huatabampo');
                    const totalQty = matrizQty + huatabampoQty;

                    const isTypeEquipo = (p.inventoryType || (p.category === 'equipo_credito' ? 'equipo' : 'accesorio')) === 'equipo';

                    return (
                      <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                        
                        {/* 1. Código */}
                        <td className="p-3 font-mono font-extrabold text-blue-700 bg-slate-50/50">
                          {p.code}
                        </td>

                        {/* 2. Producto */}
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            <span className={`p-1.5 rounded-lg shrink-0 ${
                              isTypeEquipo ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-700'
                            }`}>
                              {isTypeEquipo ? <Smartphone className="w-3.5 h-3.5" /> : <Headphones className="w-3.5 h-3.5" />}
                            </span>
                            <div>
                              <span className="font-bold text-slate-900 block">{p.name}</span>
                              <span className="text-[10px] text-slate-400 font-medium uppercase">
                                {isTypeEquipo ? 'Equipo Celular' : 'Accesorio'}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Column for IMEI (only on Equipos tab) */}
                        {activeInventoryTab === 'equipo' && (
                          <td className="p-3 font-mono font-bold text-xs bg-blue-50/30">
                            {(() => {
                              const grouped = imeisGroupedByBranch(p);
                              const loose = unmappedImeis(p);
                              const imeiList = [
                                ...grouped['b-matriz'],
                                ...grouped['b-navojoa'],
                                ...grouped['b-huatabampo'],
                                ...loose
                              ];

                              if (imeiList.length === 0) {
                                return <span className="text-slate-300 italic font-normal">Sin IMEI</span>;
                              }

                              const locLabel = loose.length
                                ? `MTZ ${grouped['b-matriz'].length} · HUA ${grouped['b-huatabampo'].length} · sin sucursal ${loose.length}`
                                : `MTZ ${grouped['b-matriz'].length} · HUA ${grouped['b-huatabampo'].length}`;

                              if (imeiList.length === 1) {
                                const isLoose = loose.length === 1;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isLoose) {
                                        setViewingImeisProduct(p);
                                        setImeiSearchQuery('');
                                        return;
                                      }
                                      setTraceInitialImei(imeiList[0]);
                                      setIsImeiTraceOpen(true);
                                    }}
                                    className="text-left"
                                    title={isLoose ? 'Asignar este IMEI a una sucursal' : 'Ver trazado de este IMEI'}
                                  >
                                    <span className={`px-2 py-0.5 rounded border ${
                                      isLoose
                                        ? 'bg-amber-100 text-amber-950 border-amber-300'
                                        : 'bg-blue-100 text-blue-900 border-blue-200'
                                    }`}>
                                      {imeiList[0]}
                                    </span>
                                    <span className={`block text-[10px] font-sans font-bold mt-0.5 ${
                                      isLoose ? 'text-amber-700' : 'text-slate-500'
                                    }`}>{locLabel}</span>
                                  </button>
                                );
                              }

                              return (
                                <button
                                  type="button"
                                  onClick={() => setViewingImeisProduct(p)}
                                  className="inline-flex flex-col items-start gap-0.5 font-mono text-xs font-extrabold bg-amber-100 hover:bg-amber-200 text-amber-950 px-2.5 py-1 rounded-lg border border-amber-300 transition-all cursor-pointer shadow-2xs"
                                  title="Haz clic para ver la lista completa de IMEIs por sucursal"
                                >
                                  <span className="inline-flex items-center gap-1.5">
                                    <Smartphone className="w-3.5 h-3.5 text-amber-700" />
                                    <span>{imeiList.length} IMEIs</span>
                                  </span>
                                  <span className="font-sans text-[10px] font-bold">{locLabel}</span>
                                </button>
                              );
                            })()}
                          </td>
                        )}

                        {/* 3. Precio Inicial (Costo) */}
                        <td className="p-3 text-right font-semibold text-slate-600 font-mono">
                          {p.costPrice ? `$${p.costPrice.toFixed(2)}` : <span className="text-slate-300">$0.00</span>}
                        </td>

                        {/* 4. Precio Final (Venta) */}
                        <td className="p-3 text-right font-black text-slate-900 font-mono text-sm">
                          {p.price > 0 ? `$${p.price.toFixed(2)}` : <span className="text-slate-400 font-normal">Variable</span>}
                        </td>

                        {/* 5. Cantidad Matriz */}
                        <td className="p-3 text-center bg-blue-50/30 border-l border-slate-100">
                          <span className={`inline-block px-2.5 py-1 rounded-md font-black text-xs font-mono ${
                            matrizQty < 3 ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-900'
                          }`}>
                            {matrizQty}
                          </span>
                        </td>

                        {/* 5. Cantidad Huatabampo */}
                        <td className="p-3 text-center bg-purple-50/30 border-r border-slate-100">
                          <span className={`inline-block px-2.5 py-1 rounded-md font-black text-xs font-mono ${
                            huatabampoQty < 3 ? 'bg-red-100 text-red-700' : 'bg-purple-100 text-purple-900'
                          }`}>
                            {huatabampoQty}
                          </span>
                        </td>

                        {/* Total Stock */}
                        <td className="p-3 text-center">
                          <span className="px-3 py-1 rounded-full bg-slate-900 text-white font-black text-xs font-mono">
                            {totalQty}
                          </span>
                        </td>

                        <td className="p-2 text-center">
                          <button
                            type="button"
                            onClick={() => setActionsProduct(p)}
                            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-extrabold cursor-pointer shadow-2xs"
                            title={`Acciones de ${p.name}`}
                          >
                            <MoreHorizontal className="w-4 h-4" />
                            <span>Acciones</span>
                          </button>
                        </td>

                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

      {/* VENTANA EMERGENTE 1: INGRESAR (MODELO, CANTIDAD Y SUCURSAL) */}
      {isIngresarModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-visible animate-in fade-in zoom-in-95 duration-150">
            
            <div className={`flex items-center justify-between px-6 py-4 text-white rounded-t-2xl ${activeInventoryTab === 'equipo' ? 'bg-blue-900' : 'bg-emerald-800'}`}>
              <div className="flex items-center gap-2">
                <PlusCircle className="w-5 h-5 text-emerald-300" />
                <h3 className="font-extrabold text-base">
                  {activeInventoryTab === 'equipo' ? 'Ingresar Equipo Celular' : 'Ingresar Accesorio'}
                </h3>
              </div>
              <button onClick={() => setIsIngresarModalOpen(false)} className="text-emerald-200 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmIngresar} className="p-6 space-y-4">
              
              {!ingresarProductLocked && (
                <div className="flex bg-slate-100 p-1 rounded-xl gap-1 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setIngresarMode('existente')}
                    className={`flex-1 py-2 text-xs font-extrabold rounded-lg transition-all cursor-pointer ${
                      ingresarMode === 'existente'
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {activeInventoryTab === 'equipo' ? 'Modelo de Equipo Existente' : 'Accesorio Existente'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngresarMode('nuevo')}
                    className={`flex-1 py-2 text-xs font-extrabold rounded-lg transition-all cursor-pointer ${
                      ingresarMode === 'nuevo'
                        ? activeInventoryTab === 'equipo' ? 'bg-blue-800 text-white shadow-xs' : 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {activeInventoryTab === 'equipo' ? '+ Registrar Nuevo Modelo de Equipo' : '+ Registrar Nuevo Accesorio'}
                  </button>
                </div>
              )}

              {ingresarMode === 'existente' ? (
                <>
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 mb-1">
                      {activeInventoryTab === 'equipo' ? 'Modelo de Equipo:' : 'Accesorio:'}
                    </label>
                    {ingresarProductLocked && ingresarSelectedProdId ? (
                      renderLockedProductCard(ingresarSelectedProdId, 'emerald')
                    ) : (
                      <ProductSearchSelect
                        products={tabProducts}
                        value={ingresarSelectedProdId}
                        onChange={setIngresarSelectedProdId}
                        autoFocus
                        placeholder={
                          activeInventoryTab === 'equipo'
                            ? 'Escribe el modelo o unas letras…'
                            : 'Escribe el accesorio o unas letras…'
                        }
                        emptyLabel={
                          activeInventoryTab === 'equipo'
                            ? 'No hay modelos de equipo registrados'
                            : 'No hay accesorios registrados'
                        }
                        focusClassName="focus:ring-2 focus:ring-emerald-600"
                      />
                    )}
                  </div>
                </>
              ) : activeInventoryTab === 'equipo' ? (
                <>
                  {/* Campos para Nuevo Equipo Celular */}
                  <div className="space-y-3 p-3 bg-blue-50/50 border border-blue-200 rounded-xl">
                    <div>
                      <label className="block text-[11px] font-extrabold text-blue-950 mb-1">Modelo del Equipo *</label>
                      <input
                        type="text"
                        required
                        placeholder="Ej. Samsung Galaxy A54 128GB"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white focus:ring-2 focus:ring-blue-600 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[11px] font-extrabold text-blue-950">Código Interno</label>
                          {newCode.trim() && (
                            (() => {
                              const dup = checkDuplicateCode(newCode);
                              return dup.isDuplicate ? (
                                <span className="text-[10px] font-extrabold text-rose-600 flex items-center gap-0.5">
                                  <AlertCircle className="w-3 h-3" /> Duplicado
                                </span>
                              ) : (
                                <span className="text-[10px] font-extrabold text-emerald-600 flex items-center gap-0.5">
                                  <Check className="w-3 h-3" /> Disponible
                                </span>
                              );
                            })()
                          )}
                        </div>
                        <input
                          type="text"
                          placeholder="Ej. EQ-SAMA54 (Opcional)"
                          value={newCode}
                          onChange={(e) => setNewCode(e.target.value)}
                          className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-bold uppercase transition-all ${
                            newCode.trim() && checkDuplicateCode(newCode).isDuplicate
                              ? 'border-rose-500 bg-rose-50/60 text-rose-950 focus:ring-2 focus:ring-rose-500'
                              : newCode.trim()
                              ? 'border-emerald-500 bg-emerald-50/40 text-emerald-950 focus:ring-2 focus:ring-emerald-500'
                              : 'border-slate-300 bg-white focus:ring-2 focus:ring-blue-500'
                          }`}
                        />
                        {newCode.trim() && checkDuplicateCode(newCode).isDuplicate && (
                          <div className="mt-1 p-1.5 bg-rose-100 border border-rose-300 rounded-lg text-[10px] font-bold text-rose-800 flex items-start gap-1">
                            <Ban className="w-3 h-3 text-rose-600 shrink-0 mt-0.5" />
                            <span>Código en uso por "{checkDuplicateCode(newCode).conflictingProduct?.name}"</span>
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] font-extrabold text-blue-950 mb-1">Precio Inicial (Costo)</label>
                        <input
                          type="number"
                          step="0.01"
                          placeholder="$0.00"
                          value={newCostPrice}
                          onChange={(e) => setNewCostPrice(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-extrabold text-blue-950 mb-1">Precio Final (Venta)</label>
                        <input
                          type="number"
                          step="0.01"
                          placeholder="$0.00"
                          value={newPrice}
                          onChange={(e) => setNewPrice(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-extrabold text-blue-950 mb-1">
                        Proveedor (Información Adicional):
                      </label>
                      <input
                        type="text"
                        placeholder="Ej. Distribuidor Celular Telcel / Macropay"
                        value={newSupplier}
                        onChange={(e) => setNewSupplier(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold bg-white focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Campos para Nuevo Accesorio */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] font-extrabold text-slate-700">Código *</label>
                        {newCode.trim() && (
                          (() => {
                            const dup = checkDuplicateCode(newCode);
                            return dup.isDuplicate ? (
                              <span className="text-[10px] font-extrabold text-rose-600 flex items-center gap-0.5">
                                <AlertCircle className="w-3 h-3" /> Duplicado
                              </span>
                            ) : (
                              <span className="text-[10px] font-extrabold text-emerald-600 flex items-center gap-0.5">
                                <Check className="w-3 h-3" /> Disponible
                              </span>
                            );
                          })()
                        )}
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="Ej. AUDI-01"
                        value={newCode}
                        onChange={(e) => setNewCode(e.target.value)}
                        className={`w-full px-2.5 py-1.5 border rounded-lg text-xs font-bold uppercase transition-all ${
                          newCode.trim() && checkDuplicateCode(newCode).isDuplicate
                            ? 'border-rose-500 bg-rose-50/60 text-rose-950 focus:ring-2 focus:ring-rose-500'
                            : newCode.trim()
                            ? 'border-emerald-500 bg-emerald-50/40 text-emerald-950 focus:ring-2 focus:ring-emerald-500'
                            : 'border-slate-300 focus:ring-2 focus:ring-emerald-600'
                        }`}
                      />
                      {newCode.trim() && checkDuplicateCode(newCode).isDuplicate && (
                        <div className="mt-1 p-1.5 bg-rose-100 border border-rose-300 rounded-lg text-[10px] font-bold text-rose-800 flex items-start gap-1">
                          <Ban className="w-3 h-3 text-rose-600 shrink-0 mt-0.5" />
                          <span>Ya asignado a: "{checkDuplicateCode(newCode).conflictingProduct?.name}"</span>
                        </div>
                      )}
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Nombre / Modelo *</label>
                      <input
                        type="text"
                        required
                        placeholder="Ej. Audífonos Gamer X"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Precio Inicial (Costo)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="$0.00"
                        value={newCostPrice}
                        onChange={(e) => setNewCostPrice(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Precio Final (Venta)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="$0.00"
                        value={newPrice}
                        onChange={(e) => setNewPrice(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Proveedor (Información Adicional):
                    </label>
                    <input
                      type="text"
                      placeholder="Ej. Mayorista Accesorios MX"
                      value={newSupplier}
                      onChange={(e) => setNewSupplier(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
                    />
                  </div>
                </>
              )}

              {/* Sucursal que se agrega & Cantidad */}
              <div className="grid grid-cols-2 gap-3 p-3 bg-emerald-50/50 border border-emerald-100 rounded-xl">
                <div>
                  <label className="block text-xs font-extrabold text-slate-700 mb-1">
                    Sucursal que ingresa:
                  </label>
                  <select
                    value={ingresarBranchId}
                    onChange={(e) => setIngresarBranchId(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 bg-white"
                  >
                    <option value="">Seleccionar destino…</option>
                    {ingresoBranches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-slate-700 mb-1">
                    Cantidad a Ingresar:
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="Cantidad"
                    value={ingresarQuantity}
                    onChange={(e) => setIngresarQuantity(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-black text-slate-900 focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsIngresarModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  {activeInventoryTab === 'equipo' ? 'Capturar IMEIs' : 'Revisar ingreso'}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE 2: TRANSFERIR (SUC ORIGEN, SUC DESTINO, MODELO Y CANTIDAD) */}
      {isTransferModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-visible animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-blue-900 text-white">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5 text-blue-300" />
                <h3 className="font-extrabold text-base">
                  {activeInventoryTab === 'equipo' ? 'Transferencia de Equipos Celulares' : 'Transferencia de Accesorios'}
                </h3>
              </div>
              <button onClick={() => setIsTransferModalOpen(false)} className="text-blue-200 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmTransfer} className="p-6 space-y-4">
              
              {/* Modelo / Producto */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  {activeInventoryTab === 'equipo' ? 'Modelo de Equipo:' : 'Accesorio:'}
                </label>
                {transferSelectedProdId ? (
                  renderLockedProductCard(transferSelectedProdId, 'blue')
                ) : (
                  <ProductSearchSelect
                    products={tabProducts}
                    value={transferSelectedProdId}
                    onChange={setTransferSelectedProdId}
                    autoFocus
                    placeholder={
                      activeInventoryTab === 'equipo'
                        ? 'Escribe el modelo o elige de la lista…'
                        : 'Escribe el accesorio o elige de la lista…'
                    }
                    emptyLabel="No hay elementos disponibles para transferir"
                    focusClassName="focus:ring-2 focus:ring-blue-600"
                  />
                )}
              </div>

              {/* Suc Origen y Suc Destino */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-slate-700 mb-1">
                    Sucursal Origen:
                  </label>
                  <select
                    value={fromBranchId}
                    onChange={(e) => setFromBranchId(e.target.value)}
                    required
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 bg-white"
                  >
                    <option value="">Seleccionar origen…</option>
                    {ACTIVE_BRANCHES.map(b => {
                      const prod = products.find(p => p.id === transferSelectedProdId);
                      const qtyInB = prod ? getBranchStock(prod, b.id) : 0;
                      return (
                        <option key={b.id} value={b.id}>
                          {b.name} ({qtyInB} pzs)
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-slate-700 mb-1">
                    Sucursal Destino:
                  </label>
                  <select
                    value={toBranchId}
                    onChange={(e) => setToBranchId(e.target.value)}
                    required
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 bg-white"
                  >
                    <option value="">Seleccionar destino…</option>
                    {ACTIVE_BRANCHES.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Cantidad */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  Cantidad a Transferir:
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  placeholder="Cantidad"
                  value={transferQuantity}
                  onChange={(e) => setTransferQuantity(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-base font-extrabold text-slate-900 focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsTransferModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  Confirmar Transferencia
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE 3: AJUSTAR (MODELO, CANTIDAD, UBICACIÓN/SUCURSAL Y MOTIVO DE MERMA) */}
      {isAjustarModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-visible animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-amber-700 text-white">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-amber-200" />
                <h3 className="font-extrabold text-base">
                  {activeInventoryTab === 'equipo' ? 'Ajuste de Equipos Celulares / Mermas' : 'Ajuste de Accesorios / Mermas'}
                </h3>
              </div>
              <button onClick={() => setIsAjustarModalOpen(false)} className="text-amber-200 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmAjustar} className="p-6 space-y-4">
              
              {/* Modelo / Producto */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  {activeInventoryTab === 'equipo' ? 'Modelo de Equipo a Ajustar:' : 'Accesorio a Ajustar:'}
                </label>
                {ajustarSelectedProdId ? (
                  renderLockedProductCard(ajustarSelectedProdId, 'amber')
                ) : (
                  <ProductSearchSelect
                    products={tabProducts}
                    value={ajustarSelectedProdId}
                    onChange={setAjustarSelectedProdId}
                    autoFocus
                    placeholder={
                      activeInventoryTab === 'equipo'
                        ? 'Escribe el modelo o elige de la lista…'
                        : 'Escribe el accesorio o elige de la lista…'
                    }
                    emptyLabel="No hay elementos disponibles para ajustar"
                    focusClassName="focus:ring-2 focus:ring-amber-600"
                  />
                )}
              </div>

              {/* Ubicación / Sucursal */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  Ubicación / Sucursal:
                </label>
                <select
                  value={ajustarBranchId}
                  onChange={(e) => setAjustarBranchId(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 bg-white"
                >
                  <option value="">Seleccionar sucursal…</option>
                  {ACTIVE_BRANCHES.map(b => {
                    const prod = products.find(p => p.id === ajustarSelectedProdId);
                    const qtyInB = prod ? getBranchStock(prod, b.id) : 0;
                    return (
                      <option key={b.id} value={b.id}>
                        {b.name} (Stock actual: {qtyInB} pzs)
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Accion: merma, suma o conteo físico */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setAjustarAction('merma')}
                  className={`p-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                    ajustarAction === 'merma'
                      ? 'bg-red-700 text-white border-red-700 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 text-amber-300" />
                  - Descontar Merma
                </button>

                <button
                  type="button"
                  onClick={() => setAjustarAction('incremento')}
                  className={`p-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                    ajustarAction === 'incremento'
                      ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <PlusCircle className="w-4 h-4 text-emerald-200" />
                  + Sumar Corrección
                </button>

                <button
                  type="button"
                  onClick={() => setAjustarAction('conteo')}
                  className={`p-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                    ajustarAction === 'conteo'
                      ? 'bg-amber-800 text-white border-amber-800 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Dejar en (conteo)
                </button>
              </div>
              {!ajustarAction && (
                <p className="text-[11px] font-semibold text-amber-800 -mt-2">
                  Si el físico es 763, use Dejar en 763. Sumar 763 agrega piezas de más.
                </p>
              )}

              {/* Cantidad & Motivo */}
              <div className="space-y-3 p-3 bg-amber-50/60 border border-amber-200 rounded-xl">
                <div>
                  <label className="block text-xs font-extrabold text-amber-950 mb-1">
                    {ajustarAction === 'conteo' ? 'Piezas que hay en físico:' : 'Cantidad a Ajustar:'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="Cantidad"
                    value={ajustarQuantity}
                    onChange={(e) => setAjustarQuantity(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-base font-extrabold text-slate-900 focus:ring-2 focus:ring-amber-600 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-amber-950 mb-1">
                    Motivo / Razón del Ajuste:
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. Producto dañado, robo, diferencia en físico..."
                    value={ajustarReason}
                    onChange={(e) => setAjustarReason(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-amber-600 bg-white"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAjustarModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  Aplicar Ajuste
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE 4: CAMBIAR PRECIOS (COSTO DE COMPRA Y PRECIO DE VENTA) */}
      {isPriceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-visible animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-indigo-900 text-white">
              <div className="flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-amber-300" />
                <h3 className="font-extrabold text-base">
                  {activeInventoryTab === 'equipo' ? 'Modificar Precios de Equipos Celulares' : 'Modificar Precios de Accesorios'}
                </h3>
              </div>
              <button onClick={() => setIsPriceModalOpen(false)} className="text-indigo-200 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmPriceChange} className="p-6 space-y-4">
              
              {/* Producto fijado desde Acciones / Info */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  {activeInventoryTab === 'equipo' ? 'Modelo de Equipo:' : 'Accesorio:'}
                </label>
                {priceSelectedProdId ? (
                  renderLockedProductCard(priceSelectedProdId, 'indigo')
                ) : (
                  <ProductSearchSelect
                    products={tabProducts}
                    value={priceSelectedProdId}
                    onChange={handleSelectProductForPriceChange}
                    autoFocus
                    placeholder={
                      activeInventoryTab === 'equipo'
                        ? 'Escribe el modelo o elige de la lista…'
                        : 'Escribe el accesorio o elige de la lista…'
                    }
                    emptyLabel="No hay artículos disponibles"
                    focusClassName="focus:ring-2 focus:ring-indigo-600"
                  />
                )}
              </div>

              {/* Formulario de Precios */}
              <div className="space-y-3 p-4 bg-indigo-50/50 border border-indigo-100 rounded-xl">
                <div>
                  <label className="block text-xs font-extrabold text-slate-800 mb-1">
                    Precio Inicial (Costo de Compra):
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-extrabold">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      disabled={!priceSelectedProdId}
                      value={editCostPrice}
                      onChange={(e) => setEditCostPrice(e.target.value)}
                      className="w-full pl-7 pr-3 py-2 border border-slate-300 rounded-xl text-sm font-black text-slate-900 focus:ring-2 focus:ring-indigo-600 bg-white disabled:bg-slate-100 disabled:text-slate-400"
                      placeholder={priceSelectedProdId ? '0.00' : 'Selecciona un artículo'}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-slate-800 mb-1">
                    Precio Final (Precio de Venta):
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-extrabold">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      disabled={!priceSelectedProdId}
                      value={editSalePrice}
                      onChange={(e) => setEditSalePrice(e.target.value)}
                      className="w-full pl-7 pr-3 py-2 border border-slate-300 rounded-xl text-sm font-black text-slate-900 focus:ring-2 focus:ring-indigo-600 bg-white disabled:bg-slate-100 disabled:text-slate-400"
                      placeholder={priceSelectedProdId ? '0.00' : 'Selecciona un artículo'}
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsPriceModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  Guardar Precios
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE: ACCIONES DEL ARTÍCULO */}
      {actionsProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={closeProductPanels}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 bg-slate-900 text-white">
              <div className="min-w-0">
                <h3 className="font-extrabold text-sm">Acciones</h3>
                <p className="text-[11px] text-slate-300 font-semibold truncate">
                  {actionsProduct.code} · {actionsProduct.name}
                </p>
              </div>
              <button
                type="button"
                onClick={closeProductPanels}
                className="text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {canReceive && (
                  <button
                    type="button"
                    onClick={() => handleOpenIngresarForProduct(actionsProduct.id)}
                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenTransfer(actionsProduct.id)}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Transferir
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenAjustar(actionsProduct.id)}
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Ajustar
                </button>
                {canManageCatalog && (
                  <button
                    type="button"
                    onClick={() => handleOpenPriceModal(actionsProduct.id)}
                    className="flex items-center justify-center gap-1.5 px-3 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    Precios
                  </button>
                )}
              </div>

              {actionsProduct.category !== 'recarga' && actionsProduct.category !== 'servicio' && (actionsProduct.code || '').trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setLabelTargetProduct(actionsProduct);
                    closeProductPanels();
                    setIsLabelsModalOpen(true);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-[#0047AB]/10 hover:bg-[#0047AB] text-[#0047AB] hover:text-white font-extrabold rounded-xl text-xs cursor-pointer border border-[#0047AB]/30 transition-all"
                >
                  <Tag className="w-3.5 h-3.5" />
                  Etiquetas
                </button>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = actionsProduct;
                    closeProductPanels();
                    setEditingProduct(target);
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-amber-100 hover:bg-amber-500 text-amber-950 hover:text-white font-extrabold rounded-xl text-xs cursor-pointer border border-amber-200 transition-all"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Modificar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = actionsProduct;
                    setActionsProduct(null);
                    setInfoProduct(target);
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-800 text-slate-800 hover:text-white font-extrabold rounded-xl text-xs cursor-pointer border border-slate-200 transition-all"
                >
                  <Info className="w-3.5 h-3.5" />
                  Info
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE 5: DETALLES E INFORMACIÓN ADICIONAL (PROVEEDOR, IMEI, PRECIOS Y STOCK) */}
      {infoProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white">
              <div className="flex items-center gap-2">
                <Info className="w-5 h-5 text-amber-400" />
                <h3 className="font-extrabold text-base">Información del Artículo</h3>
              </div>
              <button onClick={() => setInfoProduct(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Encabezado con Código y Nombre */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-black text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    {infoProduct.code}
                  </span>
                  <span className="uppercase text-[10px] font-extrabold px-2 py-0.5 bg-slate-200 text-slate-800 rounded-full">
                    {infoProduct.category === 'equipo_credito' || infoProduct.inventoryType === 'equipo' ? 'Equipo Celular' : 'Accesorio'}
                  </span>
                </div>
                <h4 className="font-black text-slate-900 text-sm pt-1">{infoProduct.name}</h4>
              </div>

              {/* IMEI del equipo */}
              {(infoProduct.imeiList?.length || infoProduct.imei || infoProduct.inventoryType === 'equipo' || infoProduct.category === 'equipo_credito') && (
                <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold text-blue-900 uppercase tracking-wider block">
                      IMEIs del Equipo ({(infoProduct.imeiList && infoProduct.imeiList.length > 0) ? infoProduct.imeiList.length : (infoProduct.imei ? 1 : 0)} registrados):
                    </span>
                    {infoProduct.imeiList && infoProduct.imeiList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setViewingImeisProduct(infoProduct);
                          closeProductPanels();
                        }}
                        className="text-[10px] font-extrabold text-blue-700 hover:underline cursor-pointer"
                      >
                        Ver todos ({infoProduct.imeiList.length}) →
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                    {(infoProduct.imeiList && infoProduct.imeiList.length > 0
                      ? infoProduct.imeiList
                      : (infoProduct.imei ? [infoProduct.imei] : [])
                    ).map((imei, idx) => (
                      <span key={idx} className="font-mono font-bold text-xs bg-white text-blue-950 px-2 py-1 rounded border border-blue-200 shadow-2xs">
                        #{idx + 1}: {imei}
                      </span>
                    ))}
                    {(!infoProduct.imeiList?.length && !infoProduct.imei) && (
                      <span className="text-slate-400 italic">Sin IMEIs registrados</span>
                    )}
                  </div>
                </div>
              )}

              {/* Proveedor / Información Adicional */}
              <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl space-y-1">
                <span className="text-[10px] font-extrabold text-amber-900 uppercase tracking-wider block">Proveedor (Información Adicional):</span>
                <span className="font-bold text-slate-900 block text-xs">
                  {infoProduct.supplier || 'No especificado'}
                </span>
              </div>

              {/* Precios */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-slate-100 rounded-xl border border-slate-200">
                  <span className="text-[10px] font-extrabold text-slate-500 uppercase block">Precio Inicial (Costo):</span>
                  <span className="font-mono font-black text-sm text-slate-800">
                    {infoProduct.costPrice ? `$${infoProduct.costPrice.toFixed(2)}` : '$0.00'}
                  </span>
                </div>
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                  <span className="text-[10px] font-extrabold text-emerald-800 uppercase block">Precio Final (Venta):</span>
                  <span className="font-mono font-black text-sm text-emerald-900">
                    {infoProduct.price ? `$${infoProduct.price.toFixed(2)}` : '$0.00'}
                  </span>
                </div>
              </div>

              {/* Stock por Sucursal */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <span className="text-[10px] font-extrabold text-slate-500 uppercase block">Stock en Sucursales:</span>
                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="p-1.5 bg-blue-100/50 rounded-lg">
                    <span className="text-[10px] font-bold text-blue-900 block">Matriz</span>
                    <span className="font-black font-mono text-xs text-blue-950">{getBranchStock(infoProduct, 'b-matriz')}</span>
                  </div>
                  <div className="p-1.5 bg-purple-100/50 rounded-lg">
                    <span className="text-[10px] font-bold text-purple-900 block">Huatabampo</span>
                    <span className="font-black font-mono text-xs text-purple-950">{getBranchStock(infoProduct, 'b-huatabampo')}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {canReceive && (
                  <button
                    type="button"
                    onClick={() => handleOpenIngresarForProduct(infoProduct.id)}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenTransfer(infoProduct.id)}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Transferir
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenAjustar(infoProduct.id)}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Ajustar
                </button>
                {canManageCatalog && (
                  <button
                    type="button"
                    onClick={() => handleOpenPriceModal(infoProduct.id)}
                    className="flex items-center justify-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    Precios
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                {canManageCatalog ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = infoProduct;
                      closeProductPanels();
                      setEditingProduct(target);
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl text-xs shadow-sm cursor-pointer transition-all"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Modificar Datos</span>
                  </button>
                ) : (
                  <span className="text-[10px] font-semibold text-slate-500">
                    {canReceive ? 'Puede agregar piezas, traspasar y ajustar.' : 'Puede corroborar, traspasar y ajustar.'} Queda registrado en el historial.
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setInfoProduct(null)}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-extrabold cursor-pointer"
                >
                  Cerrar
                </button>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE: CAPTURAR IMEIS AL REGISTRAR EQUIPOS */}
      {isImeiCaptureModalOpen && pendingEquipmentData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 my-8">
            
            <div className="flex items-center justify-between px-6 py-4 bg-amber-500 text-slate-950">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-slate-950 fill-amber-300" />
                <div>
                  <h3 className="font-black text-base">Captura de IMEIs - {pendingEquipmentData.name}</h3>
                  <p className="text-[11px] font-bold text-slate-900 opacity-90">
                    Cantidad: {pendingEquipmentData.qty} equipo(s) a ingresar en {ALL_BRANCHES.find(b => b.id === pendingEquipmentData.branchId)?.name || 'sucursal no seleccionada'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsImeiCaptureModalOpen(false);
                  setPendingEquipmentData(null);
                }}
                className="text-slate-900 hover:text-slate-950 p-1 rounded-lg hover:bg-amber-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCapturedImeis} className="p-6 space-y-4">
              
              {/* Banner General de Alerta si hay duplicados detectados */}
              {(() => {
                let batchDupCount = 0;
                let sysDupCount = 0;

                imeiInputs.forEach((im, idx) => {
                  const clean = im.trim().toUpperCase();
                  if (clean) {
                    const chk = checkDuplicateImei(clean, imeiInputs, idx);
                    if (chk.isDuplicateInBatch) batchDupCount++;
                    if (chk.isDuplicateInSystem) sysDupCount++;
                  }
                });

                if (batchDupCount > 0 || sysDupCount > 0) {
                  return (
                    <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 text-xs flex items-start gap-2">
                      <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-rose-950">
                          IMEI duplicados
                        </p>
                        <p className="text-[11px] text-rose-800 mt-0.5">
                          {batchDupCount > 0 && `${batchDupCount} en este lote. `}
                          {sysDupCount > 0 && `${sysDupCount} ya en inventario.`}
                        </p>
                      </div>
                    </div>
                  );
                }
                return null;
              })()}

              {/* INPUTS DE IMEIS CON VALIDACIÓN EN TIEMPO REAL */}
              <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1 border border-slate-200 p-3 rounded-xl bg-slate-50">
                {Array.from({ length: pendingEquipmentData.qty }).map((_, idx) => {
                  const currentVal = imeiInputs[idx] || '';
                  const cleanVal = currentVal.trim().toUpperCase();
                  const dupCheck = cleanVal ? checkDuplicateImei(cleanVal, imeiInputs, idx) : null;
                  const hasBatchDup = dupCheck?.isDuplicateInBatch || false;
                  const hasSystemDup = dupCheck?.isDuplicateInSystem || false;
                  const digitValidation = cleanVal ? validateImeiDigits(cleanVal) : null;
                  const isDigitError = digitValidation && !digitValidation.isValid;
                  const isValidAndUnique = Boolean(digitValidation?.isValid && !hasBatchDup && !hasSystemDup);

                  return (
                    <div 
                      key={idx} 
                      className={`p-2.5 rounded-xl border transition-all ${
                        hasBatchDup || hasSystemDup || isDigitError
                          ? 'bg-rose-50/70 border-rose-300 ring-1 ring-rose-400'
                          : isValidAndUnique
                          ? 'bg-emerald-50/40 border-emerald-300'
                          : 'bg-white border-slate-200'
                      } space-y-1.5`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-20 text-[11px] font-mono font-extrabold text-slate-600 shrink-0">
                          Equipo #{idx + 1}:
                        </span>
                        <div className="relative flex-1">
                          <input
                            id={`imei-input-${idx}`}
                            type="text"
                            placeholder={`Escanee o escriba IMEI #${idx + 1} (15 dígitos)`}
                            value={imeiInputs[idx] || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setImeiInputs((prev) => {
                                const copy = [...prev];
                                copy[idx] = val;
                                return copy;
                              });
                            }}
                            onBlur={() => commitImeiInput(idx, currentVal)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitImeiInput(idx, currentVal);
                                const next = document.getElementById(`imei-input-${idx + 1}`);
                                if (next) {
                                  next.focus();
                                }
                              }
                            }}
                            className={`w-full px-3 py-2 border rounded-xl text-xs font-mono font-extrabold uppercase transition-all ${
                              hasBatchDup || hasSystemDup || isDigitError
                                ? 'border-rose-500 bg-white text-rose-950 focus:ring-2 focus:ring-rose-500'
                                : isValidAndUnique
                                ? 'border-emerald-500 bg-white text-emerald-950 focus:ring-2 focus:ring-emerald-500'
                                : 'border-slate-300 bg-white text-slate-900 focus:ring-2 focus:ring-amber-500'
                            }`}
                          />
                          {isValidAndUnique && (
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1 text-[10px] font-extrabold text-emerald-600">
                              <Check className="w-3.5 h-3.5" />
                              <span>15 dígitos (Válido)</span>
                            </div>
                          )}
                          {(hasBatchDup || hasSystemDup || isDigitError) && (
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1 text-[10px] font-extrabold text-rose-600">
                              <AlertCircle className="w-3.5 h-3.5" />
                              {cleanVal && <span>{cleanVal.length}/15</span>}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Notificación de Error de Longitud o Formato de IMEI */}
                      {isDigitError && digitValidation && (
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-rose-800 bg-rose-100 p-1.5 rounded-lg border border-rose-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                          <span>❌ ERROR DE IMEI: {digitValidation.message}</span>
                        </div>
                      )}
                      {isValidAndUnique && digitValidation?.message.startsWith('Se guardará') && (
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-emerald-800 bg-emerald-50 p-1.5 rounded-lg border border-emerald-200">
                          <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                          <span>{digitValidation.message}</span>
                        </div>
                      )}

                      {/* Notificaciones específicas de duplicado por renglón */}
                      {hasBatchDup && (
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-rose-700 bg-rose-100 p-1.5 rounded-lg border border-rose-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                          <span>⚠️ DUPLICADO EN LOTE: Idéntico al Equipo #{(dupCheck?.batchDuplicateIndex ?? 0) + 1}</span>
                        </div>
                      )}

                      {hasSystemDup && (dupCheck?.conflictingProduct || dupCheck?.soldAlready) && (
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-rose-800 bg-rose-100 p-1.5 rounded-lg border border-rose-300">
                          <Ban className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                          <span>
                            {dupCheck?.soldAlready
                              ? `❌ YA VENDIDO: Ticket ${dupCheck.conflictingTicketFolio} (${dupCheck.conflictingBranchName || 'sucursal'})`
                              : `❌ YA EXISTE EN SISTEMA: Registrado en "${dupCheck?.conflictingProduct?.name}" (${dupCheck?.conflictingBranchName || 'Inventario'})`}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Pie del modal con conteo y validación de guardado */}
              {(() => {
                const filledCount = imeiInputs.filter((s) => s.trim()).length;
                let hasAnyDuplicates = false;
                let hasAnyDigitErrors = false;

                imeiInputs.forEach((im, idx) => {
                  const clean = im.trim().toUpperCase();
                  if (clean) {
                    const chk = checkDuplicateImei(clean, imeiInputs, idx);
                    if (chk.isDuplicate) hasAnyDuplicates = true;
                    const digitVal = validateImeiDigits(clean);
                    if (!digitVal.isValid) hasAnyDigitErrors = true;
                  }
                });

                const isComplete = filledCount === pendingEquipmentData.qty;
                const canSubmit = isComplete && !hasAnyDuplicates && !hasAnyDigitErrors;

                return (
                  <div className="flex items-center justify-between pt-2">
                    <div className="space-y-0.5">
                      <span className={`text-xs font-extrabold block ${
                        isComplete && !hasAnyDuplicates && !hasAnyDigitErrors ? 'text-emerald-700' : 'text-slate-500'
                      }`}>
                        {`${filledCount} / ${pendingEquipmentData.qty} campos completados (15 dígitos c/u)`}
                      </span>
                      {hasAnyDigitErrors && (
                        <span className="text-[10px] font-extrabold text-rose-600 block">
                          Todos los IMEIs deben tener exactamente 15 dígitos numéricos
                        </span>
                      )}
                      {hasAnyDuplicates && (
                        <span className="text-[10px] font-extrabold text-rose-600 block">
                          Corrija los duplicados antes de guardar
                        </span>
                      )}
                    </div>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsImeiCaptureModalOpen(false);
                          setPendingEquipmentData(null);
                        }}
                        className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={!canSubmit}
                        className={`px-5 py-2 rounded-xl text-xs font-black shadow-sm transition-all flex items-center gap-1.5 ${
                          canSubmit
                            ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer'
                            : 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300'
                        }`}
                      >
                        <ShieldCheck className="w-4 h-4" />
                        Revisar ingreso
                      </button>
                    </div>
                  </div>
                );
              })()}

            </form>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE: LISTA DE IMEIS DE UN PRODUCTO */}
      {viewingImeisProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="font-extrabold text-base">IMEIs Registrados</h3>
                  <p className="text-[11px] text-slate-300">{viewingImeisProduct.name}</p>
                </div>
              </div>
              <button type="button" onClick={() => setViewingImeisProduct(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Buscador de IMEI dentro de la lista */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar IMEI específico..."
                  value={imeiSearchQuery}
                  onChange={(e) => setImeiSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {/* Lista de IMEIs */}
              <div className="max-h-64 overflow-y-auto space-y-1.5 p-2 bg-slate-50 border border-slate-200 rounded-xl">
                {(() => {
                  const grouped = imeisGroupedByBranch(viewingImeisProduct);
                  const orphans = unmappedImeis(viewingImeisProduct);
                  const rows = [
                    ...ALL_BRANCHES.flatMap((branch) =>
                      (grouped[branch.id as keyof typeof grouped] || []).map((imei) => ({
                        imei,
                        branchName: branch.name,
                        unassigned: false
                      }))
                    ),
                    ...orphans.map((imei) => ({
                      imei,
                      branchName: 'Sin sucursal asignada',
                      unassigned: true
                    }))
                  ];
                  const filtered = rows.filter((row) =>
                    !imeiSearchQuery || row.imei.toLowerCase().includes(imeiSearchQuery.toLowerCase())
                  );

                  if (filtered.length === 0) {
                    return <p className="p-4 text-center text-slate-400">No se encontraron IMEIs con ese criterio.</p>;
                  }

                  return (
                    <>
                      {orphans.length > 0 && (
                        <div className="p-2.5 mb-1.5 bg-amber-50 border border-amber-200 rounded-lg">
                          <p className="font-sans text-[10px] font-extrabold text-amber-950 mb-1.5">
                            {orphans.length} sin sucursal. Asigne a la tienda donde está el equipo físico:
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {ACTIVE_BRANCHES.map((branch) => (
                              <button
                                key={branch.id}
                                type="button"
                                onClick={() => handleAssignImeisToBranch(viewingImeisProduct, orphans, branch.id)}
                                className="px-2 py-1 bg-amber-800 hover:bg-amber-900 text-white rounded-md text-[10px] font-extrabold cursor-pointer"
                              >
                                Todos a {branch.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {filtered.map((row, idx) => (
                    <div key={`${row.imei}-${idx}`} className={`flex items-center justify-between gap-2 p-2 rounded-lg border font-mono text-xs font-bold ${
                      row.unassigned ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-white border-slate-200 text-slate-800'
                    }`}>
                      <button
                        type="button"
                        className="text-left min-w-0"
                        onClick={() => {
                          setViewingImeisProduct(null);
                          setTraceInitialImei(row.imei);
                          setIsImeiTraceOpen(true);
                        }}
                      >
                        <span className={row.unassigned ? 'text-amber-950' : 'text-blue-900'}>{row.imei}</span>
                        <span className="block font-sans text-[10px] text-slate-500">{row.branchName}</span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {row.unassigned && ACTIVE_BRANCHES.map((branch) => (
                          <button
                            key={branch.id}
                            type="button"
                            onClick={() => handleAssignImeisToBranch(viewingImeisProduct, [row.imei], branch.id)}
                            className="px-1.5 py-1 text-[9px] bg-amber-800 hover:bg-amber-900 text-white rounded font-sans font-extrabold cursor-pointer"
                            title={`Asignar a ${branch.name}`}
                          >
                            {branch.name === 'Huatabampo' ? 'HUA' : 'MTZ'}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(row.imei);
                            setCopiedImei(row.imei);
                            setTimeout(() => setCopiedImei(null), 1500);
                          }}
                          className="px-2 py-1 text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-all cursor-pointer font-sans font-extrabold"
                        >
                          {copiedImei === row.imei ? '¡Copiado!' : 'Copiar'}
                        </button>
                      </div>
                    </div>
                      ))}
                    </>
                  );
                })()}
              </div>

              <div className="flex justify-between items-center pt-2">
                <span className="text-slate-500 font-bold text-[11px]">
                  Total: {collectProductImeis(viewingImeisProduct).length} unidades
                </span>
                <button
                  type="button"
                  onClick={() => setViewingImeisProduct(null)}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-extrabold cursor-pointer"
                >
                  Cerrar
                </button>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE: SELECCIÓN DE IMEIS PARA TRASPASO */}
      {isTransferImeiModalOpen && pendingTransferData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-blue-900 text-white">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5 text-blue-300" />
                <div>
                  <h3 className="font-extrabold text-base">Seleccionar IMEIs para Traspaso</h3>
                  <p className="text-[11px] text-blue-200">{pendingTransferData.product.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsTransferImeiModalOpen(false);
                  setPendingTransferData(null);
                }}
                className="text-blue-200 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTransferWithImeis} className="p-6 space-y-4 text-xs">
              
              {/* Resumen del movimiento */}
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between text-blue-950 font-bold">
                <div>
                  <span className="text-[10px] text-blue-700 uppercase font-black block">Movimiento:</span>
                  <span>{ALL_BRANCHES.find(b => b.id === pendingTransferData.fromBranchId)?.name} ➔ {ALL_BRANCHES.find(b => b.id === pendingTransferData.toBranchId)?.name}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-blue-700 uppercase font-black block">Cantidad:</span>
                  <span className="font-mono text-sm font-black text-blue-900">{pendingTransferData.qty} equipo(s)</span>
                </div>
              </div>

              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 font-semibold">
                Marque o escanee los IMEI a traspasar
              </div>

              {/* Lector / Escáner de IMEI */}
              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  Escanear código con lector o buscar IMEI:
                </label>
                <input
                  type="text"
                  placeholder="Escanee IMEI aquí..."
                  value={transferImeiScanInput}
                  onChange={(e) => setTransferImeiScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    const raw = transferImeiScanInput.trim();
                    if (!raw) return;
                    const avail = imeisAtBranch(pendingTransferData.product, pendingTransferData.fromBranchId);
                    const match =
                      avail.find((im) => imeisEqual(im, raw)) ||
                      imeiForStorage(raw) ||
                      canonicalImei(raw) ||
                      raw;
                    if (!selectedTransferImeis.some((im) => imeisEqual(im, match))) {
                      setSelectedTransferImeis((prev) => [...prev, match]);
                    }
                    setTransferImeiScanInput('');
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-xs font-bold text-slate-900 focus:ring-2 focus:ring-blue-600 uppercase"
                />
              </div>

              {/* Lista de IMEIs para marcar/desmarcar */}
              <div className="space-y-1">
                <div className="flex justify-between items-center text-slate-600 font-bold text-[11px]">
                  <span>Marque los {pendingTransferData.qty} IMEIs que se traspasarán:</span>
                  <span className={`font-mono font-black ${selectedTransferImeis.length === pendingTransferData.qty ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {selectedTransferImeis.length} / {pendingTransferData.qty} seleccionados
                  </span>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-1.5 p-2 bg-slate-50 border border-slate-200 rounded-xl">
                  {(() => {
                    const avail = imeisAtBranch(pendingTransferData.product, pendingTransferData.fromBranchId);

                    if (avail.length === 0) {
                      return (
                        <p className="p-3 text-center text-slate-400 italic">
                          No hay IMEIs registrados formalmente. Puede ingresar/escaneo manual arriba.
                        </p>
                      );
                    }

                    return avail.map((imei, idx) => {
                      const isChecked = selectedTransferImeis.some((im) => imeisEqual(im, imei));
                      return (
                        <label
                          key={idx}
                          className={`flex items-center justify-between p-2 rounded-lg border text-xs font-mono font-bold cursor-pointer transition-all ${
                            isChecked
                              ? 'bg-blue-50 border-blue-300 text-blue-950 shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  if (!selectedTransferImeis.some((im) => imeisEqual(im, imei))) {
                                    setSelectedTransferImeis((prev) => [...prev, imei]);
                                  }
                                } else {
                                  setSelectedTransferImeis((prev) => prev.filter((i) => !imeisEqual(i, imei)));
                                }
                              }}
                              className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
                            />
                            <span>IMEI #{idx + 1}: <strong>{imei}</strong></span>
                          </div>
                          {isChecked && (
                            <span className="text-[10px] bg-blue-200 text-blue-900 font-extrabold px-1.5 py-0.5 rounded">
                              Seleccionado
                            </span>
                          )}
                        </label>
                      );
                    });
                  })()}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsTransferImeiModalOpen(false);
                    setPendingTransferData(null);
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  Confirmar Traspaso con IMEIs
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE: SELECCIÓN DE IMEIS A DAR DE BAJA POR AJUSTE/MERMA */}
      {isAjustarImeiModalOpen && pendingAjustarData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex items-center justify-between px-6 py-4 bg-amber-700 text-white">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-5 h-5 text-amber-200" />
                <div>
                  <h3 className="font-extrabold text-base">Dar de Baja IMEIs por Ajuste / Merma</h3>
                  <p className="text-[11px] text-amber-100">{pendingAjustarData.product.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAjustarImeiModalOpen(false);
                  setPendingAjustarData(null);
                }}
                className="text-amber-200 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAjustarMermaWithImeis} className="p-6 space-y-4 text-xs">
              
              {/* Resumen del ajuste */}
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-amber-950 font-bold">
                <div>
                  <span className="text-[10px] text-amber-800 uppercase font-black block">Ubicación / Motivo:</span>
                  <span>{ALL_BRANCHES.find(b => b.id === pendingAjustarData.branchId)?.name} • {pendingAjustarData.reason}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-amber-800 uppercase font-black block">Baja de Stock:</span>
                  <span className="font-mono text-sm font-black text-amber-900">-{pendingAjustarData.qty} equipo(s)</span>
                </div>
              </div>

              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-[11px] text-rose-950 font-semibold">
                Marque o escanee los IMEI a dar de baja
              </div>

              {/* Escáner de IMEI */}
              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  Escanear IMEI del equipo dañado/retirado:
                </label>
                <input
                  type="text"
                  placeholder="Escanee IMEI a eliminar..."
                  value={ajustarImeiScanInput}
                  onChange={(e) => setAjustarImeiScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = ajustarImeiScanInput.trim().toUpperCase();
                      if (val) {
                        if (!selectedAjustarImeis.includes(val)) {
                          setSelectedAjustarImeis(prev => [...prev, val]);
                        }
                        setAjustarImeiScanInput('');
                      }
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-xs font-bold text-slate-900 focus:ring-2 focus:ring-amber-600 uppercase"
                />
              </div>

              {/* Lista de IMEIs disponibles para dar de baja */}
              <div className="space-y-1">
                <div className="flex justify-between items-center text-slate-600 font-bold text-[11px]">
                  <span>Seleccione los {pendingAjustarData.qty} IMEI(s) que serán eliminados del inventario:</span>
                  <span className={`font-mono font-black ${selectedAjustarImeis.length === pendingAjustarData.qty ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {selectedAjustarImeis.length} / {pendingAjustarData.qty} marcados
                  </span>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-1.5 p-2 bg-slate-50 border border-slate-200 rounded-xl">
                  {(() => {
                    const avail = imeisAtBranch(pendingAjustarData.product, pendingAjustarData.branchId);

                    if (avail.length === 0) {
                      return (
                        <p className="p-3 text-center text-slate-400 italic">
                          No hay IMEIs registrados en este producto.
                        </p>
                      );
                    }

                    return avail.map((imei, idx) => {
                      const isChecked = selectedAjustarImeis.includes(imei);
                      return (
                        <label
                          key={idx}
                          className={`flex items-center justify-between p-2 rounded-lg border text-xs font-mono font-bold cursor-pointer transition-all ${
                            isChecked
                              ? 'bg-amber-100 border-amber-300 text-amber-950 shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  if (!selectedAjustarImeis.includes(imei)) {
                                    setSelectedAjustarImeis(prev => [...prev, imei]);
                                  }
                                } else {
                                  setSelectedAjustarImeis(prev => prev.filter(i => i !== imei));
                                }
                              }}
                              className="w-4 h-4 text-amber-600 rounded border-slate-300 focus:ring-amber-500"
                            />
                            <span>IMEI #{idx + 1}: <strong>{imei}</strong></span>
                          </div>
                          {isChecked && (
                            <span className="text-[10px] bg-red-200 text-red-900 font-extrabold px-1.5 py-0.5 rounded">
                              Eliminar
                            </span>
                          )}
                        </label>
                      );
                    });
                  })()}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsAjustarImeiModalOpen(false);
                    setPendingAjustarData(null);
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  Confirmar Baja de IMEI(s)
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* Modal 8: Confirmación de Seguridad (Contraseña para Traspasos o Ajustes) */}
      {isSecurityModalOpen && pendingSecurityCallback && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            
            <div className={`flex items-center justify-between px-6 py-4 text-white ${
              pendingSecurityCallback.type === 'traspaso' ? 'bg-blue-900' : 'bg-amber-800'
            }`}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-amber-300" />
                <h3 className="font-extrabold text-base">Confirmación de Seguridad</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsSecurityModalOpen(false);
                  setPendingSecurityCallback(null);
                }}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmSecurityAuth} className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                  pendingSecurityCallback.type === 'traspaso'
                    ? 'bg-blue-100 text-blue-900'
                    : 'bg-amber-100 text-amber-900'
                }`}>
                  {{ traspaso: 'Solicitud de Traspaso', ajuste: 'Solicitud de Ajuste', ingreso: 'Solicitud de Ingreso' }[pendingSecurityCallback.type]}
                </span>
                <p className="font-extrabold text-xs text-slate-900">
                  {pendingSecurityCallback.title}
                </p>
                <p className="text-[11px] font-medium text-slate-600">
                  {pendingSecurityCallback.description}
                </p>
                <p className="text-[10px] font-semibold text-slate-500 pt-1">
                  Queda en el historial con su usuario, hora y equipo. Administración recibe aviso.
                </p>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-slate-800 mb-1.5 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-600" />
                  Contraseña de Autorización *
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  placeholder="Ingresa contraseña de autorización..."
                  value={securityPassword}
                  onChange={(e) => {
                    setSecurityPassword(e.target.value);
                    if (securityError) setSecurityError('');
                  }}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 bg-white focus:ring-2 focus:ring-blue-600"
                />
                {securityError && (
                  <p className="mt-1 text-[11px] font-bold text-red-600 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {securityError}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsSecurityModalOpen(false);
                    setPendingSecurityCallback(null);
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className={`px-5 py-2 text-white rounded-xl text-xs font-extrabold shadow-sm cursor-pointer ${
                    pendingSecurityCallback.type === 'traspaso'
                      ? 'bg-blue-800 hover:bg-blue-900'
                      : 'bg-amber-700 hover:bg-amber-800'
                  }`}
                >
                  Autorizar y Confirmar
                </button>
              </div>
            </form>

          </div>
        </div>
      )}

      <LazyWhen when={isMovementsModalOpen}>
        <InventoryMovementsModal
          isOpen={isMovementsModalOpen}
          onClose={() => setIsMovementsModalOpen(false)}
          movements={inventoryMovements}
          currentBranch={currentBranch || ALL_BRANCHES[0]}
          branches={allBranches}
          onLoadOlder={onLoadOlderMovements}
          hasMore={movementsHasMore}
          loadingMore={movementsLoading}
        />
      </LazyWhen>

      <LazyWhen when={isLabelsModalOpen}>
        <InventoryLabelsModal
          isOpen={isLabelsModalOpen}
          onClose={() => {
            setIsLabelsModalOpen(false);
            setLabelTargetProduct(null);
          }}
          products={products}
          inventoryTab={activeInventoryTab}
          initialProduct={labelTargetProduct}
        />
      </LazyWhen>

      <LazyWhen when={isPrintModalOpen}>
        <InventoryPrintModal
          isOpen={isPrintModalOpen}
          onClose={() => {
            setIsPrintModalOpen(false);
            setPrintBranchId('all');
          }}
          products={products}
          currentBranch={currentBranch}
          currentOperator={currentOperator}
          allBranches={allBranches}
          initialCategory={activeInventoryTab}
          initialBranchId={printBranchId}
          salesTickets={salesTickets}
          inventoryMovements={inventoryMovements}
        />
      </LazyWhen>

      <LazyWhen when={isImeiCountOpen}>
        <InventoryImeiCountModal
          isOpen={isImeiCountOpen}
          onClose={() => setIsImeiCountOpen(false)}
          products={products}
          salesTickets={salesTickets}
          inventoryMovements={inventoryMovements}
          initialBranchId={currentBranch?.id}
          operatorName={currentOperator?.name || 'Cajero'}
          onRemoveImei={(imei) => {
            const loc = findImeiOnCatalog(products, imei);
            if (!loc?.product) return;
            const branchName = getBranchDisplayName(loc.branchId || currentBranch?.id);
            promptSecurityAuth(
              'ajuste',
              `Quitar IMEI del conteo`,
              `${imei} · ${loc.product.name} · ${branchName}`,
              () => {
                const live = products.find((p) => p.id === loc.product.id) || loc.product;
                if (!listHasImei(collectProductImeis(live), imei)) return;
                const updated = removeImeisFromProduct(live, [imei]);
                recordMovementAudited({
                  type: 'ajuste',
                  productId: live.id,
                  productCode: live.code,
                  productName: live.name,
                  category: live.category,
                  inventoryType: 'equipo',
                  quantity: -1,
                  targetBranchId: loc.branchId || currentBranch?.id,
                  targetBranchName: branchName,
                  operatorName: currentOperator?.name || 'Cajero',
                  operatorId: currentOperator?.id,
                  imeis: [imei],
                  reason: 'Conteo IMEI',
                  details: `Conteo físico: se quita ${imei} de ${branchName} porque no estaba en anaquel`
                });
                onUpdateProduct(updated);
              }
            );
          }}
          onBringImei={(imei) => {
            const loc = findImeiOnCatalog(products, imei);
            const dest = normalizeBranchId(currentBranch?.id);
            if (!loc?.product || !loc.branchId || loc.branchId === dest) return;
            const fromName = getBranchDisplayName(loc.branchId);
            const toName = getBranchDisplayName(dest);
            promptSecurityAuth(
              'traspaso',
              `Traer IMEI al conteo`,
              `${imei} · ${loc.product.name} · ${fromName} → ${toName}`,
              () => {
                const live = products.find((p) => p.id === loc.product.id) || loc.product;
                const updated = moveImeisOnProduct(live, loc.branchId, dest, [imei]);
                recordMovementAudited({
                  type: 'traspaso',
                  productId: live.id,
                  productCode: live.code,
                  productName: live.name,
                  category: live.category,
                  inventoryType: 'equipo',
                  quantity: 1,
                  sourceBranchId: loc.branchId,
                  sourceBranchName: fromName,
                  targetBranchId: dest,
                  targetBranchName: toName,
                  operatorName: currentOperator?.name || 'Cajero',
                  operatorId: currentOperator?.id,
                  imeis: [imei],
                  details: `Conteo físico: ${imei} de ${fromName} a ${toName}`
                });
                onUpdateProduct(updated);
              }
            );
          }}
        />
      </LazyWhen>

      <LazyWhen when={isImeiTraceOpen}>
        <ImeiTraceModal
          isOpen={isImeiTraceOpen}
          onClose={() => setIsImeiTraceOpen(false)}
          products={products}
          tickets={salesTickets}
          movements={inventoryMovements}
          credits={creditAccounts}
          initialImei={traceInitialImei}
        />
      </LazyWhen>

      <LazyWhen when={isKardexOpen}>
        <InventoryRestoreModal
          open={isKardexOpen}
          currentOperator={currentOperator}
          onClose={() => setIsKardexOpen(false)}
        />
      </LazyWhen>

      <LazyWhen when={Boolean(editingProduct)}>
        <EditProductModal
          isOpen={Boolean(editingProduct)}
          onClose={() => setEditingProduct(null)}
          product={editingProduct}
          products={tabProducts}
          onSave={handleSaveEditedProduct}
          currentOperator={currentOperator}
          branches={allBranches}
        />
      </LazyWhen>

      <LazyWhen when={Boolean(loteKind)}>
        {loteKind && (
          <InventoryLoteModal
            kind={loteKind}
            products={products}
            salesTickets={salesTickets}
            operatorName={currentOperator?.name}
            operatorId={currentOperator?.id}
            onClose={() => setLoteKind(null)}
            onAddProduct={onAddProduct}
            onUpdateProduct={onUpdateProduct}
            onRecordMovement={onRecordMovement}
            onCommitEquipmentIngreso={onCommitEquipmentIngreso}
          />
        )}
      </LazyWhen>

      {ingresoConfirm && (
        <InventoryIngresoConfirm
          kind={ingresoConfirm.kind}
          destBranchName={ingresoConfirm.destBranchName}
          lines={ingresoConfirm.lines}
          onBack={() => setIngresoConfirm(null)}
          onAccept={() => {
            const commit = () => {
              if (ingresoConfirm.kind === 'equipo') {
                commitCapturedImeis(ingresoConfirm.lines.flatMap((line) => line.imeis || []));
              } else {
                commitAccessoryIngreso();
              }
            };
            if (canManageCatalog) {
              commit();
              return;
            }
            const line = ingresoConfirm.lines[0];
            promptSecurityAuth(
              'ingreso',
              `Agregar ${line.qty} pza(s) de ${line.name}`,
              `Entran a ${ingresoConfirm.destBranchName}.`,
              commit
            );
          }}
        />
      )}

    </div>
  );
}

export default React.memo(InventoryModule);
