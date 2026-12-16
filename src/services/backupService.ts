import { z } from 'zod';
import { APP_VERSION, SCHEMA_VERSION } from '../constants/erp';
import { clearTenantLocalData, localDb } from '../offline/db';
import { saveTenantEntity } from './erpService';
import { SyncableCollection } from '../synchronization/syncEngine';
import { downloadBlob } from './documentService';

const BackupSchema = z.object({
  app: z.literal('SALESFLOW_360'),
  appVersion: z.string(),
  schemaVersion: z.string(),
  exportedAt: z.string(),
  tenantId: z.string().min(1),
  tenantName: z.string().min(1),
  data: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});

export type TenantBackupPayload = z.infer<typeof BackupSchema>;

const BACKUP_COLLECTIONS: SyncableCollection[] = [
  'branches',
  'warehouses',
  'customers',
  'customerNotes',
  'leads',
  'opportunities',
  'products',
  'stockMovements',
  'stockTransfers',
  'suppliers',
  'purchaseOrders',
  'sales',
  'cashShifts',
  'accounts',
  'journalEntries',
  'expenses',
  'customerPayments',
  'supplierPayments',
  'employees',
  'leaveRequests',
  'loyaltyTransactions',
  'onlineOrders',
  'notifications',
  'automationRules',
  'auditLogs',
  'customerAccounts',
  'customerAccountTransactions',
  'customerCreditLimits',
  'customerAdvancePayments',
  'customerAdvanceAllocations',
  'storeCreditAccounts',
  'storeCreditTransactions',
  'paymentTransactions',
  'paymentAllocations',
  'paymentMethods',
  'paymentReferences',
  'customerDebtRecords',
  'debtCollections',
  'refundTransactions',
  'paymentReconciliations',
  'creditApprovals',
];

export async function createTenantBackup(tenantId: string, tenantName: string): Promise<TenantBackupPayload> {
  const data: Record<string, Record<string, unknown>[]> = {};
  for (const col of BACKUP_COLLECTIONS) {
    const table = (localDb as unknown as Record<string, { where: (k: string) => { equals: (v: string) => { toArray: () => Promise<Record<string, unknown>[]> } } }>)[col];
    data[col] = await table.where('tenantId').equals(tenantId).toArray();
  }

  return {
    app: 'SALESFLOW_360',
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tenantId,
    tenantName,
    data,
  };
}

export async function downloadTenantBackupJson(tenantId: string, tenantName: string): Promise<void> {
  const payload = await createTenantBackup(tenantId, tenantName);
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const safeName = tenantName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  downloadBlob(blob, `salesflow360-backup-${safeName}-${new Date().toISOString().slice(0, 10)}.json`);
  await localDb.meta.put({ key: `lastBackup_${tenantId}`, value: new Date().toISOString() });
}

export interface BackupValidationResult {
  valid: boolean;
  error?: string;
  payload?: TenantBackupPayload;
  recordCount: number;
  duplicateIdsCount: number;
  ownershipMismatch: boolean;
}

export async function validateBackupFile(
  rawJson: string,
  expectedTenantId: string
): Promise<BackupValidationResult> {
  try {
    const parsed = JSON.parse(rawJson);
    const result = BackupSchema.safeParse(parsed);
    if (!result.success) {
      return {
        valid: false,
        error: 'Invalid SALESFLOW 360 backup schema: ' + result.error.issues[0]?.message,
        recordCount: 0,
        duplicateIdsCount: 0,
        ownershipMismatch: false,
      };
    }

    const payload = result.data;
    const ownershipMismatch = payload.tenantId !== expectedTenantId;
    let recordCount = 0;
    let duplicateIdsCount = 0;

    for (const [col, rows] of Object.entries(payload.data)) {
      recordCount += rows.length;
      const table = (localDb as unknown as Record<string, { where: (k: string) => { equals: (v: string) => { toArray: () => Promise<{ id: string }[]> } } }>)[col];
      if (table) {
        const existing = await table.where('tenantId').equals(expectedTenantId).toArray();
        const existingSet = new Set(existing.map((r) => r.id));
        for (const r of rows) {
          if (typeof r.id === 'string' && existingSet.has(r.id)) {
            duplicateIdsCount++;
          }
        }
      }
    }

    return {
      valid: true,
      payload,
      recordCount,
      duplicateIdsCount,
      ownershipMismatch,
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Unable to parse JSON backup file.',
      recordCount: 0,
      duplicateIdsCount: 0,
      ownershipMismatch: false,
    };
  }
}

export async function restoreTenantBackup(params: {
  payload: TenantBackupPayload;
  targetTenantId: string;
  targetTenantName: string;
  mode: 'merge' | 'replace';
}): Promise<number> {
  // Mandatory safety export before restoring
  await downloadTenantBackupJson(params.targetTenantId, `${params.targetTenantName}-pre-restore-safety`);

  if (params.mode === 'replace') {
    await clearTenantLocalData(params.targetTenantId);
  }

  let restored = 0;
  for (const col of BACKUP_COLLECTIONS) {
    const rows = params.payload.data[col];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (typeof row.id !== 'string') continue;
      const scopedRecord = {
        ...row,
        id: row.id,
        tenantId: params.targetTenantId,
      };
      await saveTenantEntity(col, scopedRecord as { id: string; tenantId: string }, 'set');
      restored++;
    }
  }
  return restored;
}
