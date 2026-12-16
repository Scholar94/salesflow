import React, { useMemo, useState } from 'react';
import { Building, Plus, Warehouse as WarehouseIcon, X } from 'lucide-react';
import { appendAuditLog, saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Branch, Warehouse } from '../../types/erp';
import { formatCurrency, generateId, hasRolePermission } from '../../utils/calculations';

export const BranchesPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    branches,
    warehouses,
    sales,
    expenses,
    products,
    firebaseUser,
    activeBranchId,
    setActiveBranchId,
    refreshWorkspaceData,
  } = useAppStore();

  const currency = activeTenant?.baseCurrency || 'NGN';
  const userId = firebaseUser?.uid || activeMembership?.userId || 'user';
  const userName = activeMembership?.displayName || 'Manager';
  const canManage = hasRolePermission(activeMembership?.role, 'branch_management', activeMembership?.permissions);

  const [branchModal, setBranchModal] = useState(false);
  const [whModal, setWhModal] = useState(false);

  const [branchForm, setBranchForm] = useState({
    name: '',
    code: '',
    address: '',
    city: '',
    country: activeTenant?.country || 'Nigeria',
    phone: '',
    managerName: '',
  });

  const [whForm, setWhForm] = useState({
    name: '',
    branchId: branches[0]?.id || '',
    location: '',
    capacityNote: '',
  });

  const branchStats = useMemo(() => {
    return branches.map((b) => {
      const bSales = sales.filter((s) => s.branchId === b.id && s.status === 'completed');
      const revenue = bSales.reduce((s, x) => s + x.total, 0);
      const bExp = expenses.filter((e) => e.branchId === b.id).reduce((s, x) => s + x.amount, 0);
      const stockUnits = products.reduce((s, p) => s + (p.branchStock?.[b.id] ?? 0), 0);
      return {
        branch: b,
        orderCount: bSales.length,
        revenue,
        expenses: bExp,
        stockUnits,
      };
    });
  }, [branches, sales, expenses, products]);

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const branch: Branch = {
      id: generateId('br'),
      tenantId: activeTenant.id,
      name: branchForm.name.trim(),
      code: branchForm.code.trim().toUpperCase() || `BR-${branches.length + 1}`,
      address: branchForm.address.trim(),
      city: branchForm.city.trim(),
      country: branchForm.country.trim(),
      phone: branchForm.phone.trim(),
      managerName: branchForm.managerName.trim() || 'Branch Lead',
      isDefault: branches.length === 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('branches', branch, 'set');
    await appendAuditLog({
      tenantId: activeTenant.id,
      userId,
      userName,
      action: `Created branch ${branch.name} (${branch.code})`.slice(0, 100),
      entityType: 'branch',
      entityId: branch.id,
    });
    await refreshWorkspaceData();
    setBranchModal(false);
    setBranchForm({ ...branchForm, name: '', code: '', address: '', city: '', phone: '', managerName: '' });
  };

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const wh: Warehouse = {
      id: generateId('wh'),
      tenantId: activeTenant.id,
      name: whForm.name.trim(),
      branchId: whForm.branchId || branches[0]?.id || 'default',
      location: whForm.location.trim(),
      capacityNote: whForm.capacityNote.trim(),
      status: 'active',
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    };
    await saveTenantEntity('warehouses', wh, 'set');
    await refreshWorkspaceData();
    setWhModal(false);
    setWhForm({ ...whForm, name: '', location: '', capacityNote: '' });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Multi-Branch & Warehouse Operations
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage retail stores, distribution hubs, branch performance, and storage locations
          </p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setWhModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <WarehouseIcon className="w-3.5 h-3.5" /> Add Warehouse
            </button>
            <button
              onClick={() => setBranchModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" /> Add Branch
            </button>
          </div>
        )}
      </div>

      {/* Branch Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {branchStats.map(({ branch, orderCount, revenue, expenses: bExp, stockUnits }) => {
          const isActive = activeBranchId === branch.id;
          return (
            <div
              key={branch.id}
              className={`bg-white dark:bg-slate-900 border rounded-xl p-5 flex flex-col justify-between ${
                isActive ? 'border-[#246BFD]' : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building className="w-4 h-4 text-[#246BFD]" />
                      <h3 className="font-bold text-sm">{branch.name}</h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono">
                      {branch.code} · {branch.city}, {branch.country}
                    </p>
                  </div>
                  <button
                    onClick={() => setActiveBranchId(isActive ? 'all' : branch.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                      isActive
                        ? 'bg-[#246BFD] text-white'
                        : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isActive ? 'Focused' : 'Focus Branch'}
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <span className="text-slate-500 block">Revenue</span>
                    <span className="font-mono font-bold tabular-nums">{formatCurrency(revenue, currency)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Sales / Expenses</span>
                    <span className="font-mono tabular-nums">{orderCount} orders · {formatCurrency(bExp, currency)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Manager</span>
                    <span className="font-medium">{branch.managerName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Stock Units</span>
                    <span className="font-mono tabular-nums">{stockUnits}</span>
                  </div>
                </div>
              </div>
              <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                {branch.address} · {branch.phone}
              </div>
            </div>
          );
        })}
      </div>

      {/* Warehouses Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
          Warehouses & Storage Depots ({warehouses.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Warehouse Name</th>
                <th className="px-4 py-3 font-medium">Parent Branch</th>
                <th className="px-4 py-3 font-medium">Location</th>
                <th className="px-4 py-3 font-medium">Capacity Notes</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {warehouses.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No separate warehouses configured yet. Stock defaults to branch stores.
                  </td>
                </tr>
              ) : (
                warehouses.map((w) => {
                  const br = branches.find((b) => b.id === w.branchId);
                  return (
                    <tr key={w.id}>
                      <td className="px-4 py-3 font-semibold">{w.name}</td>
                      <td className="px-4 py-3">{br ? `${br.name} (${br.code})` : w.branchId}</td>
                      <td className="px-4 py-3">{w.location}</td>
                      <td className="px-4 py-3 text-slate-500">{w.capacityNote || '—'}</td>
                      <td className="px-4 py-3 capitalize text-[#15B88A] font-medium">{w.status}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Branch Modal */}
      {branchModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Add Business Branch</h3>
              <button onClick={() => setBranchModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveBranch} className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block font-medium mb-1">Branch Name *</label>
                  <input required value={branchForm.name} onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} placeholder="e.g. Abuja Central Store" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Code *</label>
                  <input required value={branchForm.code} onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })} placeholder="ABJ-02" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono uppercase" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Street Address *</label>
                <input required value={branchForm.address} onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">City *</label>
                  <input required value={branchForm.city} onChange={(e) => setBranchForm({ ...branchForm, city: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Country *</label>
                  <input required value={branchForm.country} onChange={(e) => setBranchForm({ ...branchForm, country: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Phone</label>
                  <input value={branchForm.phone} onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Branch Manager</label>
                  <input value={branchForm.managerName} onChange={(e) => setBranchForm({ ...branchForm, managerName: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setBranchModal(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Create Branch</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Warehouse Modal */}
      {whModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Add Warehouse</h3>
              <button onClick={() => setWhModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveWarehouse} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Warehouse Name *</label>
                <input required value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} placeholder="e.g. Ikeja Cold Depot" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Linked Branch</label>
                <select value={whForm.branchId || branches[0]?.id || ''} onChange={(e) => setWhForm({ ...whForm, branchId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Location *</label>
                <input required value={whForm.location} onChange={(e) => setWhForm({ ...whForm, location: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Capacity / Storage Notes</label>
                <input value={whForm.capacityNote} onChange={(e) => setWhForm({ ...whForm, capacityNote: e.target.value })} placeholder="e.g. 400 pallets, climate controlled" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setWhModal(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Warehouse</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
