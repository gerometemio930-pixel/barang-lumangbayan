# Barangay Lumang Bayan Portal — XAMPP & InfinityFree (PHP + MySQL) Deployment Guide

This folder (`php-mysql-deployment/`) contains everything needed to run the **Barangay Lumang Bayan Online Services Portal** on **XAMPP** (local PC/laptop) and **InfinityFree** (free live web hosting) using **PHP + MySQL** instead of `localStorage`.

---

## Included Files
- `index.html` — Portal frontend (automatically detects `api.php` when hosted on Apache/PHP)
- `api.php` — PHP REST backend API (PDO prepared statements, bcrypt password hashing, session cookies, transactions, role & ownership enforcement)
- `config.php` — MySQL PDO connector
- `config.example.php` — Credential template (copy to `config.local.php` for InfinityFree)
- `schema.sql` — MySQL / MariaDB database tables (`users`, `sessions`, `services`, `requests`, `request_history`, `announcements`, `notifications`, `concerns`, `audit_logs`) with foreign keys & seed data

---

## Option 1: Running Locally on XAMPP
1. Start **Apache** and **MySQL** in the **XAMPP Control Panel**.
2. Open `http://localhost/phpmyadmin` in your browser.
3. Click **New**, create a database named `lumang_bayan_db`, and select it.
4. Click the **Import** tab -> choose `schema.sql` -> click **Go** / **Import**.
5. Copy all files inside `php-mysql-deployment/` (`index.html`, `api.php`, `config.php`, `config.example.php`) into:
   `C:\xampp\htdocs\lumang-bayan\`
6. Open `http://localhost/lumang-bayan/` in your browser.
7. Click the **Admin Office** tab first to set up your initial Barangay Administrator account, or click **Sign Up (Create Account)** to register Resident accounts directly into MySQL!

---

## Option 2: Deploying Online on InfinityFree
1. Log in to your **InfinityFree** Client Area -> create an account/website -> open the **Control Panel (vPanel)**.
2. Open **MySQL Databases** and create a database (for example, `lumangbayan`). Note down:
   - **MySQL Hostname** (e.g., `sql305.infinityfree.com`)
   - **MySQL Database Name** (e.g., `if0_12345678_lumangbayan`)
   - **MySQL Username** (e.g., `if0_12345678`)
   - **MySQL Password** (your vPanel/hosting password)
3. Open **phpMyAdmin** from InfinityFree Control Panel -> select your database -> **Import** `schema.sql`.
4. Copy `config.example.php` to `config.local.php` and fill in your 4 InfinityFree MySQL details above.
5. Open **File Manager** (or FileZilla FTP) -> open the `htdocs/` folder -> upload:
   - `index.html`
   - `api.php`
   - `config.php`
   - `config.local.php`
6. Visit your InfinityFree website URL! On first launch, open **Admin Office** to claim your Barangay Administrator login, then test resident Sign Up, certificate requests, cancellations, and admin approvals/declines. All records will persist in MySQL across refreshes, logouts, and devices.
