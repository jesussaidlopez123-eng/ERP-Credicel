import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense, startTransition } from 'react';
import Sidebar from './Sidebar';
import NotificationsPopover from './NotificationsPopover';
import { Branch, Operator, OperatorsUpdateResult, ModuleId, AppNotification, Product, SaleTicket, Expense, RepairPriceItem, CorteXRecord, InventoryMovement, CreditAccount, RepairRecord, SesionCaja, PurchaseDraft, AgendaTask } from '../types';
import { INITIAL_PRODUCTS } from '../data/initialProducts';
import { INITIAL_REPAIR_PRICES } from '../data/initialRepairPrices';
import { INITIAL_OPERATORS } from '../data/initialOperators';
import {
  ALL_BRANCHES,
  COMMERCIAL_BRANCHES,
  getBranchDisplayName,
  hasCashTill,
  liveOperatorBranchIds,
  normalizeBranchId
} from '../data/initialBranches';
import { canOpenModule, defaultModuleForOperator, normalizeRole } from '../lib/roles';
import {
  buildInventoryControlNotice,
  shouldAlertAdminsForInventoryMovement
} from '../lib/inventoryAudit';
import { Bell, CalendarDays, Menu, Megaphone } from 'lucide-react';
import {
  subscribeToProducts,
  deleteProductFromFirestore,
  subscribeToSales,
  subscribeToExpenses,
  subscribeToRepairPrices,
  saveRepairPriceToFirestore,
  saveRepairPriceCatalogToFirestore,
  deleteRepairPriceFromFirestore,
  subscribeToNotifications,
  saveNotificationToFirestore,
  deleteNotificationFromFirestore,
  subscribeToCortesX,
  subscribeToInventoryMovements,
  saveInventoryMovementToFirestore,
  subscribeToBranchFunds,
  ensureBranchFundsZeroedOnce,
  type FirestoreReadScope,
  getActiveCashSession,
  subscribeToOpenCashSession,
  subscribeToAllOpenCashSessions,
  closeCashSessionIfDue,
  syncPosCashSession,
  closeOpenShiftForBranch,
  recoverMissingDailyCortes,
  purgeHollowAutoCloseCortesFromFirestore,
  retireNavojoaZeroCortesFromFirestore,
  findSessionForCorteClose,
  subscribeToCreditAccounts,
  saveCreditAccountToFirestore,
  applyCreditAbonoToAccount,
  subscribeToRepairRecords,
  subscribeToRepairDeletions,
  deleteRepairRecordFromFirestore,
  deleteSaleTicketFromFirestore,
  deleteExpenseFromFirestore,
  savePurchaseDraftToFirestore,
  fetchOlderSales,
  fetchOlderExpenses,
  fetchOlderCortes,
  fetchOlderInventoryMovements,
  fetchOlderRepairRecords,
  fetchCajaDocsInDateRange
} from '../lib/firebase';
import { isNonInventorySaleItem, restoreBranchForSaleItem } from '../lib/inventoryRules';
import {
  addImeisToProduct,
  collectProductImeis,
  collectSoldImeisFromHistory,
  findImeiOnCatalog,
  imeisEqual,
  inferEquipmentDest,
  isEquipmentProduct,
  normalizeImei,
  removeImeisFromProduct,
  sanitizeEquipmentProduct,
  sealEquipmentWrite,
  slimProductForTicket,
  toInventoryBranchId
} from '../lib/imeiInventory';
import {
  accessoryStockAt,
  addAccessoryStock,
  removeAccessoryStock,
  sanitizeAccessoryProduct
} from '../lib/accessoryInventory';
import {
  applyInventoryWrite,
  applyLiveCatalog,
  mergePendingInventoryWrites,
  pendingProductWritesFromOutboxPayload,
  pendingWritesFromUnlistedIngresos,
  pruneAbsorbedInventoryWrites,
  sealProductWithIngresoMovements,
  snapshotInventory,
  type InventorySnapshot,
  type PendingInventoryWrite
} from '../lib/inventoryMerge';
import { addCashDays, safeDateIsoKey, safeFormatDate, safeFormatTime, todayCashDateKey } from '../lib/dateUtils';
import {
  SALES_HISTORY_DAYS,
  SALES_HISTORY_MAX_PAGES,
  historyWindowReached,
  yieldToUi
} from '../lib/historyWindow';
import { money, newUniqueId } from '../lib/ids';
import { createLoyaltyFromSale, deleteLoyaltyForTicket } from '../lib/loyaltyStore';
import { saleCardReady } from '../lib/loyaltySaleCard';
import { persistLocalBranchFund, resolveOpeningCashFund } from '../lib/cashFund';
import { mergeRepairPriceCatalog, repairPriceFingerprint } from '../lib/repairPriceCatalog';
import {
  canOpenNewCashSession,
  getHermosilloClock,
  hermosilloDateKey,
  isAfterCashClose,
  loggedInBeforeCashClose,
  msUntilCashClose,
  sessionNeedsAutomaticCorte,
  shouldPersistCorteRecord,
  withoutHollowAutoCloseCortes,
  CashTillLockedError
} from '../lib/shiftHours';
import {
  keepIfCloudEmpty,
  loadAllPendingCortes,
  loadCachedList,
  loadCachedProducts,
  rememberLastSession,
  removePendingCorte,
  saveCachedList,
  scheduleSaveCachedList
} from '../lib/localCloudCache';
import { enqueue, listPendingOutbox, startOutboxWorker, subscribeOutboxStatus } from '../lib/outbox';
import {
  commitCorte,
  commitCorteSnapshot,
  commitEquipmentIngreso,
  commitExpense,
  commitInventoryMovements,
  commitProduct,
  commitRepairRecord,
  commitSale,
  forgetLocalSale,
  forgetLocalExpense,
  forgetLocalRepair,
  localCortes,
  localExpenses,
  localRepairs,
  localSales,
  mergeWithLocal,
  pruneOldLocalRecords,
  rememberCloudHistory,
  saleAlreadyCommitted,
  sortByTimestampDesc
} from '../lib/syncQueue';
import { allocateFolio, clearFolioLeaseCooldown, warmUpFolios } from '../lib/folioAllocator';
import { ensureDailyBackup } from '../lib/dailyBackup';
import { observeTrustedIso, trustedIso } from '../lib/clockGuard';
import {
  assembleRepairRecords,
  canDeleteRepair,
  cancelRepairRecord,
  excludeDeletedRepairs,
  isDeletedRepair,
  findPendingDuplicate,
  inferRepairsFromTickets,
  isPendingRepair,
  loadDeletedRepairIds,
  loadLegacyRepairRecords,
  notificationVisibleToOperator,
  rememberDeletedRepairIds,
  repairCostDueNotificationId,
  repairCostDueNotificationPlan,
  repairFingerprint
} from '../lib/repairUtils';
import {
  agendaNotificationPlan,
  isAgendaTaskDue,
  notificationIsSticky,
  normalizeAgendaTask
} from '../lib/agenda';
import { deleteAgendaTaskFromCloud, saveAgendaTaskToCloud, subscribeToAgendaTasks } from '../lib/agendaCloud';
import {
  arrivalFromMovement,
  confirmMerchandiseReceipt,
  isPendingMerchandiseReceipt,
  upsertMerchandiseReceiptNotice
} from '../lib/inventoryReceipt';
import SyncStatusChip from './SyncStatusChip';
import LazyWhen, { ModuleLoading } from './LazyWhen';
import { dropAbsentFromLiveWindow, mergeByIdKeep, oldestTimestamp } from '../lib/listMerge';
import {
  excludeDeletedSales,
  loadDeletedSaleIds,
  rememberDeletedSaleIds
} from '../lib/saleTombstones';
import {
  markCashDaysLoaded,
  mergeCajaDocsWithSnapshots,
  missingCashDays,
  slimOldCortes
} from '../lib/executiveHistory';
import { HISTORY_PAGE, LIVE_LIMIT } from '../lib/queryLimits';
import { useStableCallback } from '../hooks/useStableCallback';
import {
  applyExpenseToCorte,
  applyTicketToCorte,
  findClosedCorteForDay,
  removeExpenseFromCorte,
  removeTicketFromCorte
} from '../lib/historicSale';
import { planLateRepairMatrizExpense } from '../lib/repairCorte';
import NotesAgenda from './NotesAgenda';

const CreateNoticeModal = lazy(() => import('./CreateNoticeModal'));
const RepairPriceCatalogModal = lazy(() => import('./RepairPriceCatalogModal'));
const PosModule = lazy(() => import('./PosModule'));
const InventoryModule = lazy(() => import('./InventoryModule'));
const PurchasesModule = lazy(() => import('./PurchasesModule'));
const SalesModule = lazy(() => import('./SalesModule'));
const RepairsModule = lazy(() => import('./RepairsModule'));
const ExecutiveModule = lazy(() => import('./ExecutiveModule'));
const SettingsModule = lazy(() => import('./SettingsModule'));
const OpsDashboardModule = lazy(() => import('./OpsDashboardModule'));
const FidelityModule = lazy(() => import('./FidelityModule'));

interface DashboardProps {
  currentBranch: Branch;
  currentOperator: Operator;
  operators?: Operator[];
  onUpdateOperators?: (newOps: Operator[]) => Promise<OperatorsUpdateResult>;
  onLogout: () => void;
}

export default function Dashboard({ 
  currentBranch, 
  currentOperator, 
  operators = INITIAL_OPERATORS,
  onUpdateOperators = async () => ({ removeError: '', accountStillOpen: false }),
  onLogout 
}: DashboardProps) {
  const [activeModule, setActiveModule] = useState<ModuleId>(() => defaultModuleForOperator(currentOperator));
  const [repairsFocusCostDue, setRepairsFocusCostDue] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isAgendaOpen, setIsAgendaOpen] = useState(false);
  const [isCreateNoticeOpen, setIsCreateNoticeOpen] = useState(false);

  // POS Quick Modal States
  const [isCorteXOpen, setIsCorteXOpen] = useState(false);
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [isRepairModalOpen, setIsRepairModalOpen] = useState(false);
  const [isRepairPriceCatalogOpen, setIsRepairPriceCatalogOpen] = useState(false);

  // Shared Data States synced with Firebase Firestore
  const [products, setProducts] = useState<Product[]>(() => loadCachedProducts(INITIAL_PRODUCTS));
  const [repairPrices, setRepairPrices] = useState<RepairPriceItem[]>(INITIAL_REPAIR_PRICES);
  const [salesTickets, setSalesTickets] = useState<SaleTicket[]>(() =>
    excludeDeletedSales(loadCachedList<SaleTicket>('sales'), loadDeletedSaleIds())
  );
  const [expenses, setExpenses] = useState<Expense[]>(() => loadCachedList<Expense>('expenses'));
  const [cortesX, setCortesX] = useState<CorteXRecord[]>(() => loadCachedList<CorteXRecord>('cortes'));
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovement[]>([]);
  const [branchCashFunds, setBranchCashFunds] = useState<Record<string, number>>({});
  const [creditAccounts, setCreditAccounts] = useState<CreditAccount[]>([]);
  const [repairRecords, setRepairRecords] = useState<RepairRecord[]>(() =>
    excludeDeletedRepairs(loadCachedList<RepairRecord>('repairs'), loadDeletedRepairIds())
  );
  const [agendaTasks, setAgendaTasks] = useState<AgendaTask[]>(() =>
    loadCachedList<AgendaTask>('agenda').map((row) => normalizeAgendaTask(row)).filter((row): row is AgendaTask => Boolean(row))
  );
  const [agendaFocusDateKey, setAgendaFocusDateKey] = useState<string | null>(null);
  const [agendaClock, setAgendaClock] = useState(() => getHermosilloClock());
  const [repairsCloudReady, setRepairsCloudReady] = useState(false);
  const [activeCashSession, setActiveCashSession] = useState<SesionCaja | null>(null);
  const [openSessionsByBranch, setOpenSessionsByBranch] = useState<Record<string, SesionCaja | null>>({});
  const [cloudSynced, setCloudSynced] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [tillLocked, setTillLocked] = useState(false);
  const [nightClosing, setNightClosing] = useState(false);
  const [historyBusy, setHistoryBusy] = useState<string | null>(null);
  const [cajaRangeBusy, setCajaRangeBusy] = useState(false);
  const [salesHasMore, setSalesHasMore] = useState(true);
  const [expensesHasMore, setExpensesHasMore] = useState(true);
  const [cortesHasMore, setCortesHasMore] = useState(true);
  const [liveHistoryReady, setLiveHistoryReady] = useState(false);
  const salesHasMoreRef = useRef(true);
  const expensesHasMoreRef = useRef(true);
  const cortesHasMoreRef = useRef(true);
  const historyBackfillRef = useRef(false);
  const loadedCajaDaysRef = useRef(new Set<string>());
  const rangeFetchRef = useRef(false);
  const pendingCajaRangeRef = useRef<{ from: string; to: string } | null>(null);
  const activeModuleRef = useRef(activeModule);
  activeModuleRef.current = activeModule;
  const [movementsHasMore, setMovementsHasMore] = useState(true);
  const [repairsHasMore, setRepairsHasMore] = useState(true);
  const corteInFlightRef = useRef(false);
  const saleInFlightIdsRef = useRef(new Set<string>());
  const loggedInAtRef = useRef(Date.now());
  const nightCloseRanRef = useRef(false);
  const repairPriceSeedRef = useRef(false);
  const salesTicketsRef = useRef(salesTickets);
  const expensesRef = useRef(expenses);
  const cortesRef = useRef(cortesX);
  const openSessionsByBranchRef = useRef(openSessionsByBranch);
  const productsRef = useRef(products);
  const repairRecordsRef = useRef(repairRecords);
  const notificationsRef = useRef(notifications);
  const agendaTasksRef = useRef(agendaTasks);
  /** Lo capturado en este equipo que la nube todavía no confirma. */
  const localOnlyRef = useRef<{
    sales: SaleTicket[];
    expenses: Expense[];
    cortes: CorteXRecord[];
    repairs: RepairRecord[];
  }>({
    sales: [],
    expenses: [],
    cortes: [],
    repairs: []
  });
  const cloudRepairIdsRef = useRef<Set<string> | null>(null);
  const rescuedRepairIdsRef = useRef(new Set<string>());
  const deletedRepairIdsRef = useRef<Set<string>>(new Set(loadDeletedRepairIds()));
  const deletedSaleIdsRef = useRef<Set<string>>(new Set(loadDeletedSaleIds()));

  const mergeDeletedRepairIds = (extra: Iterable<string>) => {
    const next = rememberDeletedRepairIds(deletedRepairIdsRef.current, extra);
    deletedRepairIdsRef.current = new Set(next);
    return deletedRepairIdsRef.current;
  };
  const mergeDeletedSaleIds = (extra: Iterable<string>) => {
    const next = rememberDeletedSaleIds(deletedSaleIdsRef.current, extra);
    deletedSaleIdsRef.current = new Set(next);
    return deletedSaleIdsRef.current;
  };
  const visibleSales = (rows: SaleTicket[] | undefined) =>
    excludeDeletedSales(rows, deletedSaleIdsRef.current);
  const recentlySoldImeisRef = useRef(new Set<string>());
  const cloudProductsRef = useRef<Product[]>([]);
  const pendingInventoryRef = useRef<PendingInventoryWrite[]>([]);
  const outboxPendingInventoryRef = useRef<PendingInventoryWrite[]>([]);
  const localPendingInventoryRef = useRef<PendingInventoryWrite[]>([]);
  const inventoryMovementsRef = useRef<InventoryMovement[]>([]);
  const kardexHealKeysRef = useRef(new Set<string>());

  const syncPendingInventory = (fromOutbox?: PendingInventoryWrite[]) => {
    if (fromOutbox) outboxPendingInventoryRef.current = fromOutbox;
    pendingInventoryRef.current = mergePendingInventoryWrites(
      outboxPendingInventoryRef.current,
      localPendingInventoryRef.current
    );
  };

  const rememberPendingProductWrite = (incoming: Product, base?: Product | InventorySnapshot | null) => {
    if (!incoming?.id) return;
    const write: PendingInventoryWrite = {
      incoming,
      base: base ? snapshotInventory(base as Product) : null
    };
    // Accesorios y equipos: se encadenan. Si se reemplaza el último, un traspaso
    // seguido de una venta del mismo modelo pierde el movimiento anterior.
    localPendingInventoryRef.current = [...localPendingInventoryRef.current, write];
    localPendingInventoryRef.current = pruneAbsorbedInventoryWrites(
      cloudProductsRef.current,
      localPendingInventoryRef.current
    );
    syncPendingInventory();
  };

  const queueProductWrite = (next: Product, base?: Product | null) => {
    rememberPendingProductWrite(next, base);
    commitProduct(next, base).catch((err) => {
      console.error('Error encolando el cambio de producto:', err);
      setSessionError(
        'El cambio de inventario quedó en este equipo, pero no se pudo enviar a la nube. Revise el chip de sincronización e intente de nuevo.'
      );
    });
  };
  salesTicketsRef.current = salesTickets;
  expensesRef.current = expenses;
  cortesRef.current = cortesX;
  openSessionsByBranchRef.current = openSessionsByBranch;
  repairRecordsRef.current = repairRecords;
  notificationsRef.current = notifications;
  agendaTasksRef.current = agendaTasks;
  productsRef.current = products;
  inventoryMovementsRef.current = inventoryMovements;

  const LEGACY_CLOUD_DOWN_MESSAGE =
    'No hay conexión con la nube en este momento. El catálogo y las ventas de este equipo no se borraron. El corte se puede guardar aquí y se sube cuando vuelva la conexión.';

  /** Un fallo de escucha no debe tapar caja con la franja roja: el catálogo y las ventas siguen en este equipo. */
  const markCloudDown = (message?: string) => {
    setCloudSynced(false);
    if (message) setSessionError(message);
  };

  const markCloudUp = () => {
    setCloudSynced(true);
    setSessionError((prev) => (prev === LEGACY_CLOUD_DOWN_MESSAGE ? null : prev));
  };

  useEffect(() => {
    setSessionError((prev) => (prev === LEGACY_CLOUD_DOWN_MESSAGE ? null : prev));
  }, []);

  const publishCatalogFromCloud = (cloud: Product[]) => {
    const byId = new Map(cloud.map((p) => [p.id, p]));
    INITIAL_PRODUCTS.forEach((p) => {
      if (!byId.has(p.id)) byId.set(p.id, p);
    });
    const catalog = Array.from(byId.values());
    const prunedLocal = pruneAbsorbedInventoryWrites(catalog, localPendingInventoryRef.current);
    if (prunedLocal.length !== localPendingInventoryRef.current.length) {
      localPendingInventoryRef.current = prunedLocal;
      syncPendingInventory();
    }
    const tickets = visibleSales([...localOnlyRef.current.sales, ...salesTicketsRef.current]);
    const kardexWrites = pendingWritesFromUnlistedIngresos({
      cloud: catalog,
      movements: inventoryMovementsRef.current,
      tickets
    });
    const next = applyLiveCatalog({
      cloud: catalog,
      pendingWrites: pendingInventoryRef.current,
      tickets,
      extraSoldImeis: recentlySoldImeisRef.current,
      movements: inventoryMovementsRef.current
    });
    setProducts(next);
    scheduleSaveCachedList('products', next);
    const soldNow = collectSoldImeisFromHistory(tickets, inventoryMovementsRef.current);
    for (const product of next) {
      if (!isEquipmentProduct(product)) continue;
      const cloudProduct = byId.get(product.id);
      if (!cloudProduct) continue;
      const removed = collectProductImeis(cloudProduct).filter(
        (im) => !collectProductImeis(product).some((kept) => imeisEqual(kept, im)) && [...soldNow].some((sold) => imeisEqual(sold, im))
      );
      if (removed.length === 0) continue;
      const key = `sold-off:${product.id}:${removed.slice().sort().join(',')}`;
      if (kardexHealKeysRef.current.has(key)) continue;
      kardexHealKeysRef.current.add(key);
      queueProductWrite(product, cloudProduct);
    }
    for (const write of kardexWrites) {
      const key = `${write.incoming.id}:${collectProductImeis(write.incoming).slice().sort().join(',')}`;
      if (kardexHealKeysRef.current.has(key)) continue;
      kardexHealKeysRef.current.add(key);
      queueProductWrite(write.incoming, byId.get(write.incoming.id) || null);
    }
  };

  // -----------------------------------------------------------
  // Real-time Firestore Subscriptions
  // No se piden todas las colecciones al abrir Notas: eso agotaba la cuota.
  // -----------------------------------------------------------
  const needsCatalog =
    activeModule === 'pos' ||
    activeModule === 'inventory' ||
    activeModule === 'purchases' ||
    activeModule === 'sales' ||
    activeModule === 'executive' ||
    activeModule === 'credicelDashboard';
  const needsCajaFeed =
    activeModule === 'pos' ||
    activeModule === 'sales' ||
    activeModule === 'executive' ||
    activeModule === 'credicelDashboard';
  const needsRepairsFeed =
    activeModule === 'pos' ||
    activeModule === 'repairs' ||
    activeModule === 'executive' ||
    activeModule === 'sales' ||
    activeModule === 'credicelDashboard';
  const needsAgendaFeed = isAgendaOpen || activeModule === 'credicelDashboard';

  const firestoreReadScope = useMemo<FirestoreReadScope>(() => {
    if (normalizeRole(currentOperator.role) === 'admin') {
      return { unrestricted: true, branchField: 'branchId' };
    }
    const fromOperator = liveOperatorBranchIds(currentOperator.branchIds || []);
    const branchIds =
      fromOperator.length > 0
        ? fromOperator
        : currentBranch?.id
          ? [normalizeBranchId(currentBranch.id)]
          : [];
    return { branchIds, branchField: 'branchId' };
  }, [currentOperator.role, currentOperator.branchIds, currentBranch?.id]);

  useEffect(() => {
    const unsubNotifs = subscribeToNotifications((notifs) => {
      setNotifications(Array.isArray(notifs) ? notifs : []);
    });
    const unsubFunds = subscribeToBranchFunds(
      (funds) => {
        if (funds && typeof funds === 'object') {
          setBranchCashFunds((prev) => ({ ...prev, ...funds }));
        }
      },
      undefined,
      firestoreReadScope
    );
    void ensureBranchFundsZeroedOnce();
    return () => {
      unsubNotifs();
      unsubFunds();
    };
  }, [firestoreReadScope]);

  useEffect(() => {
    if (!needsCatalog) return;
    return subscribeToProducts(
      (prods) => {
        if (prods && prods.length > 0) {
          cloudProductsRef.current = prods;
          publishCatalogFromCloud(prods);
          markCloudUp();
        }
      },
      () => markCloudDown()
    );
  }, [needsCatalog]);

  useEffect(() => {
    if (!needsCajaFeed) return;
    const unsubSales = subscribeToSales(
      (sales) => {
        const prev = salesTicketsRef.current;
        const fromCloud = keepIfCloudEmpty(sales, prev);
        const keptPrev = dropAbsentFromLiveWindow(prev, fromCloud, {
          keepIds: localOnlyRef.current.sales.map((row) => row.id),
          minLiveCount: LIVE_LIMIT.sales
        });
        const next = sortByTimestampDesc(
          visibleSales(mergeWithLocal(mergeByIdKeep(keptPrev, fromCloud), localOnlyRef.current.sales))
        );
        salesTicketsRef.current = next;
        setSalesTickets(next);
        scheduleSaveCachedList('sales', next);
        if (sales.length < LIVE_LIMIT.sales) {
          salesHasMoreRef.current = false;
          setSalesHasMore(false);
        }
        setLiveHistoryReady(true);
        const mod = activeModuleRef.current;
        if (
          cloudProductsRef.current.length > 0 &&
          (mod === 'pos' || mod === 'inventory' || mod === 'purchases')
        ) {
          publishCatalogFromCloud(cloudProductsRef.current);
        }
        markCloudUp();
      },
      () => markCloudDown(),
      firestoreReadScope
    );
    const unsubExpenses = subscribeToExpenses(
      (exps) => {
        setExpenses((prev) => {
          const fromCloud = keepIfCloudEmpty(exps, prev);
          const next = sortByTimestampDesc(
            mergeWithLocal(mergeByIdKeep(prev, fromCloud), localOnlyRef.current.expenses)
          );
          scheduleSaveCachedList('expenses', next);
          return next;
        });
        if (exps.length < LIVE_LIMIT.expenses) {
          expensesHasMoreRef.current = false;
          setExpensesHasMore(false);
        }
        markCloudUp();
      },
      () => markCloudDown(),
      firestoreReadScope
    );
    const unsubCortes = subscribeToCortesX(
      (cortes) => {
        setCortesX((prev) => {
          const fromCloud = keepIfCloudEmpty(cortes, prev);
          const next = sortByTimestampDesc(
            withoutHollowAutoCloseCortes(
              mergeWithLocal(mergeByIdKeep(prev, fromCloud), localOnlyRef.current.cortes)
            )
          );
          scheduleSaveCachedList('cortes', next);
          return next;
        });
        if (cortes.length < LIVE_LIMIT.cortes) {
          cortesHasMoreRef.current = false;
          setCortesHasMore(false);
        }
        setLiveHistoryReady(true);
        markCloudUp();
      },
      () => markCloudDown(),
      firestoreReadScope
    );
    return () => {
      unsubSales();
      unsubExpenses();
      unsubCortes();
    };
  }, [needsCajaFeed, firestoreReadScope]);

  useEffect(() => {
    if (activeModule !== 'pos') return;
    return subscribeToRepairPrices((prices) => {
      const cloud = prices || [];
      const result = mergeRepairPriceCatalog(INITIAL_REPAIR_PRICES, cloud);
      setRepairPrices(result.next);
      if (!repairPriceSeedRef.current) {
        const cloudFps = new Set(cloud.map((item) => repairPriceFingerprint(item)));
        const missing = result.next.filter((item) => !cloudFps.has(repairPriceFingerprint(item)));
        if (missing.length) {
          repairPriceSeedRef.current = true;
          void saveRepairPriceCatalogToFirestore(missing);
        }
      }
    });
  }, [activeModule]);

  useEffect(() => {
    if (activeModule !== 'inventory') return;
    return subscribeToInventoryMovements((movs) => {
      const next = mergeByIdKeep(inventoryMovementsRef.current, movs);
      inventoryMovementsRef.current = next;
      setInventoryMovements(next);
      if (movs.length < LIVE_LIMIT.movements) setMovementsHasMore(false);
      if (cloudProductsRef.current.length > 0) {
        publishCatalogFromCloud(cloudProductsRef.current);
      }
    });
  }, [activeModule]);

  useEffect(() => {
    if (activeModule !== 'pos' && activeModule !== 'sales') return;
    return subscribeToCreditAccounts((accounts) => {
      setCreditAccounts(accounts || []);
    });
  }, [activeModule]);

  useEffect(() => {
    if (!needsRepairsFeed) return;
    const unsubRepairs = subscribeToRepairRecords(
      (records) => {
        const visible = excludeDeletedRepairs(records, deletedRepairIdsRef.current);
        if (Array.isArray(records)) {
          cloudRepairIdsRef.current = new Set(visible.map((r) => r.id));
          setRepairsCloudReady(true);
        }
        setRepairRecords((prev) => {
          const fromCloud = keepIfCloudEmpty(visible, prev);
          const next = excludeDeletedRepairs(
            assembleRepairRecords(
              loadLegacyRepairRecords(),
              prev,
              localOnlyRef.current.repairs,
              fromCloud
            ),
            deletedRepairIdsRef.current
          );
          scheduleSaveCachedList('repairs', next);
          return next;
        });
      },
      (err) => {
        console.warn('[Taller] escucha de reparaciones:', err);
      }
    );
    const unsubRepairDeletions = subscribeToRepairDeletions((ids) => {
      mergeDeletedRepairIds(ids);
      const skip = deletedRepairIdsRef.current;
      localOnlyRef.current.repairs = excludeDeletedRepairs(localOnlyRef.current.repairs, skip);
      setRepairRecords((prev) => {
        const next = excludeDeletedRepairs(prev, skip);
        if (next.length === prev.length) return prev;
        scheduleSaveCachedList('repairs', next);
        return next;
      });
    });
    return () => {
      unsubRepairs();
      unsubRepairDeletions();
    };
  }, [needsRepairsFeed]);

  useEffect(() => {
    if (!needsAgendaFeed) return;
    return subscribeToAgendaTasks((rows) => {
      setAgendaTasks((prev) => {
        const fromCloud = keepIfCloudEmpty(rows, prev);
        const next = mergeByIdKeep(prev, fromCloud)
          .map((row) => normalizeAgendaTask(row))
          .filter((row): row is AgendaTask => Boolean(row))
          .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.createdAt.localeCompare(b.createdAt));
        agendaTasksRef.current = next;
        scheduleSaveCachedList('agenda', next);
        return next;
      });
    });
  }, [needsAgendaFeed]);

  const pullOlderSales = useCallback(async (): Promise<{ added: number; done: boolean }> => {
    const before = oldestTimestamp(salesTicketsRef.current, 'timestamp');
    if (!before) {
      salesHasMoreRef.current = false;
      setSalesHasMore(false);
      return { added: 0, done: true };
    }
    const extra = await fetchOlderSales(before, HISTORY_PAGE);
    if (extra.length > 0) {
      const next = sortByTimestampDesc(visibleSales(mergeByIdKeep(salesTicketsRef.current, extra)));
      salesTicketsRef.current = next;
      startTransition(() => setSalesTickets(next));
      scheduleSaveCachedList('sales', next);
      if (cloudProductsRef.current.length > 0) {
        publishCatalogFromCloud(cloudProductsRef.current);
      }
      void rememberCloudHistory({ tickets: extra }).catch((err) =>
        console.warn('[Historial] no se pudo guardar ventas en el equipo:', err)
      );
    }
    const done = extra.length < HISTORY_PAGE;
    if (done) {
      salesHasMoreRef.current = false;
      setSalesHasMore(false);
    }
    return { added: extra.length, done };
  }, []);

  const pullOlderExpenses = useCallback(async (): Promise<{ added: number; done: boolean }> => {
    const before = oldestTimestamp(expensesRef.current, 'timestamp');
    if (!before) {
      expensesHasMoreRef.current = false;
      setExpensesHasMore(false);
      return { added: 0, done: true };
    }
    const extra = await fetchOlderExpenses(before, HISTORY_PAGE);
    if (extra.length > 0) {
      const next = sortByTimestampDesc(mergeByIdKeep(expensesRef.current, extra));
      expensesRef.current = next;
      startTransition(() => setExpenses(next));
      scheduleSaveCachedList('expenses', next);
      void rememberCloudHistory({ expenses: extra }).catch((err) =>
        console.warn('[Historial] no se pudo guardar gastos en el equipo:', err)
      );
    }
    const done = extra.length < HISTORY_PAGE;
    if (done) {
      expensesHasMoreRef.current = false;
      setExpensesHasMore(false);
    }
    return { added: extra.length, done };
  }, []);

  const pullOlderCortes = useCallback(async (): Promise<{ added: number; done: boolean }> => {
    const before = oldestTimestamp(cortesRef.current, 'timestamp');
    if (!before) {
      cortesHasMoreRef.current = false;
      setCortesHasMore(false);
      return { added: 0, done: true };
    }
    const extra = await fetchOlderCortes(before, HISTORY_PAGE);
    if (extra.length > 0) {
      const next = sortByTimestampDesc(mergeByIdKeep(cortesRef.current, extra));
      cortesRef.current = next;
      startTransition(() => setCortesX(next));
      scheduleSaveCachedList('cortes', next);
      void rememberCloudHistory({ cortes: extra }).catch((err) =>
        console.warn('[Historial] no se pudo guardar cortes en el equipo:', err)
      );
    }
    const done = extra.length < HISTORY_PAGE;
    if (done) {
      cortesHasMoreRef.current = false;
      setCortesHasMore(false);
    }
    return { added: extra.length, done };
  }, []);

  const loadOlderSales = useCallback(async () => {
    if (historyBusy) return;
    setHistoryBusy('sales');
    try {
      await pullOlderSales();
    } catch (err) {
      console.warn('[Historial] ventas:', err);
    } finally {
      setHistoryBusy(null);
    }
  }, [historyBusy, pullOlderSales]);

  const loadOlderExpenses = useCallback(async () => {
    if (historyBusy) return;
    setHistoryBusy('expenses');
    try {
      await pullOlderExpenses();
    } catch (err) {
      console.warn('[Historial] gastos:', err);
    } finally {
      setHistoryBusy(null);
    }
  }, [historyBusy, pullOlderExpenses]);

  const loadOlderCortes = useCallback(async () => {
    if (historyBusy) return;
    setHistoryBusy('cortes');
    try {
      await pullOlderCortes();
    } catch (err) {
      console.warn('[Historial] cortes:', err);
    } finally {
      setHistoryBusy(null);
    }
  }, [historyBusy, pullOlderCortes]);

  const ensureSalesHistoryWindow = useCallback(async () => {
    if (historyBackfillRef.current) return;
    if (activeModuleRef.current !== 'sales') return;
    historyBackfillRef.current = true;
    const today = todayCashDateKey();
    try {
      for (let page = 0; page < SALES_HISTORY_MAX_PAGES; page++) {
        if (activeModuleRef.current !== 'sales') break;
        if (historyWindowReached(cortesRef.current, today, SALES_HISTORY_DAYS)) break;
        if (!cortesHasMoreRef.current) break;
        const result = await pullOlderCortes();
        if (result.added === 0) break;
        await yieldToUi();
      }
    } catch (err) {
      console.warn('[Historial] ventana de ventas:', err);
    } finally {
      historyBackfillRef.current = false;
    }
  }, [pullOlderCortes]);

  useEffect(() => {
    if (!liveHistoryReady) return;
    if (activeModule !== 'sales') return;
    void ensureSalesHistoryWindow();
  }, [liveHistoryReady, activeModule, ensureSalesHistoryWindow]);

  const applyFetchedCajaDocs = useCallback(
    (docs: { tickets: SaleTicket[]; expenses: Expense[]; cortes: CorteXRecord[] }) => {
      const merged = mergeCajaDocsWithSnapshots(docs);
      if (merged.tickets.length > 0) {
        const next = sortByTimestampDesc(visibleSales(mergeByIdKeep(salesTicketsRef.current, merged.tickets)));
        salesTicketsRef.current = next;
        startTransition(() => setSalesTickets(next));
        scheduleSaveCachedList('sales', next);
      }
      if (merged.expenses.length > 0) {
        const next = sortByTimestampDesc(mergeByIdKeep(expensesRef.current, merged.expenses));
        expensesRef.current = next;
        startTransition(() => setExpenses(next));
        scheduleSaveCachedList('expenses', next);
      }
        if (merged.cortes.length > 0) {
        const next = sortByTimestampDesc(
          withoutHollowAutoCloseCortes(mergeByIdKeep(cortesRef.current, merged.cortes))
        );
        cortesRef.current = next;
        startTransition(() => setCortesX(next));
        scheduleSaveCachedList('cortes', next);
      }
      void rememberCloudHistory(merged).catch((err) =>
        console.warn('[Dirección] no se pudo guardar el rango en el equipo:', err)
      );
    },
    []
  );

  const ensureCajaRange = useCallback(
    async (from: string, to: string) => {
      if (!from || !to) return;
      pendingCajaRangeRef.current = { from, to };
      if (rangeFetchRef.current) return;
      rangeFetchRef.current = true;
      setCajaRangeBusy(true);
      try {
        while (pendingCajaRangeRef.current) {
          const next = pendingCajaRangeRef.current;
          pendingCajaRangeRef.current = null;
          const missing = missingCashDays(loadedCajaDaysRef.current, next.from, next.to);
          if (missing.length === 0) continue;
          const extra = await fetchCajaDocsInDateRange(missing[0], missing[missing.length - 1]);
          applyFetchedCajaDocs(extra);
          markCashDaysLoaded(loadedCajaDaysRef.current, missing[0], missing[missing.length - 1]);
          await yieldToUi();
        }
      } catch (err) {
        console.warn('[Dirección] no se pudo traer el periodo visto:', err);
      } finally {
        rangeFetchRef.current = false;
        setCajaRangeBusy(false);
      }
    },
    [applyFetchedCajaDocs]
  );

  const loadOlderExecutiveHistory = useCallback(async () => {
    if (historyBusy) return;
    setHistoryBusy('sales');
    try {
      await pullOlderCortes();
      await yieldToUi();
      await pullOlderSales();
      await yieldToUi();
      await pullOlderExpenses();
    } catch (err) {
      console.warn('[Dirección] semanas anteriores:', err);
    } finally {
      setHistoryBusy(null);
    }
  }, [historyBusy, pullOlderCortes, pullOlderSales, pullOlderExpenses]);

  const loadOlderMovements = useCallback(async () => {
    if (historyBusy) return;
    const before = oldestTimestamp(inventoryMovements, 'timestamp');
    if (!before) {
      setMovementsHasMore(false);
      return;
    }
    setHistoryBusy('movements');
    try {
      const extra = await fetchOlderInventoryMovements(before, HISTORY_PAGE);
      if (extra.length < HISTORY_PAGE) setMovementsHasMore(false);
      if (extra.length > 0) {
        setInventoryMovements((prev) => mergeByIdKeep(prev, extra));
      }
    } catch (err) {
      console.warn('[Historial] kardex:', err);
    } finally {
      setHistoryBusy(null);
    }
  }, [historyBusy, inventoryMovements]);

  const loadOlderRepairs = useCallback(async () => {
    if (historyBusy) return;
    const before = oldestTimestamp(
      repairRecords.map((r) => ({ id: r.id, receivedAtIso: r.receivedAtIso || r.receivedAt || '' })),
      'receivedAtIso'
    );
    if (!before) {
      setRepairsHasMore(false);
      return;
    }
    setHistoryBusy('repairs');
    try {
      const extra = await fetchOlderRepairRecords(before, HISTORY_PAGE);
      if (extra.length < HISTORY_PAGE) setRepairsHasMore(false);
      if (extra.length > 0) {
        setRepairRecords((prev) => {
          const next = excludeDeletedRepairs(assembleRepairRecords(prev, extra), deletedRepairIdsRef.current);
          scheduleSaveCachedList('repairs', next);
          return next;
        });
      }
    } catch (err) {
      console.warn('[Historial] taller:', err);
    } finally {
      setHistoryBusy(null);
    }
  }, [historyBusy, repairRecords]);

  const handleModuleChange = useCallback((id: ModuleId) => {
    if (!canOpenModule(currentOperator, id)) return;
    startTransition(() => setActiveModule(id));
  }, [currentOperator]);

  // Cola de envío: lo capturado aquí sube solo, en orden y con reintentos.
  useEffect(() => startOutboxWorker(), []);

  useEffect(() => {
    const refreshPendingInventory = () => {
      void listPendingOutbox()
        .then((rows) => {
          syncPendingInventory(
            rows.flatMap((row) => pendingProductWritesFromOutboxPayload(row.payload))
          );
          if (cloudProductsRef.current.length > 0) {
            publishCatalogFromCloud(cloudProductsRef.current);
          }
        })
        .catch((err) => console.warn('[Inventario] No se pudo leer la cola pendiente:', err));
    };
    const unsub = subscribeOutboxStatus(() => refreshPendingInventory());
    refreshPendingInventory();
    return unsub;
  }, []);

  // Folios apartados por adelantado: sin esto, una caja que pierde la red
  // tendría que emitir folios provisionales.
  useEffect(() => {
    if (!hasCashTill(currentBranch.id)) return;
    const warm = (immediate = false) => {
      if (immediate) clearFolioLeaseCooldown();
      void warmUpFolios(currentBranch.id).catch((err) =>
        console.warn('[Folios] No se pudo apartar el bloque de folios:', err)
      );
    };
    warm();
    const interval = window.setInterval(() => warm(), 5 * 60 * 1000);
    const onOnline = () => warm(true);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', onOnline);
    };
  }, [currentBranch.id]);

  // Al abrir, recuperamos del disco lo que este equipo alcanzó a guardar.
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const [sales, exps, cortes, repairs] = await Promise.all([
          localSales(),
          localExpenses(),
          localCortes(),
          localRepairs()
        ]);
        if (cancelled) return;
        const visibleLocalRepairs = excludeDeletedRepairs(repairs, deletedRepairIdsRef.current);
        const visibleLocalSales = visibleSales(sales);
        localOnlyRef.current = { sales: visibleLocalSales, expenses: exps, cortes, repairs: visibleLocalRepairs };
        const legacy = excludeDeletedRepairs(loadLegacyRepairRecords(), deletedRepairIdsRef.current);
        if (visibleLocalRepairs.length > 0 || legacy.length > 0) {
          setRepairRecords((prev) => {
            const next = excludeDeletedRepairs(
              assembleRepairRecords(legacy, visibleLocalRepairs, prev),
              deletedRepairIdsRef.current
            );
            saveCachedList('repairs', next);
            return next;
          });
        }
        if (visibleLocalSales.length > 0) {
          setSalesTickets((prev) => sortByTimestampDesc(visibleSales(mergeWithLocal(prev, visibleLocalSales))));
        }
        if (exps.length > 0) {
          setExpenses((prev) => sortByTimestampDesc(mergeWithLocal(prev, exps)));
        }
        if (cortes.length > 0) {
          setCortesX((prev) =>
            sortByTimestampDesc(slimOldCortes(withoutHollowAutoCloseCortes(mergeWithLocal(prev, cortes))))
          );
        }
        void pruneOldLocalRecords().catch((err) =>
          console.warn('[Local] No se pudo limpiar el historial viejo:', err)
        );
      } catch (err) {
        console.warn('[Local] No se pudo leer el respaldo del equipo:', err);
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Cortes que quedaron pendientes con el esquema anterior pasan a la cola.
  useEffect(() => {
    let cancelled = false;
    const migrateAndRecover = async () => {
      for (const item of loadAllPendingCortes()) {
        if (cancelled) return;
        try {
          await commitCorte(
            {
              id: item.preferredSessionId || `${item.branchId}-${item.dateKey}`,
              timestamp: item.fechaCierreIso,
              dateStr: item.dateKey,
              timeStr: '',
              branchId: item.branchId,
              branchName: item.branchName,
              operatorName: item.operatorName,
              initialCashFund: 0,
              cashSales: 0,
              cardSales: 0,
              transferSales: 0,
              totalSales: 0,
              totalExpenses: 0,
              netIncome: 0,
              expectedCashInDrawer: item.efectivoContado,
              ticketIds: item.tickets.map((t) => t.id),
              expenseIds: item.expenses.map((e) => e.id),
              breakdown: {
                accesoriosTotal: 0,
                accesoriosCount: 0,
                abonosTotal: 0,
                abonosCount: 0,
                enganchesTotal: 0,
                enganchesCount: 0,
                reparacionesTotal: 0,
                reparacionesCount: 0,
                recargasTotal: 0,
                recargasCount: 0
              }
            },
            {
              branchId: item.branchId,
              branchName: item.branchName,
              operatorUid: item.operatorUid || currentOperator.id,
              operatorName: item.operatorName || currentOperator.name,
              efectivoContado: item.efectivoContado,
              fondoDejado: item.fondoDejado,
              notas: item.notas,
              fechaCierreIso: item.fechaCierreIso,
              preferredSessionId: item.preferredSessionId,
              dateKey: item.dateKey,
              ticketsSnapshot: item.tickets,
              expensesSnapshot: item.expenses
            }
          );
          removePendingCorte(item.branchId, item.dateKey);
        } catch (err) {
          console.warn('[CorteX] No se pudo migrar el corte pendiente:', err);
        }
      }

      try {
        await recoverMissingDailyCortes({
          operatorUid: currentOperator.id,
          operatorName: currentOperator.name,
          ticketsSnapshot: salesTicketsRef.current,
          expensesSnapshot: expensesRef.current
        });
      } catch (err) {
        console.warn('[CorteX] Recuperación de cortes del día:', err);
      }
      void purgeHollowAutoCloseCortesFromFirestore().catch((err) =>
        console.warn('[CorteX] No se pudieron limpiar cortes 23:00 vacíos:', err)
      );
      void retireNavojoaZeroCortesFromFirestore().catch((err) =>
        console.warn('[CorteX] No se pudo retirar Navojoa de cortes en $0:', err)
      );
    };
    void migrateAndRecover();
    return () => {
      cancelled = true;
    };
  }, [currentOperator.id, currentOperator.name]);

  // Respaldo del día: se rearma solo conforme entran ventas y gastos.
  useEffect(() => {
    if (!hasCashTill(currentBranch.id)) return;
    const run = () => {
      void ensureDailyBackup({
        branchId: currentBranch.id,
        branchName: currentBranch.name,
        tickets: salesTicketsRef.current,
        expenses: expensesRef.current,
        cortes: cortesRef.current
      }).catch((err) => console.warn('[Respaldo] No se pudo guardar el respaldo del día:', err));
    };
    const timer = window.setTimeout(run, 4000);
    const interval = window.setInterval(run, 120_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [currentBranch.id, currentBranch.name]);

  const isAdmin = normalizeRole(currentOperator.role) === 'admin';

  useEffect(() => {
    if (!isAdmin) return;
    let stopped = false;
    const tick = () => {
      import('../lib/payjoyStore')
        .then(({ syncPayJoy }) => (stopped ? null : syncPayJoy()))
        .catch((err) => console.error('[PayJoy]', err));
    };
    const first = setTimeout(tick, 15000);
    const timer = setInterval(tick, 30 * 60 * 1000);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [isAdmin]);

  useEffect(() => {
    if (!hasCashTill(currentBranch.id)) {
      setActiveCashSession(null);
      setSessionError(null);
      setTillLocked(false);
      return;
    }

    let cancelled = false;
    const applySync = async () => {
      try {
        const result = await syncPosCashSession({
          branchId: currentBranch.id,
          branchName: currentBranch.name,
          operatorUid: currentOperator.id,
          operatorName: currentOperator.name,
          initialFund: resolveOpeningCashFund({
            branchId: currentBranch.id,
            funds: branchCashFunds,
            sessionInitial: activeCashSession?.monto_inicial_efectivo,
            cortes: cortesX
          }),
          ticketsSnapshot: salesTicketsRef.current,
          expensesSnapshot: expensesRef.current,
          cortesSnapshot: cortesRef.current
        });
        if (cancelled) return;
        setActiveCashSession(result.session);
        rememberLastSession(currentBranch.id, result.session);
        void warmUpFolios(currentBranch.id);
        setTillLocked(result.tillLocked);
        if (result.closeFailed) {
          setSessionError(
            'La caja ya no cobra ventas después de las 11:00 p.m., pero el corte aún no se guardó en la nube. Abra Corte y ciérrelo; no se vaya hasta ver “corte guardado”.'
          );
        } else if (result.tillLocked) {
          setSessionError(
            'Caja cerrada a las 11:00 p.m. El siguiente turno abre después de medianoche.'
          );
        } else {
          setSessionError(null);
        }
      } catch (err) {
        console.error('Error loading cash session:', err);
        if (!cancelled) {
          markCloudDown(
            'No se pudo conectar el turno de caja con la nube. Las ventas de este equipo siguen aquí. No cobre más hasta ver el turno, pero sí puede intentar cerrar el corte.'
          );
        }
      }
    };

    const unsub = subscribeToOpenCashSession(
      currentBranch.id,
      (ses) => {
        if (cancelled) return;
        if (ses && ses.estado === 'ABIERTA' && !sessionNeedsAutomaticCorte(ses) && canOpenNewCashSession()) {
          setActiveCashSession(ses);
          setTillLocked(false);
          setSessionError(null);
          return;
        }
        void applySync();
      },
      (err) => {
        console.error('Error subscribing to cash session:', err);
        if (!cancelled) setCloudSynced(false);
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [currentBranch.id, currentBranch.name, currentOperator.id, currentOperator.name]);

  useEffect(() => {
    if (activeModule !== 'sales' && activeModule !== 'executive') return;
    return subscribeToAllOpenCashSessions((sessions) => {
      setOpenSessionsByBranch(sessions);
    });
  }, [activeModule]);

  useEffect(() => {
    if (!activeCashSession?.id || !hasCashTill(currentBranch.id)) return;
    const branchId = normalizeBranchId(currentBranch.id);
    setOpenSessionsByBranch((prev) => {
      if (prev[branchId]?.id === activeCashSession.id && prev[branchId] === activeCashSession) return prev;
      return { ...prev, [branchId]: activeCashSession };
    });
  }, [activeCashSession, currentBranch.id]);

  useEffect(() => {
    const runNightClose = async () => {
      if (nightCloseRanRef.current) return;
      if (!loggedInBeforeCashClose(loggedInAtRef.current)) return;

      nightCloseRanRef.current = true;
      setNightClosing(true);
      try {
        if (hasCashTill(currentBranch.id)) {
          const due = await closeCashSessionIfDue({
            branchId: currentBranch.id,
            branchName: currentBranch.name,
            operatorUid: currentOperator.id,
            operatorName: currentOperator.name,
            initialFund: resolveOpeningCashFund({
              branchId: currentBranch.id,
              funds: branchCashFunds,
              sessionInitial: activeCashSession?.monto_inicial_efectivo,
              cortes: cortesX
            }),
            ticketsSnapshot: salesTicketsRef.current,
            expensesSnapshot: expensesRef.current
          });
          const unstampedTickets = salesTicketsRef.current.filter(
            (t) =>
              normalizeBranchId(t.branchId) === normalizeBranchId(currentBranch.id) &&
              !t.corteXId &&
              hermosilloDateKey(t.timestamp) === getHermosilloClock().dateKey
          );
          if (!due.closed && (due.session?.estado === 'ABIERTA' || unstampedTickets.length > 0)) {
            await closeOpenShiftForBranch({
              branchId: currentBranch.id,
              branchName: currentBranch.name,
              operatorUid: currentOperator.id,
              operatorName: currentOperator.name,
              ticketsSnapshot: salesTicketsRef.current,
              expensesSnapshot: expensesRef.current,
              preferredSessionId: due.session?.id || activeCashSession?.id,
              notas: 'Cierre automático 23:00 (hora Sonora). Efectivo contado = esperado porque no hubo arqueo en mostrador.',
              persistOperatorFund: false,
              createIfMissing: unstampedTickets.length > 0
            });
          }
        }
      } catch (err) {
        console.error('Error en cierre automático 23:00:', err);
        const dateKey = getHermosilloClock().dateKey;
        const branchTicketsToday = salesTicketsRef.current.filter(
          (t) =>
            normalizeBranchId(t.branchId) === normalizeBranchId(currentBranch.id) &&
            hermosilloDateKey(t.timestamp) === dateKey
        );
        await enqueue({
          kind: 'corteClose',
          groupKey: normalizeBranchId(currentBranch.id),
          id: `corte-${normalizeBranchId(currentBranch.id)}-${dateKey}`,
          label: `Cierre 11 p.m. ${currentBranch.name} ${dateKey}`,
          payload: {
            branchId: currentBranch.id,
            branchName: currentBranch.name,
            operatorUid: currentOperator.id,
            operatorName: currentOperator.name,
            fondoDejado: resolveOpeningCashFund({
              branchId: currentBranch.id,
              funds: branchCashFunds,
              sessionInitial: activeCashSession?.monto_inicial_efectivo,
              cortes: cortesX
            }),
            persistOperatorFund: false,
            notas: 'Cierre automático 23:00 (hora Sonora). Se reintenta desde la cola del equipo.',
            fechaCierreIso: `${dateKey}T23:00:00-07:00`,
            preferredSessionId: activeCashSession?.id,
            dateKey,
            // Sin ventas ni turno que cerrar, no inventamos un corte vacío.
            createIfMissing: branchTicketsToday.length > 0,
            ticketsSnapshot: salesTicketsRef.current.filter(
              (t) => normalizeBranchId(t.branchId) === normalizeBranchId(currentBranch.id)
            ),
            expensesSnapshot: expensesRef.current.filter(
              (e) => normalizeBranchId(e.branchId) === normalizeBranchId(currentBranch.id)
            )
          }
        });
        nightCloseRanRef.current = false;
        setNightClosing(false);
        setSessionError(
          'No se pudo guardar el corte de las 11:00 p.m. en la nube. No cierre esta ventana: abra Corte y ciérrelo. El siguiente intento se hará solo.'
        );
        return;
      }
      window.setTimeout(() => onLogout(), 1400);
    };

    const interval = window.setInterval(() => {
      void runNightClose();
    }, 20_000);
    const timeout = window.setTimeout(() => {
      void runNightClose();
    }, msUntilCashClose());
    void runNightClose();

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [currentBranch.id, currentBranch.name, currentOperator.id, currentOperator.name, onLogout]);

  useEffect(() => {
    if (!canOpenModule(currentOperator, activeModule)) {
      setActiveModule(defaultModuleForOperator(currentOperator));
    }
  }, [currentOperator, activeModule]);

  // Inventory Movement Recording Helper
  const handleRecordInventoryMovement = (movementData: Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement) => {
    const newMovement: InventoryMovement = {
      ...movementData,
      id: (movementData as any).id || `mov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: (movementData as any).timestamp || new Date().toISOString()
    };

    inventoryMovementsRef.current = [newMovement, ...inventoryMovementsRef.current];
    setInventoryMovements((prev) => [newMovement, ...prev]);
    saveInventoryMovementToFirestore(newMovement).catch((err) =>
      console.error('Error saving inventory movement to Firestore:', err)
    );
    announceMerchandiseArrival(newMovement);

    alertAdminsOfInventoryMovement(newMovement);
  };

  const alertAdminsOfInventoryMovement = (movement: InventoryMovement) => {
    if (!shouldAlertAdminsForInventoryMovement(movement, currentOperator)) return;
    const notice = buildInventoryControlNotice({
      movement,
      operator: currentOperator,
      branchId: currentBranch?.id || 'all'
    });
    notificationsRef.current = [notice, ...notificationsRef.current.filter((n) => n.id !== notice.id)];
    setNotifications((prev) => [notice, ...prev.filter((n) => n.id !== notice.id)]);
    saveNotificationToFirestore(notice).catch((err) =>
      console.error('Error avisando control de inventario:', err)
    );
  };

  const announceMerchandiseArrival = (movement: InventoryMovement) => {
    const arrival = arrivalFromMovement(movement);
    if (!arrival) return;
    const notice = upsertMerchandiseReceiptNotice(notificationsRef.current, arrival);
    notificationsRef.current = [notice, ...notificationsRef.current.filter((n) => n.id !== notice.id)];
    setNotifications((prev) => [notice, ...prev.filter((n) => n.id !== notice.id)]);
    saveNotificationToFirestore(notice).catch((err) =>
      console.error('Error avisando mercancía a la sucursal:', err)
    );
  };

  const stampInventoryMovement = (
    movementData: Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement
  ): InventoryMovement => ({
    ...movementData,
    id: (movementData as InventoryMovement).id || `mov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: (movementData as InventoryMovement).timestamp || new Date().toISOString()
  });

  const handleCommitEquipmentIngreso = (
    incoming: Product,
    base: Product | null | undefined,
    rawMovements: Array<Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement> = []
  ) => {
    const catalogBase = base || productsRef.current.find((p) => p.id === incoming.id) || null;
    let next = isEquipmentProduct(incoming) ? sanitizeEquipmentProduct(incoming) : incoming;
    if (catalogBase && isEquipmentProduct(catalogBase) && isEquipmentProduct(next)) {
      next = applyInventoryWrite(catalogBase, next, snapshotInventory(catalogBase));
    }
    const movements = rawMovements.map((row) =>
      stampInventoryMovement({ ...row, productId: incoming.id })
    );
    next = sealProductWithIngresoMovements(next, movements);

    rememberProduct(next);
    setProducts((prev) => {
      const idx = prev.findIndex((p) => p.id === next.id);
      if (idx === -1) return [...prev, next];
      return prev.map((p, i) => (i === idx ? next : p));
    });
    rememberPendingProductWrite(next, catalogBase);

    for (const movement of movements) {
      inventoryMovementsRef.current = [movement, ...inventoryMovementsRef.current.filter((m) => m.id !== movement.id)];
      setInventoryMovements((prev) => [movement, ...prev.filter((m) => m.id !== movement.id)]);
      announceMerchandiseArrival(movement);
      alertAdminsOfInventoryMovement(movement);
    }

    if (movements.length > 0) {
      commitEquipmentIngreso({ product: next, base: catalogBase, movements }).catch((err) => {
        console.error('Error encolando el ingreso de equipo:', err);
        setSessionError(
          'El IMEI quedó en este equipo, pero no se pudo enviar anaquel y kardex juntos a la nube. Revise el chip de sincronización.'
        );
      });
      return;
    }
    queueProductWrite(next, catalogBase);
  };

  // Repair Price Catalog Handlers
  const handleAddRepairPrice = (newItem: RepairPriceItem) => {
    setRepairPrices((prev) => [newItem, ...prev]);
    saveRepairPriceToFirestore(newItem).catch((err) => console.error('Error saving repair price:', err));
  };

  const handleUpdateRepairPrice = (updatedItem: RepairPriceItem) => {
    setRepairPrices((prev) => prev.map((p) => (p.id === updatedItem.id ? updatedItem : p)));
    saveRepairPriceToFirestore(updatedItem).catch((err) => console.error('Error updating repair price:', err));
  };

  const handleDeleteRepairPrice = (id: string) => {
    setRepairPrices((prev) => prev.filter((p) => p.id !== id));
    deleteRepairPriceFromFirestore(id).catch((err) => console.error('Error deleting repair price:', err));
  };

  const handleImportRepairPrices = async (incoming: RepairPriceItem[]) => {
    const result = mergeRepairPriceCatalog(repairPrices, incoming);
    setRepairPrices(result.next);
    const imported = new Set(incoming.map((item) => repairPriceFingerprint(item)));
    const toSave = result.next.filter((item) => imported.has(repairPriceFingerprint(item)));
    await saveRepairPriceCatalogToFirestore(toSave);
  };

  // Complete Sale Handler (Deducts stock & records ticket with strict IMEI removal, inventory movement log and Firestore Sync)
  const handleCompleteSale = async (ticket: SaleTicket): Promise<SaleTicket | void> => {
    if (saleInFlightIdsRef.current.has(ticket.id)) {
      return;
    }
    saleInFlightIdsRef.current.add(ticket.id);

    try {
      const historic = ticket.historicPost;
      if (
        !historic &&
        normalizeRole(currentOperator.role) !== 'admin' &&
        isAfterCashClose() &&
        hasCashTill(ticket.branchId)
      ) {
        await closeCashSessionIfDue({
          branchId: ticket.branchId,
          branchName: currentBranch.name,
          operatorUid: currentOperator.id,
          operatorName: currentOperator.name,
          initialFund: resolveOpeningCashFund({
            branchId: ticket.branchId,
            funds: branchCashFunds,
            cortes: cortesX
          })
        });
        throw new CashTillLockedError();
      }

      if (await saleAlreadyCommitted(ticket.id)) {
        return;
      }

      let session = activeCashSession;
      if (historic) {
        session = null;
        const dateKey = historic.saleDateKey;
        const closed = findClosedCorteForDay(cortesRef.current, ticket.branchId, dateKey);
        if (closed) {
          ticket = {
            ...ticket,
            sesion_caja_id: closed.sesion_caja_id || closed.id,
            corteXId: closed.id,
            corteXClosedAt: closed.timestamp
          };
        } else {
          try {
            const found = await findSessionForCorteClose(ticket.branchId, dateKey);
            if (found) {
              ticket = {
                ...ticket,
                sesion_caja_id: found.id,
                corteXId: found.estado === 'CERRADA' ? found.id : ticket.corteXId,
                corteXClosedAt: found.estado === 'CERRADA' ? found.fecha_cierre || ticket.corteXClosedAt : ticket.corteXClosedAt
              };
            }
          } catch (sessionErr) {
            console.warn('No se halló el turno de ese día; la venta se guarda con la fecha indicada.', sessionErr);
          }
        }
      } else if (
        (!session || session.sucursal_id !== ticket.branchId || session.estado !== 'ABIERTA') &&
        hasCashTill(ticket.branchId)
      ) {
        try {
          session = await Promise.race([
            getActiveCashSession(
              ticket.branchId,
              currentBranch.name,
              currentOperator.name,
              resolveOpeningCashFund({
                branchId: ticket.branchId,
                funds: branchCashFunds,
                cortes: cortesX
              }),
              currentOperator.id
            ),
            new Promise<SesionCaja>((_, reject) => {
              window.setTimeout(() => reject(new Error('La nube no contestó a tiempo.')), 4000);
            })
          ]);
          setActiveCashSession(session);
        } catch (sessionErr) {
          if (sessionErr instanceof CashTillLockedError) throw sessionErr;
          // Sin nube seguimos cobrando: el turno se resuelve al subir la venta.
          console.warn('Turno no confirmado en la nube; la venta se guarda en el equipo.', sessionErr);
        }
      }

      const enrichedTicket: SaleTicket = {
        ...ticket,
        total: money(Number(ticket.total) || 0),
        folio: ticket.folio,
        sucursal_id: ticket.branchId,
        sesion_caja_id: session?.id || ticket.sesion_caja_id
      };
      if (!enrichedTicket.folio) {
        enrichedTicket.folio = await allocateFolio(enrichedTicket.branchId, enrichedTicket.timestamp);
      }

      const catalogNow = productsRef.current;
      enrichedTicket.items = (enrichedTicket.items || []).map((item) => {
        const imei = item.metadata?.imei;
        if (!imei) {
          if (item.metadata?.stockBranchId) return item;
          return {
            ...item,
            metadata: { ...item.metadata, stockBranchId: enrichedTicket.branchId }
          };
        }
        if (item.metadata?.stockBranchId) return item;
        const hit = findImeiOnCatalog(catalogNow, imei);
        return {
          ...item,
          metadata: {
            ...item.metadata,
            stockBranchId: hit?.branchId || enrichedTicket.branchId
          }
        };
      });
      const ticketImeis = enrichedTicket.items
        .map((item) => normalizeImei(item.metadata?.imei))
        .filter(Boolean);
      if (ticketImeis.length > 0) enrichedTicket.imeis = ticketImeis;
      const saleCards = enrichedTicket.items.flatMap((item) => {
        const meta = item.metadata;
        if (meta?.saleType !== 'credito' || !meta.imei) return [];
        const ready = saleCardReady({
          whatsapp: meta.clientPhone || '',
          installmentAmount: Number(meta.installmentAmount) || 0,
          totalWeeks: Number(meta.totalWeeks) || 0,
          inePhotoDataUrl: meta.inePhotoDataUrl || '',
          barcodeId: meta.loyaltyBarcode || '',
          address: meta.clientAddress || '',
          tagCurp: meta.tagCurp || ''
        });
        if (ready) return [];
        return [{
          clientName: meta.clientName || 'Cliente',
          whatsapp: meta.clientPhone || '',
          platform: meta.financingPlatform || 'CrediYa',
          model: meta.deviceModel || item.product.name,
          imei: meta.imei,
          installmentAmount: Number(meta.installmentAmount) || 0,
          totalWeeks: Number(meta.totalWeeks) || 0,
          inePhotoDataUrl: meta.inePhotoDataUrl || '',
          barcodeId: meta.loyaltyBarcode || '',
          address: meta.clientAddress || '',
          tagCurp: meta.tagCurp || '',
          branchId: enrichedTicket.branchId,
          branchName: getBranchDisplayName(enrichedTicket.branchId),
          operatorName: enrichedTicket.operatorName || currentOperator.name,
          ticketId: enrichedTicket.id,
          whatsappConsent: meta.whatsappConsent === true
        }];
      });
      enrichedTicket.items = enrichedTicket.items.map((item) => {
        if (!item.metadata?.inePhotoDataUrl) {
          return { ...item, product: slimProductForTicket(item.product, item.metadata?.imei) };
        }
        const { inePhotoDataUrl: _photo, ...metadata } = item.metadata;
        return {
          ...item,
          metadata,
          product: slimProductForTicket(item.product, item.metadata?.imei)
        };
      });

    const saleMovements: InventoryMovement[] = [];
    const qtyByProduct = new Map<string, number>();
    const imeisByProduct = new Map<string, string[]>();
    const stockBranchByProduct = new Map<string, string>();

    enrichedTicket.items.forEach((item) => {
      if (isNonInventorySaleItem(item)) return;
      const catalog = catalogNow.find((p) => p.id === item.product.id)
        || catalogNow.find((p) => item.metadata?.imei && (
          collectProductImeis(p).some((im) => imeisEqual(im, item.metadata!.imei))
        ));
      const prod = catalog || item.product;
      const prodId = prod.id;
      const stockBranch = restoreBranchForSaleItem(item, enrichedTicket.branchId);
      stockBranchByProduct.set(prodId, stockBranch);
      qtyByProduct.set(prodId, (qtyByProduct.get(prodId) || 0) + (item.quantity || 1));
      if (item.metadata?.imei) {
        imeisByProduct.set(prodId, [...(imeisByProduct.get(prodId) || []), item.metadata.imei]);
      }

      const stockBranchName = ALL_BRANCHES.find((b) => b.id === stockBranch)?.name || stockBranch;
      saleMovements.push({
        id: newUniqueId('mov'),
        timestamp: new Date().toISOString(),
        type: 'venta',
        productId: prodId,
        productCode: prod.code || 'S/C',
        productName: catalog?.name || prod.name || 'Artículo',
        category: prod.category,
        inventoryType: prod.inventoryType,
        quantity: -(item.quantity || 1),
        targetBranchId: stockBranch,
        targetBranchName: stockBranchName,
        operatorName: enrichedTicket.operatorName || currentOperator.name,
        operatorId: currentOperator.id,
        ticketId: enrichedTicket.id,
        unitPrice: item.unitPrice,
        details: `Venta POS en Ticket #${enrichedTicket.folio || enrichedTicket.id}: ${item.quantity} pza(s) en ${stockBranchName}`,
        imeis: item.metadata?.imei ? [normalizeImei(item.metadata.imei)] : undefined
      });
    });

    const productWrites: Array<{ product: Product; base: Product }> = [];
    const nextCatalog = catalogNow.map((p) => {
      const qty = qtyByProduct.get(p.id) || 0;
      const soldImeis = (imeisByProduct.get(p.id) || []).map((im) => {
        const listed = collectProductImeis(p).find((stored) => imeisEqual(stored, im));
        return listed || normalizeImei(im);
      });
      if (qty <= 0 && soldImeis.length === 0) return p;

      soldImeis.forEach((im) => recentlySoldImeisRef.current.add(im));

      let updatedProduct: Product;
      if (isEquipmentProduct(p) && soldImeis.length > 0) {
        updatedProduct = removeImeisFromProduct(p, soldImeis);
      } else {
        updatedProduct = removeAccessoryStock(
          p,
          stockBranchByProduct.get(p.id) || enrichedTicket.branchId,
          qty || soldImeis.length
        );
      }
      productWrites.push({ product: updatedProduct, base: p });
      rememberPendingProductWrite(updatedProduct, p);
      return updatedProduct;
    });

    await commitSale(enrichedTicket, {
      products: productWrites,
      movements: saleMovements
    });
    localOnlyRef.current.sales = [
      enrichedTicket,
      ...localOnlyRef.current.sales.filter((t) => t.id !== enrichedTicket.id)
    ];
    setSalesTickets((prev) => {
      const next = [enrichedTicket, ...prev.filter((t) => t.id !== enrichedTicket.id)];
      salesTicketsRef.current = next;
      saveCachedList('sales', next);
      return next;
    });
    observeTrustedIso(enrichedTicket.timestamp);
    if (session) rememberLastSession(ticket.branchId, session);

    if (saleMovements.length > 0) {
      inventoryMovementsRef.current = [
        ...saleMovements,
        ...inventoryMovementsRef.current.filter((row) => !saleMovements.some((mov) => mov.id === row.id))
      ];
      setInventoryMovements(inventoryMovementsRef.current);
    }
    setProducts(nextCatalog);
    scheduleSaveCachedList('products', nextCatalog);

      if (enrichedTicket.corteXId) {
        const closed =
          findClosedCorteForDay(
            cortesRef.current,
            enrichedTicket.branchId,
            enrichedTicket.historicPost?.saleDateKey || ''
          ) ||
          cortesRef.current.find(
            (c) => c.id === enrichedTicket.corteXId || c.sesion_caja_id === enrichedTicket.corteXId
          );
        if (closed) {
          const updated = applyTicketToCorte(closed, enrichedTicket);
          void commitCorteSnapshot(updated).catch((err) =>
            console.warn('No se pudo actualizar el corte cerrado:', err)
          );
          localOnlyRef.current.cortes = [
            updated,
            ...localOnlyRef.current.cortes.filter((c) => c.id !== updated.id)
          ];
          setCortesX((prev) => {
            const next = [updated, ...prev.filter((c) => c.id !== updated.id)];
            saveCachedList('cortes', next);
            return next;
          });
        }
      }

    const nowIso = new Date().toISOString();
    const branchName = getBranchDisplayName(enrichedTicket.branchId);
    for (const item of enrichedTicket.items) {
      const meta = item.metadata;
      if (meta?.saleType === 'credito' && (meta.remainingBalance || 0) > 0 && meta.imei) {
        const account: CreditAccount = {
          id: newUniqueId('cred'),
          clientName: meta.clientName || 'Cliente',
          clientPhone: meta.clientPhone,
          imei: meta.imei,
          deviceModel: meta.deviceModel || item.product.name,
          fullPrice: money(meta.fullPrice || 0),
          downPayment: money(meta.downPayment || item.totalPrice || 0),
          remainingBalance: money(meta.remainingBalance || 0),
          financingPlatform: meta.financingPlatform || 'Crédito',
          branchId: enrichedTicket.branchId,
          branchName,
          operatorName: enrichedTicket.operatorName,
          originTicketId: enrichedTicket.id,
          status: 'activo',
          createdAt: nowIso,
          updatedAt: nowIso
        };
        setCreditAccounts((prev) => [account, ...prev]);
        saveCreditAccountToFirestore(account).catch((err) => console.error('Error saving credit account:', err));
      }
      const card = saleCards.find((row) => row.imei.replace(/\D/g, '') === String(meta?.imei || '').replace(/\D/g, ''));
      if (card) {
        try {
          await createLoyaltyFromSale(card);
        } catch (cardErr) {
          console.error('No se pudo generar la ficha de fidelidad:', cardErr);
          window.alert('La venta quedó guardada, pero no se generó la ficha de fidelidad. Avisa a administración.');
        }
      }

      // El equipo se marca entregado solo cuando el saldo quedó cobrado.
      if (meta?.repairId && meta.repairType === 'saldo_final') {
        const pending = repairRecordsRef.current.find((r) => r.id === meta.repairId);
        if (pending && pending.status !== 'entregado') {
          void persistRepairRecord({
            ...pending,
            status: 'entregado',
            pendingBalance: 0,
            deliveredAt: safeFormatDate(nowIso) + ' ' + safeFormatTime(nowIso),
            deliveredAtIso: nowIso,
            deliveredByName: currentOperator.name,
            deliveryTicketId: enrichedTicket.folio || enrichedTicket.id
          }).catch((err) => console.error('Error marcando la entrega del equipo:', err));
        }
      }

      if (meta?.saleType === 'abono' && meta.creditAccountId) {
        applyCreditAbonoToAccount(meta.creditAccountId, item.totalPrice || item.unitPrice || 0)
          .then((updated) => {
            if (!updated) return;
            setCreditAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          })
          .catch((err) => console.error('Error applying credit payment:', err));
      }
    }

    return enrichedTicket;
    } catch (err) {
      console.error('Error completing sale:', err);
      throw err instanceof Error
        ? err
        : new Error('No se pudo guardar la venta. El ticket sigue en pantalla; inténtalo de nuevo.');
    } finally {
      saleInFlightIdsRef.current.delete(ticket.id);
    }
  };

  const handleDeleteSaleTicket = async (ticket: SaleTicket | string, reason?: string) => {
    const ticketId = typeof ticket === 'string' ? ticket : ticket.id;
    const ticketData =
      typeof ticket === 'object'
        ? ticket
        : salesTicketsRef.current.find((row) => row.id === ticketId);
    if (ticketId) mergeDeletedSaleIds([ticketId]);
    for (const item of ticketData?.items || []) {
      const imei = normalizeImei(item.metadata?.imei);
      if (imei) recentlySoldImeisRef.current.delete(imei);
    }
    const nextTickets = visibleSales(salesTicketsRef.current.filter((t) => t.id !== ticketId));
    salesTicketsRef.current = nextTickets;
    setSalesTickets(nextTickets);
    saveCachedList('sales', nextTickets);
    // Sin esto el ticket cancelado reaparecía al recargar, desde el respaldo local.
    localOnlyRef.current.sales = visibleSales(localOnlyRef.current.sales.filter((t) => t.id !== ticketId));
    await forgetLocalSale(ticketId);
    await deleteSaleTicketFromFirestore(ticket, {
      reason: reason || 'Error de captura de operador',
      operatorName: currentOperator.name
    });
    await deleteLoyaltyForTicket(ticketId).catch((err) =>
      console.warn('No se pudo quitar la ficha pendiente de la venta cancelada:', err)
    );

    const corteId = ticketData?.corteXId || ticketData?.sesion_caja_id;
    if (corteId) {
      const closed = cortesRef.current.find((c) => c.id === corteId || c.sesion_caja_id === corteId);
      if (closed) {
        const updated = removeTicketFromCorte(closed, ticketId);
        void commitCorteSnapshot(updated).catch((err) =>
          console.warn('No se pudo actualizar el corte al eliminar la venta:', err)
        );
        localOnlyRef.current.cortes = [
          updated,
          ...localOnlyRef.current.cortes.filter((c) => c.id !== updated.id)
        ];
        setCortesX((prev) => {
          const next = [updated, ...prev.filter((c) => c.id !== updated.id)];
          saveCachedList('cortes', next);
          return next;
        });
      }
    }
  };

  const handleDeleteExpense = async (expense: Expense | string, reason?: string) => {
    const expenseId = typeof expense === 'string' ? expense : expense.id;
    const expenseData =
      typeof expense === 'object'
        ? expense
        : expensesRef.current.find((row) => row.id === expenseId);
    setExpenses((prev) => {
      const next = prev.filter((e) => e.id !== expenseId);
      saveCachedList('expenses', next);
      return next;
    });
    localOnlyRef.current.expenses = localOnlyRef.current.expenses.filter((e) => e.id !== expenseId);
    await forgetLocalExpense(expenseId);
    await deleteExpenseFromFirestore(expenseData || expenseId, {
      reason: reason || 'Error de captura de operador',
      operatorName: currentOperator.name
    });

    const corteId = expenseData?.corteXId || expenseData?.sesion_caja_id;
    if (corteId) {
      const closed = cortesRef.current.find((c) => c.id === corteId || c.sesion_caja_id === corteId);
      if (closed) {
        const updated = removeExpenseFromCorte(closed, expenseId);
        void commitCorteSnapshot(updated).catch((err) =>
          console.warn('No se pudo actualizar el corte al eliminar el gasto:', err)
        );
        localOnlyRef.current.cortes = [
          updated,
          ...localOnlyRef.current.cortes.filter((c) => c.id !== updated.id)
        ];
        setCortesX((prev) => {
          const next = [updated, ...prev.filter((c) => c.id !== updated.id)];
          saveCachedList('cortes', next);
          return next;
        });
      }
    }
  };

  /** Guarda el equipo en taller en este aparato y lo encola para la nube. */
  const persistRepairRecord = async (record: RepairRecord): Promise<RepairRecord> => {
    if (deletedRepairIdsRef.current.has(record.id) || isDeletedRepair(record)) {
      throw new Error('Esta reparación fue eliminada.');
    }
    const previous = repairRecordsRef.current.find((r) => r.id === record.id);
    const saved = await commitRepairRecord(record);
    localOnlyRef.current.repairs = [
      saved,
      ...localOnlyRef.current.repairs.filter((r) => r.id !== saved.id)
    ];
    const nextRepairs = [saved, ...repairRecordsRef.current.filter((r) => r.id !== saved.id)];
    repairRecordsRef.current = nextRepairs;
    setRepairRecords((prev) => {
      const next = [saved, ...prev.filter((r) => r.id !== saved.id)];
      repairRecordsRef.current = next;
      saveCachedList('repairs', next);
      return next;
    });

    const plan = repairCostDueNotificationPlan(
      previous,
      saved,
      notificationsRef.current,
      saved.deliveredByName || currentOperator.name
    );
    if (plan.add) {
      const notification: AppNotification = {
        ...plan.add,
        id: repairCostDueNotificationId(saved.id),
        createdAt: 'Justo ahora',
        read: false
      };
      notificationsRef.current = [
        notification,
        ...notificationsRef.current.filter((n) => n.id !== notification.id)
      ];
      setNotifications((prev) => [notification, ...prev.filter((n) => n.id !== notification.id)]);
      saveNotificationToFirestore(notification).catch((err) =>
        console.error('Error avisando gasto de reparación:', err)
      );
    }
    if (plan.dismissIds.length > 0) {
      const dismiss = new Set(plan.dismissIds);
      notificationsRef.current = notificationsRef.current.filter((n) => !dismiss.has(n.id));
      setNotifications((prev) => prev.filter((n) => !dismiss.has(n.id)));
      plan.dismissIds.forEach((id) => {
        deleteNotificationFromFirestore(id).catch((err) =>
          console.error('Error quitando aviso de gasto de reparación:', err)
        );
      });
    }

    void syncLateRepairMatrizExpense(previous, saved).catch((err) =>
      console.warn('No se pudo cargar la refacción al Corte X de Matriz:', err)
    );
    return saved;
  };

  const pushLocalExpense = (expense: Expense) => {
    localOnlyRef.current.expenses = [
      expense,
      ...localOnlyRef.current.expenses.filter((row) => row.id !== expense.id)
    ];
    expensesRef.current = [expense, ...expensesRef.current.filter((row) => row.id !== expense.id)];
    setExpenses((prev) => {
      const next = [expense, ...prev.filter((row) => row.id !== expense.id)];
      saveCachedList('expenses', next);
      return next;
    });
  };

  const pushLocalCorte = (corte: CorteXRecord) => {
    localOnlyRef.current.cortes = [
      corte,
      ...localOnlyRef.current.cortes.filter((row) => row.id !== corte.id)
    ];
    cortesRef.current = [corte, ...cortesRef.current.filter((row) => row.id !== corte.id)];
    setCortesX((prev) => {
      const next = [corte, ...prev.filter((row) => row.id !== corte.id)];
      saveCachedList('cortes', next);
      return next;
    });
  };

  /** Pieza capturada después de entregar: se guarda el gasto de taller (Dirección / inversión), sin tocar el Corte X. */
  const syncLateRepairMatrizExpense = async (
    previous: RepairRecord | undefined,
    next: RepairRecord
  ) => {
    const matrizPlan = planLateRepairMatrizExpense({
      previous,
      next,
      operatorName: currentOperator.name,
      cortes: cortesRef.current,
      matrizOpenSession: openSessionsByBranchRef.current['b-matriz'] || null
    });
    if (matrizPlan.action === 'none') return;

    if (matrizPlan.action === 'remove' && matrizPlan.removeId) {
      const expenseId = matrizPlan.removeId;
      const existing = expensesRef.current.find((row) => row.id === expenseId);
      setExpenses((prev) => {
        const nextList = prev.filter((row) => row.id !== expenseId);
        saveCachedList('expenses', nextList);
        return nextList;
      });
      localOnlyRef.current.expenses = localOnlyRef.current.expenses.filter((row) => row.id !== expenseId);
      expensesRef.current = expensesRef.current.filter((row) => row.id !== expenseId);
      await forgetLocalExpense(expenseId);
      if (existing) {
        await deleteExpenseFromFirestore(existing, {
          reason: 'Se quitó el costo de pieza de la orden entregada',
          operatorName: currentOperator.name
        }).catch((err) => console.warn('No se pudo borrar el gasto de refacción:', err));
      }
      const corteId = existing?.corteXId || existing?.sesion_caja_id || matrizPlan.closedCorte?.id;
      if (corteId) {
        const closed =
          cortesRef.current.find((c) => c.id === corteId || c.sesion_caja_id === corteId) ||
          matrizPlan.closedCorte;
        if (closed) {
          const updated = removeExpenseFromCorte(closed, expenseId);
          pushLocalCorte(updated);
          await commitCorteSnapshot(updated).catch((err) =>
            console.warn('No se pudo quitar la refacción del corte cerrado:', err)
          );
        }
      }
      return;
    }

    if (matrizPlan.action !== 'upsert' || !matrizPlan.expense) return;
    const expense = matrizPlan.expense;
    await commitExpense(expense);
    pushLocalExpense(expense);
    if (matrizPlan.closedCorte) {
      const updated = applyExpenseToCorte(matrizPlan.closedCorte, expense);
      pushLocalCorte(updated);
      await commitCorteSnapshot(updated).catch((err) =>
        console.warn('No se pudo actualizar el Corte X de Matriz con la refacción:', err)
      );
    }
  };

  useEffect(() => {
    const inferred = excludeDeletedRepairs(
      inferRepairsFromTickets(salesTickets),
      deletedRepairIdsRef.current
    );
    if (inferred.length === 0) return;

    setRepairRecords((prev) => {
      const next = excludeDeletedRepairs(assembleRepairRecords(inferred, prev), deletedRepairIdsRef.current);
      const prevIds = new Set(prev.map((r) => r.id));
      if (next.length === prev.length && next.every((r) => prevIds.has(r.id))) return prev;
      saveCachedList('repairs', next);
      return next;
    });

    if (!repairsCloudReady) return;
    const cloudIds = cloudRepairIdsRef.current;
    if (!cloudIds) return;
    const current = repairRecordsRef.current;
    inferred.forEach((rec) => {
      if (deletedRepairIdsRef.current.has(rec.id)) return;
      if (!isPendingRepair(rec)) return;
      if (cloudIds.has(rec.id) || rescuedRepairIdsRef.current.has(rec.id)) return;
      const existing = current.find((row) => row.id === rec.id);
      if (existing && !isPendingRepair(existing)) return;
      if (findPendingDuplicate(current, rec)) return;
      const inferredFp = repairFingerprint(rec);
      if (
        inferredFp &&
        current.some((row) => !isPendingRepair(row) && repairFingerprint(row) === inferredFp)
      ) {
        return;
      }
      rescuedRepairIdsRef.current.add(rec.id);
      void persistRepairRecord(rec).catch((err) =>
        console.warn('[Taller] No se pudo rescatar la ficha', rec.id, err)
      );
    });
  }, [salesTickets, repairsCloudReady]);

  const handleAddRepairRecord = async (record: RepairRecord) => {
    await persistRepairRecord(record);
  };

  const handleUpdateRepairRecord = async (record: RepairRecord) => {
    await persistRepairRecord(record);
  };

  /**
   * Baja de un registro de taller. Se conserva como cancelado para que quede
   * constancia de quién lo dio de baja y por qué.
   */
  const handleCancelRepairRecord = async (record: RepairRecord, reason: string) => {
    await persistRepairRecord(
      cancelRepairRecord(record, {
        reason,
        operatorName: currentOperator.name,
        atIso: trustedIso()
      })
    );
  };

  /**
   * Borrado duro: solo el administrador. Quita la ficha de taller, caja e
   * historial y deja un tombstone para que un ticket viejo no la vuelva a armar.
   */
  const handleDeleteRepairRecord = async (record: RepairRecord, reason: string) => {
    if (!canDeleteRepair(currentOperator.role)) {
      throw new Error('Solo el administrador puede eliminar una reparación.');
    }
    const id = String(record.id || '').trim();
    if (!id) return;
    mergeDeletedRepairIds([id]);
    rescuedRepairIdsRef.current.delete(id);
    if (cloudRepairIdsRef.current) cloudRepairIdsRef.current.delete(id);
    localOnlyRef.current.repairs = localOnlyRef.current.repairs.filter((r) => r.id !== id);
    setRepairRecords((prev) => {
      const next = prev.filter((r) => r.id !== id);
      repairRecordsRef.current = next;
      saveCachedList('repairs', next);
      return next;
    });
    await forgetLocalRepair(id);
    await deleteRepairRecordFromFirestore(id, {
      operatorName: currentOperator.name,
      reason: reason || 'Eliminado por administrador'
    });
    const notifId = repairCostDueNotificationId(id);
    notificationsRef.current = notificationsRef.current.filter((n) => n.id !== notifId);
    setNotifications((prev) => prev.filter((n) => n.id !== notifId));
    deleteNotificationFromFirestore(notifId).catch(() => {});
  };

  const persistAgendaTask = async (task: AgendaTask) => {
    const saved = normalizeAgendaTask({
      ...task,
      updatedAt: task.updatedAt || trustedIso()
    });
    if (!saved) throw new Error('Escribe una tarea con fecha válida.');
    const next = [saved, ...agendaTasksRef.current.filter((row) => row.id !== saved.id)].sort(
      (a, b) => a.dateKey.localeCompare(b.dateKey) || a.createdAt.localeCompare(b.createdAt)
    );
    agendaTasksRef.current = next;
    setAgendaTasks(next);
    saveCachedList('agenda', next);
    await saveAgendaTaskToCloud(saved).catch((err) => {
      console.error('Error guardando la tarea de agenda:', err);
    });
  };

  const handleDeleteAgendaTask = async (task: AgendaTask) => {
    const next = agendaTasksRef.current.filter((row) => row.id !== task.id);
    agendaTasksRef.current = next;
    setAgendaTasks(next);
    saveCachedList('agenda', next);
    const notifId = `notif-agenda-${task.id}`;
    notificationsRef.current = notificationsRef.current.filter((n) => n.id !== notifId && n.agendaTaskId !== task.id);
    setNotifications((prev) => prev.filter((n) => n.id !== notifId && n.agendaTaskId !== task.id));
    deleteNotificationFromFirestore(notifId).catch(() => {});
    await deleteAgendaTaskFromCloud(task.id).catch((err) => {
      console.error('Error borrando la tarea de agenda:', err);
    });
  };

  useEffect(() => {
    const tick = () => {
      const next = getHermosilloClock();
      setAgendaClock((prev) =>
        prev.dateKey === next.dateKey && prev.hour === next.hour && prev.minute === next.minute ? prev : next
      );
    };
    tick();
    const timer = window.setInterval(tick, 20000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const plan = agendaNotificationPlan(agendaTasks, notificationsRef.current, agendaClock);
    if (plan.add.length === 0 && plan.dismissIds.length === 0) return;

    if (plan.add.length > 0) {
      const incoming = plan.add.map((row) => ({
        ...row,
        createdAt: 'Justo ahora',
        read: false
      }));
      const incomingIds = new Set(incoming.map((n) => n.id));
      notificationsRef.current = [
        ...incoming,
        ...notificationsRef.current.filter((n) => !incomingIds.has(n.id))
      ];
      setNotifications((prev) => [...incoming, ...prev.filter((n) => !incomingIds.has(n.id))]);
      incoming.forEach((notification) => {
        saveNotificationToFirestore(notification).catch((err) =>
          console.error('Error avisando tarea de agenda:', err)
        );
      });
    }

    if (plan.dismissIds.length > 0) {
      const dismiss = new Set(plan.dismissIds);
      notificationsRef.current = notificationsRef.current.filter((n) => !dismiss.has(n.id));
      setNotifications((prev) => prev.filter((n) => !dismiss.has(n.id)));
      plan.dismissIds.forEach((id) => {
        deleteNotificationFromFirestore(id).catch((err) =>
          console.error('Error quitando aviso de agenda:', err)
        );
      });
    }
  }, [agendaTasks, agendaClock, notifications]);

  // Add Expense Handler
  const handleAddExpense = async (expense: Expense) => {
    if (isAfterCashClose() && hasCashTill(expense.branchId)) {
      setSessionError('La caja ya cerró a las 11:00 p.m. No se registran gastos en este turno.');
      return;
    }
    let activeSessionId = expense.sesion_caja_id || activeCashSession?.id;
    if (!activeSessionId && hasCashTill(expense.branchId)) {
      try {
        const activeSes = await getActiveCashSession(
          expense.branchId,
          currentBranch.name,
          currentOperator.name,
          resolveOpeningCashFund({
            branchId: expense.branchId,
            funds: branchCashFunds,
            cortes: cortesX
          }),
          currentOperator.id
        );
        activeSessionId = activeSes.id;
        setActiveCashSession(activeSes);
      } catch {}
    }

    const enrichedExpense: Expense = {
      ...expense,
      sucursal_id: expense.branchId,
      sesion_caja_id: activeSessionId || expense.sesion_caja_id
    };

    await commitExpense(enrichedExpense);
    localOnlyRef.current.expenses = [
      enrichedExpense,
      ...localOnlyRef.current.expenses.filter((e) => e.id !== enrichedExpense.id)
    ];
    setExpenses((prev) => {
      const next = [enrichedExpense, ...prev.filter((e) => e.id !== enrichedExpense.id)];
      saveCachedList('expenses', next);
      return next;
    });
  };

  // Inventory Handlers
  const rememberProduct = (next: Product) => {
    const idx = productsRef.current.findIndex(
      (p) => p.id === next.id || p.code.trim().toUpperCase() === next.code.trim().toUpperCase()
    );
    if (idx === -1) productsRef.current = [...productsRef.current, next];
    else productsRef.current = productsRef.current.map((p, i) => (i === idx ? next : p));
  };

  const handleAddProduct = (newProd: Product) => {
    const existing = productsRef.current.find(
      (p) => p.id === newProd.id || p.code.trim().toUpperCase() === newProd.code.trim().toUpperCase()
    );
    if (existing && isEquipmentProduct(existing)) {
      const dest =
        inferEquipmentDest(newProd) ||
        (hasCashTill(currentBranch.id) ? toInventoryBranchId(currentBranch.id) : undefined);
      const incomingImeis = collectProductImeis(newProd);
      const merged = dest
        ? addImeisToProduct(existing, dest, incomingImeis)
        : sanitizeEquipmentProduct({
            ...existing,
            imeiList: [...collectProductImeis(existing), ...incomingImeis],
            imeis: [...collectProductImeis(existing), ...incomingImeis]
          });
      rememberProduct(merged);
      setProducts((prev) => prev.map((p) => (p.id === existing.id ? merged : p)));
      queueProductWrite(merged, existing);
      return;
    }
    if (existing && !isEquipmentProduct(existing) && !isEquipmentProduct(newProd)) {
      const dest =
        (['b-navojoa', 'b-huatabampo', 'b-matriz'] as const).find(
          (id) => accessoryStockAt(newProd, id) > 0
        ) || toInventoryBranchId(currentBranch.id);
      const qty = accessoryStockAt(newProd, dest) || Math.max(0, Number(newProd.stock) || 0);
      const merged = addAccessoryStock(
        {
          ...existing,
          name: newProd.name || existing.name,
          price: newProd.price ?? existing.price,
          costPrice: newProd.costPrice ?? existing.costPrice,
          supplier: newProd.supplier ?? existing.supplier
        },
        dest,
        qty
      );
      rememberProduct(merged);
      setProducts((prev) => prev.map((p) => (p.id === existing.id ? merged : p)));
      queueProductWrite(merged, existing);
      return;
    }
    const dest =
      inferEquipmentDest(newProd) ||
      (hasCashTill(currentBranch.id) ? toInventoryBranchId(currentBranch.id) : undefined);
    const sealed = isEquipmentProduct(newProd) ? sealEquipmentWrite(newProd, dest) : newProd;
    rememberProduct(sealed);
    setProducts((prev) => {
      const existingIdx = prev.findIndex(
        (p) => p.id === sealed.id || p.code.trim().toUpperCase() === sealed.code.trim().toUpperCase()
      );
      if (existingIdx !== -1) {
        const updatedList = [...prev];
        updatedList[existingIdx] = isEquipmentProduct(sealed)
          ? sealed
          : { ...prev[existingIdx], ...sealed };
        return updatedList;
      }
      return [...prev, sealed];
    });
    queueProductWrite(sealed, existing);
  };

  const handleUpdateProduct = (updatedProd: Product) => {
    const base = productsRef.current.find((p) => p.id === updatedProd.id);
    let next = isEquipmentProduct(updatedProd)
      ? sanitizeEquipmentProduct(updatedProd)
      : sanitizeAccessoryProduct(updatedProd);
    if (base && isEquipmentProduct(base) && isEquipmentProduct(next)) {
      next = applyInventoryWrite(base, next, snapshotInventory(base));
      const readdedSold = collectProductImeis(next).filter((im) => {
        const wasSold = [...recentlySoldImeisRef.current].some((sold) => imeisEqual(sold, im));
        if (!wasSold) return false;
        return !collectProductImeis(base).some((stored) => imeisEqual(stored, im));
      });
      if (readdedSold.length > 0) next = removeImeisFromProduct(next, readdedSold);
    }
    rememberProduct(next);
    setProducts((prev) => prev.map((p) => (p.id === next.id ? next : p)));
    queueProductWrite(next, base);
  };

  const handleReceivePurchase = async (draft: PurchaseDraft) => {
    if (draft.inventoryApplied) return;
    const targetBranchId = 'b-matriz';
    const targetBranchName = getBranchDisplayName(targetBranchId);
    draft.items.forEach((item) => {
      const qty = Number(item.quantity) || 0;
      if (qty <= 0) return;
      const code = (item.code || '').trim().toUpperCase();
      const name = (item.productName || '').trim().toLowerCase();
      const prod = productsRef.current.find((p) => {
        if (code && (p.code || '').trim().toUpperCase() === code) return true;
        return name && (p.name || '').trim().toLowerCase() === name;
      });
      if (!prod) return;
      const updated: Product = {
        ...addAccessoryStock(prod, targetBranchId, qty),
        costPrice: item.wholesalePrice > 0 ? money(item.wholesalePrice) : prod.costPrice
      };
      const newTotal = updated.stock;
      handleUpdateProduct(updated);
      handleRecordInventoryMovement({
        type: 'ingreso',
        productId: prod.id,
        productCode: prod.code || item.code || 'S/C',
        productName: prod.name,
        category: prod.category,
        inventoryType: prod.inventoryType,
        quantity: qty,
        previousStock: prod.stock,
        newStock: newTotal,
        targetBranchId,
        targetBranchName,
        operatorName: currentOperator.name,
        operatorId: currentOperator.id,
        reason: 'Recepción de compra',
        details: `Pedido ${draft.title} · ${draft.supplierName} · +${qty} a ${targetBranchName}`
      });
    });
    const received: PurchaseDraft = {
      ...draft,
      status: 'recibido',
      inventoryApplied: true,
      receivedBranchId: targetBranchId,
      deliveredAt: draft.deliveredAt || new Date().toISOString().slice(0, 10),
      updatedAt: new Date().toISOString().slice(0, 10)
    };
    await savePurchaseDraftToFirestore(received);
  };

  const handleDeleteProduct = (id: string) => {
    setProducts((prev) => prev.filter((p) => p.id !== id));
    deleteProductFromFirestore(id).catch((err) => console.error('Error deleting product:', err));
  };

  // Finalize Corte X Handler (Saves snapshot, closes session and flags shift tickets/expenses as closed)
  const handleFinalizeCorteX = async (corteRecord: CorteXRecord) => {
    const targetBranchId = normalizeBranchId(corteRecord.branchId || currentBranch.id);
    const targetBranchName = corteRecord.branchName || getBranchDisplayName(targetBranchId);
    if (!hasCashTill(targetBranchId)) {
      console.warn('[CorteX] Esta sucursal no genera cortes de caja.');
      return;
    }
    if (corteInFlightRef.current) {
      return;
    }
    corteInFlightRef.current = true;

    const dateKey =
      hermosilloDateKey(corteRecord.timestamp) ||
      getHermosilloClock().dateKey;
    const preferredSessionId =
      corteRecord.sesion_caja_id ||
      (corteRecord.id && String(corteRecord.id).startsWith('SES-') ? corteRecord.id : undefined) ||
      (normalizeBranchId(currentBranch.id) === targetBranchId ? activeCashSession?.id : undefined);
    const counted = Number.isFinite(corteRecord.countedCash)
      ? Number(corteRecord.countedCash)
      : corteRecord.expectedCashInDrawer;
    const localTickets =
      corteRecord.ticketsSnapshot && corteRecord.ticketsSnapshot.length > 0
        ? corteRecord.ticketsSnapshot
        : salesTickets.filter((t) => normalizeBranchId(t.branchId || t.sucursal_id) === targetBranchId);
    const localExpenses =
      corteRecord.expensesSnapshot && corteRecord.expensesSnapshot.length > 0
        ? corteRecord.expensesSnapshot
        : expenses.filter((e) => normalizeBranchId(e.branchId) === targetBranchId);

    const closeParams = {
      branchId: targetBranchId,
      branchName: targetBranchName,
      operatorUid: currentOperator.id,
      operatorName: currentOperator.name,
      efectivoContado: counted,
      fondoDejado: corteRecord.cashFundLeftForNextShift ?? 0,
      notas: corteRecord.closingNotes || '',
      ticketsSnapshot: localTickets,
      expensesSnapshot: localExpenses,
      fechaCierreIso: corteRecord.timestamp,
      preferredSessionId,
      dateKey,
      initialFund: corteRecord.initialCashFund
    };

    try {
      // El corte queda guardado en el equipo y en la cola antes de tocar la red:
      // aunque la nube falle, el turno ya está cerrado y nada se pierde.
      const localCorte: CorteXRecord = {
        ...corteRecord,
        branchId: targetBranchId,
        branchName: targetBranchName,
        sesion_caja_id: preferredSessionId || corteRecord.sesion_caja_id,
        ticketsSnapshot: localTickets,
        expensesSnapshot: localExpenses
      };
      await commitCorte(localCorte, closeParams);
      if (shouldPersistCorteRecord(localCorte)) {
        localOnlyRef.current.cortes = [
          localCorte,
          ...localOnlyRef.current.cortes.filter((c) => c.id !== localCorte.id)
        ];
        setCortesX((prev) => {
          const next = withoutHollowAutoCloseCortes([
            localCorte,
            ...prev.filter((c) => c.id !== localCorte.id)
          ]);
          saveCachedList('cortes', next);
          return next;
        });
      }
      removePendingCorte(targetBranchId, dateKey);

      await ensureDailyBackup({
        branchId: targetBranchId,
        branchName: targetBranchName,
        dateKey,
        tickets: salesTicketsRef.current,
        expenses: expensesRef.current,
        cortes: [localCorte, ...cortesRef.current]
      });

      let savedCorte: CorteXRecord | null = null;
      let sessionId = preferredSessionId || localCorte.id;
      try {
        const result = await closeOpenShiftForBranch(closeParams);
        savedCorte = result.corteRecord || null;
        sessionId = result.sesion?.id || sessionId;
        if (savedCorte?.id && shouldPersistCorteRecord(savedCorte)) {
          const confirmed = savedCorte;
          localOnlyRef.current.cortes = localOnlyRef.current.cortes.filter(
            (c) => c.id !== confirmed.id && c.id !== localCorte.id
          );
          setCortesX((prev) => {
            const next = withoutHollowAutoCloseCortes([
              confirmed,
              ...prev.filter((c) => c.id !== confirmed.id && c.id !== localCorte.id)
            ]);
            saveCachedList('cortes', next);
            return next;
          });
        } else if (savedCorte?.id) {
          localOnlyRef.current.cortes = localOnlyRef.current.cortes.filter(
            (c) => c.id !== savedCorte.id && c.id !== localCorte.id
          );
          setCortesX((prev) => {
            const next = withoutHollowAutoCloseCortes(
              prev.filter((c) => c.id !== savedCorte.id && c.id !== localCorte.id)
            );
            saveCachedList('cortes', next);
            return next;
          });
        }
      } catch (cloudErr) {
        console.warn('[CorteX] El corte quedó guardado aquí y subirá solo:', cloudErr);
        setSessionError(
          'El corte quedó guardado en este equipo. Se subirá a la nube en cuanto vuelva la conexión; no borre los datos del navegador.'
        );
      }

      const closedTicketIds = new Set(
        savedCorte?.ticketIds?.length ? savedCorte.ticketIds : localTickets.map((t) => t.id)
      );
      const closedExpenseIds = new Set(
        savedCorte?.expenseIds?.length ? savedCorte.expenseIds : localExpenses.map((e) => e.id)
      );
      setSalesTickets((prev) => {
        const next = prev.map((t) =>
          closedTicketIds.has(t.id)
            ? {
                ...t,
                corteXId: sessionId,
                sesion_caja_id: sessionId,
                corteXClosedAt: savedCorte?.timestamp || new Date().toISOString()
              }
            : t
        );
        saveCachedList('sales', next);
        return next;
      });
      setExpenses((prev) => {
        const next = prev.map((e) =>
          closedExpenseIds.has(e.id)
            ? {
                ...e,
                corteXId: sessionId,
                sesion_caja_id: sessionId,
                corteXClosedAt: savedCorte?.timestamp || new Date().toISOString()
              }
            : e
        );
        saveCachedList('expenses', next);
        return next;
      });

      const leftover = money(
        savedCorte?.cashFundLeftForNextShift ?? corteRecord.cashFundLeftForNextShift ?? 0
      );
      persistLocalBranchFund(targetBranchId, leftover);
      setBranchCashFunds((prev) => ({ ...prev, [targetBranchId]: leftover }));

      setActiveCashSession(null);
      setTillLocked(!canOpenNewCashSession());
    } catch (err) {
      console.error('Error al guardar el corte en el equipo:', err);
      throw err instanceof Error
        ? err
        : new Error('No se pudo guardar el corte en este equipo. Anote los totales antes de cerrar el navegador.');
    } finally {
      corteInFlightRef.current = false;
    }
  };

  // Filter notifications for current user/branch
  const visibleNotifications = useMemo(
    () =>
      notifications.filter((n) =>
        notificationVisibleToOperator(n, {
          role: currentOperator.role,
          branchId: currentBranch.id,
          operatorId: currentOperator.id
        })
      ),
    [notifications, currentBranch.id, currentOperator.id, currentOperator.role]
  );

  const unreadCount = visibleNotifications.length;
  const canUseAgenda = canOpenModule(currentOperator, 'credicelDashboard');
  const agendaDueCount = useMemo(
    () => agendaTasks.filter((task) => isAgendaTaskDue(task, agendaClock)).length,
    [agendaTasks, agendaClock]
  );
  const repairPendingCount = useMemo(
    () => repairRecords.filter(isPendingRepair).length,
    [repairRecords]
  );

  const posCajaTickets = useMemo(() => {
    const from = addCashDays(todayCashDateKey(), -3);
    const bid = normalizeBranchId(currentBranch.id);
    const till = hasCashTill(currentBranch.id);
    return salesTickets.filter((ticket) => {
      if (till && normalizeBranchId(ticket.branchId) !== bid) return false;
      const day = safeDateIsoKey(ticket.timestamp);
      return !day || day >= from;
    });
  }, [salesTickets, currentBranch.id]);

  const posCajaExpenses = useMemo(() => {
    const from = addCashDays(todayCashDateKey(), -3);
    const bid = normalizeBranchId(currentBranch.id);
    const till = hasCashTill(currentBranch.id);
    return expenses.filter((expense) => {
      if (till && normalizeBranchId(expense.branchId) !== bid) return false;
      const day = safeDateIsoKey(expense.timestamp || expense.date);
      return !day || day >= from;
    });
  }, [expenses, currentBranch.id]);

  const handleDismissNotification = (id: string) => {
    const target = notificationsRef.current.find((n) => n.id === id);
    if (target && notificationIsSticky(target)) return;
    notificationsRef.current = notificationsRef.current.filter((n) => n.id !== id);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    deleteNotificationFromFirestore(id).catch((err) => console.error('Error dismissing notification:', err));
  };

  const handleSelectNotification = (n: AppNotification) => {
    if (n.type === 'gasto_reparacion') {
      setRepairsFocusCostDue(true);
      setActiveModule('repairs');
      setIsNotificationsOpen(false);
      setIsMobileMenuOpen(false);
      return;
    }
    if (n.type === 'agenda_tarea') {
      setAgendaFocusDateKey(n.agendaDateKey || todayCashDateKey());
      setIsAgendaOpen(true);
      setIsNotificationsOpen(false);
      setIsMobileMenuOpen(false);
      return;
    }
    if (n.type === 'ingreso_mercancia') {
      if (isPendingMerchandiseReceipt(n)) return;
      handleDismissNotification(n.id);
      return;
    }
    handleDismissNotification(n.id);
  };

  const handleConfirmMerchandise = (n: AppNotification) => {
    if (!isPendingMerchandiseReceipt(n)) return;
    const updated = confirmMerchandiseReceipt(n, currentOperator);
    notificationsRef.current = notificationsRef.current.map((row) => (row.id === updated.id ? updated : row));
    setNotifications((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
    saveNotificationToFirestore(updated).catch((err) =>
      console.error('Error confirmando mercancía:', err)
    );
  };

  const handleClearAllNotifications = () => {
    const toClear = notifications.filter(
      (n) =>
        !notificationIsSticky(n) &&
        notificationVisibleToOperator(n, {
          role: currentOperator.role,
          branchId: currentBranch.id,
          operatorId: currentOperator.id
        })
    );
    const clearIds = new Set(toClear.map((n) => n.id));
    notificationsRef.current = notificationsRef.current.filter((n) => !clearIds.has(n.id));
    setNotifications((prev) => prev.filter((n) => !clearIds.has(n.id)));
    toClear.forEach((n) => {
      deleteNotificationFromFirestore(n.id).catch((err) => console.error('Error dismissing notification:', err));
    });
  };

  const handleAddNotification = (newNotif: Omit<AppNotification, 'id' | 'createdAt' | 'read'>) => {
    const notification: AppNotification = {
      ...newNotif,
      id: `notif-${Date.now()}`,
      createdAt: 'Justo ahora',
      read: false,
    };

    setNotifications((prev) => [notification, ...prev]);
    saveNotificationToFirestore(notification).catch((err) => console.error('Error saving notification:', err));
  };

  const handleUpdateNotificationStatus = (notifId: string, status: 'pendiente' | 'en_camino' | 'cumplido') => {
    setNotifications((prev) =>
      prev.map((n) => {
        if (n.id === notifId && n.requestDetails) {
          const updated = {
            ...n,
            requestDetails: {
              ...n.requestDetails,
              status
            }
          };
          saveNotificationToFirestore(updated).catch((err) => console.error('Error updating notification status:', err));
          return updated;
        }
        return n;
      })
    );
  };

  const posCreditAccounts = useMemo(() => {
    const active = creditAccounts.filter((a) => a.status === 'activo');
    if (normalizeRole(currentOperator.role) === 'admin' || currentBranch.id === 'all') return active;
    return active.filter((a) => a.branchId === currentBranch.id);
  }, [creditAccounts, currentBranch.id, currentOperator.role]);

  const stableCompleteSale = useStableCallback(handleCompleteSale);
  const stableAddExpense = useStableCallback(handleAddExpense);
  const stableAddRepairPrice = useStableCallback(handleAddRepairPrice);
  const stableUpdateRepairPrice = useStableCallback(handleUpdateRepairPrice);
  const stableDeleteRepairPrice = useStableCallback(handleDeleteRepairPrice);
  const stableImportRepairPrices = useStableCallback(handleImportRepairPrices);
  const stableAddRepairRecord = useStableCallback(handleAddRepairRecord);
  const stableUpdateRepairRecord = useStableCallback(handleUpdateRepairRecord);
  const stableCancelRepairRecord = useStableCallback(handleCancelRepairRecord);
  const stableDeleteRepairRecord = useStableCallback(handleDeleteRepairRecord);
  const stableFinalizeCorteX = useStableCallback(handleFinalizeCorteX);
  const stableAddProduct = useStableCallback(handleAddProduct);
  const stableUpdateProduct = useStableCallback(handleUpdateProduct);
  const stableDeleteProduct = useStableCallback(handleDeleteProduct);
  const stableRecordMovement = useStableCallback(handleRecordInventoryMovement);
  const stableCommitEquipmentIngreso = useStableCallback(handleCommitEquipmentIngreso);
  const stableReceivePurchase = useStableCallback(handleReceivePurchase);
  const stableDeleteSaleTicket = useStableCallback(handleDeleteSaleTicket);
  const stableDeleteExpense = useStableCallback(handleDeleteExpense);
  const stableAddNotification = useStableCallback(handleAddNotification);
  const stableSaveAgendaTask = useStableCallback(persistAgendaTask);
  const stableDeleteAgendaTask = useStableCallback(handleDeleteAgendaTask);
  const stableDismissNotification = useStableCallback(handleDismissNotification);
  const stableSelectNotification = useStableCallback(handleSelectNotification);
  const stableClearNotifications = useStableCallback(handleClearAllNotifications);
  const stableUpdateNotifStatus = useStableCallback(handleUpdateNotificationStatus);
  const stableConfirmMerchandise = useStableCallback(handleConfirmMerchandise);

  // Render Module Content based on activeModule
  const renderModuleContent = () => {
    if (!canOpenModule(currentOperator, activeModule)) {
      return null;
    }
    switch (activeModule) {
      case 'pos':
        return (
          <PosModule 
            products={products}
            currentBranch={currentBranch}
            currentOperator={currentOperator}
            salesTickets={posCajaTickets}
            expenses={posCajaExpenses}
            onCompleteSale={stableCompleteSale}
            onAddExpense={stableAddExpense}
            isCorteXOpen={isCorteXOpen}
            setIsCorteXOpen={setIsCorteXOpen}
            isExpenseModalOpen={isExpenseModalOpen}
            setIsExpenseModalOpen={setIsExpenseModalOpen}
            isRepairModalOpen={isRepairModalOpen}
            setIsRepairModalOpen={setIsRepairModalOpen}
            repairPrices={repairPrices}
            onAddRepairPrice={stableAddRepairPrice}
            onUpdateRepairPrice={stableUpdateRepairPrice}
            onDeleteRepairPrice={stableDeleteRepairPrice}
            onImportRepairPrices={stableImportRepairPrices}
            isRepairPriceCatalogOpen={isRepairPriceCatalogOpen}
            setIsRepairPriceCatalogOpen={setIsRepairPriceCatalogOpen}
            cortesX={cortesX}
            initialCashFund={resolveOpeningCashFund({
              branchId: currentBranch.id,
              funds: branchCashFunds,
              sessionInitial: activeCashSession?.monto_inicial_efectivo,
              cortes: cortesX
            })}
            activeCashSession={activeCashSession}
            tillLocked={tillLocked}
            creditAccounts={posCreditAccounts}
            repairRecords={repairRecords}
            onAddRepairRecord={stableAddRepairRecord}
            onUpdateRepairRecord={stableUpdateRepairRecord}
            onCancelRepairRecord={stableCancelRepairRecord}
            onDeleteRepairRecord={stableDeleteRepairRecord}
            operators={operators}
            onFinalizeCorteX={stableFinalizeCorteX}
            onLogout={onLogout}
          />
        );
      case 'inventory':
        return (
          <InventoryModule 
            products={products}
            onAddProduct={stableAddProduct}
            onUpdateProduct={stableUpdateProduct}
            onDeleteProduct={stableDeleteProduct}
            currentBranch={currentBranch}
            currentOperator={currentOperator}
            allBranches={ALL_BRANCHES}
            inventoryMovements={inventoryMovements}
            salesTickets={salesTickets}
            creditAccounts={creditAccounts}
            onRecordMovement={stableRecordMovement}
            onCommitEquipmentIngreso={stableCommitEquipmentIngreso}
            onLoadOlderMovements={loadOlderMovements}
            movementsHasMore={movementsHasMore}
            movementsLoading={historyBusy === 'movements'}
          />
        );
      case 'purchases':
        return (
          <PurchasesModule 
            notifications={notifications}
            products={products}
            currentBranch={currentBranch}
            currentOperator={currentOperator}
            onUpdateNotificationStatus={stableUpdateNotifStatus}
            onOpenNoticeModal={() => setIsCreateNoticeOpen(true)}
            onReceivePurchase={stableReceivePurchase}
          />
        );
      case 'sales':
        return (
          <SalesModule 
            salesTickets={salesTickets}
            expenses={expenses}
            currentBranch={currentBranch}
            currentOperator={currentOperator}
            allBranches={COMMERCIAL_BRANCHES}
            cortesX={cortesX}
            branchCashFunds={branchCashFunds}
            onOpenNoticeModal={() => setIsCreateNoticeOpen(true)}
            onFinalizeCorteX={stableFinalizeCorteX}
            onDeleteSaleTicket={stableDeleteSaleTicket}
            onDeleteExpense={stableDeleteExpense}
            activeCashSession={activeCashSession}
            onLoadOlderSales={loadOlderSales}
            onLoadOlderExpenses={loadOlderExpenses}
            onLoadOlderCortes={loadOlderCortes}
            salesHasMore={salesHasMore}
            expensesHasMore={expensesHasMore}
            cortesHasMore={cortesHasMore}
            historyBusy={historyBusy}
            operators={operators}
            openSessionsByBranch={openSessionsByBranch}
            repairRecords={repairRecords}
          />
        );
      case 'repairs':
        return (
          <RepairsModule
            repairRecords={repairRecords}
            currentBranch={currentBranch}
            currentOperator={currentOperator}
            onUpdateRepairRecord={stableUpdateRepairRecord}
            onCancelRepairRecord={stableCancelRepairRecord}
            onDeleteRepairRecord={stableDeleteRepairRecord}
            operators={operators}
            onLoadOlderRepairs={loadOlderRepairs}
            repairsHasMore={repairsHasMore}
            repairsLoading={historyBusy === 'repairs'}
            focusCostDue={repairsFocusCostDue}
            onFocusCostDueConsumed={() => setRepairsFocusCostDue(false)}
          />
        );
      case 'executive':
        return (
          <ExecutiveModule 
            currentBranch={currentBranch}
            currentOperator={currentOperator}
            operators={operators}
            onOpenNoticeModal={() => setIsCreateNoticeOpen(true)}
            salesTickets={salesTickets}
            expenses={expenses}
            products={products}
            repairRecords={repairRecords}
            cortesX={cortesX}
            onEnsureRange={ensureCajaRange}
            onLoadOlderSales={loadOlderExecutiveHistory}
            onLoadOlderRepairs={loadOlderRepairs}
            salesHasMore={salesHasMore || expensesHasMore || cortesHasMore}
            repairsHasMore={repairsHasMore}
            historyBusy={cajaRangeBusy ? 'executive' : historyBusy}
          />
        );
      case 'credicelDashboard':
        return (
          <OpsDashboardModule
            salesTickets={salesTickets}
            onEnsureRange={ensureCajaRange}
            rangeBusy={cajaRangeBusy}
          />
        );
      case 'fidelidad':
        return <FidelityModule currentBranch={currentBranch} currentOperator={currentOperator} />;
      case 'settings':
        return (
          <SettingsModule 
            operators={operators}
            onUpdateOperators={onUpdateOperators}
            currentOperator={currentOperator}
            currentBranch={currentBranch}
            allBranches={COMMERCIAL_BRANCHES}
          />
        );
      default:
        return <div>Módulo no encontrado</div>;
    }
  };

  return (

    <div className="flex h-screen bg-[#f4f6f9] overflow-hidden font-sans text-slate-900">
      
      {/* Left Sidebar Section */}
      <Sidebar 
        activeModule={activeModule}
        onModuleChange={handleModuleChange}
        onLogout={onLogout}
        currentBranch={currentBranch}
        currentOperator={currentOperator}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
        repairPendingCount={repairPendingCount}
      />

      {/* Main Workspace Section */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        
        {/* Top Header */}
        <header className="h-11 bg-white border-b border-slate-200 flex items-center justify-between px-2.5 sm:px-4 shrink-0 relative z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="md:hidden p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
              title="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                {activeModule === 'pos' ? 'Punto de venta' :
                 activeModule === 'inventory' ? 'Inventario' :
                 activeModule === 'purchases' ? 'Compras' :
                 activeModule === 'sales' ? 'Ventas y cortes' :
                 activeModule === 'repairs' ? 'Reparaciones' :
                 activeModule === 'executive' ? 'Dirección' :
                 activeModule === 'credicelDashboard' ? 'Tablero' :
                 activeModule === 'fidelidad' ? 'Fidelidad' : 'Usuarios'}
              </h2>
            </div>
            <span className="hidden sm:inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-600">
              {currentBranch.name}
            </span>
            {activeCashSession?.id && hasCashTill(currentBranch.id) && (
              <span className="hidden md:inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800" title={activeCashSession.id}>
                Turno abierto
              </span>
            )}
            {tillLocked && hasCashTill(currentBranch.id) && (
              <span className="hidden md:inline-flex items-center rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                Caja cerrada 11:00 p.m.
              </span>
            )}
            <SyncStatusChip
              currentBranch={currentBranch}
              salesTickets={salesTickets}
              expenses={expenses}
              cortesX={cortesX}
            />
          </div>

          <div className="flex items-center gap-1 relative">
            {canUseAgenda && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setIsAgendaOpen((open) => !open);
                    setIsNotificationsOpen(false);
                  }}
                  className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors relative ${
                    isAgendaOpen ? 'bg-[#0047AB] text-white' : 'hover:bg-slate-100 text-slate-600'
                  }`}
                  title="Agenda"
                >
                  <CalendarDays className="w-4 h-4" />
                  {agendaDueCount > 0 && (
                    <span className="absolute -top-1 -right-1 flex items-center justify-center min-w-4 h-4 px-1 text-[10px] font-semibold rounded-full text-white bg-indigo-600">
                      {agendaDueCount}
                    </span>
                  )}
                </button>
                <NotesAgenda
                  variant="popover"
                  isOpen={isAgendaOpen}
                  onClose={() => setIsAgendaOpen(false)}
                  tasks={agendaTasks}
                  currentOperator={currentOperator}
                  onSaveTask={stableSaveAgendaTask}
                  onDeleteTask={stableDeleteAgendaTask}
                  focusDateKey={agendaFocusDateKey}
                  onFocusConsumed={() => setAgendaFocusDateKey(null)}
                />
              </div>
            )}

            <div className="relative">
            <button
              onClick={() => {
                setIsNotificationsOpen(!isNotificationsOpen);
                setIsAgendaOpen(false);
              }}
              className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors relative ${
                isNotificationsOpen ? 'bg-[#0047AB] text-white' : 'hover:bg-slate-100 text-slate-600'
              }`}
              title="Avisos"
            >
              <Bell className={`w-4 h-4 ${visibleNotifications.some(isPendingMerchandiseReceipt) ? 'text-emerald-600' : ''}`} />
              {unreadCount > 0 && (
                <span className={`absolute -top-1 -right-1 flex items-center justify-center min-w-4 h-4 px-1 text-[10px] font-semibold rounded-full text-white ${
                  visibleNotifications.some(isPendingMerchandiseReceipt) ? 'bg-emerald-600' : 'bg-red-600'
                }`}>
                  {unreadCount}
                </span>
              )}
            </button>

            <NotificationsPopover
              isOpen={isNotificationsOpen}
              onClose={() => setIsNotificationsOpen(false)}
              notifications={visibleNotifications}
              onSelectNotification={stableSelectNotification}
              onDismissNotification={stableDismissNotification}
              onClearAllNotifications={stableClearNotifications}
              onConfirmMerchandise={stableConfirmMerchandise}
              onOpenCreateModal={() => {
                setIsNotificationsOpen(false);
                setIsCreateNoticeOpen(true);
              }}
              currentBranch={currentBranch}
              currentOperator={currentOperator}
            />
            </div>
          </div>
        </header>

        {/* Workspace Content Area */}
        <main className="flex-1 overflow-y-auto p-2.5 sm:p-3">
          {sessionError && (
            <div className={`max-w-[1600px] mx-auto mb-3 rounded-xl border px-3 py-2 text-sm ${
              cloudSynced ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-rose-300 bg-rose-50 text-rose-900'
            }`}>
              {sessionError}
            </div>
          )}
          <div className="max-w-[1600px] mx-auto h-full">
            <Suspense fallback={<ModuleLoading />}>
              {renderModuleContent()}
            </Suspense>
          </div>
        </main>

      </div>

      {/* Modal for Creating New Notice/Notification */}
      <LazyWhen when={isCreateNoticeOpen}>
        <CreateNoticeModal
          isOpen={isCreateNoticeOpen}
          onClose={() => setIsCreateNoticeOpen(false)}
          onAddNotification={stableAddNotification}
          currentOperator={currentOperator}
          currentBranch={currentBranch}
          branches={COMMERCIAL_BRANCHES}
          operators={operators}
        />
      </LazyWhen>

      <LazyWhen when={isRepairPriceCatalogOpen}>
        <RepairPriceCatalogModal
          isOpen={isRepairPriceCatalogOpen}
          onClose={() => setIsRepairPriceCatalogOpen(false)}
          isAdmin={isAdmin}
          repairPrices={repairPrices}
          onAddRepairPrice={stableAddRepairPrice}
          onUpdateRepairPrice={stableUpdateRepairPrice}
          onDeleteRepairPrice={stableDeleteRepairPrice}
          onImportRepairPrices={stableImportRepairPrices}
        />
      </LazyWhen>

      {nightClosing && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/85 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full text-center border border-slate-200 shadow-xl space-y-3">
            <h4 className="text-sm font-semibold text-slate-900">Cierre 11:00 p.m.</h4>
            <p className="text-xs text-slate-600">Registrando corte…</p>
          </div>
        </div>
      )}

    </div>
  );
}


// Module Placeholder
function ModulePlaceholder({ 
  title, 
  description,
  onOpenNoticeModal,
  isAdmin
}: { 
  title: string; 
  description: string;
  onOpenNoticeModal: () => void;
  isAdmin: boolean;
}) {
  return (
    <div className="h-full flex flex-col">
      <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200 flex-1 flex flex-col items-center justify-center text-center relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-700 via-blue-500 to-yellow-400"></div>
        <div className="w-16 h-16 bg-blue-50 rounded-2xl flex items-center justify-center mb-6 border border-blue-100">
          <span className="text-2xl text-blue-400">🏗️</span>
        </div>
        <h3 className="text-2xl font-semibold text-slate-900 mb-2">{title}</h3>
        <p className="text-slate-500 max-w-md">{description}</p>
        
        {isAdmin && (
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={onOpenNoticeModal}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition-colors shadow-sm"
            >
              <Megaphone className="w-4 h-4 text-yellow-300" />
              Publicar Aviso
            </button>
          </div>
        )}

        <div className="mt-6 px-4 py-2 bg-yellow-50 text-yellow-800 rounded-lg text-xs font-medium border border-yellow-200">
          Módulo listo para integración de funciones
        </div>
      </div>
    </div>
  );
}
