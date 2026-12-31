import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Printer, Check } from 'lucide-react';
import Login from './components/Login';
import { ModuleLoading } from './components/LazyWhen';
import { Branch, Operator, OperatorsUpdateResult } from './types';
import { getStoredOperators, saveStoredOperators } from './data/initialOperators';
import { ALL_BRANCHES, COMMERCIAL_BRANCHES, hasCashTill } from './data/initialBranches';
import { resolveOperatorWorkspace } from './lib/roles';
import { subscribeToOperators, subscribeToLoginDirectory, publishLoginDirectory, saveOperatorToFirestore } from './lib/firebase';
import { removeOperatorAccount, signOutOperator } from './lib/operatorAuth';
import { stripOperatorSecrets } from './lib/operatorSecrets';
import { getHermosilloClock } from './lib/shiftHours';
import {
  isDemoSeedOperator,
  mergeOperatorLists,
  operatorsNeedPersist,
  rosterOperators
} from './lib/operatorsSync';
import { applyInventoryDelegations } from './lib/operatorInventoryDelegation';

const Dashboard = lazy(() => import('./components/Dashboard'));
const SESSION_STORAGE_KEY = 'erp_auth_session_v1';

export default function App() {
  // Printing notification state (discreet overlay toast)
  const [isPrintingNotification, setIsPrintingNotification] = useState<boolean>(false);
  const [printFinishedNotification, setPrintFinishedNotification] = useState<boolean>(false);

  // Persistent Operators State with Firestore Sync
  const [operators, setOperators] = useState<Operator[]>(() => getStoredOperators());
  const [operatorsStatus, setOperatorsStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  // Restore authenticated session from localStorage if available
  const [currentBranch, setCurrentBranch] = useState<Branch | null>(() => {
    try {
      const saved = localStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.branch) return parsed.branch;
      }
    } catch (e) {
      console.error('Error restoring branch session', e);
    }
    return null;
  });

  const [currentOperator, setCurrentOperator] = useState<Operator | null>(() => {
    try {
      const saved = localStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.operator) return stripOperatorSecrets(parsed.operator);
      }
    } catch (e) {
      console.error('Error restoring operator session', e);
    }
    return null;
  });

  // Sistema hermético: Siempre solicitar contraseña al cargar o recargar la página
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);

  const currentOperatorRef = useRef<Operator | null>(currentOperator);
  currentOperatorRef.current = currentOperator;
  const currentBranchRef = useRef<Branch | null>(currentBranch);
  currentBranchRef.current = currentBranch;
  const operatorsRef = useRef<Operator[]>(operators);
  operatorsRef.current = operators;
  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;
  const restoredOperatorIdsRef = useRef<Set<string>>(new Set());

  const persistSession = (operator: Operator, branch: Branch) => {
    const safeOperator = stripOperatorSecrets(operator);
    setCurrentOperator(safeOperator);
    setCurrentBranch(branch);
    try {
      const saved = localStorage.getItem(SESSION_STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : {};
      localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ ...parsed, authenticated: true, branch, operator: safeOperator })
      );
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const take = (firestoreOps: Operator[], source: 'staff' | 'roster') => {
      const local = operatorsRef.current.filter((op) => !isDemoSeedOperator(op));
      const session = currentOperatorRef.current;
      const { merged, missingInCloud } = mergeOperatorLists(
        local,
        Array.isArray(firestoreOps) ? firestoreOps : [],
        session
      );
      const { operators: delegated, changed: delegatedChanges } = applyInventoryDelegations(merged);

      if (operatorsNeedPersist(local, delegated)) {
        operatorsRef.current = delegated;
        setOperators(delegated);
        saveStoredOperators(delegated);
      }
      setOperatorsStatus('ready');

      if (!isAuthenticatedRef.current) return;

      const current = currentOperatorRef.current;
      if (current) {
        const matched = delegated.find((o) => o.id === current.id);
        if (matched && !matched.removedAt && operatorsNeedPersist([current], [matched])) {
          persistSession(
            matched,
            resolveOperatorWorkspace(matched, currentBranchRef.current, ALL_BRANCHES)
          );
        }
      }

      if (source === 'staff') {
        publishLoginDirectory(delegated).catch((err) => {
          console.error('[Firestore] No se pudo publicar la lista de entrada:', err);
        });
      }

      for (const op of missingInCloud) {
        if (isDemoSeedOperator(op)) continue;
        if (restoredOperatorIdsRef.current.has(op.id)) continue;
        restoredOperatorIdsRef.current.add(op.id);
        const withModules = delegated.find((row) => row.id === op.id) || op;
        saveOperatorToFirestore(withModules).catch((err) => {
          restoredOperatorIdsRef.current.delete(op.id);
          console.error(`[Firestore] No se pudo restaurar el usuario ${op.username}:`, err);
        });
      }

      for (const op of delegatedChanges) {
        if (missingInCloud.some((row) => row.id === op.id)) continue;
        if (restoredOperatorIdsRef.current.has(`deleg-${op.id}`)) continue;
        restoredOperatorIdsRef.current.add(`deleg-${op.id}`);
        saveOperatorToFirestore(op).catch((err) => {
          restoredOperatorIdsRef.current.delete(`deleg-${op.id}`);
          console.error(`[Firestore] No se pudo delegar inventario a ${op.username}:`, err);
        });
      }
    };

    const unsubscribeStaff = subscribeToOperators(
      (rows) => take(rows, 'staff'),
      () => {
        if (rosterOperators(operatorsRef.current).length === 0) setOperatorsStatus('error');
      }
    );
    const unsubscribeRoster = subscribeToLoginDirectory(
      (rows) => take(rows, 'roster'),
      () => {
        if (rosterOperators(operatorsRef.current).length === 0) setOperatorsStatus('error');
      }
    );
    return () => {
      unsubscribeStaff();
      unsubscribeRoster();
    };
  }, []);

  // Listen for browser print events (window.print, kiosk printing, or shortcut Ctrl+P)
  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    let finishedTimer: ReturnType<typeof setTimeout> | null = null;

    const handleBeforePrint = () => {
      if (hideTimer) clearTimeout(hideTimer);
      if (finishedTimer) clearTimeout(finishedTimer);
      setPrintFinishedNotification(false);
      setIsPrintingNotification(true);
    };

    const handleAfterPrint = () => {
      setIsPrintingNotification(false);
      setPrintFinishedNotification(true);
      finishedTimer = setTimeout(() => {
        setPrintFinishedNotification(false);
      }, 2500);
    };

    // Custom app-level trigger listener
    const handleCustomPrintTrigger = () => {
      handleBeforePrint();
      hideTimer = setTimeout(() => {
        setIsPrintingNotification(false);
        setPrintFinishedNotification(true);
        finishedTimer = setTimeout(() => {
          setPrintFinishedNotification(false);
        }, 2500);
      }, 1600);
    };

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    window.addEventListener('app-printing-started', handleCustomPrintTrigger);

    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
      window.removeEventListener('app-printing-started', handleCustomPrintTrigger);
      if (hideTimer) clearTimeout(hideTimer);
      if (finishedTimer) clearTimeout(finishedTimer);
    };
  }, []);

  const handleUpdateOperators = async (newOperators: Operator[]): Promise<OperatorsUpdateResult> => {
    const sanitized = applyInventoryDelegations(
      (newOperators || []).map((op) => stripOperatorSecrets(op))
    ).operators;
    // Detect removed operators by comparing old and new operator IDs
    const newIds = new Set(sanitized.map((o) => o.id));
    const deletedOperators = operators.filter((o) => !newIds.has(o.id));

    setOperators(sanitized);
    saveStoredOperators(sanitized);

    // 1. Permanently delete removed operators from Firestore
    const failed: typeof deletedOperators = [];
    const result: OperatorsUpdateResult = { removeError: '', accountStillOpen: false };
    for (const delOp of deletedOperators) {
      try {
        const { accountDisabled } = await removeOperatorAccount(delOp.id);
        if (!accountDisabled) result.accountStillOpen = true;
      } catch (err) {
        console.error(`[Firestore] Error deleting operator ${delOp.id}:`, err);
        failed.push(delOp);
        result.removeError = err instanceof Error ? err.message : 'Inténtalo de nuevo.';
      }
    }
    if (failed.length) {
      const restored = [...sanitized, ...failed];
      setOperators(restored);
      saveStoredOperators(restored);
    }

    // 2. Save created or modified operators to Firestore
    for (const op of sanitized) {
      try {
        await saveOperatorToFirestore(op);
      } catch (err) {
        console.error('Error saving operator to Firestore:', err);
      }
    }

    if (currentOperator) {
      const updatedSelf = sanitized.find((op) => op.id === currentOperator.id);
      if (updatedSelf) {
        persistSession(
          updatedSelf,
          resolveOperatorWorkspace(updatedSelf, currentBranch, ALL_BRANCHES)
        );
      }
    }
    return result;
  };

  const handleLogin = (branch: Branch, operator: Operator) => {
    const safeOperator = stripOperatorSecrets(operator);
    const workspace = resolveOperatorWorkspace(safeOperator, branch, ALL_BRANCHES);
    setCurrentBranch(workspace);
    setCurrentOperator(safeOperator);
    setIsAuthenticated(true);

    try {
      localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ authenticated: true, branch: workspace, operator: safeOperator })
      );

      if (hasCashTill(workspace.id)) {
        const todayIso = getHermosilloClock().dateKey;
        const shiftLoginKey = `erp_shift_login_${workspace.id}_${todayIso}`;
        const nowTime = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: true });
        localStorage.setItem(shiftLoginKey, JSON.stringify({
          operatorName: safeOperator.name,
          time: nowTime,
          timestamp: new Date().toISOString()
        }));
      }
    } catch (e) {
      console.error('Error saving session to localStorage', e);
    }
  };

  const handleLogout = () => {
    setIsAuthenticated(false);
    setCurrentBranch(null);
    setCurrentOperator(null);
    void signOutOperator();

    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch (e) {
      console.error('Error clearing session from localStorage', e);
    }
  };

  const loginOperators = rosterOperators(operators);

  if (!isAuthenticated || !currentBranch || !currentOperator) {
    return (
      <Login 
        onLogin={handleLogin}
        operators={loginOperators}
        operatorsStatus={operatorsStatus}
        branches={COMMERCIAL_BRANCHES}
      />
    );
  }

  return (
    <>
      <Suspense fallback={<ModuleLoading />}>
        <Dashboard 
          currentBranch={currentBranch}
          currentOperator={currentOperator}
          operators={loginOperators}
          onUpdateOperators={handleUpdateOperators}
          onLogout={handleLogout}
        />
      </Suspense>

      {/* Discrete Printing Status Indicator (No-Print) */}
      {(isPrintingNotification || printFinishedNotification) && (
        <div 
          className="fixed bottom-4 right-4 z-9999 no-print pointer-events-none transition-all duration-300 transform translate-y-0"
          role="status"
          aria-live="polite"
        >
          <div className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl shadow-xl border backdrop-blur-md text-xs font-black select-none animate-in fade-in slide-in-from-bottom-2 duration-200 ${
            isPrintingNotification
              ? 'bg-slate-950/90 text-amber-300 border-amber-400/40 ring-2 ring-amber-400/20'
              : 'bg-slate-950/90 text-emerald-300 border-emerald-400/40 ring-2 ring-emerald-400/20'
          }`}>
            {isPrintingNotification ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                </span>
                <Printer className="w-4 h-4 text-amber-300 animate-pulse" />
                <span className="tracking-wide">Imprimiendo ticket...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span className="tracking-wide text-slate-200">Ticket enviado a impresora</span>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
