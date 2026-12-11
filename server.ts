import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import { scryptSync, randomBytes, timingSafeEqual } from 'crypto';
import { DatabaseSync } from 'node:sqlite';

const PORT = parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';

// Ensure data directory exists
const DATA_DIR = path.resolve(process.env.PORTAL_DATA_DIR || './data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'portal.db');
const db = new DatabaseSync(DB_PATH);

// Enforce SQLite Foreign Keys, WAL persistence, and concurrency timeout
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

// Atomic transaction helper for multi-table writes
function withTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  }
}

// Helper for secure password hashing (salted scrypt)
function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  try {
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) return false;
    const derivedKey = scryptSync(password, salt, 64);
    const keyBuffer = Buffer.from(key, 'hex');
    return timingSafeEqual(derivedKey, keyBuffer);
  } catch {
    return false;
  }
}

// Initialize Relational SQLite Schema (Users, Requests, Request_History, Announcements, Notifications + supporting tables)
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    username TEXT,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('resident', 'staff', 'captain', 'admin')),
    phone TEXT,
    address TEXT,
    purok TEXT,
    voter_status TEXT DEFAULT 'Registered Voter',
    years_of_residency INTEGER DEFAULT 3,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS services (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    name_filipino TEXT NOT NULL,
    category TEXT NOT NULL,
    fee REAL DEFAULT 0 CHECK(fee >= 0),
    processing_days INTEGER DEFAULT 1,
    description TEXT,
    description_filipino TEXT,
    requirements_json TEXT NOT NULL,
    valid_purposes_json TEXT NOT NULL,
    is_online_enabled INTEGER DEFAULT 1 CHECK(is_online_enabled IN (0, 1)),
    certificate_title TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    reference_number TEXT UNIQUE NOT NULL,
    resident_id TEXT NOT NULL,
    resident_name TEXT NOT NULL,
    resident_email TEXT NOT NULL,
    resident_phone TEXT NOT NULL,
    resident_address TEXT NOT NULL,
    resident_purok TEXT NOT NULL,
    resident_dob TEXT,
    resident_age INTEGER,
    resident_gender TEXT,
    resident_civil_status TEXT,
    resident_years_residency TEXT,
    resident_voter_status TEXT,
    resident_household_role TEXT,
    service_id TEXT NOT NULL,
    service_name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    custom_details TEXT,
    status TEXT NOT NULL CHECK(status IN ('Pending', 'Processing', 'Waiting for Captain''s Signature', 'Approved', 'Declined', 'Cancelled', 'Completed')),
    fee REAL DEFAULT 0 CHECK(fee >= 0),
    or_number TEXT,
    certificate_number TEXT,
    submitted_documents_json TEXT NOT NULL,
    assigned_staff TEXT,
    admin_note TEXT,
    captain_remarks TEXT,
    pickup_date TEXT,
    decline_reason TEXT,
    declined_at TEXT,
    cancelled_at TEXT,
    cancellation_reason TEXT,
    last_action_by TEXT,
    last_action_by_user_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    approved_at TEXT,
    completed_at TEXT,
    timeline_json TEXT NOT NULL,
    FOREIGN KEY(resident_id) REFERENCES users(id) ON DELETE RESTRICT,
    FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE RESTRICT,
    FOREIGN KEY(last_action_by_user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS request_history (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT NOT NULL CHECK(new_status IN ('Pending', 'Processing', 'Waiting for Captain''s Signature', 'Approved', 'Declined', 'Cancelled', 'Completed')),
    reason TEXT,
    notes TEXT,
    changed_by_user_id TEXT,
    changed_by_name TEXT NOT NULL,
    changed_by_role TEXT NOT NULL,
    changed_at TEXT NOT NULL,
    FOREIGN KEY(request_id) REFERENCES requests(id) ON DELETE CASCADE,
    FOREIGN KEY(changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT NOT NULL,
    is_pinned INTEGER DEFAULT 0 CHECK(is_pinned IN (0, 1)),
    author TEXT NOT NULL,
    author_role TEXT NOT NULL,
    author_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    FOREIGN KEY(author_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS concerns (
    id TEXT PRIMARY KEY,
    reference_number TEXT UNIQUE NOT NULL,
    resident_id TEXT NOT NULL,
    resident_name TEXT NOT NULL,
    resident_phone TEXT NOT NULL,
    purok TEXT NOT NULL,
    category TEXT NOT NULL,
    subject TEXT NOT NULL,
    description TEXT NOT NULL,
    is_urgent INTEGER DEFAULT 0 CHECK(is_urgent IN (0, 1)),
    status TEXT DEFAULT 'Under Review',
    admin_response TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(resident_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    details TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    request_id TEXT,
    reference_number TEXT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL,
    is_read INTEGER DEFAULT 0 CHECK(is_read IN (0, 1)),
    created_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(request_id) REFERENCES requests(id) ON DELETE CASCADE
  );
`);

// Safe Non-Destructive Schema Migrations for existing databases (preserves all existing records)
function runMigrations() {
  const existingReqCols = (db.prepare('PRAGMA table_info(requests)').all() as any[]).map((c) => c.name);
  const newReqCols: Array<[string, string]> = [
    ['decline_reason', 'TEXT'],
    ['declined_at', 'TEXT'],
    ['cancelled_at', 'TEXT'],
    ['cancellation_reason', 'TEXT'],
    ['last_action_by', 'TEXT'],
    ['last_action_by_user_id', 'TEXT'],
    ['resident_dob', 'TEXT'],
    ['resident_age', 'INTEGER'],
    ['resident_gender', 'TEXT'],
    ['resident_civil_status', 'TEXT'],
    ['resident_years_residency', 'TEXT'],
    ['resident_voter_status', 'TEXT'],
    ['resident_household_role', 'TEXT']
  ];

  for (const [colName, colType] of newReqCols) {
    if (!existingReqCols.includes(colName)) {
      db.exec(`ALTER TABLE requests ADD COLUMN ${colName} ${colType}`);
    }
  }

  const existingAnnCols = (db.prepare('PRAGMA table_info(announcements)').all() as any[]).map((c) => c.name);
  if (!existingAnnCols.includes('author_id')) {
    db.exec('ALTER TABLE announcements ADD COLUMN author_id TEXT');
  }
  if (!existingAnnCols.includes('updated_at')) {
    db.exec('ALTER TABLE announcements ADD COLUMN updated_at TEXT');
  }

  // Normalize any legacy status labels cleanly
  db.prepare(`UPDATE requests SET status = ? WHERE status = ?`).run('Declined', 'Rejected');
  db.prepare(`UPDATE requests SET status = ? WHERE status = ?`).run("Waiting for Captain's Signature", 'Waiting for Captain Approval');
  db.prepare(`UPDATE requests SET status = ? WHERE status = ?`).run('Completed', 'Ready for Pickup');

  // Upgrade existing tables without foreign keys via non-destructive table rebuild
  const reqTableSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='requests'").get() as any)?.sql || '';
  if (!reqTableSql.includes('FOREIGN KEY')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(() => {
        db.exec(`
          CREATE TABLE requests_relational (
            id TEXT PRIMARY KEY,
            reference_number TEXT UNIQUE NOT NULL,
            resident_id TEXT NOT NULL,
            resident_name TEXT NOT NULL,
            resident_email TEXT NOT NULL,
            resident_phone TEXT NOT NULL,
            resident_address TEXT NOT NULL,
            resident_purok TEXT NOT NULL,
            resident_dob TEXT,
            resident_age INTEGER,
            resident_gender TEXT,
            resident_civil_status TEXT,
            resident_years_residency TEXT,
            resident_voter_status TEXT,
            resident_household_role TEXT,
            service_id TEXT NOT NULL,
            service_name TEXT NOT NULL,
            purpose TEXT NOT NULL,
            custom_details TEXT,
            status TEXT NOT NULL CHECK(status IN ('Pending', 'Processing', 'Waiting for Captain''s Signature', 'Approved', 'Declined', 'Cancelled', 'Completed')),
            fee REAL DEFAULT 0 CHECK(fee >= 0),
            or_number TEXT,
            certificate_number TEXT,
            submitted_documents_json TEXT NOT NULL,
            assigned_staff TEXT,
            admin_note TEXT,
            captain_remarks TEXT,
            pickup_date TEXT,
            decline_reason TEXT,
            declined_at TEXT,
            cancelled_at TEXT,
            cancellation_reason TEXT,
            last_action_by TEXT,
            last_action_by_user_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            approved_at TEXT,
            completed_at TEXT,
            timeline_json TEXT NOT NULL,
            FOREIGN KEY(resident_id) REFERENCES users(id) ON DELETE RESTRICT,
            FOREIGN KEY(service_id) REFERENCES services(id) ON DELETE RESTRICT,
            FOREIGN KEY(last_action_by_user_id) REFERENCES users(id) ON DELETE SET NULL
          );
        `);

        db.exec(`
          INSERT INTO requests_relational (
            id, reference_number, resident_id, resident_name, resident_email, resident_phone,
            resident_address, resident_purok, resident_dob, resident_age, resident_gender,
            resident_civil_status, resident_years_residency, resident_voter_status, resident_household_role,
            service_id, service_name, purpose, custom_details, status, fee, or_number, certificate_number,
            submitted_documents_json, assigned_staff, admin_note, captain_remarks, pickup_date,
            decline_reason, declined_at, cancelled_at, cancellation_reason, last_action_by, last_action_by_user_id,
            created_at, updated_at, approved_at, completed_at, timeline_json
          )
          SELECT
            id, reference_number, resident_id, resident_name, resident_email, resident_phone,
            resident_address, resident_purok, resident_dob, resident_age, resident_gender,
            resident_civil_status, resident_years_residency, resident_voter_status, resident_household_role,
            service_id, service_name, purpose, custom_details, status, COALESCE(fee, 0), or_number, certificate_number,
            submitted_documents_json, assigned_staff, admin_note, captain_remarks, pickup_date,
            decline_reason, declined_at, cancelled_at, cancellation_reason, last_action_by, last_action_by_user_id,
            created_at, updated_at, approved_at, completed_at, timeline_json
          FROM requests;
        `);

        db.exec('DROP TABLE requests;');
        db.exec('ALTER TABLE requests_relational RENAME TO requests;');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const notifTableSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='notifications'").get() as any)?.sql || '';
  if (!notifTableSql.includes('FOREIGN KEY')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(() => {
        db.exec(`
          CREATE TABLE notifications_relational (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            request_id TEXT,
            reference_number TEXT,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            type TEXT NOT NULL,
            is_read INTEGER DEFAULT 0 CHECK(is_read IN (0, 1)),
            created_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY(request_id) REFERENCES requests(id) ON DELETE CASCADE
          );
        `);

        db.exec(`
          INSERT INTO notifications_relational (
            id, user_id, request_id, reference_number, title, message, type, is_read, created_at
          )
          SELECT
            n.id, n.user_id,
            CASE WHEN r.id IS NOT NULL THEN n.request_id ELSE NULL END,
            n.reference_number, n.title, n.message, n.type, COALESCE(n.is_read, 0), n.created_at
          FROM notifications n
          LEFT JOIN requests r ON r.id = n.request_id
          WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = n.user_id);
        `);

        db.exec('DROP TABLE notifications;');
        db.exec('ALTER TABLE notifications_relational RENAME TO notifications;');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const concTableSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='concerns'").get() as any)?.sql || '';
  if (!concTableSql.includes('FOREIGN KEY')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(() => {
        db.exec(`
          CREATE TABLE concerns_relational (
            id TEXT PRIMARY KEY,
            reference_number TEXT UNIQUE NOT NULL,
            resident_id TEXT NOT NULL,
            resident_name TEXT NOT NULL,
            resident_phone TEXT NOT NULL,
            purok TEXT NOT NULL,
            category TEXT NOT NULL,
            subject TEXT NOT NULL,
            description TEXT NOT NULL,
            is_urgent INTEGER DEFAULT 0 CHECK(is_urgent IN (0, 1)),
            status TEXT DEFAULT 'Under Review',
            admin_response TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(resident_id) REFERENCES users(id) ON DELETE CASCADE
          );
        `);
        db.exec(`
          INSERT INTO concerns_relational
          SELECT c.* FROM concerns c WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = c.resident_id);
        `);
        db.exec('DROP TABLE concerns;');
        db.exec('ALTER TABLE concerns_relational RENAME TO concerns;');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const annTableSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='announcements'").get() as any)?.sql || '';
  if (!annTableSql.includes('FOREIGN KEY')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(() => {
        db.exec(`
          CREATE TABLE announcements_relational (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            category TEXT NOT NULL,
            is_pinned INTEGER DEFAULT 0 CHECK(is_pinned IN (0, 1)),
            author TEXT NOT NULL,
            author_role TEXT NOT NULL,
            author_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT,
            FOREIGN KEY(author_id) REFERENCES users(id) ON DELETE SET NULL
          );
        `);
        db.exec(`
          INSERT INTO announcements_relational (
            id, title, body, category, is_pinned, author, author_role, author_id, created_at, updated_at
          )
          SELECT
            a.id, a.title, a.body, a.category, COALESCE(a.is_pinned, 0), a.author, a.author_role,
            CASE WHEN u.id IS NOT NULL THEN a.author_id ELSE NULL END,
            a.created_at, COALESCE(a.updated_at, a.created_at)
          FROM announcements a
          LEFT JOIN users u ON u.id = a.author_id;
        `);
        db.exec('DROP TABLE announcements;');
        db.exec('ALTER TABLE announcements_relational RENAME TO announcements;');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Create relational performance indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_requests_resident_id ON requests(resident_id);
    CREATE INDEX IF NOT EXISTS idx_requests_service_id ON requests(service_id);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
    CREATE INDEX IF NOT EXISTS idx_requests_created_at ON requests(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_request_history_request_id ON request_history(request_id, changed_at ASC);
    CREATE INDEX IF NOT EXISTS idx_announcements_pinned_created ON announcements(is_pinned DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read, created_at DESC);
  `);

  // Idempotent Backfill: populate relational request_history for existing requests that lack history entries
  const existingRequests = db.prepare('SELECT id, resident_id, resident_name, status, decline_reason, cancellation_reason, admin_note, last_action_by, created_at, updated_at, timeline_json FROM requests').all() as any[];
  const checkHistStmt = db.prepare('SELECT COUNT(*) as count FROM request_history WHERE request_id = ?');
  const insertHistStmt = db.prepare(`
    INSERT INTO request_history (id, request_id, previous_status, new_status, reason, notes, changed_by_user_id, changed_by_name, changed_by_role, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const r of existingRequests) {
    const { count } = checkHistStmt.get(r.id) as { count: number };
    if (count === 0) {
      let parsedTimeline: any[] = [];
      try {
        parsedTimeline = JSON.parse(r.timeline_json || '[]');
      } catch {}

      if (Array.isArray(parsedTimeline) && parsedTimeline.length > 0) {
        let prevStatus: string | null = null;
        parsedTimeline.forEach((ev, idx) => {
          const title = String(ev.title || '');
          let mappedStatus = idx === 0 ? 'Pending' : r.status;
          if (title.includes('Processing')) mappedStatus = 'Processing';
          else if (title.includes('Captain')) mappedStatus = "Waiting for Captain's Signature";
          else if (title.includes('Approved')) mappedStatus = 'Approved';
          else if (title.includes('Declined') || title.includes('Rejected')) mappedStatus = 'Declined';
          else if (title.includes('Cancelled')) mappedStatus = 'Cancelled';
          else if (title.includes('Completed')) mappedStatus = 'Completed';

          const actorName = String(ev.actor || (idx === 0 ? r.resident_name : r.last_action_by || 'System Administrator'));
          const actorRole = idx === 0 ? 'resident' : 'admin';
          const changedAt = idx === 0 ? r.created_at : (r.updated_at || r.created_at);
          insertHistStmt.run(
            `hist-${r.id}-${idx + 1}`,
            r.id,
            prevStatus,
            mappedStatus,
            mappedStatus === 'Declined' ? (r.decline_reason || null) : (mappedStatus === 'Cancelled' ? (r.cancellation_reason || null) : null),
            String(ev.description || r.admin_note || ''),
            idx === 0 ? r.resident_id : null,
            actorName,
            actorRole,
            changedAt
          );
          prevStatus = mappedStatus;
        });
      } else {
        insertHistStmt.run(
          `hist-${r.id}-1`,
          r.id,
          null,
          r.status || 'Pending',
          r.status === 'Declined' ? (r.decline_reason || null) : (r.status === 'Cancelled' ? (r.cancellation_reason || null) : null),
          r.admin_note || 'Initial request record.',
          r.resident_id,
          r.resident_name,
          'resident',
          r.created_at
        );
      }
    }
  }
}

runMigrations();

// Seed Default Accounts if missing
function seedDatabase() {
  const userCountStmt = db.prepare('SELECT COUNT(*) as count FROM users');
  const { count } = userCountStmt.get() as { count: number };

  if (count === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const now = new Date().toISOString();
    // Default Authorized Administrator
    insertUser.run(
      'usr-admin-01',
      'admin@lumangbayan.gov.ph',
      'admin',
      hashPassword('AdminPass123!'),
      'System Administrator',
      'admin',
      '0917-888-0001',
      'Barangay Hall Complex, Lumang Bayan',
      'Purok 1',
      'Registered Voter',
      10,
      now
    );

    // Default Barangay Staff
    insertUser.run(
      'usr-staff-01',
      'staff@lumangbayan.gov.ph',
      'staff',
      hashPassword('StaffPass123!'),
      'Barangay Secretary / Staff',
      'staff',
      '0917-888-0002',
      'Office of the Secretary, Lumang Bayan',
      'Purok 2',
      'Registered Voter',
      8,
      now
    );

    // Default Punong Barangay
    insertUser.run(
      'usr-captain-01',
      'captain@lumangbayan.gov.ph',
      'captain',
      hashPassword('CaptainPass123!'),
      'Hon. Punong Barangay (Captain)',
      'captain',
      '0917-888-0003',
      'Executive Office, Barangay Lumang Bayan',
      'Purok 1',
      'Registered Voter',
      15,
      now
    );

    // Default Demo Resident
    insertUser.run(
      'usr-res-01',
      'resident@lumangbayan.gov.ph',
      'resident',
      hashPassword('ResidentPass123!'),
      'Sample Resident (Juan)',
      'resident',
      '0917-111-2233',
      'House #10, Riverside St., Lumang Bayan',
      'Purok 3',
      'Registered Voter',
      5,
      now
    );
  }

  // Ensure standard demo resident login (resident@email.com / password123) exists without touching existing records
  const hasDemoEmail = db.prepare("SELECT id FROM users WHERE LOWER(email) = 'resident@email.com'").get();
  if (!hasDemoEmail) {
    db.prepare(`
      INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
      VALUES (?, ?, ?, ?, ?, 'resident', ?, ?, ?, 'Registered Voter', 5, ?)
    `).run(
      'usr-res-demo',
      'resident@email.com',
      'juandelacruz',
      hashPassword('password123'),
      'Juan Dela Cruz',
      '0917-123-4567',
      'Sitio Matabang, Barangay Lumang Bayan, Abra de Ilog, Occidental Mindoro',
      'Purok 2',
      new Date().toISOString()
    );
  }

  // Seed default service catalog if empty
  const serviceCountStmt = db.prepare('SELECT COUNT(*) as count FROM services');
  const { count: sCount } = serviceCountStmt.get() as { count: number };

  if (sCount === 0) {
    const insertService = db.prepare(`
      INSERT INTO services (id, code, name, name_filipino, category, fee, processing_days, description, description_filipino, requirements_json, valid_purposes_json, is_online_enabled, certificate_title)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const defaultServices = [
      {
        id: 'svc-clearance',
        code: 'BC-01',
        name: 'Barangay Clearance',
        nameFilipino: 'Pagpapatunay ng Malinis na Rekord sa Barangay',
        category: 'Clearance',
        fee: 0,
        processingDays: 1,
        description: 'Official clearance certifying good moral character, residency, and lack of adverse records in the Barangay blotter.',
        descriptionFilipino: 'Opisyal na pagpapatunay na ang mamamayan ay residente at walang anumang nakabinbing kaso o reklamo sa barangay.',
        requirements: [
          { id: 'req-1', name: 'Valid Government Issued ID', isMandatory: true, sampleVerified: true, notes: 'UMID, PhilSys National ID, Driver License, Voters ID' },
          { id: 'req-2', name: 'Proof of Residency / Endorsement', isMandatory: true, sampleVerified: true, notes: 'Purok Leader endorsement or utility bill' },
          { id: 'req-3', name: 'Recent 2x2 ID Photo', isMandatory: true, sampleVerified: true, notes: 'Plain white background' }
        ],
        validPurposes: ['Local Employment', 'Bank Account Opening', 'Postal ID Application', 'Police Clearance Requirement', 'NBI Clearance Requirement', 'Business Requirement', 'Travel / Passport'],
        isOnlineEnabled: 1,
        certificateTitle: 'BARANGAY CLEARANCE'
      },
      {
        id: 'svc-residency',
        code: 'CR-02',
        name: 'Certificate of Residency',
        nameFilipino: 'Katunayan ng Paninirahan sa Barangay',
        category: 'Certification',
        fee: 0,
        processingDays: 1,
        description: 'Certifies that the applicant is a bonafide resident living in the specified Purok and address within Barangay Lumang Bayan.',
        descriptionFilipino: 'Nagpapatunay na ang indibidwal ay lehitimong naninirahan sa nasasakupang purok ng Barangay Lumang Bayan.',
        requirements: [
          { id: 'req-1', name: 'Valid ID with Address or Proof of Billing', isMandatory: true, sampleVerified: true, notes: 'Meralco/Water bill, Lease Contract, or Barangay ID' },
          { id: 'req-2', name: 'Purok Leader Certification / Endorsement', isMandatory: true, sampleVerified: true, notes: 'Signed by Purok Kagawad / Leader' }
        ],
        validPurposes: ['Proof of Address for Bank / Telco', 'School Enrollment', 'Court / Legal Requirement', 'Voter Registration Verification', 'Loan Application Requirement'],
        isOnlineEnabled: 1,
        certificateTitle: 'CERTIFICATE OF RESIDENCY'
      },
      {
        id: 'svc-indigency',
        code: 'CI-03',
        name: 'Certificate of Indigency',
        nameFilipino: 'Katunayan ng Katayuang Kapus-palad para sa Ayuda',
        category: 'Certification',
        fee: 0,
        processingDays: 1,
        description: 'Issued to qualified indigent families requesting financial, medical, funeral, or educational assistance from government agencies.',
        descriptionFilipino: 'Iginagawad sa mga pamilyang nangangailangan ng tulong-pinansyal, medikal, o scholarship mula sa gobyerno.',
        requirements: [
          { id: 'req-1', name: 'Valid ID of Applicant / Representative', isMandatory: true, sampleVerified: true, notes: 'Any valid government-issued ID' },
          { id: 'req-2', name: 'Endorsement from Purok Committee on Social Services', isMandatory: true, sampleVerified: true, notes: 'Assessment of low-income status' },
          { id: 'req-3', name: 'Supporting Document (Medical Bill, Hospital Abstract, etc.)', isMandatory: false, sampleVerified: true, notes: 'Hospital bill, prescription, funeral contract' }
        ],
        validPurposes: ['Medical Assistance (Malasakit Center / DOH / PCSO)', 'Financial Aid (DSWD AICS)', 'Educational Assistance / Scholarship', 'Public Attorney Office (PAO) Free Legal Services', 'Hospital Bill Discount'],
        isOnlineEnabled: 1,
        certificateTitle: 'CERTIFICATE OF INDIGENCY'
      },
      {
        id: 'svc-jobseeker',
        code: 'FTJ-04',
        name: 'First Time Jobseeker Certificate (RA 11261)',
        nameFilipino: 'Sertipikasyon sa ilalim ng First Time Jobseekers Act',
        category: 'Certification',
        fee: 0,
        processingDays: 1,
        description: 'Under Republic Act No. 11261, first-time jobseekers are exempted from fees for government-issued pre-employment documents.',
        descriptionFilipino: 'Alinsunod sa batas, libre ang mga dokumento para sa unang beses na maghahanap ng trabaho.',
        requirements: [
          { id: 'req-1', name: 'Signed Barangay Oath of Undertaking', isMandatory: true, sampleVerified: true, notes: 'Must be accomplished by the jobseeker' },
          { id: 'req-2', name: 'Transcript of Records, Diploma, or Certificate of Graduation', isMandatory: true, sampleVerified: true, notes: 'Proof of educational attainment' },
          { id: 'req-3', name: 'Birth Certificate (PSA copy)', isMandatory: true, sampleVerified: true, notes: 'Copy of PSA birth certificate' }
        ],
        validPurposes: ['Pre-employment Clearance Exemption (Police, NBI, Med Cert, PhilHealth)'],
        isOnlineEnabled: 1,
        certificateTitle: 'FIRST TIME JOBSEEKER CERTIFICATION'
      },
      {
        id: 'svc-business',
        code: 'BC-05',
        name: 'Barangay Business Clearance',
        nameFilipino: 'Pahintulot sa Pagnenegosyo sa Loob ng Barangay',
        category: 'Permit',
        fee: 0,
        processingDays: 2,
        description: 'Requirement for new business permit application or annual renewal with the City/Municipal Business Permits and Licensing Office (BPLO).',
        descriptionFilipino: 'Kailangan para sa pagkuha o pag-renew ng Mayor Permit para sa komersyal na establisyimento.',
        requirements: [
          { id: 'req-1', name: 'DTI Business Name Registration or SEC Certificate', isMandatory: true, sampleVerified: true, notes: 'Official business registration' },
          { id: 'req-2', name: 'Contract of Lease or Land Title', isMandatory: true, sampleVerified: true, notes: 'Proof of occupancy of business location' },
          { id: 'req-3', name: 'Storefront and Establishment Photo with Signage', isMandatory: true, sampleVerified: true, notes: 'Clear image of the business facade' }
        ],
        validPurposes: ['New Business Permit Application (Mayor Permit)', 'Annual Business Permit Renewal', 'BPLO Municipal Assessment'],
        isOnlineEnabled: 1,
        certificateTitle: 'BARANGAY BUSINESS CLEARANCE'
      }
    ];

    for (const svc of defaultServices) {
      insertService.run(
        svc.id,
        svc.code,
        svc.name,
        svc.nameFilipino,
        svc.category,
        svc.fee,
        svc.processingDays,
        svc.description,
        svc.descriptionFilipino,
        JSON.stringify(svc.requirements),
        JSON.stringify(svc.validPurposes),
        svc.isOnlineEnabled,
        svc.certificateTitle
      );
    }
  }

  // Seed default announcements if empty
  const annCountStmt = db.prepare('SELECT COUNT(*) as count FROM announcements');
  const { count: aCount } = annCountStmt.get() as { count: number };

  if (aCount === 0) {
    const insertAnn = db.prepare(`
      INSERT INTO announcements (id, title, body, category, is_pinned, author, author_role, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const now = new Date().toISOString();
    insertAnn.run(
      'ann-1',
      'Medical & Dental Mission at Barangay Covered Court',
      'All residents of Barangay Lumang Bayan are invited this coming Saturday from 8:00 AM to 3:00 PM for Free Medical Consultation, Tooth Extraction, Medicine Distribution, and Blood Pressure Screening. Please bring a valid ID.',
      'health',
      1,
      'Barangay Health Committee',
      'Committee on Health',
      now
    );

    insertAnn.run(
      'ann-2',
      'Payout Schedule: Social Pension for Indigent Senior Citizens',
      'Please be advised that Social Pension distribution from DSWD/MSWDO will take place at the Barangay Session Hall starting at 9:00 AM. Kindly bring your Senior Citizen ID (OSCA) and one photocopy.',
      'program',
      1,
      'Barangay Secretary',
      'Barangay Secretariat',
      now
    );

    insertAnn.run(
      'ann-3',
      'Advisory: Barangay Online Services & Certificate Requests',
      'Residents may now submit requests for Barangay Clearance, Certificate of Residency, Indigency, First Time Jobseeker Certificate, and Business Clearance directly through this portal and track application statuses in real time.',
      'advisory',
      0,
      'Portal Administrator',
      'System Administrator',
      now
    );
  }
}

seedDatabase();

// Express Application Setup
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

const SESSION_COOKIE_NAME = 'lumangbayan_sid';

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie || '';
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAge = 7 * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0'
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

// Helper to log audits
function logAudit(actorName: string, actorRole: string, action: string, target: string, details: string) {
  try {
    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (id, timestamp, actor_name, actor_role, action, target, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    insertAudit.run(`aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`, timeStr, actorName, actorRole, action, target, details);
  } catch (e) {
    console.error('Audit log error:', e);
  }
}

// Authentication Middleware
interface AuthenticatedRequest extends Request {
  authToken?: string;
  user?: {
    id: string;
    email: string;
    username: string;
    fullName: string;
    role: 'resident' | 'staff' | 'captain' | 'admin';
    phone: string;
    address: string;
    purok: string;
    voterStatus: string;
    yearsOfResidency: number;
  };
}

function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  let usedCookieAuth = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim();
  } else {
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE_NAME]) {
      token = cookies[SESSION_COOKIE_NAME];
      usedCookieAuth = true;
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  // CSRF check when relying on cookie auth on state-changing routes
  if (usedCookieAuth && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.headers.origin;
    const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
    const hasCustomHeader = Boolean(req.headers['x-requested-with']);
    let originMatches = false;
    if (origin && expectedHost) {
      try {
        originMatches = new URL(origin).host === expectedHost;
      } catch {}
    }
    if (!originMatches && !hasCustomHeader) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }
  }

  const sessionStmt = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?');
  const session = sessionStmt.get(token) as { user_id: string; expires_at: string } | undefined;

  if (!session || new Date(session.expires_at) < new Date()) {
    if (usedCookieAuth) clearSessionCookie(req, res);
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  const userStmt = db.prepare('SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency FROM users WHERE id = ?');
  const user = userStmt.get(session.user_id) as any;

  if (!user) {
    res.status(401).json({ error: 'User account not found.' });
    return;
  }

  req.authToken = token;
  req.user = {
    id: user.id,
    email: user.email,
    username: user.username,
    fullName: user.full_name,
    role: user.role,
    phone: user.phone,
    address: user.address,
    purok: user.purok,
    voterStatus: user.voter_status,
    yearsOfResidency: user.years_of_residency
  };

  next();
}

function adminOrStaffMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'staff' && req.user.role !== 'captain')) {
    res.status(403).json({ error: 'Access denied. Authorized barangay personnel only.' });
    return;
  }
  next();
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ==========================================
// API ROUTES
// ==========================================

// 1. AUTH ROUTES
app.post('/api/auth/register', (req: Request, res: Response) => {
  try {
    const { email, password, fullName, phone, purok, address, username, voterStatus } = req.body;

    if (!email || !password || !fullName || typeof email !== 'string' || typeof password !== 'string' || typeof fullName !== 'string') {
      res.status(400).json({ error: 'Full name, email, and password are required.' });
      return;
    }

    const cleanEmail = email.toLowerCase().trim();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    // Check if email already registered
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (existing) {
      res.status(400).json({ error: 'An account with this email address already exists. Please sign in instead.' });
      return;
    }

    const userId = `usr-res-${Date.now()}`;
    const cleanUsername = (typeof username === 'string' && username.trim()) ? username.trim().toLowerCase() : cleanEmail.split('@')[0];
    const hashedPassword = hashPassword(password);
    const now = new Date().toISOString();
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const resolvedPhone = (typeof phone === 'string' && phone.trim()) ? phone.trim() : '0900-000-0000';
    const resolvedAddress = (typeof address === 'string' && address.trim()) ? address.trim() : 'Sitio Matabang, Barangay Lumang Bayan, Abra de Ilog, Occidental Mindoro';
    const resolvedPurok = (typeof purok === 'string' && purok.trim()) ? purok.trim() : 'Sitio Matabang';
    const resolvedVoter = (typeof voterStatus === 'string' && voterStatus.trim()) ? voterStatus.trim() : 'Registered Voter';

    withTransaction(() => {
      // STRICT: Public registrations are ALWAYS resident role
      db.prepare(`
        INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
        VALUES (?, ?, ?, ?, ?, 'resident', ?, ?, ?, ?, 3, ?)
      `).run(
        userId,
        cleanEmail,
        cleanUsername,
        hashedPassword,
        fullName.trim(),
        resolvedPhone,
        resolvedAddress,
        resolvedPurok,
        resolvedVoter,
        now
      );

      db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
        token,
        userId,
        now,
        expiresAt
      );
    });

    const newUser = {
      id: userId,
      email: cleanEmail,
      username: cleanUsername,
      fullName: fullName.trim(),
      role: 'resident' as const,
      phone: resolvedPhone,
      address: resolvedAddress,
      purok: resolvedPurok,
      voterStatus: resolvedVoter,
      yearsOfResidency: 3
    };

    setSessionCookie(req, res, token);
    logAudit(newUser.fullName, 'resident', 'REGISTER', userId, 'Registered new resident account.');
    res.status(201).json({ user: newUser, token });
  } catch (err: any) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed. Please check your data and try again.' });
  }
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password || typeof identifier !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Please enter your email/username and password.' });
      return;
    }

    const cleanIdent = identifier.trim().toLowerCase();
    const user = db.prepare(`
      SELECT id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency
      FROM users
      WHERE LOWER(email) = ? OR LOWER(username) = ?
    `).get(cleanIdent, cleanIdent) as any;

    if (!user) {
      res.status(401).json({ error: 'Account not found. Please check your credentials or register.' });
      return;
    }

    if (!verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Incorrect password. Please try again or use Forgot Password.' });
      return;
    }

    // Create session token
    const token = randomBytes(32).toString('hex');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      token,
      user.id,
      now,
      expiresAt
    );

    const safeUser = {
      id: user.id,
      email: user.email,
      username: user.username,
      fullName: user.full_name,
      role: user.role,
      phone: user.phone,
      address: user.address,
      purok: user.purok,
      voterStatus: user.voter_status,
      yearsOfResidency: user.years_of_residency
    };

    setSessionCookie(req, res, token);
    logAudit(safeUser.fullName, safeUser.role, 'LOGIN', safeUser.id, `User signed in successfully.`);
    res.json({ user: safeUser, token });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login service encountered an issue. Please try again.' });
  }
});

app.post('/api/auth/logout', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    if (req.authToken) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
    }
    clearSessionCookie(req, res);
    if (req.user) {
      logAudit(req.user.fullName, req.user.role, 'LOGOUT', req.user.id, 'User signed out.');
    }
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    res.status(500).json({ error: 'Error during logout.' });
  }
});

app.post('/api/auth/forgot-password', (req: Request, res: Response) => {
  try {
    const { email, newPassword } = req.body;
    if (!email) {
      res.status(400).json({ error: 'Please provide your registered email address.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = db.prepare('SELECT id, full_name, email FROM users WHERE LOWER(email) = ?').get(cleanEmail) as any;

    if (!user) {
      res.status(404).json({ error: 'No account registered with this email address.' });
      return;
    }

    if (newPassword) {
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters long.' });
        return;
      }
      const newHash = hashPassword(newPassword);
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, user.id);
      logAudit(user.full_name, 'resident', 'PASSWORD_RESET', user.id, 'Password reset successfully.');
      res.json({ success: true, message: 'Your password has been updated successfully! You may now sign in.' });
    } else {
      // Verification check: email verified and ready to reset
      res.json({ success: true, verified: true, message: `Account verified for ${user.full_name}. Please enter your new password.` });
    }
  } catch (err) {
    res.status(500).json({ error: 'Password recovery error. Please try again.' });
  }
});

app.get('/api/auth/me', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});

app.put('/api/auth/profile', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { fullName, phone, address, purok, voterStatus, yearsOfResidency } = req.body;
    const userId = req.user!.id;

    db.prepare(`
      UPDATE users
      SET full_name = COALESCE(?, full_name),
          phone = COALESCE(?, phone),
          address = COALESCE(?, address),
          purok = COALESCE(?, purok),
          voter_status = COALESCE(?, voter_status),
          years_of_residency = COALESCE(?, years_of_residency)
      WHERE id = ?
    `).run(fullName, phone, address, purok, voterStatus, yearsOfResidency, userId);

    const updatedUser = db.prepare('SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency FROM users WHERE id = ?').get(userId) as any;

    const safeUser = {
      id: updatedUser.id,
      email: updatedUser.email,
      username: updatedUser.username,
      fullName: updatedUser.full_name,
      role: updatedUser.role,
      phone: updatedUser.phone,
      address: updatedUser.address,
      purok: updatedUser.purok,
      voterStatus: updatedUser.voter_status,
      yearsOfResidency: updatedUser.years_of_residency
    };

    logAudit(safeUser.fullName, safeUser.role, 'UPDATE_PROFILE', safeUser.id, 'Updated personal resident information.');
    res.json({ success: true, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// 2. SERVICES CATALOG ROUTES
app.get('/api/services', (_req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM services ORDER BY code ASC').all() as any[];
    const services = rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      nameFilipino: r.name_filipino,
      category: r.category,
      fee: r.fee,
      processingDays: r.processing_days,
      description: r.description,
      descriptionFilipino: r.description_filipino,
      requirements: JSON.parse(r.requirements_json || '[]'),
      validPurposes: JSON.parse(r.valid_purposes_json || '[]'),
      isOnlineEnabled: r.is_online_enabled === 1,
      certificateTitle: r.certificate_title
    }));
    res.json(services);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve service catalog.' });
  }
});

app.put('/api/services/:id', authMiddleware, adminOrStaffMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { fee, isOnlineEnabled, requirements } = req.body;

    const current = db.prepare('SELECT id FROM services WHERE id = ?').get(id);
    if (!current) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }

    if (fee !== undefined) {
      db.prepare('UPDATE services SET fee = ? WHERE id = ?').run(Math.max(0, fee), id);
    }
    if (isOnlineEnabled !== undefined) {
      db.prepare('UPDATE services SET is_online_enabled = ? WHERE id = ?').run(isOnlineEnabled ? 1 : 0, id);
    }
    if (requirements !== undefined) {
      db.prepare('UPDATE services SET requirements_json = ? WHERE id = ?').run(JSON.stringify(requirements), id);
    }

    logAudit(req.user!.fullName, req.user!.role, 'SERVICE_CONFIG', id, 'Updated service configuration/requirements.');
    res.json({ success: true, message: 'Service updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update service.' });
  }
});

// 3. REQUESTS ROUTES
const ALLOWED_ADMIN_STATUSES = [
  'Pending',
  'Processing',
  "Waiting for Captain's Signature",
  'Approved',
  'Declined',
  'Completed'
] as const;

function normalizeStatusInput(status: string): string {
  const s = (status || '').trim();
  if (s === 'Waiting for Captain Approval') return "Waiting for Captain's Signature";
  if (s === 'Rejected') return 'Declined';
  if (s === 'Ready for Pickup') return 'Completed';
  return s;
}

function formatTimelineTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso;
  }
}

function getRequestHistoryRows(requestId: string) {
  const rows = db.prepare(`
    SELECT id, request_id, previous_status, new_status, reason, notes, changed_by_user_id, changed_by_name, changed_by_role, changed_at
    FROM request_history
    WHERE request_id = ?
    ORDER BY changed_at ASC, rowid ASC
  `).all(requestId) as any[];

  return rows.map((h) => ({
    id: h.id,
    requestId: h.request_id,
    previousStatus: h.previous_status || null,
    newStatus: h.new_status,
    reason: h.reason || null,
    notes: h.notes || '',
    changedByUserId: h.changed_by_user_id || null,
    changedByName: h.changed_by_name,
    changedByRole: h.changed_by_role,
    changedAt: h.changed_at
  }));
}

function mapRequestRow(r: any) {
  const historyRows = getRequestHistoryRows(r.id);
  const timelineFromHistory = historyRows.map((h) => ({
    title: h.previousStatus ? `Status: ${h.newStatus}` : 'Application Submitted Online',
    description: h.notes || (h.reason ? `Reason: ${h.reason}` : `Status updated to ${h.newStatus}.`),
    timestamp: formatTimelineTimestamp(h.changedAt),
    actor: `${h.changedByName}${h.changedByRole ? ` (${String(h.changedByRole).toUpperCase()})` : ''}`,
    previousStatus: h.previousStatus,
    newStatus: h.newStatus,
    reason: h.reason,
    changedAt: h.changedAt
  }));

  return {
    id: r.id,
    referenceNumber: r.reference_number,
    residentId: r.resident_id,
    residentName: r.resident_name,
    residentEmail: r.resident_email,
    residentPhone: r.resident_phone,
    residentAddress: r.resident_address,
    residentPurok: r.resident_purok,
    residentDob: r.resident_dob || '',
    residentAge: r.resident_age ?? null,
    residentGender: r.resident_gender || '',
    residentCivilStatus: r.resident_civil_status || '',
    residentYearsResidency: r.resident_years_residency || '',
    residentVoterStatus: r.resident_voter_status || '',
    residentHouseholdRole: r.resident_household_role || '',
    serviceId: r.service_id,
    serviceName: r.service_name,
    purpose: r.purpose,
    customDetails: r.custom_details || '',
    status: r.status,
    fee: r.fee || 0,
    orNumber: r.or_number,
    certificateNumber: r.certificate_number,
    submittedDocuments: JSON.parse(r.submitted_documents_json || '[]'),
    assignedStaff: r.assigned_staff,
    adminNote: r.admin_note,
    captainRemarks: r.captain_remarks,
    pickupDate: r.pickup_date,
    declineReason: r.decline_reason,
    declinedAt: r.declined_at,
    cancelledAt: r.cancelled_at,
    cancellationReason: r.cancellation_reason,
    lastActionBy: r.last_action_by,
    lastActionByUserId: r.last_action_by_user_id || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    approvedAt: r.approved_at,
    completedAt: r.completed_at,
    history: historyRows,
    timeline: timelineFromHistory.length > 0 ? timelineFromHistory : JSON.parse(r.timeline_json || '[]')
  };
}

function createNotification(params: {
  userId: string;
  requestId?: string;
  referenceNumber?: string;
  title: string;
  message: string;
  type: string;
}) {
  try {
    if (!params.userId) return;
    db.prepare(`
      INSERT INTO notifications (id, user_id, request_id, reference_number, title, message, type, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      params.userId,
      params.requestId || null,
      params.referenceNumber || null,
      params.title,
      params.message,
      params.type,
      new Date().toISOString()
    );
  } catch (e) {
    console.error('Notification insert error:', e);
  }
}

app.get('/api/requests', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    let rows: any[];

    if (user.role === 'resident') {
      // Resident ONLY sees their own requests
      rows = db.prepare('SELECT * FROM requests WHERE resident_id = ? OR LOWER(resident_email) = ? ORDER BY created_at DESC').all(user.id, user.email.toLowerCase()) as any[];
    } else {
      // Staff, Captain, Admin see all requests
      rows = db.prepare('SELECT * FROM requests ORDER BY created_at DESC').all() as any[];
    }

    res.json(rows.map(mapRequestRow));
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve requests.' });
  }
});

app.get('/api/requests/:id/history', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const reqRow = db.prepare('SELECT id, reference_number, resident_id, resident_email, status FROM requests WHERE id = ?').get(id) as any;
    if (!reqRow) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    const user = req.user!;
    if (user.role === 'resident') {
      const isOwner =
        reqRow.resident_id === user.id ||
        (reqRow.resident_email && user.email && reqRow.resident_email.toLowerCase() === user.email.toLowerCase());
      if (!isOwner) {
        res.status(403).json({ error: 'Access denied. You may only view history for your own requests.' });
        return;
      }
    }

    const history = getRequestHistoryRows(id);
    res.json({
      requestId: reqRow.id,
      referenceNumber: reqRow.reference_number,
      status: reqRow.status,
      history
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve request history.' });
  }
});

app.post('/api/requests', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const {
      serviceId,
      serviceName,
      purpose,
      customDetails,
      fee,
      submittedDocuments,
      residentName,
      residentPhone,
      residentAddress,
      residentPurok,
      residentDob,
      residentAge,
      residentGender,
      residentCivilStatus,
      residentYearsResidency,
      residentVoterStatus,
      residentHouseholdRole
    } = req.body;

    if (!serviceId || !serviceName || !purpose || typeof purpose !== 'string' || !purpose.trim()) {
      res.status(400).json({ error: 'Service and purpose are required.' });
      return;
    }

    // Validate foreign key reference against services table
    const serviceRow = db.prepare('SELECT id, name, fee FROM services WHERE id = ?').get(serviceId) as any;
    if (!serviceRow) {
      res.status(400).json({ error: 'Selected barangay service does not exist.' });
      return;
    }

    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const refNumber = `LB-2026-${randomSuffix}`;
    const requestId = `req-${Date.now()}`;
    const now = new Date().toISOString();
    const displayTimestamp = formatTimelineTimestamp(now);

    const resolvedName = (typeof residentName === 'string' && residentName.trim()) ? residentName.trim() : user.fullName;
    const resolvedPhone = (typeof residentPhone === 'string' && residentPhone.trim()) ? residentPhone.trim() : user.phone;
    const resolvedAddress = (typeof residentAddress === 'string' && residentAddress.trim()) ? residentAddress.trim() : user.address;
    const resolvedPurok = (typeof residentPurok === 'string' && residentPurok.trim()) ? residentPurok.trim() : user.purok;
    const parsedAge = residentAge !== undefined && residentAge !== null && residentAge !== '' ? Number(residentAge) : null;
    const initialNote = `Submitted for ${serviceName} (${purpose.trim()}). Awaiting initial review by the Barangay Administrator.`;

    const timeline = [
      {
        title: 'Application Submitted Online',
        description: initialNote,
        timestamp: displayTimestamp,
        actor: resolvedName
      }
    ];

    withTransaction(() => {
      db.prepare(`
        INSERT INTO requests (
          id, reference_number, resident_id, resident_name, resident_email, resident_phone,
          resident_address, resident_purok, resident_dob, resident_age, resident_gender,
          resident_civil_status, resident_years_residency, resident_voter_status, resident_household_role,
          service_id, service_name, purpose, custom_details,
          status, fee, submitted_documents_json, last_action_by, last_action_by_user_id, created_at, updated_at, timeline_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        requestId,
        refNumber,
        user.id,
        resolvedName,
        user.email,
        resolvedPhone,
        resolvedAddress,
        resolvedPurok,
        residentDob || null,
        Number.isFinite(parsedAge) ? parsedAge : null,
        residentGender || null,
        residentCivilStatus || null,
        residentYearsResidency !== undefined && residentYearsResidency !== null ? String(residentYearsResidency) : String(user.yearsOfResidency || ''),
        residentVoterStatus || user.voterStatus || null,
        residentHouseholdRole || null,
        serviceRow.id,
        serviceName,
        purpose.trim(),
        customDetails || '',
        typeof fee === 'number' && fee >= 0 ? fee : (serviceRow.fee || 0),
        JSON.stringify(submittedDocuments || []),
        resolvedName,
        user.id,
        now,
        now,
        JSON.stringify(timeline)
      );

      db.prepare(`
        INSERT INTO request_history (
          id, request_id, previous_status, new_status, reason, notes,
          changed_by_user_id, changed_by_name, changed_by_role, changed_at
        ) VALUES (?, ?, NULL, 'Pending', NULL, ?, ?, ?, ?, ?)
      `).run(
        `hist-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        requestId,
        initialNote,
        user.id,
        resolvedName,
        user.role,
        now
      );

      createNotification({
        userId: user.id,
        requestId,
        referenceNumber: refNumber,
        title: `Request ${refNumber} Submitted`,
        message: `Your ${serviceName} application has been recorded with Pending status.`,
        type: 'pending'
      });
    });

    logAudit(user.fullName, user.role, 'NEW_REQUEST', refNumber, `Submitted ${serviceName} request.`);

    const createdRow = db.prepare('SELECT * FROM requests WHERE id = ?').get(requestId);
    res.status(201).json(mapRequestRow(createdRow));
  } catch (err: any) {
    console.error('Request creation error:', err);
    res.status(500).json({ error: 'Failed to submit application. Please try again.' });
  }
});

// Resident voluntarily cancels their own Pending or Processing request
app.post('/api/requests/:id/cancel', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    const reqRow = db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as any;
    if (!reqRow) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    const isOwner =
      reqRow.resident_id === req.user!.id ||
      (reqRow.resident_email && req.user!.email && reqRow.resident_email.toLowerCase() === req.user!.email.toLowerCase());

    if (!isOwner) {
      res.status(403).json({ error: 'Access denied. You may only cancel your own requests.' });
      return;
    }

    if (reqRow.status !== 'Pending' && reqRow.status !== 'Processing') {
      res.status(400).json({ error: 'Only Pending or Processing requests can be cancelled.' });
      return;
    }

    const now = new Date().toISOString();
    const displayTimestamp = formatTimelineTimestamp(now);
    const historyNote = reason
      ? `Request voluntarily cancelled by resident. Reason: ${reason}`
      : 'Request voluntarily cancelled by resident.';

    const currentTimeline = JSON.parse(reqRow.timeline_json || '[]');
    currentTimeline.push({
      title: 'Status: Cancelled',
      description: historyNote,
      timestamp: displayTimestamp,
      actor: req.user!.fullName
    });

    withTransaction(() => {
      db.prepare(`
        UPDATE requests
        SET status = 'Cancelled',
            cancelled_at = ?,
            cancellation_reason = ?,
            last_action_by = ?,
            last_action_by_user_id = ?,
            updated_at = ?,
            timeline_json = ?
        WHERE id = ?
      `).run(
        now,
        reason || null,
        req.user!.fullName,
        req.user!.id,
        now,
        JSON.stringify(currentTimeline),
        id
      );

      db.prepare(`
        INSERT INTO request_history (
          id, request_id, previous_status, new_status, reason, notes,
          changed_by_user_id, changed_by_name, changed_by_role, changed_at
        ) VALUES (?, ?, ?, 'Cancelled', ?, ?, ?, ?, ?, ?)
      `).run(
        `hist-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        id,
        reqRow.status,
        reason || null,
        historyNote,
        req.user!.id,
        req.user!.fullName,
        req.user!.role,
        now
      );

      createNotification({
        userId: reqRow.resident_id,
        requestId: reqRow.id,
        referenceNumber: reqRow.reference_number,
        title: `Request ${reqRow.reference_number} Cancelled`,
        message: reason
          ? `Your ${reqRow.service_name} request was cancelled. Reason: ${reason}`
          : `Your ${reqRow.service_name} request was cancelled and preserved in your history.`,
        type: 'cancelled'
      });
    });

    logAudit(
      req.user!.fullName,
      req.user!.role,
      'CANCEL_REQUEST',
      reqRow.reference_number,
      reason ? `Cancelled request. Reason: ${reason}` : 'Cancelled request.'
    );

    const updatedRow = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
    res.json({
      success: true,
      message: 'Your request has been cancelled and preserved in your request history.',
      request: mapRequestRow(updatedRow)
    });
  } catch (err) {
    console.error('Cancel request error:', err);
    res.status(500).json({ error: 'Failed to cancel request.' });
  }
});

// Update request status (Staff, Captain, Admin ONLY)
app.patch('/api/requests/:id/status', authMiddleware, adminOrStaffMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { status, adminNote, captainRemarks, declineReason, orNumber, pickupDate, certificateNumber } = req.body;

    const finalStatus = normalizeStatusInput(status);
    if (!ALLOWED_ADMIN_STATUSES.includes(finalStatus as any)) {
      res.status(400).json({ error: `Invalid application status: ${status || '(empty)'}` });
      return;
    }

    const reqRow = db.prepare('SELECT * FROM requests WHERE id = ?').get(id) as any;
    if (!reqRow) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    if (reqRow.status === 'Cancelled') {
      res.status(400).json({ error: 'Cancelled requests cannot be modified.' });
      return;
    }

    let trimmedDeclineReason = '';
    if (finalStatus === 'Declined') {
      if (reqRow.status !== 'Pending' && reqRow.status !== 'Processing') {
        res.status(400).json({ error: 'Only Pending or Processing applications can be declined.' });
        return;
      }
      trimmedDeclineReason = String(declineReason ?? adminNote ?? '').trim();
      if (!trimmedDeclineReason) {
        res.status(400).json({ error: 'A decline reason is required when declining an application.' });
        return;
      }
    }

    const currentTimeline = JSON.parse(reqRow.timeline_json || '[]');
    const now = new Date().toISOString();
    const displayTimestamp = formatTimelineTimestamp(now);

    const timelineDescription =
      finalStatus === 'Declined'
        ? `Application declined by ${req.user!.fullName}. Reason: ${trimmedDeclineReason}`
        : (adminNote || captainRemarks || `Updated to ${finalStatus} by ${req.user!.fullName} (${req.user!.role.toUpperCase()})`);

    currentTimeline.push({
      title: `Status: ${finalStatus}`,
      description: timelineDescription,
      timestamp: displayTimestamp,
      actor: req.user!.fullName
    });

    const isApproved = finalStatus === 'Approved';
    const isCompleted = finalStatus === 'Completed';
    const isDeclined = finalStatus === 'Declined';
    const certNum =
      certificateNumber ||
      (isApproved || isCompleted
        ? (reqRow.certificate_number || `BC-2026-${Math.floor(1000 + Math.random() * 9000)}`)
        : reqRow.certificate_number);

    let notifTitle = `Request ${reqRow.reference_number}: ${finalStatus}`;
    let notifMsg = `Your ${reqRow.service_name} request status has been updated to "${finalStatus}".`;
    if (finalStatus === 'Declined') {
      notifTitle = `Request ${reqRow.reference_number} Declined`;
      notifMsg = `Your ${reqRow.service_name} application was declined. Reason: ${trimmedDeclineReason}`;
    } else if (finalStatus === 'Approved') {
      notifTitle = `Request ${reqRow.reference_number} Approved`;
      notifMsg = `Your ${reqRow.service_name} application has been approved. You can now view your certificate preview.`;
    } else if (finalStatus === 'Completed') {
      notifTitle = `Document Ready for Claiming (${reqRow.reference_number})`;
      notifMsg = `Your ${reqRow.service_name} document has been prepared and is ready for claiming at Barangay Hall.`;
    } else if (finalStatus === "Waiting for Captain's Signature") {
      notifMsg = `Your ${reqRow.service_name} request is waiting for the Barangay Captain's signature.`;
    } else if (finalStatus === 'Processing') {
      notifMsg = `Your ${reqRow.service_name} request is currently being reviewed by the Barangay Administrator.`;
    }

    withTransaction(() => {
      db.prepare(`
        UPDATE requests
        SET status = ?,
            admin_note = COALESCE(?, admin_note),
            captain_remarks = COALESCE(?, captain_remarks),
            or_number = COALESCE(?, or_number),
            pickup_date = COALESCE(?, pickup_date),
            certificate_number = ?,
            decline_reason = CASE WHEN ? THEN ? ELSE decline_reason END,
            declined_at = CASE WHEN ? THEN ? ELSE declined_at END,
            last_action_by = ?,
            last_action_by_user_id = ?,
            updated_at = ?,
            approved_at = CASE WHEN ? THEN ? ELSE approved_at END,
            completed_at = CASE WHEN ? THEN ? ELSE completed_at END,
            timeline_json = ?
        WHERE id = ?
      `).run(
        finalStatus,
        isDeclined ? trimmedDeclineReason : (adminNote !== undefined ? adminNote : null),
        captainRemarks !== undefined ? captainRemarks : null,
        orNumber !== undefined ? orNumber : null,
        pickupDate !== undefined ? pickupDate : null,
        certNum || null,
        isDeclined ? 1 : 0,
        trimmedDeclineReason || null,
        isDeclined ? 1 : 0,
        now,
        req.user!.fullName,
        req.user!.id,
        now,
        isApproved ? 1 : 0,
        now,
        isCompleted ? 1 : 0,
        now,
        JSON.stringify(currentTimeline),
        id
      );

      db.prepare(`
        INSERT INTO request_history (
          id, request_id, previous_status, new_status, reason, notes,
          changed_by_user_id, changed_by_name, changed_by_role, changed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `hist-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        id,
        reqRow.status,
        finalStatus,
        isDeclined ? trimmedDeclineReason : null,
        timelineDescription,
        req.user!.id,
        req.user!.fullName,
        req.user!.role,
        now
      );

      createNotification({
        userId: reqRow.resident_id,
        requestId: reqRow.id,
        referenceNumber: reqRow.reference_number,
        title: notifTitle,
        message: notifMsg,
        type: finalStatus.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      });
    });

    logAudit(
      req.user!.fullName,
      req.user!.role,
      'STATUS_UPDATE',
      reqRow.reference_number,
      finalStatus === 'Declined' ? `Declined request. Reason: ${trimmedDeclineReason}` : `Moved status to ${finalStatus}.`
    );

    const updatedRow = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
    res.json({
      success: true,
      message: `Request status updated to ${finalStatus}.`,
      certificateNumber: certNum,
      request: mapRequestRow(updatedRow)
    });
  } catch (err) {
    console.error('Status update error:', err);
    res.status(500).json({ error: 'Failed to update request status.' });
  }
});

// NOTIFICATIONS ROUTES
app.get('/api/notifications', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user!.id) as any[];
    res.json(
      rows.map((n) => ({
        id: n.id,
        userId: n.user_id,
        requestId: n.request_id,
        referenceNumber: n.reference_number,
        title: n.title,
        message: n.message,
        type: n.type,
        isRead: n.is_read === 1,
        createdAt: n.created_at
      }))
    );
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve notifications.' });
  }
});

app.patch('/api/notifications/:id/read', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

app.patch('/api/notifications/read-all', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to mark notifications as read.' });
  }
});

// 4. ANNOUNCEMENTS ROUTES
app.get('/api/announcements', (_req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM announcements ORDER BY is_pinned DESC, created_at DESC').all() as any[];
    const announcements = rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      category: r.category,
      isPinned: r.is_pinned === 1,
      author: r.author,
      authorRole: r.author_role,
      createdAt: r.created_at
    }));
    res.json(announcements);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve announcements.' });
  }
});

app.post('/api/announcements', authMiddleware, adminOrStaffMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { title, body, category } = req.body;
    if (!title || !body) {
      res.status(400).json({ error: 'Title and body are required.' });
      return;
    }

    const annId = `ann-${Date.now()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO announcements (id, title, body, category, is_pinned, author, author_role, author_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `).run(
      annId,
      title.trim(),
      body.trim(),
      category || 'advisory',
      req.user!.fullName,
      req.user!.role === 'admin' ? 'Portal Administrator' : 'Barangay Official',
      req.user!.id,
      now,
      now
    );

    logAudit(req.user!.fullName, req.user!.role, 'PUBLISH_ANNOUNCEMENT', annId, `Published: ${title}`);
    res.status(201).json({
      id: annId,
      title: title.trim(),
      body: body.trim(),
      category: category || 'advisory',
      isPinned: false,
      author: req.user!.fullName,
      authorRole: req.user!.role === 'admin' ? 'Portal Administrator' : 'Barangay Official',
      authorId: req.user!.id,
      createdAt: now
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create announcement.' });
  }
});

app.delete('/api/announcements/:id', authMiddleware, adminOrStaffMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
    logAudit(req.user!.fullName, req.user!.role, 'DELETE_ANNOUNCEMENT', id, 'Deleted announcement.');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete announcement.' });
  }
});

app.patch('/api/announcements/:id/pin', authMiddleware, adminOrStaffMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const now = new Date().toISOString();
    db.prepare('UPDATE announcements SET is_pinned = CASE WHEN is_pinned = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?').run(now, id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to toggle pin.' });
  }
});

// 5. COMMUNITY CONCERNS
app.get('/api/concerns', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    let rows: any[];
    if (user.role === 'resident') {
      rows = db.prepare('SELECT * FROM concerns WHERE resident_id = ? ORDER BY created_at DESC').all(user.id) as any[];
    } else {
      rows = db.prepare('SELECT * FROM concerns ORDER BY created_at DESC').all() as any[];
    }

    const concerns = rows.map((r) => ({
      id: r.id,
      referenceNumber: r.reference_number,
      residentId: r.resident_id,
      residentName: r.resident_name,
      residentPhone: r.resident_phone,
      purok: r.purok,
      category: r.category,
      subject: r.subject,
      description: r.description,
      isUrgent: r.is_urgent === 1,
      status: r.status,
      adminResponse: r.admin_response,
      createdAt: r.created_at
    }));
    res.json(concerns);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve concerns.' });
  }
});

app.post('/api/concerns', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const { category, subject, description, isUrgent } = req.body;

    if (!subject || !description) {
      res.status(400).json({ error: 'Subject and description are required.' });
      return;
    }

    const conId = `con-${Date.now()}`;
    const refNumber = `CON-2026-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO concerns (id, reference_number, resident_id, resident_name, resident_phone, purok, category, subject, description, is_urgent, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Under Review', ?)
    `).run(
      conId,
      refNumber,
      user.id,
      user.fullName,
      user.phone,
      user.purok,
      category || 'inquiry',
      subject.trim(),
      description.trim(),
      isUrgent ? 1 : 0,
      now
    );

    logAudit(user.fullName, user.role, 'SUBMIT_CONCERN', refNumber, subject);
    res.status(201).json({ id: conId, referenceNumber: refNumber, success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to submit concern.' });
  }
});

// 6. ADMIN RESIDENTS & AUDIT LOGS
app.get('/api/admin/residents', authMiddleware, adminOrStaffMiddleware, (_req: Request, res: Response) => {
  try {
    const rows = db.prepare(`
      SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at
      FROM users
      WHERE role = 'resident'
      ORDER BY created_at DESC
    `).all() as any[];

    const residents = rows.map((r) => ({
      id: r.id,
      email: r.email,
      username: r.username,
      fullName: r.full_name,
      role: r.role,
      phone: r.phone,
      address: r.address,
      purok: r.purok,
      voterStatus: r.voter_status,
      yearsOfResidency: r.years_of_residency,
      createdAt: r.created_at
    }));
    res.json(residents);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve resident accounts.' });
  }
});

app.post('/api/admin/residents', authMiddleware, adminOrStaffMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const { fullName, email, phone, address, purok, voterStatus, yearsOfResidency, password } = req.body;
    if (!fullName || !email) {
      res.status(400).json({ error: 'Full name and email are required.' });
      return;
    }

    const cleanEmail = email.toLowerCase().trim();
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (existing) {
      res.status(400).json({ error: 'A resident account with this email already exists.' });
      return;
    }

    const userId = `usr-res-${Date.now()}`;
    const now = new Date().toISOString();
    const pwd = typeof password === 'string' && password.length >= 6 ? password : 'ResidentPass123!';

    db.prepare(`
      INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
      VALUES (?, ?, ?, ?, ?, 'resident', ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      cleanEmail,
      cleanEmail.split('@')[0],
      hashPassword(pwd),
      fullName.trim(),
      (phone || '0900-000-0000').trim(),
      (address || 'Sitio Matabang, Barangay Lumang Bayan, Abra de Ilog, Occidental Mindoro').trim(),
      purok || 'Purok 1',
      voterStatus || 'Registered Voter',
      Number(yearsOfResidency) || 3,
      now
    );

    logAudit(req.user!.fullName, req.user!.role, 'ADD_RESIDENT', cleanEmail, `Registered resident ${fullName.trim()} from Admin Directory.`);

    res.status(201).json({
      id: userId,
      email: cleanEmail,
      username: cleanEmail.split('@')[0],
      fullName: fullName.trim(),
      role: 'resident',
      phone: (phone || '0900-000-0000').trim(),
      address: (address || 'Sitio Matabang, Barangay Lumang Bayan, Abra de Ilog, Occidental Mindoro').trim(),
      purok: purok || 'Purok 1',
      voterStatus: voterStatus || 'Registered Voter',
      yearsOfResidency: Number(yearsOfResidency) || 3,
      createdAt: now
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register resident account.' });
  }
});

app.get('/api/admin/audit-logs', authMiddleware, adminOrStaffMiddleware, (_req: Request, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM audit_logs ORDER BY rowid DESC LIMIT 100').all() as any[];
    const logs = rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      target: r.target,
      details: r.details
    }));
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve audit logs.' });
  }
});

app.get('/api/admin/database-stats', authMiddleware, adminOrStaffMiddleware, (_req: Request, res: Response) => {
  try {
    const countOf = (tbl: string) => Number((db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get() as any)?.cnt || 0);
    const fkEnabled = Number((db.prepare('PRAGMA foreign_keys').get() as any)?.foreign_keys || 0) === 1;
    const fkViolations = db.prepare('PRAGMA foreign_key_check').all() as any[];

    res.json({
      engine: 'SQLite (node:sqlite)',
      foreignKeysEnabled: fkEnabled,
      foreignKeyIntegrityOk: fkViolations.length === 0,
      tables: {
        users: countOf('users'),
        requests: countOf('requests'),
        request_history: countOf('request_history'),
        announcements: countOf('announcements'),
        notifications: countOf('notifications'),
        services: countOf('services')
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to inspect database metrics.' });
  }
});

// Reference code lookup (Public track — zero PII exposed)
app.get('/api/track/:ref', (req: Request, res: Response) => {
  try {
    const { ref } = req.params;
    const reqRow = db.prepare('SELECT id, reference_number, service_name, status, created_at, updated_at, timeline_json, pickup_date, admin_note, decline_reason, declined_at, cancelled_at, cancellation_reason, approved_at, completed_at, last_action_by, certificate_number FROM requests WHERE LOWER(reference_number) = ?').get(ref.toLowerCase().trim()) as any;

    if (!reqRow) {
      res.status(404).json({ error: 'No application found matching the provided Reference Number.' });
      return;
    }

    const historyRows = getRequestHistoryRows(reqRow.id);
    const timeline = historyRows.length > 0
      ? historyRows.map((h) => ({
          title: h.previousStatus ? `Status: ${h.newStatus}` : 'Application Submitted Online',
          description: h.notes || (h.reason ? `Reason: ${h.reason}` : `Status updated to ${h.newStatus}.`),
          timestamp: formatTimelineTimestamp(h.changedAt),
          actor: h.changedByName
        }))
      : JSON.parse(reqRow.timeline_json || '[]');

    res.json({
      referenceNumber: reqRow.reference_number,
      serviceName: reqRow.service_name,
      status: reqRow.status,
      createdAt: reqRow.created_at,
      updatedAt: reqRow.updated_at,
      pickupDate: reqRow.pickup_date,
      adminNote: reqRow.admin_note,
      declineReason: reqRow.decline_reason,
      declinedAt: reqRow.declined_at,
      cancelledAt: reqRow.cancelled_at,
      cancellationReason: reqRow.cancellation_reason,
      approvedAt: reqRow.approved_at,
      completedAt: reqRow.completed_at,
      lastActionBy: reqRow.last_action_by,
      certificateNumber: reqRow.certificate_number,
      timeline
    });
  } catch (err) {
    res.status(500).json({ error: 'Tracking service error.' });
  }
});

// Mount Vite or serve static
async function startServer() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Barangay Lumang Bayan Portal Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
