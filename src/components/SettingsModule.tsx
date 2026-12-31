import React, { useMemo, useState } from 'react';
import { 
  Users, 
  ShieldAlert, 
  UserPlus, 
  Key, 
  Edit3, 
  Trash2, 
  Lock, 
  CheckCircle2, 
  X, 
  Building2, 
  Search, 
  ShieldCheck, 
  AlertCircle,
  HelpCircle,
  Settings,
  RefreshCw,
  Printer,
  Zap,
  Check
} from 'lucide-react';
import { Operator, OperatorsUpdateResult, Branch, ModuleId } from '../types';
import { getBranchDisplayName, normalizeBranchId } from '../data/initialBranches';
import {
  MODULE_OPTIONS,
  defaultModulesForRole,
  moduleLabel,
  normalizeRole,
  resolvedModuleIds,
  sanitizeModuleIds
} from '../lib/roles';
import { TicketDraft } from '../lib/escpos';
import { printThermalTicket } from '../lib/printEscpos';
import { isAndroidPrintHost } from '../lib/printWindow';
import {
  MIN_OPERATOR_PASSWORD_LENGTH,
  normalizeOperatorUsername,
  provisionOperatorAccount,
  setRemoteOperatorPassword,
  updateSignedInPassword
} from '../lib/operatorAuth';
import { stripOperatorSecrets } from '../lib/operatorSecrets';

interface SettingsModuleProps {
  operators: Operator[];
  onUpdateOperators: (newOperators: Operator[]) => Promise<OperatorsUpdateResult>;
  currentOperator: Operator;
  currentBranch: Branch;
  allBranches: Branch[];
}

export default function SettingsModule({
  operators,
  onUpdateOperators,
  currentOperator,
  currentBranch,
  allBranches,
}: SettingsModuleProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('all');
  
  // Modal states
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [editingOperator, setEditingOperator] = useState<Operator | null>(null);

  // Form State for User Create/Edit
  const [formName, setFormName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formConfirmPassword, setFormConfirmPassword] = useState('');
  const [formRole, setFormRole] = useState<'admin' | 'manager' | 'cashier'>('cashier');
  const [formBranchIds, setFormBranchIds] = useState<string[]>([]);
  const [formModuleIds, setFormModuleIds] = useState<ModuleId[]>(() => defaultModulesForRole('cashier'));
  const [showFormPassword, setShowFormPassword] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Quick Change Password Modal
  const [isChangePasswordModalOpen, setIsChangePasswordModalOpen] = useState(false);
  const [targetPasswordOperator, setTargetPasswordOperator] = useState<Operator | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordChangeSuccess, setPasswordChangeSuccess] = useState<string | null>(null);
  const [savingUser, setSavingUser] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Thermal Printer Configuration States
  const [printerPaperSize, setPrinterPaperSize] = useState<'58mm' | '80mm'>(() => {
    try {
      const saved = localStorage.getItem('erp_pos_printer_size');
      return saved === '80mm' ? '80mm' : '58mm';
    } catch {
      return '58mm';
    }
  });

  const [autoPrintSales, setAutoPrintSales] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('erp_pos_autoprint');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });

  const [testPrintFeedback, setTestPrintFeedback] = useState<string | null>(null);

  const handleUpdatePrinterSize = (size: '58mm' | '80mm') => {
    setPrinterPaperSize(size);
    try {
      localStorage.setItem('erp_pos_printer_size', size);
    } catch {}
  };

  const handleToggleAutoPrintSales = (val: boolean) => {
    setAutoPrintSales(val);
    try {
      localStorage.setItem('erp_pos_autoprint', String(val));
    } catch {}
  };

  const handleTriggerTestPrint = () => {
    const draft = new TicketDraft();
    draft.center('CREDI CEL');
    draft.center('PRUEBA TERMICA');
    draft.center(printerPaperSize);
    draft.dash();
    draft.left('Si sale este texto, RawBT');
    draft.left('y la ticketera ya estan listos.');
    draft.dash();
    setTestPrintFeedback(
      isAndroidPrintHost()
        ? `Enviando prueba a RawBT (${printerPaperSize})...`
        : `Enviando ticket de prueba a ticketera (${printerPaperSize})...`
    );
    void printThermalTicket(draft.toPlainText(), () => window.print(), draft.toEscPos());
    setTimeout(() => setTestPrintFeedback(null), 5000);
  };

  const canManageUsers = normalizeRole(currentOperator.role) === 'admin';
  const isMainAdmin =
    currentOperator.isMainAdmin ||
    currentOperator.id === 'o1' ||
    (currentOperator.role === 'admin' && currentOperator.username === 'admin');

  // Open Create Modal
  const handleOpenCreateModal = () => {
    setEditingOperator(null);
    setFormName('');
    setFormUsername('');
    setFormPassword('');
    setFormConfirmPassword('');
    setFormRole('cashier');
    setFormBranchIds(currentBranch.id === 'all' ? [] : [currentBranch.id]);
    setFormModuleIds(defaultModulesForRole('cashier'));
    setShowFormPassword(false);
    setModalError(null);
    setIsUserModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (op: Operator) => {
    setEditingOperator(op);
    setFormName(op.name);
    setFormUsername(op.username);
    setFormPassword('');
    setFormConfirmPassword('');
    setFormRole(op.role);
    setFormBranchIds(
      (op.branchIds || [])
        .map((id) => normalizeBranchId(id))
        .filter((id) => id && id !== 'all')
    );
    setFormModuleIds(resolvedModuleIds(op));
    setShowFormPassword(false);
    setModalError(null);
    setIsUserModalOpen(true);
  };

  const toggleFormBranch = (branchId: string) => {
    setFormBranchIds((prev) =>
      prev.includes(branchId) ? prev.filter((id) => id !== branchId) : [...prev, branchId]
    );
  };

  const toggleFormModule = (moduleId: ModuleId) => {
    if (moduleId === 'settings' && formRole !== 'admin') return;
    setFormModuleIds((prev) =>
      prev.includes(moduleId) ? prev.filter((id) => id !== moduleId) : [...prev, moduleId]
    );
  };

  // Open Change Password Modal
  const handleOpenChangePasswordModal = (op: Operator) => {
    setTargetPasswordOperator(op);
    setNewPassword('');
    setConfirmNewPassword('');
    setShowNewPassword(false);
    setPasswordChangeSuccess(null);
    setModalError(null);
    setIsChangePasswordModalOpen(true);
  };

  // Save User (Create or Update)
  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const cleanName = formName.trim();
    const cleanUsername = formUsername.trim().toLowerCase();
    const cleanPassword = formPassword.trim();

    if (!cleanName) {
      setModalError('Ingrese el nombre completo del usuario.');
      return;
    }

    if (!cleanUsername) {
      setModalError('Ingrese un nombre de usuario para el inicio de sesión.');
      return;
    }

    // Check username duplicate
    const existingUser = operators.find(
      (op) => op.username.toLowerCase() === cleanUsername && op.id !== editingOperator?.id
    );

    if (existingUser) {
      setModalError(`El usuario '${cleanUsername}' ya está registrado en el sistema. Elija otro nombre de usuario.`);
      return;
    }

    if (!editingOperator && !cleanPassword) {
      setModalError('Escriba la contraseña para el usuario.');
      return;
    }

    if (cleanPassword && cleanPassword.length < MIN_OPERATOR_PASSWORD_LENGTH) {
      setModalError(`La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`);
      return;
    }

    if (cleanPassword && cleanPassword !== formConfirmPassword.trim()) {
      setModalError('Las contraseñas ingresadas no coinciden. Verifique los campos.');
      return;
    }

    if (formRole !== 'admin' && formBranchIds.length === 0) {
      setModalError('Seleccione al menos una sucursal para este operador.');
      return;
    }

    const cleanModuleIds = sanitizeModuleIds(formModuleIds, formRole);
    if (cleanModuleIds.length === 0) {
      setModalError('Seleccione al menos un módulo al que este usuario pueda entrar.');
      return;
    }

    setSavingUser(true);
    try {
      const operatorId = editingOperator?.id || `op-${Date.now()}`;
      if (cleanPassword) {
        const authError = await provisionOperatorAccount(cleanUsername, cleanPassword, {
          role: formRole,
          branchIds: formRole === 'admin' ? ['all'] : formBranchIds,
          operatorId
        });
        if (authError) {
          setModalError(authError);
          return;
        }
      }

      if (editingOperator) {
        const updatedList = operators.map((op) => {
          if (op.id === editingOperator.id) {
            return stripOperatorSecrets({
              ...op,
              name: cleanName,
              username: cleanUsername,
              role: formRole,
              branchIds: formBranchIds,
              moduleIds: cleanModuleIds,
            });
          }
          return stripOperatorSecrets(op);
        });
        onUpdateOperators(updatedList);
      } else {
        const newOp: Operator = {
          id: operatorId,
          name: cleanName,
          username: cleanUsername,
          role: formRole,
          branchIds: formBranchIds,
          moduleIds: cleanModuleIds,
          isMainAdmin: false,
          createdAt: new Date().toISOString().split('T')[0],
        };
        onUpdateOperators([...operators.map(stripOperatorSecrets), stripOperatorSecrets(newOp)]);
      }

      setIsUserModalOpen(false);
    } finally {
      setSavingUser(false);
    }
  };

  // Submit Password Change Only
  const handleSavePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetPasswordOperator) return;

    setModalError(null);
    const cleanPass = newPassword.trim();

    if (!cleanPass) {
      setModalError('Escriba la nueva contraseña.');
      return;
    }

    if (cleanPass.length < MIN_OPERATOR_PASSWORD_LENGTH) {
      setModalError(`La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`);
      return;
    }

    if (cleanPass !== confirmNewPassword.trim()) {
      setModalError('Las contraseñas no coinciden.');
      return;
    }

    setSavingPassword(true);
    try {
      const isSelf =
        normalizeOperatorUsername(targetPasswordOperator.username) ===
        normalizeOperatorUsername(currentOperator.username);
      const authError = isSelf
        ? await updateSignedInPassword(cleanPass)
        : await setRemoteOperatorPassword(targetPasswordOperator.username, cleanPass);
      if (authError) {
        setModalError(authError);
        return;
      }
      setPasswordChangeSuccess(`Contraseña de ${targetPasswordOperator.name} actualizada en Firebase Auth.`);
      setTimeout(() => {
        setIsChangePasswordModalOpen(false);
      }, 1200);
    } finally {
      setSavingPassword(false);
    }
  };

  // Delete User
  const handleDeleteUser = async (op: Operator) => {
    if (op.isMainAdmin || op.id === 'o1') {
      alert('❌ OPERACIÓN DENEGADA: No se puede eliminar la cuenta del Administrador Principal.');
      return;
    }

    if (op.id === currentOperator.id) {
      alert('❌ OPERACIÓN DENEGADA: No puedes eliminar tu propio usuario activo en esta sesión.');
      return;
    }

    const confirmDelete = window.confirm(
      `¿Está seguro de eliminar al usuario '${op.name}' (${op.username}) del sistema? Ya no podrá acceder al punto de venta.`
    );

    if (confirmDelete) {
      const updated = operators.filter((o) => o.id !== op.id);
      const { removeError, accountStillOpen } = await onUpdateOperators(updated);
      if (removeError) {
        alert(`No se eliminó a ${op.name}. ${removeError}`);
      } else if (accountStillOpen) {
        alert(
          `${op.name} ya no aparece en el sistema ni puede entrar a la caja. Para cerrar también su cuenta, inhabilítala en Firebase Authentication.`
        );
      }
    }
  };

  const filteredOperators = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return operators.filter((op) => {
      const matchesSearch =
        op.name.toLowerCase().includes(q) ||
        op.username.toLowerCase().includes(q);
      const matchesRole = selectedRoleFilter === 'all' || op.role === selectedRoleFilter;
      return matchesSearch && matchesRole;
    });
  }, [operators, searchTerm, selectedRoleFilter]);

  return (
    <div className="space-y-3">
      
      {/* Module Title Header */}
      <div className="bg-slate-900 text-white px-4 py-3 rounded-xl border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Settings className="w-4 h-4 text-blue-400" />
          <h1 className="text-sm font-semibold tracking-tight">Usuarios</h1>
        </div>

        <div className="flex items-center gap-2 bg-slate-800/80 px-2.5 py-1.5 rounded-lg border border-slate-700">
          <ShieldCheck className={`w-4 h-4 ${canManageUsers ? 'text-emerald-400' : 'text-amber-400'}`} />
          <span className="text-xs font-semibold text-white">
            {canManageUsers ? 'Administrador' : 'Solo lectura'}
          </span>
        </div>
      </div>

      {!canManageUsers && (
        <div className="px-3 py-2 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-2 text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <h4 className="font-semibold text-xs text-amber-950">Solo un administrador puede cambiar sucursal o módulos.</h4>
        </div>
      )}

      {/* SEARCH AND ACTION BAR */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
        
        {/* Search & Filter */}
        <div className="flex flex-1 flex-col sm:flex-row items-center gap-3 w-full">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por nombre o usuario..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-none"
            />
          </div>

          <select
            value={selectedRoleFilter}
            onChange={(e) => setSelectedRoleFilter(e.target.value)}
            className="w-full sm:w-44 px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-none"
          >
            <option value="all">Todos los roles</option>
            <option value="admin">Administradores</option>
            <option value="manager">Encargados</option>
            <option value="cashier">Cajeros</option>
          </select>
        </div>

        {canManageUsers && (
          <button
            onClick={handleOpenCreateModal}
            className="w-full sm:w-auto px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            Nuevo Usuario / Operador
          </button>
        )}
      </div>

      {/* OPERATORS TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-600" />
            <h3 className="font-extrabold text-sm text-slate-900">Directorio de Usuarios</h3>
          </div>
          <span className="text-xs font-bold text-slate-500 bg-slate-200 px-2.5 py-0.5 rounded-full">
            {filteredOperators.length} Operadores
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-100 text-slate-700 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-4 py-3.5">Usuario / Nombre</th>
                <th className="px-4 py-3.5">Nombre de Usuario (Login)</th>
                <th className="px-4 py-3.5">Rol de Sistema</th>
                <th className="px-4 py-3.5">Sucursal Asignada</th>
                <th className="px-4 py-3.5">Módulos</th>
                <th className="px-4 py-3.5">Acceso</th>
                {canManageUsers && <th className="px-4 py-3.5 text-center">Acciones</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
              {filteredOperators.map((op) => {
                const isCurrentSelf = op.id === currentOperator.id;

                return (
                  <tr key={op.id} className="hover:bg-slate-50/80 transition-colors">
                    
                    {/* Name & Avatar */}
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center font-black text-xs text-white ${
                          op.isMainAdmin ? 'bg-amber-500' : op.role === 'admin' ? 'bg-blue-600' : 'bg-slate-600'
                        }`}>
                          {op.name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <strong className="text-slate-900 font-bold text-xs block">{op.name}</strong>
                          {op.isMainAdmin && (
                            <span className="text-[10px] text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded font-extrabold border border-amber-300">
                              Admin Principal
                            </span>
                          )}
                          {isCurrentSelf && (
                            <span className="text-[10px] text-blue-700 bg-blue-50 px-1.5 py-0.2 rounded font-bold border border-blue-200 ml-1">
                              (Sesión Actual)
                            </span>
                          )}
                          {resolvedModuleIds(op).includes('inventory') && op.role === 'cashier' && (
                            <span className="text-[10px] text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded font-extrabold border border-emerald-300 ml-1">
                              Inventario delegado
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Username */}
                    <td className="px-4 py-3.5 font-mono text-xs font-bold text-slate-900">
                      <span className="bg-slate-100 px-2.5 py-1 rounded-md border border-slate-300 font-mono text-blue-900">
                        {op.username}
                      </span>
                    </td>

                    {/* Role */}
                    <td className="px-4 py-3.5">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wide border ${
                        op.role === 'admin' 
                          ? 'bg-purple-50 text-purple-800 border-purple-200'
                          : op.role === 'manager'
                          ? 'bg-blue-50 text-blue-800 border-blue-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}>
                        {op.role === 'admin' ? 'Administrador' : op.role === 'manager' ? 'Encargado' : 'Cajero'}
                      </span>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1 items-center">
                        {op.role === 'admin' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-800 text-[11px] font-black rounded-lg border border-slate-200">
                            Administración
                          </span>
                        ) : op.branchIds && op.branchIds.length > 0 ? (
                          op.branchIds.map((bId) => {
                            const name = getBranchDisplayName(bId);
                            return (
                              <span
                                key={bId}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-900 text-[11px] font-black rounded-lg border border-blue-200"
                              >
                                <Building2 className="w-3 h-3 text-blue-600 shrink-0" />
                                {name}
                              </span>
                            );
                          })
                        ) : (
                          <span className="text-slate-400 text-[11px] italic">Sin sucursal asignada</span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1 items-center max-w-[220px]">
                        {resolvedModuleIds(op).slice(0, 3).map((id) => (
                          <span
                            key={id}
                            className="px-2 py-0.5 bg-slate-100 text-slate-700 text-[10px] font-bold rounded-md border border-slate-200"
                          >
                            {moduleLabel(id)}
                          </span>
                        ))}
                        {resolvedModuleIds(op).length > 3 && (
                          <span className="text-[10px] font-bold text-slate-500">
                            +{resolvedModuleIds(op).length - 3}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <span className="font-mono text-[10px] font-bold text-slate-600 tracking-wider bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
                        Firebase Auth
                      </span>
                    </td>

                    {/* Admin Actions */}
                    {canManageUsers && (
                      <td className="px-4 py-3.5 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => handleOpenChangePasswordModal(op)}
                            className="p-1.5 text-amber-700 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 font-bold text-[11px] flex items-center gap-1 transition-all cursor-pointer"
                            title="Cambiar contraseña de este usuario"
                          >
                            <Key className="w-3.5 h-3.5 text-amber-600" />
                            Clave
                          </button>

                          <button
                            onClick={() => handleOpenEditModal(op)}
                            className="p-1.5 text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200 transition-all cursor-pointer"
                            title="Editar usuario"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {!op.isMainAdmin && op.id !== 'o1' && op.id !== currentOperator.id && (
                            <button
                              onClick={() => handleDeleteUser(op)}
                              className="p-1.5 text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition-all cursor-pointer"
                              title="Eliminar usuario"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}

              {filteredOperators.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-400 font-medium">
                    No se encontraron usuarios con el criterio de búsqueda.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* THERMAL PRINTER & TICKETS CONFIGURATION SECTION (POS-5890A-L) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-2 bg-emerald-100 text-emerald-800 rounded-xl border border-emerald-200">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-slate-900">
                Configuración de Impresora Térmica de Tickets (POS-5890A-L)
              </h3>
              <p className="text-xs text-slate-500">
                Ajuste el comportamiento de auto-impresión de ventas, ancho de rollo (58mm / 80mm) y modo kiosco directo.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-lg">
            Impresora Activa: {printerPaperSize === '58mm' ? 'POS-5890A-L (58mm)' : '80mm Estándar'}
          </span>
        </div>

        <div className="p-5 space-y-5">
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            
            {/* Auto-print toggle option */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-extrabold text-xs text-slate-900 uppercase tracking-tight">
                    Impresión Automática de Tickets
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Al cobrar y confirmar cada venta en el POS, el ticket se manda a imprimir de inmediato.
                  </p>
                </div>
                
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPrintSales}
                    onChange={(e) => handleToggleAutoPrintSales(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                </label>
              </div>

              <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">Estado del Auto-print:</span>
                <span className={`font-black px-2 py-0.5 rounded-md text-[11px] ${
                  autoPrintSales ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-700'
                }`}>
                  {autoPrintSales ? '✓ HABILITADO (Recomendado)' : '✕ DESACTIVADO (Manual)'}
                </span>
              </div>
            </div>

            {/* Paper Size / Format selector */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-3">
              <div>
                <h4 className="font-extrabold text-xs text-slate-900 uppercase tracking-tight">
                  Modelo y Tamaño de Rollo Térmico
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Seleccione el ancho exacto del papel térmico de su ticketera para evitar que el texto se corte.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleUpdatePrinterSize('58mm')}
                  className={`p-2.5 rounded-xl border-2 text-xs font-black transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${
                    printerPaperSize === '58mm'
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-950 shadow-xs ring-2 ring-emerald-200'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="text-sm">🖨️ 58mm (POS-5890A-L)</span>
                  <span className="text-[10px] font-normal text-emerald-800">Recomendado para su equipo</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleUpdatePrinterSize('80mm')}
                  className={`p-2.5 rounded-xl border-2 text-xs font-black transition-all flex flex-col items-center justify-center gap-1 cursor-pointer ${
                    printerPaperSize === '80mm'
                      ? 'bg-emerald-50 border-emerald-600 text-emerald-950 shadow-xs ring-2 ring-emerald-200'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="text-sm">📄 80mm Estándar</span>
                  <span className="text-[10px] font-normal text-slate-500">Ticketeras grandes (Epson/Bixolon)</span>
                </button>
              </div>
            </div>

          </div>

          {/* KIOSK SILENT DIRECT PRINT GUIDE BANNER */}
          <div className="p-4 bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-2xl space-y-2">
            <div className="flex items-center gap-2 text-blue-950 font-black text-xs sm:text-sm">
              <Zap className="w-4 h-4 text-blue-600" />
              <span>Cómo habilitar Impresión Ultra-Rápida Directa en Windows (Modo Kiosco POS)</span>
            </div>
            
            <p className="text-xs text-blue-900 leading-relaxed">
              En <strong>Windows</strong>, para que los tickets salgan de la POS-5890A-L sin ventana de confirmación:
            </p>
            {isAndroidPrintHost() ? (
              <p className="text-xs text-amber-950 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
                En la tablet instale <strong>RawBT</strong>, empareje la SUZWIP por Bluetooth (el nombre suele decir SUZWIP o Bluetooth Printer) y, dentro de RawBT, elija esa impresora en rollo de 58 mm. Al cobrar, toque <strong>Imprimir en térmica</strong>. Chrome debe preguntar si abre RawBT: elija siempre sí.
              </p>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1 text-[11px]">
              <div className="bg-white/80 p-2.5 rounded-xl border border-blue-200/70">
                <strong className="text-blue-950 block mb-0.5">1. Impresora Predeterminada</strong>
                <span className="text-slate-600">En Panel de Control de Windows, seleccione la <strong>POS-5890A-L</strong> como impresora predeterminada con tamaño 58mm.</span>
              </div>
              <div className="bg-white/80 p-2.5 rounded-xl border border-blue-200/70">
                <strong className="text-blue-950 block mb-0.5">2. Parámetro de Chrome / Edge</strong>
                <span className="text-slate-600">En las propiedades del acceso directo del navegador agregue al final del destino: <code className="bg-blue-100 font-mono text-blue-950 px-1 py-0.2 rounded font-bold">--kiosk-printing</code></span>
              </div>
              <div className="bg-white/80 p-2.5 rounded-xl border border-blue-200/70">
                <strong className="text-blue-950 block mb-0.5">3. ¡Cobro 100% Automático!</strong>
                <span className="text-slate-600">Cada cobro ejecutado en el punto de venta imprimirá el ticket de inmediato y cortará el recibo listo para entregar al cliente.</span>
              </div>
            </div>
          </div>

          {/* Test print button & Feedback */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
            <div className="text-xs text-slate-500 font-medium">
              Pruebe la comunicación directa con su impresora POS-5890A-L para verificar márgenes y alineación.
            </div>

            <button
              type="button"
              onClick={handleTriggerTestPrint}
              className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs rounded-xl shadow-xs flex items-center gap-2 cursor-pointer transition-all active:scale-95"
            >
              <Printer className="w-4 h-4 text-emerald-400" />
              <span>Imprimir Ticket de Prueba ({printerPaperSize})</span>
            </button>
          </div>

          {testPrintFeedback && (
            <div className="p-3 bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-bold rounded-xl flex items-center gap-2 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{testPrintFeedback}</span>
            </div>
          )}

        </div>
      </div>

      {/* CREATE / EDIT USER MODAL */}
      {isUserModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-blue-600" />
                <h3 className="font-extrabold text-slate-900 text-base">
                  {editingOperator ? `Editar Usuario: ${editingOperator.name}` : 'Registrar Nuevo Usuario u Operador'}
                </h3>
              </div>
              <button
                onClick={() => setIsUserModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Error Notification inside modal */}
            {modalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-900 font-bold">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveUser} className="space-y-4">
              
              {/* Full Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nombre Completo del Operador *
                </label>
                <input
                  type="text"
                  placeholder="Ej. Ana Martínez"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-blue-600 focus:outline-none"
                  required
                />
              </div>

              {/* Username (Login) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nombre de Usuario (Para Iniciar Sesión) *
                </label>
                <input
                  type="text"
                  placeholder="Ej. amartinez"
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-600 focus:outline-none"
                  required
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Este es el identificador único con el que ingresará al punto de venta.
                </p>
              </div>

              {/* Password & Confirm */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center justify-between">
                    <span>{editingOperator ? 'Contraseña (opcional)' : 'Contraseña *'}</span>
                    <button
                      type="button"
                      onClick={() => setShowFormPassword(!showFormPassword)}
                      className="text-[10px] text-blue-600 font-bold hover:underline"
                    >
                      {showFormPassword ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </label>
                  <input
                    type={showFormPassword ? 'text' : 'password'}
                    placeholder={editingOperator ? 'Dejar vacío para no cambiar' : 'Mínimo 6 caracteres'}
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-blue-600 focus:outline-none"
                    required={!editingOperator}
                    minLength={editingOperator ? undefined : MIN_OPERATOR_PASSWORD_LENGTH}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Confirmar Contraseña {editingOperator ? '' : '*'}
                  </label>
                  <input
                    type={showFormPassword ? 'text' : 'password'}
                    placeholder={editingOperator ? 'Dejar vacío para no cambiar' : 'Repita la contraseña'}
                    value={formConfirmPassword}
                    onChange={(e) => setFormConfirmPassword(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-blue-600 focus:outline-none"
                    required={!editingOperator}
                    minLength={editingOperator ? undefined : MIN_OPERATOR_PASSWORD_LENGTH}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Rol *
                </label>
                <select
                  value={formRole}
                  onChange={(e) => {
                    const next = e.target.value as 'admin' | 'manager' | 'cashier';
                    setFormRole(next);
                    setFormModuleIds(defaultModulesForRole(next));
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-blue-600 focus:outline-none"
                >
                  <option value="cashier">Cajero / Vendedor</option>
                  <option value="manager">Encargado de sucursal</option>
                  <option value="admin">Administrador</option>
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  El rol sugiere módulos. Debajo puede quitar o agregar los que este usuario sí va a usar.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">
                    Sucursal{formRole === 'admin' ? ' (opcional)' : ' *'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setFormBranchIds(allBranches.map((b) => b.id))}
                    className="text-[10px] font-bold text-blue-700 hover:underline"
                  >
                    Las tres
                  </button>
                </div>
                
                <p className="text-[11px] text-slate-500 mb-2">
                  {formRole === 'admin'
                    ? 'El administrador entra a Administración. Las sucursales sirven si más adelante deja de ser admin.'
                    : 'Puede marcar una o varias. Si hay más de una, el usuario las elige al iniciar sesión.'}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  {allBranches.map((branch) => {
                    const isChecked = formBranchIds.includes(branch.id);
                    return (
                      <button
                        type="button"
                        key={branch.id}
                        onClick={() => toggleFormBranch(branch.id)}
                        className={`flex items-center justify-between p-2.5 rounded-xl border text-xs font-black transition-all cursor-pointer text-left ${
                          isChecked 
                            ? 'bg-blue-600 border-blue-600 text-white shadow-sm ring-2 ring-blue-600/20' 
                            : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Building2 className={`w-4 h-4 ${isChecked ? 'text-white' : 'text-slate-400'}`} />
                          <span>{branch.name}</span>
                        </div>
                        {isChecked && (
                          <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">
                    Módulos permitidos *
                  </label>
                  <button
                    type="button"
                    onClick={() => setFormModuleIds(defaultModulesForRole(formRole))}
                    className="text-[10px] font-bold text-blue-700 hover:underline"
                  >
                    Según el rol
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mb-2">
                  Solo verá en el menú lo que marque aquí. Usuarios queda para administradores.
                  Si marca Inventario a un cajero, podrá ver el anaquel, traspasar y ajustar; cada
                  movimiento pide su contraseña y avisa a administración.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  {MODULE_OPTIONS.map((mod) => {
                    const locked = mod.id === 'settings' && formRole !== 'admin';
                    const isChecked = !locked && formModuleIds.includes(mod.id);
                    return (
                      <button
                        type="button"
                        key={mod.id}
                        disabled={locked}
                        onClick={() => toggleFormModule(mod.id)}
                        className={`flex items-center justify-between p-2.5 rounded-xl border text-xs font-bold transition-all text-left ${
                          locked
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                            : isChecked
                              ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm cursor-pointer'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 cursor-pointer'
                        }`}
                      >
                        <span>{mod.label}</span>
                        {locked ? (
                          <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : isChecked ? (
                          <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
                        ) : (
                          <span className="text-[10px] font-semibold text-slate-400">Off</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Buttons */}
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsUserModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer"
                >
                  {savingUser ? 'Guardando…' : editingOperator ? 'Guardar Cambios' : 'Crear Usuario'}
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* QUICK CHANGE PASSWORD MODAL */}
      {isChangePasswordModalOpen && targetPasswordOperator && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Key className="w-5 h-5 text-amber-600" />
                <h3 className="font-extrabold text-slate-900 text-base">
                  Cambiar Contraseña
                </h3>
              </div>
              <button
                onClick={() => setIsChangePasswordModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-amber-50 p-3 rounded-xl border border-amber-200 text-xs text-amber-900 font-medium">
              La clave se guarda en Firebase Auth, no en la ficha del usuario.
              Usuario: <strong className="text-amber-950 font-black">{targetPasswordOperator.name}</strong> (@{targetPasswordOperator.username}). Mínimo {MIN_OPERATOR_PASSWORD_LENGTH} caracteres.
            </div>

            {passwordChangeSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2 text-xs text-emerald-900 font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{passwordChangeSuccess}</span>
              </div>
            )}

            {modalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-900 font-bold">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSavePasswordChange} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Nueva Contraseña *</span>
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="text-[10px] text-blue-600 font-bold hover:underline"
                  >
                    {showNewPassword ? 'Ocultar' : 'Mostrar'}
                  </button>
                </label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  placeholder="Escriba nueva clave..."
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                  required
                  minLength={MIN_OPERATOR_PASSWORD_LENGTH}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Confirmar Nueva Contraseña *
                </label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  placeholder="Repita la nueva clave..."
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                  required
                  minLength={MIN_OPERATOR_PASSWORD_LENGTH}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsChangePasswordModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer"
                >
                  {savingPassword ? 'Actualizando…' : 'Actualizar Contraseña'}
                </button>
              </div>
            </form>

          </div>
        </div>
      )}

    </div>
  );
}
