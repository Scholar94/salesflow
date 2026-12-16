import React, { useMemo, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { Check, Clock, Eye, EyeOff, Plus, UserPlus, X } from 'lucide-react';
import { DEMO_TENANT_ID, ROLE_DEFINITIONS } from '../../constants/erp';
import { db } from '../../database/firebase';
import { appendAuditLog, saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Employee, Invitation, LeaveRequest, RoleKey } from '../../types/erp';
import {
  calculateCommission,
  formatCurrency,
  formatDate,
  generateId,
  hasRolePermission,
} from '../../utils/calculations';

export const EmployeesPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    branches,
    employees,
    leaveRequests,
    sales,
    firebaseUser,
    isDemoMode,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'HR Admin';

  const canManageUsers = hasRolePermission(activeMembership?.role, 'user_management', activeMembership?.permissions);
  const canFinance = hasRolePermission(activeMembership?.role, 'finance_access', activeMembership?.permissions);
  const canApprove = hasRolePermission(activeMembership?.role, 'approve', activeMembership?.permissions);

  const [tab, setTab] = useState<'directory' | 'leave' | 'invites'>('directory');
  const [showSalaries, setShowSalaries] = useState(false);
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [createdInviteId, setCreatedInviteId] = useState('');
  const [error, setError] = useState('');

  const [empForm, setEmpForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    department: 'Sales',
    jobTitle: 'Sales Representative',
    role: 'sales_rep' as RoleKey,
    branchId: branches[0]?.id || '',
    baseSalary: 120000,
    commissionRate: 2.5,
    salesTarget: 1500000,
  });

  const [leaveForm, setLeaveForm] = useState({
    employeeId: employees[0]?.id || '',
    leaveType: 'annual' as LeaveRequest['leaveType'],
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    reason: '',
  });

  const [inviteForm, setInviteForm] = useState({
    email: '',
    role: 'sales_rep' as RoleKey,
    branchId: '',
  });

  const staffSalesMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sales) {
      if (s.status === 'completed') {
        const key = s.cashierName.toLowerCase();
        map.set(key, (map.get(key) || 0) + s.total);
      }
    }
    return map;
  }, [sales]);

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const emp: Employee = {
      id: generateId('emp'),
      tenantId: activeTenant.id,
      employeeCode: `EMP-${String(employees.length + 1).padStart(3, '0')}`,
      fullName: empForm.fullName.trim(),
      email: empForm.email.trim(),
      phone: empForm.phone.trim(),
      department: empForm.department,
      jobTitle: empForm.jobTitle,
      role: empForm.role,
      branchId: empForm.branchId || branches[0]?.id || 'default',
      hireDate: now.slice(0, 10),
      employmentStatus: 'active',
      baseSalary: Number(empForm.baseSalary) || 0,
      commissionRate: Number(empForm.commissionRate) || 0,
      salesTarget: Number(empForm.salesTarget) || 0,
      totalSalesGenerated: 0,
      clockedIn: false,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('employees', emp, 'set');
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `Added employee ${emp.fullName} (${emp.role})`.slice(0, 100),
      entityType: 'employee',
      entityId: emp.id,
    });
    await refreshWorkspaceData();
    setEmpModalOpen(false);
    setEmpForm({ ...empForm, fullName: '', email: '', phone: '' });
  };

  const toggleClockInOut = async (emp: Employee) => {
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const nextClocked = !emp.clockedIn;
    await saveTenantEntity(
      'employees',
      {
        ...emp,
        clockedIn: nextClocked,
        lastClockIn: nextClocked ? now : emp.lastClockIn,
        lastClockOut: !nextClocked ? now : emp.lastClockOut,
        updatedAt: now,
        updatedBy: userId,
      },
      'set'
    );
    await refreshWorkspaceData();
  };

  const handleRequestLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const emp = employees.find((x) => x.id === (leaveForm.employeeId || employees[0]?.id));
    if (!emp) return;
    const now = new Date().toISOString();
    const lr: LeaveRequest = {
      id: generateId('lv'),
      tenantId: activeTenant.id,
      employeeId: emp.id,
      employeeName: emp.fullName,
      leaveType: leaveForm.leaveType,
      startDate: leaveForm.startDate,
      endDate: leaveForm.endDate,
      reason: leaveForm.reason.trim() || 'Scheduled leave',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('leaveRequests', lr, 'set');
    await refreshWorkspaceData();
    setLeaveModalOpen(false);
    setLeaveForm({ ...leaveForm, reason: '' });
  };

  const handleLeaveDecision = async (lr: LeaveRequest, status: 'approved' | 'rejected') => {
    if (!activeTenant) return;
    const now = new Date().toISOString();
    await saveTenantEntity(
      'leaveRequests',
      { ...lr, status, reviewedBy: userName, updatedAt: now, updatedBy: userId },
      'set'
    );
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `${status.toUpperCase()} leave request for ${lr.employeeName}`.slice(0, 100),
      entityType: 'leaveRequest',
      entityId: lr.id,
    });
    await refreshWorkspaceData();
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    setError('');
    if (isDemoMode || activeTenant.id === DEMO_TENANT_ID) {
      setError('Team invitations are disabled in Demonstration Mode.');
      return;
    }
    if (!firebaseUser?.emailVerified) {
      setError('A verified account is required to send cloud team invitations.');
      return;
    }

    const inviteId = generateId('inv');
    const invite: Invitation = {
      id: inviteId,
      tenantId: activeTenant.id,
      tenantName: activeTenant.name,
      email: inviteForm.email.trim().toLowerCase(),
      role: inviteForm.role,
      branchIds: inviteForm.branchId ? [inviteForm.branchId] : [],
      status: 'pending',
      createdBy: userId,
      createdAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'invitations', inviteId), invite);
      setCreatedInviteId(inviteId);
      await appendAuditLog({
        tenantId: activeTenant.id,
        userId,
        userName,
        action: `Invited ${invite.email} as ${invite.role}`.slice(0, 100),
        entityType: 'invitation',
        entityId: inviteId,
      });
      setInviteForm({ email: '', role: 'sales_rep', branchId: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create invitation.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Employees, HR & Team Access
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Staff directory, clock-in/out attendance, sales commissions, leave approvals, and role invitations
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canFinance && (
            <button
              onClick={() => setShowSalaries(!showSalaries)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {showSalaries ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showSalaries ? 'Hide Salaries' : 'Show Salaries'}
            </button>
          )}
          <button
            onClick={() => setLeaveModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Request Leave
          </button>
          {canManageUsers && (
            <>
              <button
                onClick={() => {
                  setCreatedInviteId('');
                  setError('');
                  setInviteModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <UserPlus className="w-3.5 h-3.5" /> Invite Team Member
              </button>
              <button
                onClick={() => setEmpModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" /> Add Employee
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-fit">
        {(
          [
            ['directory', `Staff Directory (${employees.length})`],
            ['leave', `Leave Requests (${leaveRequests.length})`],
            ['invites', 'Team Invitations'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              tab === k
                ? 'bg-[#246BFD] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'directory' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Role & Dept</th>
                  <th className="px-4 py-3 font-medium text-right">Sales / Target</th>
                  <th className="px-4 py-3 font-medium text-right">Commission</th>
                  {canFinance && <th className="px-4 py-3 font-medium text-right">Base Salary</th>}
                  <th className="px-4 py-3 font-medium">Attendance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {employees.map((emp) => {
                  const matchedSales = Math.max(
                    emp.totalSalesGenerated,
                    staffSalesMap.get(emp.fullName.toLowerCase()) || 0
                  );
                  const comm = calculateCommission(matchedSales, emp.commissionRate);
                  const pct = emp.salesTarget > 0 ? Math.min(100, Math.round((matchedSales / emp.salesTarget) * 100)) : 0;
                  return (
                    <tr key={emp.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold">{emp.fullName}</div>
                        <div className="text-[11px] text-slate-500">{emp.employeeCode} · {emp.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{ROLE_DEFINITIONS[emp.role]?.label || emp.role}</div>
                        <div className="text-[11px] text-slate-500">{emp.department} · {emp.jobTitle}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div>{formatCurrency(matchedSales, currency)}</div>
                        <div className="text-[11px] text-slate-500">{pct}% of {formatCurrency(emp.salesTarget, currency)}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15B88A] font-semibold">
                        {formatCurrency(comm, currency)} ({emp.commissionRate}%)
                      </td>
                      {canFinance && (
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {showSalaries ? formatCurrency(emp.baseSalary, currency) : '••••••'}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <button
                          onClick={() => toggleClockInOut(emp)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium ${
                            emp.clockedIn
                              ? 'border-emerald-200 dark:border-emerald-800 text-[#15B88A] bg-emerald-50/40 dark:bg-emerald-950/20'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {emp.clockedIn ? 'Clocked In · Clock Out' : 'Clock In'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'leave' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Period</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {leaveRequests.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">No leave requests submitted.</td>
                  </tr>
                ) : (
                  leaveRequests.map((lr) => (
                    <tr key={lr.id}>
                      <td className="px-4 py-3 font-semibold">{lr.employeeName}</td>
                      <td className="px-4 py-3 capitalize">{lr.leaveType}</td>
                      <td className="px-4 py-3 font-mono">{formatDate(lr.startDate)} → {formatDate(lr.endDate)}</td>
                      <td className="px-4 py-3">{lr.reason}</td>
                      <td className="px-4 py-3 capitalize font-medium">{lr.status}</td>
                      <td className="px-4 py-3 text-right">
                        {lr.status === 'pending' && canApprove && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleLeaveDecision(lr, 'approved')}
                              className="px-2.5 py-1 rounded bg-[#15B88A] text-white text-[11px] font-medium"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => handleLeaveDecision(lr, 'rejected')}
                              className="px-2.5 py-1 rounded border border-red-200 text-[#DC3545] text-[11px] font-medium"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'invites' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-xl space-y-4 text-xs">
          <h3 className="text-sm font-bold">Invite Staff via Verified Workspace Code</h3>
          <p className="text-slate-500">
            Create a secure, email-bound invitation in Firestore. Your team member signs in with Google or verified email and enters the Invitation ID on their onboarding screen.
          </p>
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {createdInviteId && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200">
              <div className="font-semibold flex items-center gap-1.5">
                <Check className="w-4 h-4" /> Invitation Created
              </div>
              <div className="mt-1">
                Share this Invitation ID: <strong className="font-mono select-all">{createdInviteId}</strong>
              </div>
            </div>
          )}
          <form onSubmit={handleCreateInvite} className="space-y-3">
            <div>
              <label className="block font-medium mb-1">Staff Email Address *</label>
              <input
                type="email"
                required
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                placeholder="colleague@company.com"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium mb-1">Role</label>
                <select
                  value={inviteForm.role}
                  onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as RoleKey })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  {(Object.keys(ROLE_DEFINITIONS) as RoleKey[])
                    .filter((r) => r !== 'super_admin')
                    .map((r) => (
                      <option key={r} value={r}>
                        {ROLE_DEFINITIONS[r].label}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Branch Scope (Optional)</label>
                <select
                  value={inviteForm.branchId}
                  onChange={(e) => setInviteForm({ ...inviteForm, branchId: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={!canManageUsers}
              className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold disabled:opacity-50"
            >
              Generate Invitation Code
            </button>
          </form>
        </div>
      )}

      {/* Add Employee Modal */}
      {empModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Add Employee</h3>
              <button onClick={() => setEmpModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveEmployee} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Full Name *</label>
                <input required value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Email *</label>
                <input type="email" required value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Phone *</label>
                <input required value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Department</label>
                <input value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Role</label>
                <select value={empForm.role} onChange={(e) => setEmpForm({ ...empForm, role: e.target.value as RoleKey })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {(Object.keys(ROLE_DEFINITIONS) as RoleKey[]).filter((r) => r !== 'super_admin').map((r) => (
                    <option key={r} value={r}>{ROLE_DEFINITIONS[r].label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Base Salary ({currency})</label>
                <input type="number" min={0} value={empForm.baseSalary} onChange={(e) => setEmpForm({ ...empForm, baseSalary: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Commission Rate (%)</label>
                <input type="number" min={0} step="0.1" value={empForm.commissionRate} onChange={(e) => setEmpForm({ ...empForm, commissionRate: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Monthly Sales Target</label>
                <input type="number" min={0} value={empForm.salesTarget} onChange={(e) => setEmpForm({ ...empForm, salesTarget: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Assigned Branch</label>
                <select value={empForm.branchId} onChange={(e) => setEmpForm({ ...empForm, branchId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEmpModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Employee</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Leave Modal */}
      {leaveModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Submit Leave Request</h3>
              <button onClick={() => setLeaveModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleRequestLeave} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Employee</label>
                <select value={leaveForm.employeeId || employees[0]?.id || ''} onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Leave Type</label>
                <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value as LeaveRequest['leaveType'] })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="annual">Annual</option>
                  <option value="sick">Sick</option>
                  <option value="personal">Personal</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Start Date</label>
                  <input type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium mb-1">End Date</label>
                  <input type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Reason</label>
                <textarea rows={2} value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setLeaveModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Submit</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invite Modal shortcut */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Invite Staff Member</h3>
              <button onClick={() => setInviteModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Use the Team Invitations tab to generate and copy a verified invite code for your colleague.
            </p>
            <button
              onClick={() => {
                setInviteModalOpen(false);
                setTab('invites');
              }}
              className="w-full py-2 rounded-lg bg-[#246BFD] text-white text-xs font-semibold"
            >
              Open Invitations Panel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
