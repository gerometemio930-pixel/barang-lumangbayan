-- ============================================================================
-- BARANGAY LUMANG BAYAN ONLINE SERVICES PORTAL - MYSQL / MARIADB SCHEMA
-- Compatible with XAMPP (phpMyAdmin) & InfinityFree MySQL Hosting
-- ============================================================================
-- HOW TO IMPORT:
--   1. In phpMyAdmin (XAMPP or InfinityFree), click your target database
--      (on XAMPP, create a database named `lumang_bayan_db` first).
--   2. Open the "Import" tab, choose this `schema.sql` file, and click "Go".
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
SET FOREIGN_KEY_CHECKS = 1;

-- 1. USERS TABLE (Residents & Authorized Barangay Officials)
CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `username` VARCHAR(100) DEFAULT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `full_name` VARCHAR(191) NOT NULL,
  `role` ENUM('resident', 'staff', 'captain', 'admin') NOT NULL DEFAULT 'resident',
  `phone` VARCHAR(50) DEFAULT NULL,
  `address` TEXT DEFAULT NULL,
  `purok` VARCHAR(100) DEFAULT NULL,
  `voter_status` VARCHAR(100) DEFAULT 'Registered Voter',
  `years_of_residency` INT DEFAULT 3,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_users_email` (`email`),
  KEY `idx_users_username` (`username`),
  KEY `idx_users_role` (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. SESSIONS TABLE (Persistent Server-Side Login Tokens)
CREATE TABLE IF NOT EXISTS `sessions` (
  `token` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `expires_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`token`),
  KEY `idx_sessions_user_id` (`user_id`),
  CONSTRAINT `fk_sessions_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. SERVICES CATALOG TABLE
CREATE TABLE IF NOT EXISTS `services` (
  `id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `name_filipino` VARCHAR(191) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `fee` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  `processing_days` INT NOT NULL DEFAULT 1,
  `description` TEXT DEFAULT NULL,
  `description_filipino` TEXT DEFAULT NULL,
  `requirements_json` LONGTEXT NOT NULL,
  `valid_purposes_json` LONGTEXT NOT NULL,
  `is_online_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `certificate_title` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. REQUESTS TABLE (Submitted Certificate & Clearance Applications)
CREATE TABLE IF NOT EXISTS `requests` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `resident_id` VARCHAR(64) NOT NULL,
  `resident_name` VARCHAR(191) NOT NULL,
  `resident_email` VARCHAR(191) NOT NULL,
  `resident_phone` VARCHAR(50) NOT NULL,
  `resident_address` TEXT NOT NULL,
  `resident_purok` VARCHAR(100) NOT NULL,
  `resident_dob` VARCHAR(40) DEFAULT NULL,
  `resident_age` INT DEFAULT NULL,
  `resident_gender` VARCHAR(40) DEFAULT NULL,
  `resident_civil_status` VARCHAR(40) DEFAULT NULL,
  `resident_years_residency` VARCHAR(64) DEFAULT NULL,
  `resident_voter_status` VARCHAR(100) DEFAULT NULL,
  `resident_household_role` VARCHAR(100) DEFAULT NULL,
  `service_id` VARCHAR(64) NOT NULL,
  `service_name` VARCHAR(191) NOT NULL,
  `purpose` VARCHAR(255) NOT NULL,
  `custom_details` TEXT DEFAULT NULL,
  `status` ENUM('Pending', 'Processing', 'Waiting for Captain''s Signature', 'Approved', 'Declined', 'Cancelled', 'Completed') NOT NULL DEFAULT 'Pending',
  `fee` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  `or_number` VARCHAR(64) DEFAULT NULL,
  `certificate_number` VARCHAR(64) DEFAULT NULL,
  `submitted_documents_json` LONGTEXT NOT NULL,
  `assigned_staff` VARCHAR(191) DEFAULT NULL,
  `admin_note` TEXT DEFAULT NULL,
  `captain_remarks` TEXT DEFAULT NULL,
  `pickup_date` VARCHAR(64) DEFAULT NULL,
  `decline_reason` TEXT DEFAULT NULL,
  `declined_at` VARCHAR(40) DEFAULT NULL,
  `cancelled_at` VARCHAR(40) DEFAULT NULL,
  `cancellation_reason` TEXT DEFAULT NULL,
  `last_action_by` VARCHAR(191) DEFAULT NULL,
  `last_action_by_user_id` VARCHAR(64) DEFAULT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) NOT NULL,
  `approved_at` VARCHAR(40) DEFAULT NULL,
  `completed_at` VARCHAR(40) DEFAULT NULL,
  `timeline_json` LONGTEXT NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_requests_ref` (`reference_number`),
  KEY `idx_requests_resident_id` (`resident_id`),
  KEY `idx_requests_service_id` (`service_id`),
  KEY `idx_requests_status` (`status`),
  KEY `idx_requests_created_at` (`created_at`),
  CONSTRAINT `fk_requests_resident`
    FOREIGN KEY (`resident_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_requests_service`
    FOREIGN KEY (`service_id`) REFERENCES `services` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_requests_last_actor`
    FOREIGN KEY (`last_action_by_user_id`) REFERENCES `users` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. REQUEST_HISTORY TABLE (Complete Status & Reason Timeline per Request)
CREATE TABLE IF NOT EXISTS `request_history` (
  `id` VARCHAR(64) NOT NULL,
  `request_id` VARCHAR(64) NOT NULL,
  `previous_status` VARCHAR(64) DEFAULT NULL,
  `new_status` ENUM('Pending', 'Processing', 'Waiting for Captain''s Signature', 'Approved', 'Declined', 'Cancelled', 'Completed') NOT NULL,
  `reason` TEXT DEFAULT NULL,
  `notes` TEXT DEFAULT NULL,
  `changed_by_user_id` VARCHAR(64) DEFAULT NULL,
  `changed_by_name` VARCHAR(191) NOT NULL,
  `changed_by_role` VARCHAR(40) NOT NULL,
  `changed_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_req_history_request` (`request_id`, `changed_at`),
  CONSTRAINT `fk_history_request`
    FOREIGN KEY (`request_id`) REFERENCES `requests` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_history_actor`
    FOREIGN KEY (`changed_by_user_id`) REFERENCES `users` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. ANNOUNCEMENTS TABLE
CREATE TABLE IF NOT EXISTS `announcements` (
  `id` VARCHAR(64) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `body` TEXT NOT NULL,
  `category` VARCHAR(64) NOT NULL DEFAULT 'advisory',
  `is_pinned` TINYINT(1) NOT NULL DEFAULT 0,
  `author` VARCHAR(191) NOT NULL,
  `author_role` VARCHAR(100) NOT NULL,
  `author_id` VARCHAR(64) DEFAULT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  `updated_at` VARCHAR(40) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_announcements_pinned_created` (`is_pinned`, `created_at`),
  CONSTRAINT `fk_announcements_author`
    FOREIGN KEY (`author_id`) REFERENCES `users` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. NOTIFICATIONS TABLE
CREATE TABLE IF NOT EXISTS `notifications` (
  `id` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `request_id` VARCHAR(64) DEFAULT NULL,
  `reference_number` VARCHAR(64) DEFAULT NULL,
  `title` VARCHAR(255) NOT NULL,
  `message` TEXT NOT NULL,
  `type` VARCHAR(64) NOT NULL,
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_notifications_user_read` (`user_id`, `is_read`, `created_at`),
  CONSTRAINT `fk_notifications_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_notifications_request`
    FOREIGN KEY (`request_id`) REFERENCES `requests` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. COMMUNITY CONCERNS TABLE
CREATE TABLE IF NOT EXISTS `concerns` (
  `id` VARCHAR(64) NOT NULL,
  `reference_number` VARCHAR(64) NOT NULL,
  `resident_id` VARCHAR(64) NOT NULL,
  `resident_name` VARCHAR(191) NOT NULL,
  `resident_phone` VARCHAR(50) NOT NULL,
  `purok` VARCHAR(100) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `description` TEXT NOT NULL,
  `is_urgent` TINYINT(1) NOT NULL DEFAULT 0,
  `status` VARCHAR(64) NOT NULL DEFAULT 'Under Review',
  `admin_response` TEXT DEFAULT NULL,
  `created_at` VARCHAR(40) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_concerns_ref` (`reference_number`),
  CONSTRAINT `fk_concerns_resident`
    FOREIGN KEY (`resident_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. AUDIT_LOGS TABLE
CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(64) NOT NULL,
  `timestamp` VARCHAR(40) NOT NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `actor_role` VARCHAR(40) NOT NULL,
  `action` VARCHAR(100) NOT NULL,
  `target` VARCHAR(191) NOT NULL,
  `details` TEXT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- SEED DEFAULT SERVICES CATALOG (Idempotent)
-- ============================================================================
INSERT IGNORE INTO `services` (`id`, `code`, `name`, `name_filipino`, `category`, `fee`, `processing_days`, `description`, `description_filipino`, `requirements_json`, `valid_purposes_json`, `is_online_enabled`, `certificate_title`) VALUES
('svc-clearance', 'BC-01', 'Barangay Clearance', 'Barangay Clearance', 'Clearance', 50.00, 1, 'Official certification of good moral character and absence of derogatory record in Sitio Matabang, Barangay Lumang Bayan.', 'Opisyal na sertipikasyon ng mabuting karakter.', '[{"id":"req-id","label":"Valid Government ID","required":true},{"id":"req-cedula","label":"Community Tax Certificate (Cedula)","required":false}]', '["Employment / Job Application","Postal ID / National ID Application","Bank Account Opening","NBI / Police Clearance Requirement"]', 1, 'BARANGAY CLEARANCE'),
('svc-residency', 'CR-02', 'Certificate of Residency', 'Sertipiko ng Paninirahan', 'Residency', 30.00, 1, 'Verifies bona fide residence in Sitio Matabang, Barangay Lumang Bayan, Abra de Ilog, Occidental Mindoro.', 'Pagpapatunay na lehitimong residente.', '[{"id":"req-id","label":"Valid Government ID","required":true}]', '["School Enrollment / Scholarship","Voter Registration Verification","Government Financial Assistance"]', 1, 'CERTIFICATE OF RESIDENCY'),
('svc-indigency', 'CI-03', 'Certificate of Indigency', 'Sertipiko ng Kawalan ng Sapat na Kita', 'Social Services', 0.00, 1, 'Issued free of charge for residents seeking medical, legal, educational, or DSWD AICS financial assistance.', 'Ibinibigay nang libre para sa tulong medikal o edukasyon.', '[{"id":"req-id","label":"Valid ID or Barangay ID","required":true}]', '["Medical / Hospital Assistance (MAIP / DSWD)","Educational Scholarship Application","Public Attorney Office (PAO) Legal Aid"]', 1, 'CERTIFICATE OF INDIGENCY'),
('svc-jobseeker', 'FTJ-04', 'First Time Jobseeker Certificate (RA 11261)', 'Sertipiko ng First-Time Jobseeker', 'Employment', 0.00, 1, 'Fee-exempt certification under RA 11261 for fresh graduates and first-time employment applicants.', 'Libreng sertipiko sa ilalim ng RA 11261.', '[{"id":"req-id","label":"Valid ID or School ID","required":true}]', '["First-Time Job Application (RA 11261)"]', 1, 'BARANGAY CERTIFICATION (FIRST TIME JOBSEEKER)'),
('svc-business', 'BBC-05', 'Barangay Business Clearance', 'Clearance sa Pagnenegosyo', 'Business', 150.00, 2, 'Required barangay endorsement for new business permits and annual commercial renewals.', 'Kinakailangang clearance bago kumuha ng Mayor''s Permit.', '[{"id":"req-dti","label":"DTI or SEC Registration","required":true}]', '["New Business Permit Application","Annual Business Permit Renewal"]', 1, 'BARANGAY BUSINESS CLEARANCE');

-- ============================================================================
-- SEED INITIAL PUBLIC ANNOUNCEMENTS (Idempotent)
-- ============================================================================
INSERT IGNORE INTO `announcements` (`id`, `title`, `body`, `category`, `is_pinned`, `author`, `author_role`, `author_id`, `created_at`, `updated_at`) VALUES
('ann-1', 'Community Medical and Dental Outreach Mission', 'All residents of Sitio Matabang and surrounding areas of Barangay Lumang Bayan, Abra de Ilog are invited to the Community Health Outreach this coming Saturday, from 8:00 AM to 3:00 PM at the Barangay Covered Court. Free medical consultations, dental extractions, vitamin distribution, and health screenings will be conducted.', 'health', 1, 'Office of the Barangay Captain & Health Committee', 'Official Notice', NULL, '2026-11-05T08:00:00.000Z', '2026-11-05T08:00:00.000Z'),
('ann-2', 'Schedule for Social Pension Payout for Senior Citizens', 'The official payout for the 4th Quarter Social Pension will take place at the Barangay Multi-purpose Hall starting at 9:00 AM. Beneficiaries must present their valid Senior Citizen OSCA ID along with two photocopies. Authorized representatives must carry a signed authorization letter.', 'program', 0, 'Office of the Punong Barangay', 'Barangay Executive', NULL, '2026-11-08T09:00:00.000Z', '2026-11-08T09:00:00.000Z'),
('ann-3', 'Barangay Clean-Up & Environmental Sanitation Drive', 'Residents across all sectors of Sitio Matabang are requested to participate in the synchronized community clean-up drive to clean drainage waterways and protect families from Dengue.', 'advisory', 0, 'Barangay Council & Sangguniang Kabataan', 'Public Advisory', NULL, '2026-11-12T06:00:00.000Z', '2026-11-12T06:00:00.000Z');
