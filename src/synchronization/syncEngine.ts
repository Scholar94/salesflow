import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  orderBy,
  startAfter,
  documentId,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { DEMO_TENANT_ID } from '../constants/erp';
import { auth, db, isPermissionError, isQuotaError } from '../database/firebase';
import { getOrCreateDeviceId, localDb } from '../offline/db';
import { SyncOperation } from '../types/erp';

export const SYNCABLE_COLLECTIONS = [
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
] as const;

export type SyncableCollection = (typeof SYNCABLE_COLLECTIONS)[number];

const IDEMPOTENT_FINANCIAL_COLLECTIONS = new Set<string>([
  'sales',
  'journalEntries',
  'customerAccountTransactions',
  'customerAdvancePayments',
  'customerAdvanceAllocations',
  'storeCreditTransactions',
  'paymentTransactions',
  'paymentAllocations',
  'debtCollections',
  'refundTransactions',
  'creditApprovals',
]);

export interface SyncStatusSummary {
  pendingCount: number;
  failedCount: number;
  syncedCount: number;
  quotaExceeded: boolean;
  lastSyncAt: string | null;
}

export async function enqueueSyncOperation(params: {
  tenantId: string;
  collectionName: SyncableCollection | 'supportTickets';
  docId: string;
  operation: 'set' | 'update' | 'delete';
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<void> {
  // Never enqueue demo records into production Firestore sync queue
  if (params.tenantId === DEMO_TENANT_ID) return;

  const key = params.idempotencyKey || `${params.tenantId}:${params.collectionName}:${params.docId}:${params.operation}`;
  const existing = await localDb.syncQueue
    .where('idempotencyKey')
    .equals(key)
    .and((op) => op.status === 'pending' || op.status === 'syncing')
    .first();

  if (existing && existing.id !== undefined) {
    await localDb.syncQueue.update(existing.id, {
      payload: sanitizeForFirestore(params.payload),
      operation: params.operation,
      createdAt: new Date().toISOString(),
    });
    return;
  }

  const op: SyncOperation = {
    opId: `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    idempotencyKey: key,
    tenantId: params.tenantId,
    collection: params.collectionName,
    docId: params.docId,
    operation: params.operation,
    payload: sanitizeForFirestore(params.payload),
    status: 'pending',
    retryCount: 0,
    deviceId: getOrCreateDeviceId(),
    createdAt: new Date().toISOString(),
  };

  await localDb.syncQueue.add(op);
}

function sanitizeValue(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeValue(item)).filter((item) => item !== undefined);
  }
  if (val instanceof Date) return val.toISOString();
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (k.startsWith('_') || v === undefined) continue;
    const cleaned = sanitizeValue(v);
    if (cleaned !== undefined) clean[k] = cleaned;
  }
  return clean;
}

function sanitizeForFirestore(obj: Record<string, unknown>): Record<string, unknown> {
  return (sanitizeValue(obj) as Record<string, unknown>) || {};
}

export async function getSyncStatusSummary(tenantId?: string): Promise<SyncStatusSummary> {
  const all = tenantId
    ? await localDb.syncQueue.where('tenantId').equals(tenantId).toArray()
    : await localDb.syncQueue.toArray();
  const quotaMeta = await localDb.meta.get('quotaExceeded');
  const lastSyncMeta = await localDb.meta.get('lastSyncAt');
  return {
    pendingCount: all.filter((o) => o.status === 'pending' || o.status === 'syncing').length,
    failedCount: all.filter((o) => o.status === 'failed').length,
    syncedCount: all.filter((o) => o.status === 'synced').length,
    quotaExceeded: Boolean(quotaMeta?.value),
    lastSyncAt: (lastSyncMeta?.value as string) ?? null,
  };
}

export async function processSyncQueue(tenantId: string): Promise<{
  processed: number;
  failed: number;
  quotaExceeded: boolean;
}> {
  if (tenantId === DEMO_TENANT_ID) {
    return { processed: 0, failed: 0, quotaExceeded: false };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { processed: 0, failed: 0, quotaExceeded: false };
  }
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    return { processed: 0, failed: 0, quotaExceeded: false };
  }

  const pendingOps = await localDb.syncQueue
    .where('tenantId')
    .equals(tenantId)
    .and((o) => o.status === 'pending' || (o.status === 'failed' && o.retryCount < 3))
    .toArray();

  let processed = 0;
  let failed = 0;
  let quotaExceeded = false;

  for (const op of pendingOps) {
    if (op.id === undefined) continue;
    try {
      await localDb.syncQueue.update(op.id, { status: 'syncing' });

      const targetRef =
        op.collection === 'supportTickets'
          ? doc(db, 'supportTickets', op.docId)
          : doc(db, 'tenants', op.tenantId, op.collection, op.docId);

      if (op.operation === 'delete') {
        await deleteDoc(targetRef);
      } else if (op.operation === 'set') {
        // Idempotency guard for immutable financial/wallet records
        if (IDEMPOTENT_FINANCIAL_COLLECTIONS.has(op.collection)) {
          const remoteSnap = await getDoc(targetRef);
          if (remoteSnap.exists()) {
            const remoteData = remoteSnap.data();
            if (
              (op.payload.idempotencyKey && remoteData?.idempotencyKey === op.payload.idempotencyKey) ||
              op.collection === 'journalEntries' ||
              op.collection === 'customerAccountTransactions' ||
              op.collection === 'storeCreditTransactions' ||
              op.collection === 'creditApprovals'
            ) {
              await localDb.syncQueue.update(op.id, { status: 'synced' });
              processed++;
              continue;
            }
          }
        }
        await setDoc(targetRef, op.payload, { merge: false });
      } else if (op.operation === 'update') {
        await updateDoc(targetRef, op.payload);
      }

      await localDb.syncQueue.update(op.id, { status: 'synced', lastError: undefined });
      processed++;
    } catch (error) {
      if (isQuotaError(error)) {
        quotaExceeded = true;
        await localDb.syncQueue.update(op.id, {
          status: 'pending',
          lastError: 'Cloud free-tier daily quota exhausted. Preserved locally.',
        });
        await localDb.meta.put({ key: 'quotaExceeded', value: true });
        break;
      }

      const errMsg = error instanceof Error ? error.message : String(error);
      await localDb.syncQueue.update(op.id, {
        status: 'failed',
        retryCount: op.retryCount + 1,
        lastError: isPermissionError(error) ? `Permission denied: ${errMsg}` : errMsg,
      });
      failed++;
    }
  }

  if (!quotaExceeded) {
    await localDb.meta.put({ key: 'quotaExceeded', value: false });
    await localDb.meta.put({ key: 'lastSyncAt', value: new Date().toISOString() });
  }

  return { processed, failed, quotaExceeded };
}

export async function pullTenantFromCloud(tenantId: string): Promise<{
  pulled: number;
  quotaExceeded: boolean;
}> {
  if (tenantId === DEMO_TENANT_ID) return { pulled: 0, quotaExceeded: false };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { pulled: 0, quotaExceeded: false };
  if (!auth.currentUser || !auth.currentUser.emailVerified) return { pulled: 0, quotaExceeded: false };

  let pulled = 0;
  try {
    for (const colName of SYNCABLE_COLLECTIONS) {
      const table = (localDb as unknown as Record<string, {
        bulkPut: (rows: unknown[]) => Promise<unknown>;
      }>)[colName];
      if (!table) continue;

      // Derive dirty document IDs from the durable sync queue. Local entity
      // _syncStatus is not authoritative after an upload succeeds.
      const dirtyOps = await localDb.syncQueue
        .where('tenantId')
        .equals(tenantId)
        .and((op) =>
          op.collection === colName &&
          (op.status === 'pending' || op.status === 'syncing' || op.status === 'failed')
        )
        .toArray();
      const dirtyDocIds = new Set(dirtyOps.map((op) => op.docId));

      // Page through the complete collection instead of silently truncating at 200.
      let lastDoc: import('firebase/firestore').QueryDocumentSnapshot | undefined;
      while (true) {
        const baseQuery = query(
          collection(db, 'tenants', tenantId, colName),
          orderBy(documentId()),
          limit(200)
        );
        const pageQuery = lastDoc
          ? query(collection(db, 'tenants', tenantId, colName), orderBy(documentId()), startAfter(lastDoc), limit(200))
          : baseQuery;
        const snap = await getDocs(pageQuery);
        if (snap.empty) break;

        const rows: Record<string, unknown>[] = [];
        for (const remoteDoc of snap.docs) {
          // Never overwrite a document with queued or failed local writes.
          if (dirtyDocIds.has(remoteDoc.id)) continue;
          rows.push({ ...remoteDoc.data(), id: remoteDoc.id, _syncStatus: 'synced' });
        }
        if (rows.length) {
          await table.bulkPut(rows);
          pulled += rows.length;
        }
        lastDoc = snap.docs[snap.docs.length - 1];
        if (snap.size < 200) break;
      }
    }
    await localDb.meta.put({ key: 'quotaExceeded', value: false });
    await localDb.meta.put({ key: 'lastSyncAt', value: new Date().toISOString() });
    return { pulled, quotaExceeded: false };
  } catch (error) {
    if (isQuotaError(error)) {
      await localDb.meta.put({ key: 'quotaExceeded', value: true });
      return { pulled, quotaExceeded: true };
    }
    console.warn('Cloud pull warning:', error);
    return { pulled, quotaExceeded: false };
  }
}

export async function retryFailedSyncOperations(tenantId: string): Promise<void> {
  const failedOps = await localDb.syncQueue
    .where('tenantId')
    .equals(tenantId)
    .and((o) => o.status === 'failed')
    .toArray();
  for (const op of failedOps) {
    if (op.id !== undefined) {
      await localDb.syncQueue.update(op.id, { status: 'pending', retryCount: 0 });
    }
  }
  await localDb.meta.put({ key: 'quotaExceeded', value: false });
}
