// TypeScript types for the Conduit Inventory API.
// Mirrors the Mongoose schemas in inventory/backend/models/*.js

export type ItemCategory =
  | "Construction Equipment"
  | "Fiber Reels"
  | "CPE"
  | "Network Equipment"
  | "Consumables";

export type ItemStatus = "In Stock" | "Low Stock" | "Out of Stock" | "Archived";

export interface InventoryItem {
  _id:          string;
  id:           string;
  name:         string;
  sku:          string;
  category:     ItemCategory;
  qty:          number;
  unit:         string;
  minStock:     number;
  location:     string;
  notes:        string;
  status:       ItemStatus;
  reelLength?:  number;
  fiberType?:   string;
  model?:       string;
  manufacturer?: string;
  serialNumber?: string;
  assignedTo?:  string;
  jobSite?:     string;
  createdAt:    string;
  updatedAt:    string;
}

export type TransactionType = "IN" | "OUT";

export interface InventoryTransaction {
  _id:       string;
  id:        string;
  itemId:    string;
  sku:       string;
  type:      TransactionType;
  qty:       number;
  personnel: string;
  jobSite:   string;
  notes:     string;
  ts:        string;
}

export type AuditAction =
  | "CREATE"
  | "UPDATE"
  | "DELETE"
  | "TRANSACTION"
  | "LOGIN"
  | "PASSWORD_CHANGE";

export interface InventoryAuditLog {
  _id:        string;
  action:     AuditAction;
  collection: string;
  docId:      string | null;
  userId:     string | null;
  userName:   string;
  userRole:   string | null;
  before:     Record<string, unknown> | null;
  after:      Record<string, unknown> | null;
  meta:       Record<string, unknown> | null;
  ts:         string;
}

export interface GroupedInventory {
  [category: string]: InventoryItem[];
}

export interface InventoryDashboard {
  totalItems:          number;
  lowStockItems:       number;
  recentTransactions:  InventoryTransaction[];
}

export interface CreateItemInput {
  name:         string;
  sku?:         string;
  qty?:         number;
  unit?:        string;
  minStock?:    number;
  location?:    string;
  notes?:       string;
  reelLength?:  number;
  fiberType?:   string;
  model?:       string;
  manufacturer?: string;
  serialNumber?: string;
  assignedTo?:  string;
  jobSite?:     string;
}

export interface PatchItemInput extends Partial<CreateItemInput> {}

export interface CreateTransactionInput {
  itemId:     string;
  type:       TransactionType;
  qty:        number;
  personnel?: string;
  jobSite?:   string;
  notes?:     string;
}
