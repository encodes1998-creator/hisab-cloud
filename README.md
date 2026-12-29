# HisabCloud — Cloud Accounting, Inventory & IRD E-Billing

**Developed by End Codes Pvt. Ltd.** ([www.endcodesnepal.com](https://www.endcodesnepal.com))

HisabCloud is a full-stack cloud accounting, inventory, POS, and IRD CBMS e-billing system built specifically for Nepali businesses. It features a **Master Registry Database** (`hisabcloud.db`) controlled by the **Super Admin** and **physically isolated per-company SQLite databases** (`hisabcloud_companies/company_<id>.db`) for each provisioned organization and its assigned users.

---

## Key Features

- **Super Admin Console (`/superadmin`):**
  - Provision new isolated company systems (each with its own SQLite database, Chart of Accounts, and Fiscal Year `2083.084`).
  - Create users, assign them to specific companies with RBAC roles (`owner`, `accountant`, `staff`, `auditor`), edit details, reset passwords, or revoke access.
  - **Country & Company Tax Rate Controls:** Update dated tax settings (`vat_rate`, `tds_service_vat`, `tds_service_pan`, `tds_rent_entity`, `tds_contract`, `tds_contract_floor`, `tds_dividend`, `cbms_limit_retail`) country-wide or per company while preserving historical rates on past bills.
- **Full-Stack Accounting & Tax Engine:**
  - Exact `BigInt` paisa decimal arithmetic (`ROUND_HALF_UP`, zero floating-point errors).
  - Double-entry ledger posting with database-level immutability triggers on approved documents, ledger entries, and append-only audit logs.
  - Gapless sequential bill numbering, credit notes, void reversals, and `Idempotency-Key` support.
  - Nepal 13% VAT, TDS (including 10-day Rs 50,000 contract floor), Annex 13, Trial Balance, and Receivable Ageing.
  - Inventory valuation using **FIFO** (with cost layers) and **Weighted Average**.
  - **IRD CBMS** automatic submission queue with retry backoff and sandbox reply-code tester.
  - **HisabAI** bill reader (English & Nepali) and **Smart Bank Reconciliation**.
- **Bilingual & Modern UI:**
  - Seamless **English / नेपाली** switching, **BS / AD** calendar conversion, and **Devanagari (`१२३`)** numerals.
  - **Light / Dark Mode** toggle and **30-minute inactivity auto-logout** (sliding server session + client timer).
- **Public Website (`/hisabcloud.com`):**
  - Product landing page with an interactive **Cloud Mascot Chatbot** connected to End Codes Nepal information.

---

## Requirements

- **Node.js v22+** (uses built-in `node:sqlite`, `node:http`, `node:test`, zero external npm dependencies required)

---

## Quick Start

```bash
# 1. Start the server (automatically initializes hisabcloud.db & company databases on first run)
npm start

# 2. Run automated test suite
npm test
```

Once running, open:
- **Public Website:** `http://localhost:3456/hisabcloud.com`
- **User Sign-In & Workspace:** `http://localhost:3456/`
- **Super Admin Console:** `http://localhost:3456/superadmin`

### Default Seeded Credentials
- **Super Admin (`/superadmin`):** `endcodes@hisabcloud.com` / `9866822901`
- **Demo Company User (`/`):** `owner@himalayantraders.com.np` / `hisab123`

---

## Project Structure

```text
hisab-cloud/
├── public/
│   ├── hisabcloud.html      # Public website (/hisabcloud.com) + Cloud Mascot Chatbot
│   ├── index.html           # User Sign-In & Main Accounting Workspace (/)
│   ├── superadmin.html      # Super Admin Console (/superadmin)
│   ├── app.js               # Main frontend SPA & EN/नेपाली i18n
│   ├── superadmin.js        # Super Admin frontend logic
│   ├── styles.css           # Logo-themed Light/Dark mode styles
│   └── hisabcloud-logo.png  # HisabCloud brand logo
├── src/
│   ├── money.js             # Exact BigInt paisa arithmetic & NPR formatting
│   ├── bsDate.js            # Bikram Sambat (BS) <-> AD calendar conversion
│   ├── algorithms.js        # Core tax, ledger, FIFO/AVG, bank match, CBMS logic
│   ├── db.js                # Master DB + Per-company isolated SQLite DB manager
│   ├── services.js          # Approval, voiding, VAT summary, HisabAI, CBMS worker
│   └── server.js            # HTTP server, auth, RBAC, and REST API
├── tests/
│   └── hisabcloud.test.js   # Unit & end-to-end integration tests
├── package.json
└── .gitignore
```
