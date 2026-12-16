import React, { useMemo, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { CheckCircle2, Plus, SlidersHorizontal, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { DEMO_TENANT_ID, PIPELINE_STAGES } from '../../constants/erp';
import { db } from '../../database/firebase';
import { localDb } from '../../offline/db';
import { saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Opportunity } from '../../types/erp';
import { formatCurrency, generateId } from '../../utils/calculations';

export const PipelinePage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    opportunities,
    customers,
    firebaseUser,
    isDemoMode,
    switchTenant,
    refreshWorkspaceData,
  } = useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';
  const navigate = useNavigate();

  const stages = useMemo(
    () =>
      activeTenant?.pipelineStages && activeTenant.pipelineStages.length >= 2
        ? activeTenant.pipelineStages
        : PIPELINE_STAGES,
    [activeTenant]
  );

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [stagesModalOpen, setStagesModalOpen] = useState(false);
  const [stageInput, setStageInput] = useState(stages.join(', '));
  const [form, setForm] = useState({
    title: '',
    customerId: '',
    stage: stages[0] || 'New Lead',
    value: 500000,
    probability: 30,
    expectedCloseDate: new Date().toISOString().slice(0, 10),
    notes: '',
  });

  const forecast = useMemo(() => {
    const openOpps = opportunities.filter((o) => o.stage !== 'Lost');
    const totalPipeline = openOpps.reduce((s, o) => s + o.value, 0);
    const weighted = openOpps.reduce((s, o) => s + o.value * (o.probability / 100), 0);
    const won = opportunities.filter((o) => o.stage === 'Won').reduce((s, o) => s + o.value, 0);
    return { totalPipeline, weighted, won };
  }, [opportunities]);

  const moveStage = async (opp: Opportunity, newStage: string) => {
    const probMap: Record<string, number> = {
      'New Lead': 15,
      Contacted: 25,
      Interested: 35,
      Qualified: 50,
      'Quotation Sent': 65,
      Negotiation: 80,
      Won: 100,
      Lost: 0,
    };
    await saveTenantEntity(
      'opportunities',
      {
        ...opp,
        stage: newStage,
        probability: probMap[newStage] ?? opp.probability,
        updatedAt: new Date().toISOString(),
      },
      'set'
    );
    await refreshWorkspaceData();
  };

  const handleSaveStages = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const parsed = stageInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parsed.length < 2) return;
    const updated = {
      ...activeTenant,
      pipelineStages: parsed,
      updatedAt: new Date().toISOString(),
    };
    await localDb.tenants.put(updated);
    if (!isDemoMode && activeTenant.id !== DEMO_TENANT_ID && firebaseUser?.emailVerified && navigator.onLine) {
      await setDoc(doc(db, 'tenants', activeTenant.id), updated);
    }
    await switchTenant(activeTenant.id);
    setStagesModalOpen(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const cust = customers.find((c) => c.id === form.customerId);
    const opp: Opportunity = {
      id: generateId('opp'),
      tenantId: activeTenant.id,
      title: form.title,
      customerId: cust?.id,
      customerName: cust?.fullName || 'Prospect',
      stage: form.stage,
      value: form.value,
      probability: form.probability,
      expectedCloseDate: form.expectedCloseDate,
      assignedSalesperson: activeMembership?.displayName || 'Sales Rep',
      notes: form.notes,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    };
    await saveTenantEntity('opportunities', opp, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Kanban Sales Pipeline
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pipeline {formatCurrency(forecast.totalPipeline, currency)} · Weighted Forecast{' '}
            {formatCurrency(forecast.weighted, currency)} · Won {formatCurrency(forecast.won, currency)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setStageInput(stages.join(', '));
              setStagesModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> Customize Stages
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="w-3.5 h-3.5" /> Add Opportunity
          </button>
        </div>
      </div>

      {/* Kanban Board */}
      <div className="flex gap-3 overflow-x-auto pb-4">
        {stages.map((stage) => {
          const cards = opportunities.filter((o) => o.stage === stage);
          const stageSum = cards.reduce((s, c) => s + c.value, 0);
          return (
            <div
              key={stage}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                const opp = opportunities.find((o) => o.id === draggedId);
                if (opp && opp.stage !== stage) moveStage(opp, stage);
                setDraggedId(null);
              }}
              className="w-72 shrink-0 bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-[#10213D] dark:text-white">
                  {stage} ({cards.length})
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {formatCurrency(stageSum, currency)}
                </span>
              </div>

              <div className="space-y-2.5 min-h-[140px]">
                {cards.map((opp) => (
                  <div
                    key={opp.id}
                    draggable
                    onDragStart={() => setDraggedId(opp.id)}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2 cursor-grab active:cursor-grabbing"
                  >
                    <div className="text-xs font-semibold text-[#10213D] dark:text-white">
                      {opp.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {opp.customerName} · {opp.probability}% prob
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-xs font-bold font-mono tabular-nums text-[#246BFD]">
                        {formatCurrency(opp.value, currency)}
                      </span>
                      <select
                        value={opp.stage}
                        onChange={(e) => moveStage(opp, e.target.value)}
                        className="text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1 py-0.5"
                      >
                        {stages.map((st) => (
                          <option key={st} value={st}>{st}</option>
                        ))}
                      </select>
                    </div>
                    {opp.stage === 'Won' && (
                      <button
                        onClick={() => navigate('/pos')}
                        className="w-full inline-flex items-center justify-center gap-1 py-1.5 rounded bg-[#15B88A] text-white text-[11px] font-medium"
                      >
                        <CheckCircle2 className="w-3 h-3" /> Convert to POS Invoice
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">New Sales Opportunity</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Opportunity Title *</label>
                <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Customer</label>
                <select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="">Select customer...</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Deal Value ({currency})</label>
                  <input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Stage</label>
                  <select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                    {stages.map((st) => <option key={st} value={st}>{st}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Deal</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {stagesModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">Customize Pipeline Stages</h3>
              <button onClick={() => setStagesModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveStages} className="space-y-3 text-xs">
              <p className="text-slate-500">
                Enter comma-separated stage names in workflow order. Keep &ldquo;Won&rdquo; and &ldquo;Lost&rdquo; for forecasting.
              </p>
              <textarea
                rows={3}
                value={stageInput}
                onChange={(e) => setStageInput(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
              />
              <div className="flex justify-between items-center pt-2">
                <button
                  type="button"
                  onClick={() => setStageInput(PIPELINE_STAGES.join(', '))}
                  className="text-[#246BFD] hover:underline"
                >
                  Reset Defaults
                </button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setStagesModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                  <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Stages</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
