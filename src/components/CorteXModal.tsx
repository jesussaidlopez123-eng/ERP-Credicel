import React, { useState, useEffect } from 'react';
import { 
  Calculator, 
  CreditCard, 
  TrendingDown, 
  Printer, 
  X, 
  Store, 
  Receipt, 
  ShoppingBag, 
  FileCheck2,
  Copy,
  Check,
  DollarSign,
  Coins,
  ShieldCheck,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Trash2,
  AlertTriangle,
  Info
} from 'lucide-react';
import { SaleTicket, Expense, Branch, Operator, CorteXRecord, CartItemMetadata, RepairRecord } from '../types';
import { safeDateIsoKey, safeFormatDate, safeFormatTime, todayCashDateKey } from '../lib/dateUtils';
import { loadHistoricCorteDetail, saveBranchFundToFirestore } from '../lib/firebase';
import { classifySaleItem } from '../lib/saleClassification';
import { money, ticketFolioLabel } from '../lib/ids';
import { mergeByIdKeep } from '../lib/listMerge';
import { isAndroidPrintHost, printThermalHtml } from '../lib/printWindow';
import { printThermalTicket } from '../lib/printEscpos';
import { buildCorteTicketEscPos, buildCorteTicketPlainText } from '../lib/escposTickets';
import { buildCorteThermalInnerHtml, type CorteTicketView } from '../lib/corteTicket';
import { isActiveCorteRecord } from '../lib/shiftHours';
import { getBranchDisplayName, normalizeBranchId } from '../data/initialBranches';
import {
  corteExpenseTotals,
  expenseAppearsOnCorteX,
  resolveHistoricCorteExpenses,
  resolveHistoricCorteTickets,
  ticketIncludesPhoneUnit,
  ticketsNotSealedOnCorte,
  ticketsSealedOnOtherCorteSameDay
} from '../lib/historicSale';
import { deliveredRepairsMissingCost } from '../lib/repairUtils';
import { persistLocalBranchFund, resolveOpeningCashFund, suggestedLeftoverFund } from '../lib/cashFund';
import { saleLineImei } from '../lib/corteCategories';
import CorteSoldLine from './CorteSoldLine';

interface CorteXModalProps {
  isOpen: boolean;
  onClose: () => void;
  tickets: SaleTicket[];
  expenses: Expense[];
  currentBranch: Branch;
  currentOperator: Operator;
  initialCashFund?: number;
  sessionOpeningFund?: number;
  existingCorteRecord?: CorteXRecord | null;
  onFinalizeCorteX?: (corteRecord: CorteXRecord) => void;
  onLogout?: () => void;
  cortesX?: CorteXRecord[];
  onSelectExistingCorte?: (corteRecord: CorteXRecord) => void;
  activeSessionId?: string;
  sessionOpenedAt?: string;
  onRequestDeleteTicket?: (ticket: SaleTicket) => void;
  onRequestDeleteExpense?: (expense: Expense) => void;
  shiftOperatorName?: string;
  repairRecords?: RepairRecord[];
}

interface ConceptDetail {
  ticketFolio: string;
  paymentMethod: string;
  time: string;
  qty: number;
  totalPrice: number;
  metadata?: CartItemMetadata;
}

interface ConceptGroup {
  name: string;
  count: number;
  total: number;
  category: string;
  details: ConceptDetail[];
}

function ticketSoldProductsLabel(ticket: SaleTicket): string {
  const items = Array.isArray(ticket.items) ? ticket.items : [];
  const parts = items
    .map((item) => {
      const meta = item?.metadata;
      const name = String(
        item?.product?.name || meta?.deviceModel || meta?.caseModel || meta?.issueDescription || ''
      ).trim();
      if (!name) return '';
      const qty = typeof item?.quantity === 'number' && item.quantity > 1 ? item.quantity : 0;
      return qty ? `${qty}× ${name}` : name;
    })
    .filter(Boolean);
  if (parts.length === 0) return 'Sin detalle de producto';
  return parts.join(' · ');
}

export interface DetailedSoldItem {
  id: string;
  ticketId: string;
  ticketFolio: string;
  time: string;
  productName: string;
  category: string;
  categoryLabel: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  paymentMethod: string;
  imei?: string;
  metadata?: CartItemMetadata;
}

export default function CorteXModal({
  isOpen,
  onClose,
  tickets,
  expenses,
  currentBranch,
  currentOperator,
  initialCashFund = 0,
  sessionOpeningFund,
  existingCorteRecord,
  onFinalizeCorteX,
  onLogout,
  cortesX = [],
  activeSessionId,
  sessionOpenedAt,
  onRequestDeleteTicket,
  onRequestDeleteExpense,
  shiftOperatorName,
  repairRecords = []
}: CorteXModalProps) {

  // Accordion state in arqueo view
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({
    accesorios: false,
    abonos: false,
    enganches: false,
    reparaciones: false,
    recargas: false,
    gastos: false,
  });

  const [copiedNotification, setCopiedNotification] = useState<string | null>(null);

  // Shift Finalization state
  const [isClosingShiftDialog, setIsClosingShiftDialog] = useState(false);
  const [nextCashFundInput, setNextCashFundInput] = useState<string>('');
  const [countedCashInput, setCountedCashInput] = useState<string>('');
  const [shiftClosureNotes, setShiftClosureNotes] = useState<string>('');
  const [shouldPrintOnClose, setShouldPrintOnClose] = useState<boolean>(true);
  const [isFinishingShift, setIsFinishingShift] = useState<boolean>(false);
  const [finishStatusMessage, setFinishStatusMessage] = useState<string>('');
  const [closedShiftFundSnapshot, setClosedShiftFundSnapshot] = useState<{ fundLeft: number; cashWithdrawn: number; notes: string } | null>(null);
  const [closedPrint, setClosedPrint] = useState<CorteTicketView | null>(null);
  const [cloudCorte, setCloudCorte] = useState<CorteXRecord | null>(null);
  const [hydratedTickets, setHydratedTickets] = useState<SaleTicket[] | null>(null);
  const [hydratedExpenses, setHydratedExpenses] = useState<Expense[] | null>(null);
  const [unsealedSameDayTickets, setUnsealedSameDayTickets] = useState<SaleTicket[]>([]);
  const [otherCorteSameDayTickets, setOtherCorteSameDayTickets] = useState<SaleTicket[]>([]);
  const [hydrateStatus, setHydrateStatus] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');

  const isHistoric = !!existingCorteRecord;
  const historicSource = cloudCorte || existingCorteRecord || null;

  // Determine branch info
  const effectiveBranchName = isHistoric && historicSource ? historicSource.branchName : (currentBranch?.name || 'Sucursal');
  const effectiveBranchId = isHistoric && historicSource ? historicSource.branchId : (currentBranch?.id || 'main');
  const effectiveOperatorName = isHistoric && historicSource
    ? historicSource.operatorName
    : (shiftOperatorName || currentOperator?.name || 'Cajero');
  
  const todayDateIsoKey = todayCashDateKey();
  const todayFormatted = safeFormatDate(new Date());
  const realClosedCorteIds = new Set(
    (cortesX || [])
      .filter(
        (c) =>
          c &&
          normalizeBranchId(c.branchId) === normalizeBranchId(effectiveBranchId) &&
          isActiveCorteRecord(c)
      )
      .flatMap((c) => [c.id, c.sesion_caja_id || ''].filter(Boolean))
  );
  const todaySavedCorte = !isHistoric
    ? (cortesX || []).find((c) => {
        if (!c || !isActiveCorteRecord(c)) return false;
        if (normalizeBranchId(c.branchId) !== normalizeBranchId(effectiveBranchId)) return false;
        const sameDay =
          safeDateIsoKey(c.timestamp) === todayDateIsoKey ||
          c.dateStr === todayFormatted ||
          safeDateIsoKey(c.dateStr) === todayDateIsoKey;
        if (!sameDay) return false;
        if (!activeSessionId) return false;
        return c.id === activeSessionId || c.sesion_caja_id === activeSessionId;
      })
    : null;
  const isCorteAlreadyDoneToday = !isHistoric && !!todaySavedCorte;

  // Opening fund = leftover from last close (session, Firestore, local, or latest corte). Never invent $1000.
  const storedBranchFund = resolveOpeningCashFund({
    branchId: effectiveBranchId,
    funds: { [effectiveBranchId]: initialCashFund },
    sessionInitial: sessionOpeningFund ?? initialCashFund,
    cortes: cortesX
  });

  const effectiveInitialCash = isHistoric && historicSource
    ? money(Number(historicSource.initialCashFund) || 0)
    : storedBranchFund;

  // Filter tickets and expenses
  let branchTickets: SaleTicket[] = [];
  let branchExpenses: Expense[] = [];

  if (isHistoric && historicSource) {
    branchTickets =
      hydratedTickets ||
      resolveHistoricCorteTickets(historicSource, tickets || []);
    branchExpenses =
      hydratedExpenses ||
      resolveHistoricCorteExpenses(historicSource, expenses || []);
  } else {
    const todayIso = todayCashDateKey();
    const sessionId = activeSessionId || '';
    branchTickets = (tickets || []).filter((t) => {
      if (!t || normalizeBranchId(t.branchId || t.sucursal_id) !== normalizeBranchId(effectiveBranchId)) return false;
      const tiedToThisSession = !!(
        sessionId &&
        (t.sesion_caja_id === sessionId || t.corteXId === sessionId)
      );
      const isToday = !!todayIso && safeDateIsoKey(t.timestamp) === todayIso;
      if (!tiedToThisSession && !isToday) return false;
      const closedBy = t.corteXId || t.sesion_caja_id;
      if (closedBy && realClosedCorteIds.has(closedBy) && closedBy !== sessionId) {
        const closedCorte = (cortesX || []).find((c) => c.id === closedBy || c.sesion_caja_id === closedBy);
        const closedDay =
          safeDateIsoKey(closedCorte?.timestamp) || safeDateIsoKey(closedCorte?.dateStr);
        if (closedDay !== todayIso) return false;
      }
      return true;
    });
    branchExpenses = (expenses || []).filter((e) => {
      if (!e || normalizeBranchId(e.branchId) !== normalizeBranchId(effectiveBranchId)) return false;
      const tiedToThisSession = !!(
        sessionId &&
        (e.sesion_caja_id === sessionId || e.corteXId === sessionId)
      );
      const isToday = !!todayIso && safeDateIsoKey(e.timestamp || e.date) === todayIso;
      if (!tiedToThisSession && !isToday) return false;
      const closedBy = e.corteXId || e.sesion_caja_id;
      if (closedBy && realClosedCorteIds.has(closedBy) && closedBy !== sessionId) {
        const closedCorte = (cortesX || []).find((c) => c.id === closedBy || c.sesion_caja_id === closedBy);
        const closedDay =
          safeDateIsoKey(closedCorte?.timestamp) || safeDateIsoKey(closedCorte?.dateStr);
        if (closedDay !== todayIso) return false;
      }
      return true;
    });
  }

  branchExpenses = branchExpenses.filter(expenseAppearsOnCorteX);

  // Payment totals
  let cashSalesTotal = 0;
  let cardSalesTotal = 0;
  let transferSalesTotal = 0;

  // Categorized Income Breakdown Counters
  let totalAccesoriosProductos = 0;
  let countAccesoriosProductos = 0;

  let totalAbonos = 0;
  let countAbonos = 0;

  let totalEnganches = 0;
  let countEnganches = 0;

  let totalReparaciones = 0;
  let countReparaciones = 0;

  let totalRecargas = 0;
  let countRecargas = 0;

  const categoryConceptMaps: Record<string, Record<string, ConceptGroup>> = {
    accesorios: {},
    abonos: {},
    enganches: {},
    reparaciones: {},
    recargas: {},
  };

  let allDetailedSoldItems: DetailedSoldItem[] = [];

  branchTickets.forEach((ticket) => {
    if (!ticket) return;
    const ticketTotal = typeof ticket.total === 'number' ? ticket.total : parseFloat((ticket.total as any) || '0') || 0;
    const paymentMethod = ticket.paymentMethod || 'Efectivo';
    if (ticketTotal > 0) {
      if (paymentMethod === 'Efectivo') cashSalesTotal += ticketTotal;
      if (paymentMethod === 'Tarjeta') cardSalesTotal += ticketTotal;
      if (paymentMethod === 'Transferencia') transferSalesTotal += ticketTotal;
    }

    const items = Array.isArray(ticket.items) ? ticket.items : [];
    items.forEach((item, itemIdx) => {
      if (!item) return;
      const pName = (item?.product?.name || item?.metadata?.repairType || (item?.metadata as any)?.planName || 'Artículo').toString();
      const pNameLower = pName.toLowerCase();
      const cat = (item?.product?.category || 'accesorio').toString();
      const qty = typeof item?.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
      const itemTotal = typeof item?.totalPrice === 'number' 
        ? item.totalPrice 
        : (typeof item?.unitPrice === 'number' ? item.unitPrice * qty : parseFloat((item?.totalPrice as any) || '0') || 0);
      const unitPrice = typeof item?.unitPrice === 'number' ? item.unitPrice : (qty > 0 ? itemTotal / qty : itemTotal);
      const timeStr = safeFormatTime(ticket.timestamp);

      const catKey = classifySaleItem(item);
      let categoryLabel = 'Accesorios y Productos';

      if (catKey === 'abonos') {
        totalAbonos += itemTotal;
        countAbonos += qty;
        categoryLabel = 'Abonos a Crédito';
      } else if (catKey === 'enganches') {
        totalEnganches += itemTotal;
        countEnganches += qty;
        categoryLabel = 'Enganches de Celular';
      } else if (catKey === 'reparaciones') {
        totalReparaciones += itemTotal;
        countReparaciones += qty;
        categoryLabel = 'Taller / Reparaciones';
      } else if (catKey === 'recargas') {
        totalRecargas += itemTotal;
        countRecargas += qty;
        categoryLabel = 'Recargas';
      } else {
        totalAccesoriosProductos += itemTotal;
        countAccesoriosProductos += qty;
        categoryLabel = 'Productos / Equipos';
      }

      let conceptName = pName;
      if (pNameLower.includes('abono')) {
        const match = conceptName.match(/Abono.*?\(([^)]+)\)/i);
        if (match && match[1]) {
          conceptName = `Abono a Crédito (${match[1]})`;
        } else {
          conceptName = 'Abono a Crédito';
        }
      }

      const detailObj: ConceptDetail = {
        ticketFolio: ticket.folio || ticket.id || 'S/F',
        paymentMethod: paymentMethod,
        time: timeStr,
        qty,
        totalPrice: itemTotal,
        metadata: item?.metadata
      };

      if (!categoryConceptMaps[catKey]) {
        categoryConceptMaps[catKey] = {};
      }

      if (!categoryConceptMaps[catKey][conceptName]) {
        categoryConceptMaps[catKey][conceptName] = {
          name: conceptName,
          count: 0,
          total: 0,
          category: cat,
          details: []
        };
      }

      categoryConceptMaps[catKey][conceptName].count += qty;
      categoryConceptMaps[catKey][conceptName].total += itemTotal;
      categoryConceptMaps[catKey][conceptName].details.push(detailObj);

      allDetailedSoldItems.push({
        id: `${ticket.id || 't'}_${itemIdx}_${item?.product?.id || itemIdx}`,
        ticketId: ticket.id || '',
        ticketFolio: ticket.folio || ticket.id || 'S/F',
        time: timeStr,
        productName: pName,
        category: catKey,
        categoryLabel,
        quantity: qty,
        unitPrice,
        totalPrice: itemTotal,
        paymentMethod: paymentMethod,
        imei: saleLineImei(item, ticket) || undefined,
        metadata: item?.metadata
      });
    });
  });

  // Group Expenses by concept
  const expenseMap: Record<string, { concept: string; count: number; total: number }> = {};
  branchExpenses.forEach((exp) => {
    if (!exp) return;
    const key = (exp.concept || 'Gasto general').toString().trim() || 'Gasto general';
    const amount = typeof exp.amount === 'number' ? exp.amount : parseFloat((exp.amount as any) || '0') || 0;
    if (!expenseMap[key]) {
      expenseMap[key] = { concept: key, count: 0, total: 0 };
    }
    expenseMap[key].count += 1;
    expenseMap[key].total += amount;
  });

  const groupedExpenseList = Object.values(expenseMap).sort((a, b) => b.total - a.total);

  const categoryItems = {
    accesorios: Object.values(categoryConceptMaps.accesorios || {}).sort((a, b) => b.total - a.total),
    abonos: Object.values(categoryConceptMaps.abonos || {}).sort((a, b) => b.total - a.total),
    enganches: Object.values(categoryConceptMaps.enganches || {}).sort((a, b) => b.total - a.total),
    reparaciones: Object.values(categoryConceptMaps.reparaciones || {}).sort((a, b) => b.total - a.total),
    recargas: Object.values(categoryConceptMaps.recargas || {}).sort((a, b) => b.total - a.total),
    gastos: groupedExpenseList,
  };

  // If historic, use stored breakdown totals — never mix in unsealed same-day tickets.
  if (isHistoric && historicSource) {
    if (historicSource.cashSales !== undefined) cashSalesTotal = historicSource.cashSales;
    if (historicSource.cardSales !== undefined) cardSalesTotal = historicSource.cardSales;
    if (historicSource.transferSales !== undefined) transferSalesTotal = historicSource.transferSales;
    if (historicSource.breakdown) {
      if (historicSource.breakdown.accesoriosTotal) totalAccesoriosProductos = historicSource.breakdown.accesoriosTotal;
      if (historicSource.breakdown.accesoriosCount) countAccesoriosProductos = historicSource.breakdown.accesoriosCount;
      if (historicSource.breakdown.abonosTotal) totalAbonos = historicSource.breakdown.abonosTotal;
      if (historicSource.breakdown.abonosCount) countAbonos = historicSource.breakdown.abonosCount;
      if (historicSource.breakdown.enganchesTotal) totalEnganches = historicSource.breakdown.enganchesTotal;
      if (historicSource.breakdown.enganchesCount) countEnganches = historicSource.breakdown.enganchesCount;
      if (historicSource.breakdown.reparacionesTotal) totalReparaciones = historicSource.breakdown.reparacionesTotal;
      if (historicSource.breakdown.reparacionesCount) countReparaciones = historicSource.breakdown.reparacionesCount;
      if (historicSource.breakdown.recargasTotal) totalRecargas = historicSource.breakdown.recargasTotal;
      if (historicSource.breakdown.recargasCount) countRecargas = historicSource.breakdown.recargasCount;
    }
  }

  const liveExpTotals = corteExpenseTotals(branchExpenses);
  const corteDateKey = isHistoric
    ? safeDateIsoKey(historicSource?.timestamp) || safeDateIsoKey(historicSource?.dateStr)
    : todayDateIsoKey;
  const pendingPieces =
    !isHistoric && normalizeBranchId(effectiveBranchId) === 'b-matriz'
      ? deliveredRepairsMissingCost(repairRecords, corteDateKey)
      : [];
  const pendingPieceCount = pendingPieces.length;
  let totalSalesAll = isHistoric && historicSource ? historicSource.totalSales : (cashSalesTotal + cardSalesTotal + transferSalesTotal);
  let totalExpenses = isHistoric && historicSource ? historicSource.totalExpenses : liveExpTotals.listed;
  let netIncome = isHistoric && historicSource ? historicSource.netIncome : (totalSalesAll - totalExpenses);
  let expectedCashInDrawer = isHistoric && historicSource
    ? historicSource.expectedCashInDrawer
    : (effectiveInitialCash + cashSalesTotal - liveExpTotals.cashOut);

  if (closedPrint) {
    cashSalesTotal = closedPrint.cashSales;
    cardSalesTotal = closedPrint.cardSales;
    transferSalesTotal = closedPrint.transferSales;
    totalAccesoriosProductos = closedPrint.accesoriosTotal;
    countAccesoriosProductos = closedPrint.accesoriosCount;
    totalAbonos = closedPrint.abonosTotal;
    countAbonos = closedPrint.abonosCount;
    totalEnganches = closedPrint.enganchesTotal;
    countEnganches = closedPrint.enganchesCount;
    totalReparaciones = closedPrint.reparacionesTotal;
    countReparaciones = closedPrint.reparacionesCount;
    totalRecargas = closedPrint.recargasTotal;
    countRecargas = closedPrint.recargasCount;
    totalSalesAll = closedPrint.totalSales;
    totalExpenses = closedPrint.totalExpenses;
    netIncome = closedPrint.netIncome;
    expectedCashInDrawer = closedPrint.expectedCashInDrawer;
    allDetailedSoldItems = closedPrint.items.map((item, idx) => ({
      id: `closed-${idx}`,
      ticketId: item.ticketFolio,
      ticketFolio: item.ticketFolio,
      time: item.time,
      productName: item.productName,
      category: 'accesorios',
      categoryLabel: '',
      quantity: item.quantity,
      unitPrice: item.totalPrice,
      totalPrice: item.totalPrice,
      paymentMethod: item.paymentMethod,
      imei: item.imei
    }));
    branchExpenses = closedPrint.expenses.map((exp, idx) => ({
      id: `snap-exp-${idx}`,
      amount: exp.amount,
      concept: exp.concept,
      timestamp: '',
      operatorName: effectiveOperatorName,
      branchId: effectiveBranchId
    }));
  }

  useEffect(() => {
    if (isOpen) {
      setClosedPrint(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !existingCorteRecord) {
      setCloudCorte(null);
      setHydratedTickets(null);
      setHydratedExpenses(null);
      setUnsealedSameDayTickets([]);
      setOtherCorteSameDayTickets([]);
      setHydrateStatus('idle');
      return;
    }

    let cancelled = false;
    const ramTickets = tickets || [];
    const ramExpenses = expenses || [];
    const corte = existingCorteRecord;
    setHydrateStatus('loading');

    const hydrate = async () => {
      try {
        const detail = await loadHistoricCorteDetail(corte);
        if (cancelled) return;
        const availableTickets = mergeByIdKeep(ramTickets, detail.dayTickets);
        const availableExpenses = mergeByIdKeep(ramExpenses, detail.dayExpenses);
        setCloudCorte(detail.corte);
        setHydratedTickets(resolveHistoricCorteTickets(detail.corte, availableTickets));
        setHydratedExpenses(resolveHistoricCorteExpenses(detail.corte, availableExpenses));
        setUnsealedSameDayTickets(ticketsNotSealedOnCorte(detail.corte, availableTickets));
        setOtherCorteSameDayTickets(ticketsSealedOnOtherCorteSameDay(detail.corte, availableTickets));
        setHydrateStatus('ok');
      } catch (err) {
        console.warn('[CorteX] No se pudo recargar el detalle histórico:', err);
        if (cancelled) return;
        setHydratedTickets(resolveHistoricCorteTickets(corte, ramTickets));
        setHydratedExpenses(resolveHistoricCorteExpenses(corte, ramExpenses));
        setUnsealedSameDayTickets(ticketsNotSealedOnCorte(corte, ramTickets));
        setOtherCorteSameDayTickets(ticketsSealedOnOtherCorteSameDay(corte, ramTickets));
        setHydrateStatus('error');
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [isOpen, existingCorteRecord?.id]);

  const buildTicketView = (fundLeft?: number, cashWithdrawn?: number, notes?: string): CorteTicketView =>
    closedPrint || {
      folio: corteFolio,
      branchName: effectiveBranchName,
      operatorName: effectiveOperatorName,
      dateStr: currentDateStr,
      timeStr: currentTimeStr,
      accesoriosTotal: totalAccesoriosProductos,
      accesoriosCount: countAccesoriosProductos,
      abonosTotal: totalAbonos,
      abonosCount: countAbonos,
      enganchesTotal: totalEnganches,
      enganchesCount: countEnganches,
      reparacionesTotal: totalReparaciones,
      reparacionesCount: countReparaciones,
      recargasTotal: totalRecargas,
      recargasCount: countRecargas,
      totalSales: totalSalesAll,
      totalExpenses,
      netIncome,
      cashSales: cashSalesTotal,
      cardSales: cardSalesTotal,
      transferSales: transferSalesTotal,
      initialCashFund: effectiveInitialCash,
      expectedCashInDrawer,
      fundLeft,
      cashWithdrawn,
      notes,
      items: allDetailedSoldItems.map((item) => ({
        quantity: item.quantity,
        productName: item.productName,
        ticketFolio: item.ticketFolio,
        paymentMethod: item.paymentMethod,
        time: item.time,
        totalPrice: item.totalPrice,
        imei: item.imei
      })),
      expenses: branchExpenses.map((exp) => ({
        concept: exp.concept,
        amount: exp.amount
      }))
    };

  const printCorteView = (view: CorteTicketView, asImage = false) => {
    const image = () => printThermalHtml(buildCorteThermalInnerHtml(view), 'Corte de caja');
    if (asImage) {
      image();
      return;
    }
    void printThermalTicket(buildCorteTicketPlainText(view), image, buildCorteTicketEscPos(view));
  };

  const handlePrintThermal = (asImage = false) => {
    try {
      printCorteView(buildTicketView(
        closedShiftFundSnapshot?.fundLeft,
        closedShiftFundSnapshot?.cashWithdrawn,
        closedShiftFundSnapshot?.notes
      ), asImage);
    } catch (e) {
      console.error('Error triggering window.print():', e);
    }
  };

  // Keyboard shortcut listener
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'p' || e.key === 'P' || e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handlePrintThermal();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const currentDateStr = isHistoric && historicSource ? historicSource.dateStr : safeFormatDate(new Date());
  const currentTimeStr = isHistoric && historicSource ? historicSource.timeStr : safeFormatTime(new Date());
  const corteFolio = isHistoric && historicSource ? historicSource.id : (activeSessionId || `SES-${effectiveBranchId}-${Date.now().toString(36).toUpperCase()}`);
  const unsealedPhoneTickets = unsealedSameDayTickets.filter(ticketIncludesPhoneUnit);
  const otherPhoneTickets = otherCorteSameDayTickets.filter(ticketIncludesPhoneUnit);

  const toggleCategory = (cat: string) => {
    setExpandedCategories(prev => ({
      ...prev,
      [cat]: !prev[cat]
    }));
  };

  const generateCopyText = () => {
    const lines: string[] = [];
    lines.push(`========================================`);
    lines.push(`📊 CORTE X • ${effectiveBranchName.toUpperCase()}`);
    lines.push(`========================================`);
    lines.push(`👤 Cajero(a): ${effectiveOperatorName}`);
    lines.push(`📅 Fecha: ${currentDateStr}  |  ⏰ Hora: ${currentTimeStr}`);
    lines.push(`🏷️ Folio: ${corteFolio}`);
    lines.push(``);

    lines.push(`💰 RESUMEN FINANCIERO:`);
    lines.push(`----------------------------------------`);
    lines.push(`• Accesorios y equipos de contado: $${totalAccesoriosProductos.toFixed(2)} (${countAccesoriosProductos} pzs)`);
    lines.push(`• Abonos a Crédito: $${totalAbonos.toFixed(2)} (${countAbonos} ops)`);
    lines.push(`• Enganches PayJoy / CrediYa: $${totalEnganches.toFixed(2)} (${countEnganches} ops)`);
    lines.push(`• Taller/Reparaciones: $${totalReparaciones.toFixed(2)} (${countReparaciones} ops)`);
    lines.push(`• Recargas Telefónicas: $${totalRecargas.toFixed(2)} (${countRecargas} ops)`);
    lines.push(`----------------------------------------`);
    lines.push(`💵 TOTAL VENTAS: $${totalSalesAll.toFixed(2)}`);
    lines.push(`🔻 GASTOS EN CAJA: -$${totalExpenses.toFixed(2)}`);
    lines.push(`📈 UTILIDAD NETA: $${netIncome.toFixed(2)}`);
    lines.push(``);

    lines.push(`💳 FORMAS DE PAGO:`);
    lines.push(`• (+) Efectivo: $${cashSalesTotal.toFixed(2)}`);
    lines.push(`• (+) Tarjeta: $${cardSalesTotal.toFixed(2)}`);
    lines.push(`• (+) Transferencias: $${transferSalesTotal.toFixed(2)}`);
    lines.push(``);

    lines.push(`💵 CIERRE DE CAJA:`);
    lines.push(`• Ingresos: $${totalSalesAll.toFixed(2)}`);
    lines.push(`• + Fondo anterior: $${effectiveInitialCash.toFixed(2)}`);
    lines.push(`• - Tarjetas: $${cardSalesTotal.toFixed(2)}`);
    lines.push(`• - Transferencias: $${transferSalesTotal.toFixed(2)}`);
    lines.push(`• - Gastos: $${totalExpenses.toFixed(2)}`);
    lines.push(`----------------------------------------`);
    lines.push(`👉 EFECTIVO TOTAL: $${expectedCashInDrawer.toFixed(2)}`);

    const fundLeftShown =
      closedShiftFundSnapshot?.fundLeft ??
      (isHistoric ? historicSource?.cashFundLeftForNextShift : undefined);
    if (fundLeftShown !== undefined) {
      lines.push(`• - Fondo nuevo: $${Number(fundLeftShown).toFixed(2)}`);
      lines.push(`💵 ENTREGAR: $${(expectedCashInDrawer - Number(fundLeftShown)).toFixed(2)}`);
    }

    lines.push(`========================================`);
    return lines.join('\n');
  };

  const handleCopyClipboard = () => {
    const text = generateCopyText();
    navigator.clipboard.writeText(text).then(() => {
      setCopiedNotification('¡Corte X copiado al portapapeles!');
      setTimeout(() => setCopiedNotification(null), 3000);
    });
  };

  const handleOpenCloseShiftDialog = () => {
    if (isCorteAlreadyDoneToday) {
      setFinishStatusMessage('Este turno ya tiene corte registrado.');
      return;
    }
    setNextCashFundInput(suggestedLeftoverFund(effectiveInitialCash, expectedCashInDrawer).toFixed(2));
    setCountedCashInput(expectedCashInDrawer.toFixed(2));
    setShiftClosureNotes('');
    setShouldPrintOnClose(true);
    setIsClosingShiftDialog(true);
  };

  const handleFinalizeShift = async (fundLeft: number, notes: string, printTicket: boolean, countedCash: number) => {
    if (isFinishingShift) return;
    const cashWithdrawn = Math.max(0, money(countedCash) - fundLeft);
    const printView: CorteTicketView = {
      folio: corteFolio,
      branchName: effectiveBranchName,
      operatorName: effectiveOperatorName,
      dateStr: currentDateStr,
      timeStr: currentTimeStr,
      accesoriosTotal: totalAccesoriosProductos,
      accesoriosCount: countAccesoriosProductos,
      abonosTotal: totalAbonos,
      abonosCount: countAbonos,
      enganchesTotal: totalEnganches,
      enganchesCount: countEnganches,
      reparacionesTotal: totalReparaciones,
      reparacionesCount: countReparaciones,
      recargasTotal: totalRecargas,
      recargasCount: countRecargas,
      totalSales: totalSalesAll,
      totalExpenses,
      netIncome,
      cashSales: cashSalesTotal,
      cardSales: cardSalesTotal,
      transferSales: transferSalesTotal,
      initialCashFund: effectiveInitialCash,
      expectedCashInDrawer,
      fundLeft,
      cashWithdrawn,
      notes: notes || undefined,
      items: allDetailedSoldItems.map((item) => ({
        quantity: item.quantity,
        productName: item.productName,
        ticketFolio: item.ticketFolio,
        paymentMethod: item.paymentMethod,
        time: item.time,
        totalPrice: item.totalPrice,
        imei: item.imei
      })),
      expenses: branchExpenses.map((exp) => ({
        concept: exp.concept,
        amount: exp.amount
      }))
    };
    setClosedPrint(printView);
    setClosedShiftFundSnapshot({ fundLeft, cashWithdrawn, notes });
    setIsFinishingShift(true);
    setIsClosingShiftDialog(false);
    setFinishStatusMessage('Guardando Corte X y registrando fondo de caja en la nube...');

    persistLocalBranchFund(effectiveBranchId, fundLeft);
    try {
      await saveBranchFundToFirestore(effectiveBranchId, fundLeft);
    } catch (e) {
      console.error('Error saving branch fund to Firestore:', e);
    }

    const corteRecord: CorteXRecord = {
      id: corteFolio,
      timestamp: new Date().toISOString(),
      dateStr: currentDateStr,
      timeStr: currentTimeStr,
      branchId: effectiveBranchId,
      branchName: effectiveBranchName,
      operatorName: effectiveOperatorName,
      initialCashFund: effectiveInitialCash,
      cashFundLeftForNextShift: fundLeft,
      cashWithdrawn: cashWithdrawn,
      closingNotes: notes || undefined,
      cashSales: cashSalesTotal,
      cardSales: cardSalesTotal,
      transferSales: transferSalesTotal,
      totalSales: totalSalesAll,
      totalExpenses: totalExpenses,
      netIncome: netIncome,
      expectedCashInDrawer: expectedCashInDrawer,
      countedCash: money(countedCash),
      cashDifference: money(countedCash - expectedCashInDrawer),
      ticketIds: branchTickets.map((t) => t.id),
      expenseIds: branchExpenses.map((e) => e.id),
      ticketsSnapshot: branchTickets,
      expensesSnapshot: branchExpenses,
      breakdown: {
        accesoriosTotal: totalAccesoriosProductos,
        accesoriosCount: countAccesoriosProductos,
        abonosTotal: totalAbonos,
        abonosCount: countAbonos,
        enganchesTotal: totalEnganches,
        enganchesCount: countEnganches,
        reparacionesTotal: totalReparaciones,
        reparacionesCount: countReparaciones,
        recargasTotal: totalRecargas,
        recargasCount: countRecargas,
      }
    };

    // 2. Ejecutar guardado del corte en estado y Firestore
    if (onFinalizeCorteX) {
      try {
        await onFinalizeCorteX(corteRecord);
      } catch (err) {
        console.error('Error in onFinalizeCorteX:', err);
        setIsFinishingShift(false);
        setIsClosingShiftDialog(true);
        setFinishStatusMessage('');
        setCopiedNotification('No se pudo guardar el corte en la nube. Quedó en este equipo; inténtelo de nuevo o deje la ventana abierta.');
        setTimeout(() => setCopiedNotification(null), 5000);
        return;
      }
    }

    // 3. Imprimir el corte con los totales del día (no el DOM, que ya quedó en 0 al cerrar).
    if (printTicket) {
      setFinishStatusMessage('Imprimiendo resumen de ventas del día...');
      try {
        printCorteView(printView);
      } catch (e) {
        console.error('Error al imprimir el corte:', e);
      }
      setTimeout(() => {
        setFinishStatusMessage('Corte X generado e impreso. Cerrando sesión de turno...');
        setTimeout(() => {
          if (onLogout) {
            onLogout();
          } else {
            onClose();
          }
        }, 350);
      }, 2200);

    } else {
      // Si desmarcó imprimir: finalizar y cerrar sesión directamente
      setFinishStatusMessage('Turno cerrado exitosamente. Cerrando sesión...');
      setTimeout(() => {
        if (onLogout) {
          onLogout();
        } else {
          onClose();
        }
      }, 600);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[95vh]">
        
        {/* Copied Toast Banner */}
        {copiedNotification && (
          <div className="bg-emerald-600 text-white text-xs font-black py-2 px-4 text-center shrink-0 flex items-center justify-center gap-2 animate-in slide-in-from-top duration-150 no-print">
            <Check className="w-4 h-4" />
            <span>{copiedNotification}</span>
          </div>
        )}

        {/* Clean Header */}
        <div className="bg-slate-900 text-white border-b border-slate-800 shrink-0 no-print">
          <div className="flex items-center justify-between px-4 sm:px-5 py-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                <Calculator className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-base sm:text-lg tracking-tight text-white">
                    {isHistoric ? 'Corte X • Arqueo Guardado' : 'Corte X • Arqueo Parcial'}
                  </h3>
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-blue-500/20 text-blue-300 border border-blue-500/30 font-mono">
                    {corteFolio}
                  </span>
                  {isHistoric && (
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                      <FileCheck2 className="w-3 h-3" />
                      Histórico
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400">
                  {effectiveBranchName} • {currentTimeStr} ({currentDateStr}) • Cajero: {effectiveOperatorName}
                </p>
              </div>
            </div>

            {/* Header Action Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handlePrintThermal()}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-black rounded-xl shadow-md transition-all cursor-pointer hover:scale-[1.02] active:scale-[0.98]"
                title="Imprimir Corte X en Ticket Térmico 58mm (Atajo: P)"
              >
                <Printer className="w-4 h-4 text-cyan-200" />
                <span>{isAndroidPrintHost() ? 'Imprimir en térmica' : 'Imprimir Ticket (58mm)'}</span>
              </button>

              <button
                type="button"
                onClick={handleCopyClipboard}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                title="Copiar corte al portapapeles"
              >
                <Copy className="w-4 h-4 text-emerald-400" />
                <span className="hidden sm:inline">Copiar</span>
              </button>

              <button 
                onClick={onClose}
                className="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
                title="Cerrar ventana (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-slate-100/70 space-y-4 no-print">
          {pendingPieceCount > 0 && (
            <div className="rounded-2xl border border-orange-300 bg-orange-50 px-3.5 py-3">
              <p className="text-xs font-black text-orange-950">
                {pendingPieceCount === 1
                  ? 'Hay 1 equipo entregado sin costo de pieza.'
                  : `Hay ${pendingPieceCount} equipos entregados sin costo de pieza.`}
              </p>
              <ul className="mt-1 space-y-0.5">
                {pendingPieces.slice(0, 4).map((row) => (
                  <li key={row.id} className="text-[11px] text-orange-900">
                    {row.deviceModel} de {row.clientName} · {getBranchDisplayName(row.branchId)}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-orange-900 mt-1">
                No mueve este cajón. En Reparaciones hay que capturar la pieza o marcar sin costo; Dirección la cuenta como inversión.
              </p>
            </div>
          )}

          {isHistoric && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50 px-3.5 py-3 flex gap-2">
              <Info className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-black text-sky-950">
                  Dirección / Excel de financieras lee las ventas. Este Corte X solo el arqueo sellado.
                </p>
                <p className="text-[11px] text-sky-900 mt-0.5">
                  PayJoy y CrediYa van en <span className="font-bold">Enganches</span>. Los celulares de contado van en{' '}
                  <span className="font-bold">Accesorios y equipos de contado</span>. El Excel de Dirección junta ambos como Equipos.
                </p>
                {hydrateStatus === 'loading' && (
                  <p className="text-[11px] text-sky-800 mt-1">Recargando el detalle de este corte desde la nube…</p>
                )}
                {hydrateStatus === 'error' && (
                  <p className="text-[11px] text-amber-800 mt-1">
                    No se pudo recargar la foto de la nube. Se muestran los folios que este equipo todavía tiene.
                  </p>
                )}
              </div>
            </div>
          )}

          {isHistoric && unsealedSameDayTickets.length > 0 && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-3 flex gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-black text-amber-950">
                  {unsealedPhoneTickets.length > 0
                    ? `${unsealedPhoneTickets.length} equipo${unsealedPhoneTickets.length === 1 ? '' : 's'} vendido${unsealedPhoneTickets.length === 1 ? '' : 's'} de este día no quedó${unsealedPhoneTickets.length === 1 ? '' : 'ron'} sellado${unsealedPhoneTickets.length === 1 ? '' : 's'} en este corte.`
                    : `${unsealedSameDayTickets.length} ticket${unsealedSameDayTickets.length === 1 ? '' : 's'} de este día no quedó${unsealedSameDayTickets.length === 1 ? '' : 'ron'} en este corte.`}
                </p>
                <ul className="mt-1 space-y-0.5">
                  {unsealedSameDayTickets.slice(0, 6).map((row) => (
                    <li key={row.id} className="text-[11px] text-amber-900">
                      {ticketFolioLabel(row)} · {ticketSoldProductsLabel(row)} · {safeFormatTime(row.timestamp)}
                      {ticketIncludesPhoneUnit(row) ? ' · equipo' : ''}
                    </li>
                  ))}
                </ul>
                {unsealedSameDayTickets.length > 6 && (
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    y {unsealedSameDayTickets.length - 6} más
                  </p>
                )}
                <p className="text-[11px] text-amber-900 mt-1">
                  Dirección sí las cuenta porque lee el ticket. No se suman al efectivo ni a los totales de este arqueo.
                </p>
              </div>
            </div>
          )}

          {isHistoric && otherCorteSameDayTickets.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3 flex gap-2">
              <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-black text-slate-800">
                  {otherPhoneTickets.length > 0
                    ? `${otherPhoneTickets.length} equipo${otherPhoneTickets.length === 1 ? '' : 's'} de este día está${otherPhoneTickets.length === 1 ? '' : 'n'} en otro corte de la sucursal.`
                    : `${otherCorteSameDayTickets.length} venta${otherCorteSameDayTickets.length === 1 ? '' : 's'} de este día quedó${otherCorteSameDayTickets.length === 1 ? '' : 'ron'} en otro turno.`}
                </p>
                <ul className="mt-1 space-y-0.5">
                  {otherCorteSameDayTickets.slice(0, 4).map((row) => (
                    <li key={row.id} className="text-[11px] text-slate-600">
                      {ticketFolioLabel(row)} · {ticketSoldProductsLabel(row)} · corte {row.corteXId || row.sesion_caja_id}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Arqueo de turno */}
            <div className="space-y-4">
              
              {/* Top KPI Cards Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-bold uppercase">Ventas Brutas</span>
                    <ShoppingBag className="w-4 h-4 text-blue-600" />
                  </div>
                  <div className="text-xl font-black text-slate-900 font-mono">
                    ${totalSalesAll.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {branchTickets.length} tickets emitidos
                  </div>
                </div>

                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-bold uppercase">Gastos de Caja</span>
                    <TrendingDown className="w-4 h-4 text-rose-600" />
                  </div>
                  <div className="text-xl font-black text-rose-600 font-mono">
                    -${totalExpenses.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {branchExpenses.length} salidas registradas
                  </div>
                </div>

                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-bold uppercase">Utilidad Neta</span>
                    <Coins className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="text-xl font-black text-emerald-700 font-mono">
                    ${netIncome.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Ventas menos Gastos
                  </div>
                </div>

                <div className="bg-gradient-to-br from-indigo-900 to-slate-900 text-white p-3.5 rounded-2xl shadow-md border border-indigo-700/50">
                  <div className="flex items-center justify-between text-indigo-300 mb-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider">Efectivo en Caja</span>
                    <DollarSign className="w-4 h-4 text-yellow-300" />
                  </div>
                  <div className="text-xl font-black text-yellow-300 font-mono">
                    ${expectedCashInDrawer.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-indigo-200 mt-0.5">
                    Fondo ($ {effectiveInitialCash.toFixed(2)}) + Efectivo
                  </div>
                </div>
              </div>

              {/* Payment Methods Breakdown */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-blue-600" />
                  <span>Ingresos por Medio de Pago</span>
                </h4>
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <p className="text-[11px] font-bold text-slate-600 uppercase">Efectivo Cobrado</p>
                    <p className="text-base font-black text-slate-900 font-mono mt-0.5">${cashSalesTotal.toFixed(2)}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <p className="text-[11px] font-bold text-slate-600 uppercase">Tarjeta (TPV / Terminal)</p>
                    <p className="text-base font-black text-slate-900 font-mono mt-0.5">${cardSalesTotal.toFixed(2)}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <p className="text-[11px] font-bold text-slate-600 uppercase">Transferencias SPEI</p>
                    <p className="text-base font-black text-slate-900 font-mono mt-0.5">${transferSalesTotal.toFixed(2)}</p>
                  </div>
                </div>
              </div>

              {/* Concept Categories Accordions */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs divide-y divide-slate-100">
                <div className="px-4 py-3 bg-slate-50 flex items-center justify-between">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Receipt className="w-4 h-4 text-slate-600" />
                    <span>Desglose</span>
                  </h4>
                </div>

                {/* Accesorios y Productos */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleCategory('accesorios')}
                    className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <ShoppingBag className="w-4 h-4 text-blue-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-slate-900">Accesorios y equipos de contado</span>
                        <span className="text-[11px] text-slate-500 ml-2">({countAccesoriosProductos} pzs)</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black text-slate-900 font-mono">${totalAccesoriosProductos.toFixed(2)}</span>
                      {expandedCategories.accesorios ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                    </div>
                  </button>
                  {expandedCategories.accesorios && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 space-y-1.5 border-t border-slate-100">
                      {(() => {
                        const lines = allDetailedSoldItems.filter((i) => i.category === 'accesorios');
                        if (lines.length === 0) {
                          return <p className="text-xs text-slate-400 italic py-1">Sin ventas registradas en esta categoría.</p>;
                        }
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider px-1 pb-0.5 border-b border-slate-200">
                              <span>Piezas y equipos ({lines.length})</span>
                              <span>Monto</span>
                            </div>
                            {lines.map((item) => (
                              <CorteSoldLine
                                key={item.id}
                                tone="blue"
                                item={{
                                  productName: item.productName,
                                  ticketFolio: item.ticketFolio,
                                  time: item.time,
                                  paymentMethod: item.paymentMethod,
                                  totalPrice: item.totalPrice,
                                  qty: item.quantity,
                                  imei: item.imei,
                                  deviceModel: item.metadata?.deviceModel
                                }}
                              />
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* Abonos a Crédito */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleCategory('abonos')}
                    className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-indigo-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-slate-900">Abonos a Crédito (CrediYa / PayJoy)</span>
                        <span className="text-[11px] text-slate-500 ml-2">({countAbonos} ops)</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black text-slate-900 font-mono">${totalAbonos.toFixed(2)}</span>
                      {expandedCategories.abonos ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                    </div>
                  </button>
                  {expandedCategories.abonos && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 space-y-2 border-t border-slate-100">
                      {(() => {
                        const abonoItems = allDetailedSoldItems.filter(i => i.category === 'abonos');
                        if (abonoItems.length === 0) {
                          return <p className="text-xs text-slate-400 italic py-1">Sin abonos registrados.</p>;
                        }
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider px-1 pb-0.5 border-b border-slate-200">
                              <span>Detalle de Abonos ({abonoItems.length})</span>
                              <span>Monto / Pago</span>
                            </div>
                            {abonoItems.map((item) => (
                              <CorteSoldLine
                                key={item.id}
                                tone="indigo"
                                item={{
                                  productName: item.productName,
                                  ticketFolio: item.ticketFolio,
                                  time: item.time,
                                  paymentMethod: item.paymentMethod,
                                  totalPrice: item.totalPrice,
                                  qty: item.quantity,
                                  imei: item.imei,
                                  deviceModel: item.metadata?.deviceModel
                                }}
                              />
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* Enganches Celular */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleCategory('enganches')}
                    className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <Store className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-slate-900">Enganches de Celular (PayJoy / CrediYa)</span>
                        <span className="text-[11px] text-slate-500 ml-2">({countEnganches} ops)</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black text-slate-900 font-mono">${totalEnganches.toFixed(2)}</span>
                      {expandedCategories.enganches ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                    </div>
                  </button>
                  {expandedCategories.enganches && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 space-y-1.5 border-t border-slate-100">
                      {(() => {
                        const lines = allDetailedSoldItems.filter((i) => i.category === 'enganches');
                        if (lines.length === 0) {
                          return <p className="text-xs text-slate-400 italic py-1">Sin enganches registrados.</p>;
                        }
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider px-1 pb-0.5 border-b border-slate-200">
                              <span>Celulares a crédito ({lines.length})</span>
                              <span>Monto</span>
                            </div>
                            {lines.map((item) => (
                              <CorteSoldLine
                                key={item.id}
                                tone="emerald"
                                item={{
                                  productName: item.productName,
                                  ticketFolio: item.ticketFolio,
                                  time: item.time,
                                  paymentMethod: item.paymentMethod,
                                  totalPrice: item.totalPrice,
                                  qty: item.quantity,
                                  imei: item.imei,
                                  deviceModel: item.metadata?.deviceModel
                                }}
                              />
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* Reparaciones / Taller */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleCategory('reparaciones')}
                    className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-amber-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-slate-900">Taller / Reparaciones</span>
                        <span className="text-[11px] text-slate-500 ml-2">({countReparaciones} ops)</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black text-slate-900 font-mono">${totalReparaciones.toFixed(2)}</span>
                      {expandedCategories.reparaciones ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                    </div>
                  </button>
                  {expandedCategories.reparaciones && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 space-y-1.5 border-t border-slate-100">
                      {categoryItems.reparaciones.length === 0 ? (
                        <p className="text-xs text-slate-400 italic py-1">Sin reparaciones cobradas.</p>
                      ) : (
                        categoryItems.reparaciones.map((grp, idx) => (
                          <div key={idx} className="flex justify-between text-xs py-1 border-b border-slate-100 last:border-none">
                            <span className="text-slate-700 font-medium">{grp.count}x {grp.name}</span>
                            <span className="font-mono font-bold text-slate-900">${grp.total.toFixed(2)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Recargas Telefónicas */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleCategory('recargas')}
                    className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <DollarSign className="w-4 h-4 text-teal-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-slate-900">Recargas de Tiempo Aire</span>
                        <span className="text-[11px] text-slate-500 ml-2">({countRecargas} ops)</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black text-slate-900 font-mono">${totalRecargas.toFixed(2)}</span>
                      {expandedCategories.recargas ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                    </div>
                  </button>
                  {expandedCategories.recargas && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 space-y-1.5 border-t border-slate-100">
                      {categoryItems.recargas.length === 0 ? (
                        <p className="text-xs text-slate-400 italic py-1">Sin recargas cobradas.</p>
                      ) : (
                        categoryItems.recargas.map((grp, idx) => (
                          <div key={idx} className="flex justify-between text-xs py-1 border-b border-slate-100 last:border-none">
                            <span className="text-slate-700 font-medium">{grp.count}x {grp.name}</span>
                            <span className="font-mono font-bold text-slate-900">${grp.total.toFixed(2)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Gastos y Retiros */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleCategory('gastos')}
                    className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <TrendingDown className="w-4 h-4 text-rose-600 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-slate-900">Gastos y Salidas de Caja</span>
                        <span className="text-[11px] text-slate-500 ml-2">({branchExpenses.length} regs)</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-black text-rose-600 font-mono">-${totalExpenses.toFixed(2)}</span>
                      {expandedCategories.gastos ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                    </div>
                  </button>
                  {expandedCategories.gastos && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 space-y-1.5 border-t border-slate-100">
                      {branchExpenses.length === 0 ? (
                        <p className="text-xs text-slate-400 italic py-1">Sin gastos registrados en el turno.</p>
                      ) : (
                        branchExpenses.map((exp, idx) => (
                          <div key={exp.id || idx} className="flex justify-between text-xs py-1 border-b border-slate-100 last:border-none gap-2">
                            <span className="text-slate-700 font-medium">
                              {exp.concept}
                            </span>
                            <span className="font-mono font-bold text-rose-600">-${exp.amount.toFixed(2)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

              </div>

              {branchTickets.length > 0 && (
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <Receipt className="w-4 h-4 text-slate-600" />
                    <span>Tickets de este corte</span>
                  </h4>
                  <ul className="divide-y divide-slate-100">
                    {branchTickets.map((ticket) => (
                      <li key={ticket.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">
                            {ticket.folio || ticket.id}
                            {ticket.historicPost ? (
                              <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                Cargada después
                              </span>
                            ) : null}
                          </p>
                          <p className="text-[11px] font-semibold text-slate-800 mt-0.5 leading-snug" title={ticketSoldProductsLabel(ticket)}>
                            {ticketSoldProductsLabel(ticket)}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {ticket.paymentMethod || 'Efectivo'} · {ticket.operatorName || 'Cajero'}
                            {ticket.historicPost?.postedBy ? ` · cargó ${ticket.historicPost.postedBy}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-sm font-black text-slate-900">
                            ${(ticket.total || 0).toFixed(2)}
                          </span>
                          {onRequestDeleteTicket ? (
                            <button
                              type="button"
                              onClick={() => onRequestDeleteTicket(ticket)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-[11px] font-bold hover:bg-rose-100 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Eliminar
                            </button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {onRequestDeleteExpense && branchExpenses.length > 0 && (
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <TrendingDown className="w-4 h-4 text-rose-600" />
                    <span>Gastos de este turno</span>
                  </h4>
                  <ul className="divide-y divide-slate-100">
                    {branchExpenses.map((expense) => (
                      <li key={expense.id} className="py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">
                            {expense.concept || 'Gasto operativo'}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {expense.operatorName || 'Cajero'}
                            {expense.id ? ` · Folio ${expense.id.slice(-6)}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-sm font-black text-rose-600">
                            -${(expense.amount || 0).toFixed(2)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRequestDeleteExpense(expense)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-[11px] font-bold hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Eliminar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

            </div>


        </div>

        {/* Modal Action Footer */}
        <div className="p-3.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0 no-print border-t border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handlePrintThermal()}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-black rounded-xl shadow-md transition-all cursor-pointer hover:scale-[1.02] active:scale-[0.98]"
              title="Imprimir ticket térmico 58mm (Atajo: P)"
            >
              <Printer className="w-4 h-4 text-cyan-200" />
              <span>
                {isAndroidPrintHost()
                  ? isHistoric
                    ? 'Reimprimir en térmica'
                    : 'Imprimir en térmica'
                  : isHistoric
                    ? 'Reimprimir Ticket (58mm)'
                    : 'Imprimir Ticket (58mm)'}
              </span>
            </button>
            {isAndroidPrintHost() ? (
              <button
                type="button"
                onClick={() => handlePrintThermal(true)}
                className="text-[10px] text-slate-400 hover:text-slate-200 underline underline-offset-2 cursor-pointer"
              >
                Como foto
              </button>
            ) : (
              <span className="hidden sm:inline text-[11px] text-slate-400 font-mono">
                Atajo: <kbd className="px-1.5 py-0.5 bg-slate-800 text-slate-300 rounded font-bold border border-slate-700">P</kbd>
              </span>
            )}
          </div>

          {!isHistoric && (
            <button
              type="button"
              onClick={handleOpenCloseShiftDialog}
              className="flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-black rounded-xl shadow-lg transition-all cursor-pointer hover:scale-[1.02] active:scale-[0.98]"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-300" />
              <span>Cerrar Turno (Corte)</span>
              <ArrowRight className="w-3.5 h-3.5 text-blue-200" />
            </button>
          )}
        </div>

      </div>

      {/* Finalizing & Auto-Logout Overlay */}
      {isFinishingShift && (
        <div className="fixed inset-0 z-70 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm p-4 no-print animate-in fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full text-center shadow-2xl border border-slate-200 space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center mx-auto text-blue-600 animate-bounce">
              <Printer className="w-7 h-7" />
            </div>
            <div>
              <h4 className="text-base font-black text-slate-900">Cierre de Turno y Corte X</h4>
              <p className="text-xs text-slate-600 mt-1 font-medium">{finishStatusMessage}</p>
            </div>
            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
              <div className="bg-blue-600 h-full w-3/4 animate-pulse rounded-full" />
            </div>
          </div>
        </div>
      )}

      {/* =================================================================================== */}
      {/* SIMPLE SHIFT CLOSURE DIALOG */}
      {/* =================================================================================== */}
      {isClosingShiftDialog && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-3 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-in zoom-in-95 flex flex-col">
            
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="font-black text-sm text-white">Finalizar Turno y Corte</h3>
              </div>
              <button
                onClick={() => setIsClosingShiftDialog(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              
              {/* Drawer Cash Summary */}
              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between items-center text-slate-700">
                  <span>Ingresos</span>
                  <strong className="font-mono">${totalSalesAll.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between items-center text-slate-700">
                  <span>+ Fondo anterior</span>
                  <strong className="font-mono">${effectiveInitialCash.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between items-center text-slate-700">
                  <span>− Tarjetas</span>
                  <strong className="font-mono">${cardSalesTotal.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between items-center text-slate-700">
                  <span>− Transferencias</span>
                  <strong className="font-mono">${transferSalesTotal.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between items-center text-slate-700">
                  <span>− Gastos</span>
                  <strong className="font-mono">${totalExpenses.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between items-center text-slate-900 border-t border-slate-200 pt-1">
                  <span>= Efectivo total</span>
                  <strong className="text-base font-black font-mono">${expectedCashInDrawer.toFixed(2)}</strong>
                </div>
                <p className="text-[10px] text-slate-500">Ingresos + fondo anterior − tarjetas − transferencias − gastos.</p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-black text-slate-800 uppercase">
                  Efectivo contado en el cajón:
                </label>
                <div className="relative">
                  <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 text-sm font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 bg-white font-mono"
                    placeholder={expectedCashInDrawer.toFixed(2)}
                  />
                </div>
                {(() => {
                  const counted = parseFloat(countedCashInput);
                  if (isNaN(counted)) return null;
                  const diff = counted - expectedCashInDrawer;
                  if (Math.abs(diff) < 0.005) {
                    return <p className="text-[11px] text-emerald-700 font-bold">Arqueo cuadrado.</p>;
                  }
                  return (
                    <p className={`text-[11px] font-bold ${diff > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {diff > 0 ? 'Sobrante' : 'Faltante'}: ${Math.abs(diff).toFixed(2)}
                    </p>
                  );
                })()}
              </div>

              {/* Fund Left Input */}
              <div className="space-y-1.5">
                <label className="block text-xs font-black text-slate-800 uppercase">
                  Fondo para mañana (abre el siguiente turno):
                </label>
                <div className="relative">
                  <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={nextCashFundInput}
                    onChange={(e) => setNextCashFundInput(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 text-sm font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 bg-white font-mono"
                    placeholder={suggestedLeftoverFund(effectiveInitialCash, expectedCashInDrawer).toFixed(2)}
                  />
                </div>
                {(() => {
                  const counted = parseFloat(countedCashInput);
                  const base = isNaN(counted) ? expectedCashInDrawer : counted;
                  const parsedFund = parseFloat(nextCashFundInput);
                  const fund = isNaN(parsedFund) || parsedFund < 0
                    ? suggestedLeftoverFund(effectiveInitialCash, base)
                    : parsedFund;
                  const withdraw = Math.max(0, base - fund);
                  return (
                    <p className="text-[11px] text-slate-600">
                      Mañana abre con <strong className="font-bold text-emerald-800 font-mono">${fund.toFixed(2)}</strong>
                      {' · '}
                      A retirar: <strong className="font-bold text-slate-900 font-mono">${withdraw.toFixed(2)}</strong>
                    </p>
                  );
                })()}
              </div>

              {/* Print Ticket checkbox */}
              <div className="bg-blue-50/70 p-3 rounded-xl border border-blue-200">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-blue-950 text-xs">
                  <input
                    type="checkbox"
                    checked={shouldPrintOnClose}
                    onChange={(e) => setShouldPrintOnClose(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 cursor-pointer"
                  />
                  <Printer className="w-4 h-4 text-blue-600" />
                  <span>Imprimir Ticket de Corte (58mm) al finalizar</span>
                </label>
              </div>

              {/* Notes */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Notas u Observaciones (Opcional):
                </label>
                <input
                  type="text"
                  value={shiftClosureNotes}
                  onChange={(e) => setShiftClosureNotes(e.target.value)}
                  placeholder="Ej: Se dejaron billetes de $50 y monedas para cambio"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                />
              </div>

            </div>

            <div className="p-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsClosingShiftDialog(false)}
                className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-bold"
              >
                Cancelar
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isFinishingShift) return;
                  const counted = parseFloat(countedCashInput);
                  const countedCash = isNaN(counted) || counted < 0 ? expectedCashInDrawer : counted;
                  const parsedFund = parseFloat(nextCashFundInput);
                  const finalFund =
                    isNaN(parsedFund) || parsedFund < 0
                      ? suggestedLeftoverFund(effectiveInitialCash, countedCash)
                      : parsedFund;
                  handleFinalizeShift(
                    finalFund,
                    shiftClosureNotes,
                    shouldPrintOnClose,
                    countedCash
                  );
                }}
                disabled={isFinishingShift}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-black shadow-md cursor-pointer flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4" />
                <span>{isFinishingShift ? 'Guardando…' : 'Confirmar y Finalizar'}</span>
              </button>
            </div>

          </div>
        </div>
      )}

    </div>
  );
}
