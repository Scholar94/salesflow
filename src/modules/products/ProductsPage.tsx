import React, { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Barcode, FileDown, Plus, Printer, Search, X } from 'lucide-react';
import { exportTableToExcel, generateQrDataUrl } from '../../services/documentService';
import { saveTenantEntity } from '../../services/erpService';
import { useAppStore } from '../../store/useAppStore';
import { Product, ProductVariant } from '../../types/erp';
import { formatCurrency, generateId, hasRolePermission } from '../../utils/calculations';

export const ProductsPage: React.FC = () => {
  const {
    activeTenant,
    activeMembership,
    products,
    suppliers,
    branches,
    firebaseUser,
    refreshWorkspaceData,
  } = useAppStore();
  const currency = activeTenant?.baseCurrency || 'NGN';
  const role = activeMembership?.role;
  const permissions = activeMembership?.permissions;
  const canManageCatalog =
    hasRolePermission(role, 'approve', permissions) ||
    hasRolePermission(role, 'system_settings', permissions) ||
    role === 'inventory_manager' ||
    role === 'storekeeper' ||
    role === 'procurement_officer';
  const canViewCost =
    hasRolePermission(role, 'finance_access', permissions) || canManageCatalog;
  const canExport = hasRolePermission(role, 'export', permissions);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [labelProduct, setLabelProduct] = useState<Product | null>(null);
  const [labelQr, setLabelQr] = useState('');
  const barcodeSvgRef = useRef<SVGSVGElement | null>(null);

  const [form, setForm] = useState({
    name: '',
    sku: '',
    barcode: '',
    productCode: '',
    brand: '',
    category: 'General',
    unit: 'pcs',
    costPrice: 0,
    retailPrice: 0,
    wholesalePrice: 0,
    specialPrice: 0,
    taxRate: 0,
    taxInclusive: false,
    reorderLevel: 5,
    maxStock: 100,
    currentStock: 0,
    supplierId: '',
    batchNumber: '',
    expiryDate: '',
    imageUrl: '',
    description: '',
    variants: [] as ProductVariant[],
  });

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(products.map((p) => p.category)))],
    [products]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== 'All' && p.category !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [products, catFilter, search]);

  useEffect(() => {
    if (!labelProduct) return;
    if (barcodeSvgRef.current) {
      try {
        JsBarcode(barcodeSvgRef.current, labelProduct.barcode || labelProduct.sku, {
          format: 'CODE128',
          width: 1.8,
          height: 50,
          displayValue: true,
          fontSize: 12,
        });
      } catch {
        // fallback if characters invalid
      }
    }
    generateQrDataUrl(
      JSON.stringify({ id: labelProduct.id, sku: labelProduct.sku, price: labelProduct.retailPrice })
    ).then(setLabelQr);
  }, [labelProduct]);

  const openAdd = () => {
    setEditing(null);
    const autoCode = String(Math.floor(100000000000 + Math.random() * 899999999999));
    setForm({
      name: '',
      sku: `SKU-${Date.now().toString(36).toUpperCase().slice(-5)}`,
      barcode: autoCode,
      productCode: '',
      brand: '',
      category: 'General',
      unit: 'pcs',
      costPrice: 0,
      retailPrice: 0,
      wholesalePrice: 0,
      specialPrice: 0,
      taxRate: 0,
      taxInclusive: false,
      reorderLevel: 5,
      maxStock: 100,
      currentStock: 0,
      supplierId: '',
      batchNumber: '',
      expiryDate: '',
      imageUrl: '',
      description: '',
      variants: [],
    });
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      productCode: p.productCode || '',
      brand: p.brand || '',
      category: p.category,
      unit: p.unit,
      costPrice: p.costPrice,
      retailPrice: p.retailPrice,
      wholesalePrice: p.wholesalePrice,
      specialPrice: p.specialPrice || 0,
      taxRate: p.taxRate,
      taxInclusive: Boolean(p.taxInclusive),
      reorderLevel: p.reorderLevel,
      maxStock: p.maxStock,
      currentStock: p.currentStock,
      supplierId: p.supplierId || '',
      batchNumber: p.batchNumber || '',
      expiryDate: p.expiryDate || '',
      imageUrl: p.imageUrl || '',
      description: p.description || '',
      variants: p.variants || [],
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant || !canManageCatalog) return;
    const now = new Date().toISOString();
    const uid = firebaseUser?.uid || activeMembership?.userId || 'user';
    const defaultBranch = branches[0]?.id || 'default';
    const record: Product = editing
      ? {
          ...editing,
          ...form,
          taxRate: 0,
          taxInclusive: false,
          updatedAt: now,
          updatedBy: uid,
        }
      : {
          id: generateId('prod'),
          tenantId: activeTenant.id,
          ...form,
          taxRate: 0,
          taxInclusive: false,
          branchStock: { [defaultBranch]: form.currentStock },
          status: 'active',
          createdAt: now,
          updatedAt: now,
          createdBy: uid,
        };
    await saveTenantEntity('products', record, 'set');
    await refreshWorkspaceData();
    setModalOpen(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#10213D] dark:text-white">
            Products & Catalog Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered.length} products · Multi-tier pricing, SKU barcodes & printable labels
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <button
              onClick={() =>
                exportTableToExcel(
                  'Products',
                  'product-catalog',
                  filtered.map((p) => ({
                    Name: p.name,
                    SKU: p.sku,
                    Barcode: p.barcode,
                    Category: p.category,
                    ...(canViewCost ? { CostPrice: p.costPrice } : {}),
                    RetailPrice: p.retailPrice,
                    WholesalePrice: p.wholesalePrice,
                    Stock: p.currentStock,
                    ReorderLevel: p.reorderLevel,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileDown className="w-3.5 h-3.5" /> Export Excel
            </button>
          )}
          {canManageCatalog && (
            <button
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#246BFD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" /> Add Product
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product name, SKU, or barcode..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
        >
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 text-left">
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">SKU / Barcode</th>
                <th className="px-4 py-3 font-medium">Category</th>
                {canViewCost && <th className="px-4 py-3 font-medium text-right">Cost</th>}
                <th className="px-4 py-3 font-medium text-right">Retail</th>
                <th className="px-4 py-3 font-medium text-right">Stock</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {p.imageUrl && (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      )}
                      <div>
                        <div className="font-semibold">{p.name}</div>
                        <div className="text-[11px] text-slate-400">
                          {[
                            p.brand,
                            p.variants?.length ? `${p.variants.length} variants` : null,
                            p.expiryDate ? `Exp ${p.expiryDate}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono">
                    <div>{p.sku}</div>
                    <div className="text-[11px] text-slate-400">{p.barcode}</div>
                  </td>
                  <td className="px-4 py-3">{p.category}</td>
                  {canViewCost && (
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatCurrency(p.costPrice, currency)}
                    </td>
                  )}
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                    {formatCurrency(p.retailPrice, currency)}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                      p.currentStock <= 0
                        ? 'text-[#DC3545]'
                        : p.currentStock <= p.reorderLevel
                          ? 'text-[#F59E0B]'
                          : 'text-[#15B88A]'
                    }`}
                  >
                    {p.currentStock} {p.unit}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                    <button
                      onClick={() => setLabelProduct(p)}
                      className="inline-flex items-center gap-1 text-[#246BFD] hover:underline"
                    >
                      <Barcode className="w-3.5 h-3.5" /> Label
                    </button>
                    {canManageCatalog && (
                      <button onClick={() => openEdit(p)} className="text-slate-600 dark:text-slate-300 hover:underline">
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">{editing ? 'Edit Product' : 'Register Product'}</h3>
              <button onClick={() => setModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Product Name *</label>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">SKU *</label>
                <input required value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Barcode *</label>
                <input required value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Brand</label>
                <input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Internal Product Code</label>
                <input value={form.productCode} onChange={(e) => setForm({ ...form, productCode: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Category</label>
                <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Unit (pcs, kg, box)</label>
                <input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Cost Price ({currency})</label>
                <input type="number" step="0.01" required value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Retail Price ({currency})</label>
                <input type="number" step="0.01" required value={form.retailPrice} onChange={(e) => setForm({ ...form, retailPrice: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Wholesale Price ({currency})</label>
                <input type="number" step="0.01" value={form.wholesalePrice} onChange={(e) => setForm({ ...form, wholesalePrice: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Special / Promo Price ({currency})</label>
                <input type="number" step="0.01" value={form.specialPrice} onChange={(e) => setForm({ ...form, specialPrice: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Initial / Current Stock</label>
                <input type="number" disabled={Boolean(editing)} value={form.currentStock} onChange={(e) => setForm({ ...form, currentStock: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono disabled:opacity-60" />
              </div>
              <div>
                <label className="block font-medium mb-1">Reorder Alert Level</label>
                <input type="number" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Batch / Lot Number</label>
                <input value={form.batchNumber} onChange={(e) => setForm({ ...form, batchNumber: e.target.value })} placeholder="Optional" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-medium mb-1">Expiry Date</label>
                <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Image URL (Optional)</label>
                <input value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} placeholder="https://..." className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Preferred Supplier</label>
                <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="">None</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company || s.name}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2 border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Variants (Size / Color / Pack)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        variants: [
                          ...prev.variants,
                          {
                            id: generateId('var'),
                            name: '',
                            sku: `${prev.sku || 'VAR'}-V${prev.variants.length + 1}`,
                            size: '',
                            color: '',
                            priceDelta: 0,
                            stock: 0,
                          },
                        ],
                      }))
                    }
                    className="text-[#246BFD] font-medium hover:underline"
                  >
                    + Add Variant
                  </button>
                </div>
                {form.variants.map((v, idx) => (
                  <div key={v.id} className="grid grid-cols-12 gap-1.5 items-center">
                    <input
                      placeholder="Label (e.g. Red / XL)"
                      value={v.name}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          variants: prev.variants.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item)),
                        }))
                      }
                      className="col-span-4 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
                    />
                    <input
                      placeholder="Variant SKU"
                      value={v.sku}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          variants: prev.variants.map((item, i) => (i === idx ? { ...item, sku: e.target.value } : item)),
                        }))
                      }
                      className="col-span-3 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 font-mono"
                    />
                    <input
                      type="number"
                      placeholder="+/- Price"
                      value={v.priceDelta || 0}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          variants: prev.variants.map((item, i) =>
                            i === idx ? { ...item, priceDelta: Number(e.target.value) } : item
                          ),
                        }))
                      }
                      className="col-span-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 font-mono"
                    />
                    <input
                      type="number"
                      placeholder="Stock"
                      value={v.stock}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          variants: prev.variants.map((item, i) =>
                            i === idx ? { ...item, stock: Number(e.target.value) } : item
                          ),
                        }))
                      }
                      className="col-span-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          variants: prev.variants.filter((_, i) => i !== idx),
                        }))
                      }
                      className="col-span-1 text-red-500 text-center"
                    >
                      <X className="w-3.5 h-3.5 mx-auto" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-[#246BFD] text-white font-semibold">Save Product</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barcode & QR Label Print Modal */}
      {labelProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between no-print">
              <h3 className="text-sm font-bold">Product Barcode & QR Label</h3>
              <button onClick={() => setLabelProduct(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="border border-slate-300 rounded-lg p-4 bg-white text-slate-900 text-center space-y-2">
              <div className="text-xs font-bold">{activeTenant?.name}</div>
              <div className="text-sm font-semibold">{labelProduct.name}</div>
              <div className="text-base font-bold font-mono">
                {formatCurrency(labelProduct.retailPrice, currency)}
              </div>
              <div className="flex justify-center">
                <svg ref={barcodeSvgRef} />
              </div>
              {labelQr && (
                <div className="flex justify-center pt-1">
                  <img src={labelQr} alt="Product QR" className="w-16 h-16" />
                </div>
              )}
            </div>
            <button
              onClick={() => window.print()}
              className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-[#246BFD] text-white text-xs font-semibold no-print"
            >
              <Printer className="w-4 h-4" /> Print Label
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
