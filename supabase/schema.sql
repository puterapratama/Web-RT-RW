-- NetPulse NOC — Supabase PostgreSQL Schema
-- Jalankan seluruh script ini di Supabase Dashboard -> SQL Editor -> New Query -> Run

CREATE TABLE IF NOT EXISTS app_members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  role_id TEXT NOT NULL DEFAULT '',
  role_name TEXT NOT NULL DEFAULT 'User',
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Migrasi aman jika tabel app_members sudah dibuat sebelumnya
ALTER TABLE app_members ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE app_members ADD COLUMN IF NOT EXISTS role_id TEXT NOT NULL DEFAULT '';
ALTER TABLE app_members ADD COLUMN IF NOT EXISTS role_name TEXT NOT NULL DEFAULT 'User';
ALTER TABLE app_members ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS app_roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES app_members(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  download_mbps INTEGER NOT NULL DEFAULT 20,
  upload_mbps INTEGER NOT NULL DEFAULT 10,
  price_idr BIGINT NOT NULL DEFAULT 0,
  mikrotik_profile TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  odp_code TEXT NOT NULL DEFAULT '',
  pppoe_user TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  plan_id TEXT NOT NULL DEFAULT '',
  plan_name TEXT NOT NULL DEFAULT '',
  monthly_fee BIGINT NOT NULL DEFAULT 0,
  due_day INTEGER NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'terminated')),
  joined_date TEXT NOT NULL DEFAULT '',
  terminated_date TEXT NOT NULL DEFAULT '',
  termination_reason TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL,
  customer_id TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  plan_name TEXT NOT NULL DEFAULT '',
  period TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'overdue', 'paid')),
  paid_date TEXT NOT NULL DEFAULT '',
  wa_status TEXT NOT NULL DEFAULT 'pending' CHECK (wa_status IN ('pending', 'sent', 'failed')),
  wa_last_sent_at TEXT NOT NULL DEFAULT '',
  reminder_count INTEGER NOT NULL DEFAULT 0,
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS installations (
  id TEXT PRIMARY KEY,
  ticket_code TEXT NOT NULL,
  prospect_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  odp_location TEXT NOT NULL DEFAULT '',
  plan_id TEXT NOT NULL DEFAULT '',
  plan_name TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT NOT NULL DEFAULT '',
  scheduled_time TEXT NOT NULL DEFAULT '09:00',
  technician TEXT NOT NULL DEFAULT '',
  ont_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'survey', 'installing', 'completed', 'cancelled')),
  linked_customer_id TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wa_logs (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL DEFAULT '',
  customer_id TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'wa_me' CHECK (method IN ('gateway_api', 'wa_me', 'pdf_print')),
  status TEXT NOT NULL DEFAULT 'opened' CHECK (status IN ('sent', 'failed', 'opened')),
  message_preview TEXT NOT NULL DEFAULT '',
  response_detail TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration_config (
  id TEXT PRIMARY KEY,
  isp_name TEXT NOT NULL DEFAULT 'NetPulse RT/RW Net',
  isp_address TEXT NOT NULL DEFAULT '',
  isp_phone TEXT NOT NULL DEFAULT '',
  mikrotik_host TEXT NOT NULL DEFAULT '192.168.88.1',
  mikrotik_port INTEGER NOT NULL DEFAULT 443,
  mikrotik_user TEXT NOT NULL DEFAULT 'noc-api',
  mikrotik_password TEXT NOT NULL DEFAULT '',
  mikrotik_use_tls BOOLEAN NOT NULL DEFAULT TRUE,
  mikrotik_interface TEXT NOT NULL DEFAULT 'ether1-ISP',
  simulator_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  wa_provider TEXT NOT NULL DEFAULT 'wa_me_only' CHECK (wa_provider IN ('fonnte', 'wablas', 'custom_webhook', 'wa_me_only')),
  wa_endpoint TEXT NOT NULL DEFAULT '',
  wa_api_key TEXT NOT NULL DEFAULT '',
  wa_template TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS operational_transactions (
  id TEXT PRIMARY KEY,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('inflow', 'outflow')),
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  tx_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'transfer' CHECK (payment_method IN ('transfer', 'cash', 'qris')),
  notes TEXT NOT NULL DEFAULT '',
  evidence_id TEXT NOT NULL DEFAULT '',
  evidence_name TEXT NOT NULL DEFAULT '',
  person_name TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS operational_evidences (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  data_url TEXT NOT NULL,
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cash_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('inflow', 'outflow')),
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Unit',
  current_stock INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 0,
  total_in INTEGER NOT NULL DEFAULT 0,
  total_out INTEGER NOT NULL DEFAULT 0,
  location TEXT NOT NULL DEFAULT 'Gudang Utama',
  last_movement_date TEXT NOT NULL DEFAULT '',
  ownership_type TEXT NOT NULL DEFAULT 'own' CHECK (ownership_type IN ('own', 'consignment')),
  partner_company TEXT NOT NULL DEFAULT '',
  last_movement_id TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('in', 'out')),
  item_id TEXT NOT NULL,
  item_sku TEXT NOT NULL,
  item_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Unit',
  quantity INTEGER NOT NULL DEFAULT 0,
  stock_before INTEGER NOT NULL DEFAULT 0,
  stock_after INTEGER NOT NULL DEFAULT 0,
  movement_date TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  supplier_or_destination TEXT NOT NULL DEFAULT '',
  issued_by TEXT NOT NULL DEFAULT '',
  taken_by TEXT NOT NULL DEFAULT '',
  surat_jalan_evidence_id TEXT NOT NULL DEFAULT '',
  surat_jalan_file_name TEXT NOT NULL DEFAULT '',
  struk_evidence_id TEXT NOT NULL DEFAULT '',
  struk_file_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  ownership_type TEXT NOT NULL DEFAULT 'own' CHECK (ownership_type IN ('own', 'consignment')),
  partner_company TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_evidences (
  id TEXT PRIMARY KEY,
  movement_id TEXT NOT NULL,
  doc_kind TEXT NOT NULL CHECK (doc_kind IN ('surat_jalan', 'struk_pembelian')),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  data_url TEXT NOT NULL,
  owner_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Aktifkan Row Level Security (RLS) pada semua tabel agar hanya server backend (service_role) yang dapat mengaksesnya
ALTER TABLE app_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_evidences ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_evidences ENABLE ROW LEVEL SECURITY;

-- Pastikan role service_role memiliki akses penuh ke schema public dan seluruh tabel
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
