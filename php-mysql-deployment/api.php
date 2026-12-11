<?php
/**
 * Barangay Lumang Bayan Online Services Portal - PHP + MySQL Backend API
 * Compatible with XAMPP (Apache + MySQL) and InfinityFree Shared Hosting.
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

require_once __DIR__ . DIRECTORY_SEPARATOR . 'config.php';

const SESSION_COOKIE_NAME = 'lumangbayan_sid';
const OFFICIAL_ADDRESS_DEFAULT = 'Sitio Matabang, Barangay Lumang Bayan, Abra de Ilog, Occidental Mindoro';

function sendJson(int $status, $payload): void
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function nowIso(): string
{
    return gmdate('Y-m-d\TH:i:s.000\Z');
}

function formatDisplayTimestamp(string $iso): string
{
    $ts = strtotime($iso);
    if ($ts === false) {
        return $iso;
    }
    return date('M d, Y, h:i A', $ts);
}

function getRequestBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return is_array($_POST) ? $_POST : [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function getEffectiveMethod(): string
{
    $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    if ($method === 'POST' && !empty($_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'])) {
        $override = strtoupper(trim((string)$_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE']));
        if (in_array($override, ['PUT', 'PATCH', 'DELETE'], true)) {
            return $override;
        }
    }
    return $method;
}

function isHttpsRequest(): bool
{
    if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    if (strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https') {
        return true;
    }
    return false;
}

function setSessionCookie(string $token): void
{
    $isHttps = isHttpsRequest();
    $expires = time() + (7 * 24 * 60 * 60);
    setcookie(SESSION_COOKIE_NAME, $token, [
        'expires' => $expires,
        'path' => '/',
        'secure' => $isHttps,
        'httponly' => true,
        'samesite' => $isHttps ? 'None' : 'Lax'
    ]);
}

function clearSessionCookie(): void
{
    $isHttps = isHttpsRequest();
    setcookie(SESSION_COOKIE_NAME, '', [
        'expires' => time() - 3600,
        'path' => '/',
        'secure' => $isHttps,
        'httponly' => true,
        'samesite' => $isHttps ? 'None' : 'Lax'
    ]);
}

function getAuthorizationHeader(): string
{
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        return (string)$_SERVER['HTTP_AUTHORIZATION'];
    }
    if (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        return (string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
    if (function_exists('apache_request_headers')) {
        $headers = apache_request_headers();
        foreach ($headers as $k => $v) {
            if (strtolower((string)$k) === 'authorization') {
                return (string)$v;
            }
        }
    }
    return '';
}

function logAudit(PDO $pdo, string $actorName, string $actorRole, string $action, string $target, string $details): void
{
    try {
        $id = 'aud-' . (int)(microtime(true) * 1000) . '-' . random_int(100, 999);
        $timeStr = date('h:i A');
        $stmt = $pdo->prepare('INSERT INTO audit_logs (id, timestamp, actor_name, actor_role, action, target, details) VALUES (?, ?, ?, ?, ?, ?, ?)');
        $stmt->execute([$id, $timeStr, $actorName, $actorRole, $action, $target, $details]);
    } catch (Throwable $e) {
        // Non-fatal audit logging failure
    }
}

function createNotification(PDO $pdo, string $userId, ?string $requestId, ?string $refNum, string $title, string $message, string $type): void
{
    if ($userId === '') {
        return;
    }
    $id = 'notif-' . (int)(microtime(true) * 1000) . '-' . random_int(100, 999);
    $stmt = $pdo->prepare('INSERT INTO notifications (id, user_id, request_id, reference_number, title, message, type, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)');
    $stmt->execute([$id, $userId, $requestId, $refNum, $title, $message, $type, nowIso()]);
}

function mapUserRow(array $u): array
{
    return [
        'id' => $u['id'],
        'email' => $u['email'],
        'username' => $u['username'],
        'fullName' => $u['full_name'],
        'role' => $u['role'],
        'phone' => $u['phone'],
        'address' => $u['address'],
        'purok' => $u['purok'],
        'voterStatus' => $u['voter_status'],
        'yearsOfResidency' => (int)$u['years_of_residency']
    ];
}

function getRequestHistoryRows(PDO $pdo, string $requestId): array
{
    $stmt = $pdo->prepare('
        SELECT id, request_id, previous_status, new_status, reason, notes, changed_by_user_id, changed_by_name, changed_by_role, changed_at
        FROM request_history
        WHERE request_id = ?
        ORDER BY changed_at ASC, id ASC
    ');
    $stmt->execute([$requestId]);
    $rows = $stmt->fetchAll();

    return array_map(function ($h) {
        return [
            'id' => $h['id'],
            'requestId' => $h['request_id'],
            'previousStatus' => $h['previous_status'] ?: null,
            'newStatus' => $h['new_status'],
            'reason' => $h['reason'] ?: null,
            'notes' => $h['notes'] ?: '',
            'changedByUserId' => $h['changed_by_user_id'] ?: null,
            'changedByName' => $h['changed_by_name'],
            'changedByRole' => $h['changed_by_role'],
            'changedAt' => $h['changed_at']
        ];
    }, $rows);
}

function mapRequestRow(PDO $pdo, array $r): array
{
    $historyRows = getRequestHistoryRows($pdo, $r['id']);
    $timelineFromHistory = array_map(function ($h) {
        $roleTag = $h['changedByRole'] ? ' (' . strtoupper((string)$h['changedByRole']) . ')' : '';
        return [
            'title' => $h['previousStatus'] ? 'Status: ' . $h['newStatus'] : 'Application Submitted Online',
            'description' => $h['notes'] ?: ($h['reason'] ? 'Reason: ' . $h['reason'] : 'Status updated to ' . $h['newStatus'] . '.'),
            'timestamp' => formatDisplayTimestamp((string)$h['changedAt']),
            'actor' => $h['changedByName'] . $roleTag,
            'previousStatus' => $h['previousStatus'],
            'newStatus' => $h['newStatus'],
            'reason' => $h['reason'],
            'changedAt' => $h['changedAt']
        ];
    }, $historyRows);

    $fallbackTimeline = json_decode((string)($r['timeline_json'] ?? '[]'), true);
    if (!is_array($fallbackTimeline)) {
        $fallbackTimeline = [];
    }

    $submittedDocs = json_decode((string)($r['submitted_documents_json'] ?? '[]'), true);
    if (!is_array($submittedDocs)) {
        $submittedDocs = [];
    }

    return [
        'id' => $r['id'],
        'referenceNumber' => $r['reference_number'],
        'residentId' => $r['resident_id'],
        'residentName' => $r['resident_name'],
        'residentEmail' => $r['resident_email'],
        'residentPhone' => $r['resident_phone'],
        'residentAddress' => $r['resident_address'],
        'residentPurok' => $r['resident_purok'],
        'residentDob' => $r['resident_dob'] ?? '',
        'residentAge' => $r['resident_age'] !== null ? (int)$r['resident_age'] : null,
        'residentGender' => $r['resident_gender'] ?? '',
        'residentCivilStatus' => $r['resident_civil_status'] ?? '',
        'residentYearsResidency' => $r['resident_years_residency'] ?? '',
        'residentVoterStatus' => $r['resident_voter_status'] ?? '',
        'residentHouseholdRole' => $r['resident_household_role'] ?? '',
        'serviceId' => $r['service_id'],
        'serviceName' => $r['service_name'],
        'purpose' => $r['purpose'],
        'customDetails' => $r['custom_details'] ?? '',
        'status' => $r['status'],
        'fee' => (float)($r['fee'] ?? 0),
        'orNumber' => $r['or_number'],
        'certificateNumber' => $r['certificate_number'],
        'submittedDocuments' => $submittedDocs,
        'assignedStaff' => $r['assigned_staff'],
        'adminNote' => $r['admin_note'],
        'captainRemarks' => $r['captain_remarks'],
        'pickupDate' => $r['pickup_date'],
        'declineReason' => $r['decline_reason'],
        'declinedAt' => $r['declined_at'],
        'cancelledAt' => $r['cancelled_at'],
        'cancellationReason' => $r['cancellation_reason'],
        'lastActionBy' => $r['last_action_by'],
        'lastActionByUserId' => $r['last_action_by_user_id'] ?? null,
        'createdAt' => $r['created_at'],
        'updatedAt' => $r['updated_at'],
        'approvedAt' => $r['approved_at'],
        'completedAt' => $r['completed_at'],
        'history' => $historyRows,
        'timeline' => count($timelineFromHistory) > 0 ? $timelineFromHistory : $fallbackTimeline
    ];
}

function requireAuth(PDO $pdo, string $method): array
{
    $authHeader = getAuthorizationHeader();
    $token = '';
    $usedCookieAuth = false;

    if (stripos($authHeader, 'Bearer ') === 0) {
        $token = trim(substr($authHeader, 7));
    } elseif (!empty($_COOKIE[SESSION_COOKIE_NAME])) {
        $token = (string)$_COOKIE[SESSION_COOKIE_NAME];
        $usedCookieAuth = true;
    }

    if ($token === '') {
        sendJson(401, ['error' => 'Authentication required. Please sign in.']);
    }

    if ($usedCookieAuth && in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
        $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
        $expectedHost = (string)($_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? '');
        $expectedHost = trim(explode(',', $expectedHost)[0]);
        $hasCustomHeader = !empty($_SERVER['HTTP_X_REQUESTED_WITH']);
        $originMatches = false;
        if ($origin !== '' && $expectedHost !== '') {
            $parsedHost = parse_url($origin, PHP_URL_HOST);
            $parsedPort = parse_url($origin, PHP_URL_PORT);
            $originHostPort = $parsedPort ? ($parsedHost . ':' . $parsedPort) : (string)$parsedHost;
            $originMatches = ($originHostPort === $expectedHost || $parsedHost === $expectedHost);
        }
        if (!$originMatches && !$hasCustomHeader) {
            sendJson(403, ['error' => 'Cross-site request blocked.']);
        }
    }

    $stmt = $pdo->prepare('SELECT user_id, expires_at FROM sessions WHERE token = ? LIMIT 1');
    $stmt->execute([$token]);
    $session = $stmt->fetch();

    if (!$session || strtotime((string)$session['expires_at']) < time()) {
        if ($usedCookieAuth) {
            clearSessionCookie();
        }
        sendJson(401, ['error' => 'Session expired or invalid. Please sign in again.']);
    }

    $userStmt = $pdo->prepare('SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency FROM users WHERE id = ? LIMIT 1');
    $userStmt->execute([$session['user_id']]);
    $userRow = $userStmt->fetch();

    if (!$userRow) {
        sendJson(401, ['error' => 'User account not found.']);
    }

    return [
        'token' => $token,
        'user' => mapUserRow($userRow)
    ];
}

function requireAdminOrStaff(array $user): void
{
    if (!in_array($user['role'] ?? '', ['admin', 'staff', 'captain'], true)) {
        sendJson(403, ['error' => 'Access denied. Authorized barangay personnel only.']);
    }
}

function normalizeStatusInput(string $status): string
{
    $s = trim($status);
    if ($s === 'Waiting for Captain Approval') {
        return "Waiting for Captain's Signature";
    }
    if ($s === 'Rejected') {
        return 'Declined';
    }
    if ($s === 'Ready for Pickup') {
        return 'Completed';
    }
    return $s;
}

try {
    $pdo = getDbConnection();
} catch (Throwable $e) {
    sendJson(500, ['error' => 'Database connection failed. Please verify config.local.php and MySQL setup.']);
}

$method = getEffectiveMethod();
$rawRoute = (string)($_GET['route'] ?? '/');
$route = '/' . trim($rawRoute, '/');
if ($route === '') {
    $route = '/';
}

try {
    // -------------------------------------------------------------------------
    // 1. AUTHENTICATION & FIRST-RUN ADMIN SETUP
    // -------------------------------------------------------------------------
    if ($route === '/auth/admin-status' && $method === 'GET') {
        $count = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'admin'")->fetchColumn();
        sendJson(200, ['needsAdminSetup' => $count === 0]);
    }

    if ($route === '/auth/setup-admin' && $method === 'POST') {
        $body = getRequestBody();
        $fullName = trim((string)($body['fullName'] ?? 'Barangay Administrator'));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $username = strtolower(trim((string)($body['username'] ?? 'admin')));
        $password = (string)($body['password'] ?? '');

        if ($fullName === '' || $email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            sendJson(400, ['error' => 'Please enter a valid administrator name and email address.']);
        }
        if (strlen($password) < 6) {
            sendJson(400, ['error' => 'Administrator password must be at least 6 characters long.']);
        }

        $pdo->beginTransaction();
        try {
            $adminCount = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'admin' FOR UPDATE")->fetchColumn();
            if ($adminCount > 0) {
                $pdo->rollBack();
                sendJson(403, ['error' => 'An administrator account already exists. Please sign in normally.']);
            }

            $dupStmt = $pdo->prepare('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1');
            $dupStmt->execute([$email]);
            if ($dupStmt->fetch()) {
                $pdo->rollBack();
                sendJson(400, ['error' => 'This email address is already registered.']);
            }

            $userId = 'usr-admin-' . (int)(microtime(true) * 1000);
            $now = nowIso();
            $expiresAt = gmdate('Y-m-d\TH:i:s.000\Z', time() + 7 * 24 * 60 * 60);
            $token = bin2hex(random_bytes(32));
            $hash = password_hash($password, PASSWORD_DEFAULT);

            $pdo->prepare('
                INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
                VALUES (?, ?, ?, ?, ?, \'admin\', ?, ?, ?, \'Registered Voter\', 10, ?)
            ')->execute([
                $userId,
                $email,
                $username !== '' ? $username : 'admin',
                $hash,
                $fullName,
                '0917-000-0001',
                OFFICIAL_ADDRESS_DEFAULT,
                'Sitio Matabang',
                $now
            ]);

            $pdo->prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
                ->execute([$token, $userId, $now, $expiresAt]);

            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        setSessionCookie($token);
        $stmt = $pdo->prepare('SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency FROM users WHERE id = ?');
        $stmt->execute([$userId]);
        $createdUser = mapUserRow($stmt->fetch());
        logAudit($pdo, $createdUser['fullName'], 'admin', 'BOOTSTRAP_ADMIN', $userId, 'Initial Barangay Administrator account configured.');
        sendJson(201, ['user' => $createdUser, 'token' => $token]);
    }

    if ($route === '/auth/register' && $method === 'POST') {
        $body = getRequestBody();
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = (string)($body['password'] ?? '');
        $fullName = trim((string)($body['fullName'] ?? ''));

        if ($fullName === '' || $email === '' || $password === '') {
            sendJson(400, ['error' => 'Full name, email, and password are required.']);
        }
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            sendJson(400, ['error' => 'Please provide a valid email address.']);
        }
        if (strlen($password) < 6) {
            sendJson(400, ['error' => 'Password must be at least 6 characters long.']);
        }

        $dup = $pdo->prepare('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1');
        $dup->execute([$email]);
        if ($dup->fetch()) {
            sendJson(400, ['error' => 'An account with this email address already exists. Please sign in instead.']);
        }

        $userId = 'usr-res-' . (int)(microtime(true) * 1000) . '-' . random_int(10, 99);
        $username = !empty($body['username']) ? strtolower(trim((string)$body['username'])) : explode('@', $email)[0];
        $phone = !empty($body['phone']) ? trim((string)$body['phone']) : '0900-000-0000';
        $address = !empty($body['address']) ? trim((string)$body['address']) : OFFICIAL_ADDRESS_DEFAULT;
        $purok = !empty($body['purok']) ? trim((string)$body['purok']) : 'Sitio Matabang';
        $voterStatus = !empty($body['voterStatus']) ? trim((string)$body['voterStatus']) : 'Registered Voter';
        $hash = password_hash($password, PASSWORD_DEFAULT);
        $now = nowIso();
        $token = bin2hex(random_bytes(32));
        $expiresAt = gmdate('Y-m-d\TH:i:s.000\Z', time() + 7 * 24 * 60 * 60);

        $pdo->beginTransaction();
        try {
            $pdo->prepare("
                INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
                VALUES (?, ?, ?, ?, ?, 'resident', ?, ?, ?, ?, 3, ?)
            ")->execute([$userId, $email, $username, $hash, $fullName, $phone, $address, $purok, $voterStatus, $now]);

            $pdo->prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
                ->execute([$token, $userId, $now, $expiresAt]);

            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        setSessionCookie($token);
        $newUser = [
            'id' => $userId,
            'email' => $email,
            'username' => $username,
            'fullName' => $fullName,
            'role' => 'resident',
            'phone' => $phone,
            'address' => $address,
            'purok' => $purok,
            'voterStatus' => $voterStatus,
            'yearsOfResidency' => 3
        ];
        logAudit($pdo, $fullName, 'resident', 'REGISTER', $userId, 'Registered new resident account.');
        sendJson(201, ['user' => $newUser, 'token' => $token]);
    }

    if ($route === '/auth/login' && $method === 'POST') {
        $body = getRequestBody();
        $identifier = strtolower(trim((string)($body['identifier'] ?? '')));
        $password = (string)($body['password'] ?? '');

        if ($identifier === '' || $password === '') {
            sendJson(400, ['error' => 'Please enter your email/username and password.']);
        }

        $stmt = $pdo->prepare('
            SELECT id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency
            FROM users
            WHERE LOWER(email) = ? OR LOWER(username) = ?
            LIMIT 1
        ');
        $stmt->execute([$identifier, $identifier]);
        $user = $stmt->fetch();

        if (!$user) {
            sendJson(401, ['error' => 'Account not found. Please check your credentials or register.']);
        }
        if (!password_verify($password, (string)$user['password_hash'])) {
            sendJson(401, ['error' => 'Incorrect password. Please try again or use Forgot Password.']);
        }

        $token = bin2hex(random_bytes(32));
        $now = nowIso();
        $expiresAt = gmdate('Y-m-d\TH:i:s.000\Z', time() + 7 * 24 * 60 * 60);

        $pdo->prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
            ->execute([$token, $user['id'], $now, $expiresAt]);

        setSessionCookie($token);
        $safeUser = mapUserRow($user);
        logAudit($pdo, $safeUser['fullName'], $safeUser['role'], 'LOGIN', $safeUser['id'], 'User signed in successfully.');
        sendJson(200, ['user' => $safeUser, 'token' => $token]);
    }

    if ($route === '/auth/logout' && $method === 'POST') {
        $auth = requireAuth($pdo, $method);
        $pdo->prepare('DELETE FROM sessions WHERE token = ?')->execute([$auth['token']]);
        clearSessionCookie();
        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'LOGOUT', $auth['user']['id'], 'User signed out.');
        sendJson(200, ['success' => true, 'message' => 'Logged out successfully.']);
    }

    if ($route === '/auth/forgot-password' && $method === 'POST') {
        $body = getRequestBody();
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $newPassword = (string)($body['newPassword'] ?? '');

        if ($email === '') {
            sendJson(400, ['error' => 'Please provide your registered email address.']);
        }

        $stmt = $pdo->prepare("SELECT id, full_name, email, role FROM users WHERE LOWER(email) = ? LIMIT 1");
        $stmt->execute([$email]);
        $user = $stmt->fetch();

        if (!$user) {
            sendJson(404, ['error' => 'No account registered with this email address.']);
        }
        if ($user['role'] !== 'resident') {
            sendJson(403, ['error' => 'Official administrator passwords must be reset directly by the Barangay system administrator.']);
        }

        if ($newPassword !== '') {
            if (strlen($newPassword) < 6) {
                sendJson(400, ['error' => 'New password must be at least 6 characters long.']);
            }
            $newHash = password_hash($newPassword, PASSWORD_DEFAULT);
            $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([$newHash, $user['id']]);
            logAudit($pdo, $user['full_name'], 'resident', 'PASSWORD_RESET', $user['id'], 'Password reset successfully.');
            sendJson(200, ['success' => true, 'message' => 'Your password has been updated successfully! You may now sign in.']);
        }

        sendJson(200, ['success' => true, 'verified' => true, 'message' => 'Account verified. Please enter your new password.']);
    }

    if ($route === '/auth/me' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        sendJson(200, ['user' => $auth['user']]);
    }

    if ($route === '/auth/profile' && $method === 'PUT') {
        $auth = requireAuth($pdo, $method);
        $body = getRequestBody();
        $userId = $auth['user']['id'];

        $pdo->prepare('
            UPDATE users
            SET full_name = COALESCE(?, full_name),
                phone = COALESCE(?, phone),
                address = COALESCE(?, address),
                purok = COALESCE(?, purok),
                voter_status = COALESCE(?, voter_status),
                years_of_residency = COALESCE(?, years_of_residency)
            WHERE id = ?
        ')->execute([
            $body['fullName'] ?? null,
            $body['phone'] ?? null,
            $body['address'] ?? null,
            $body['purok'] ?? null,
            $body['voterStatus'] ?? null,
            isset($body['yearsOfResidency']) ? (int)$body['yearsOfResidency'] : null,
            $userId
        ]);

        $stmt = $pdo->prepare('SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency FROM users WHERE id = ?');
        $stmt->execute([$userId]);
        $safeUser = mapUserRow($stmt->fetch());
        logAudit($pdo, $safeUser['fullName'], $safeUser['role'], 'UPDATE_PROFILE', $safeUser['id'], 'Updated personal resident information.');
        sendJson(200, ['success' => true, 'user' => $safeUser]);
    }

    // -------------------------------------------------------------------------
    // 2. SERVICES CATALOG
    // -------------------------------------------------------------------------
    if ($route === '/services' && $method === 'GET') {
        $rows = $pdo->query('SELECT * FROM services ORDER BY code ASC')->fetchAll();
        $services = array_map(function ($r) {
            return [
                'id' => $r['id'],
                'code' => $r['code'],
                'name' => $r['name'],
                'nameFilipino' => $r['name_filipino'],
                'category' => $r['category'],
                'fee' => (float)$r['fee'],
                'processingDays' => (int)$r['processing_days'],
                'description' => $r['description'],
                'descriptionFilipino' => $r['description_filipino'],
                'requirements' => json_decode((string)($r['requirements_json'] ?? '[]'), true) ?: [],
                'validPurposes' => json_decode((string)($r['valid_purposes_json'] ?? '[]'), true) ?: [],
                'isOnlineEnabled' => (int)$r['is_online_enabled'] === 1,
                'certificateTitle' => $r['certificate_title']
            ];
        }, $rows);
        sendJson(200, $services);
    }

    if (preg_match('#^/services/([^/]+)$#', $route, $m) && $method === 'PUT') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $id = $m[1];
        $body = getRequestBody();

        $chk = $pdo->prepare('SELECT id FROM services WHERE id = ?');
        $chk->execute([$id]);
        if (!$chk->fetch()) {
            sendJson(404, ['error' => 'Service not found.']);
        }

        if (isset($body['fee'])) {
            $pdo->prepare('UPDATE services SET fee = ? WHERE id = ?')->execute([max(0, (float)$body['fee']), $id]);
        }
        if (isset($body['isOnlineEnabled'])) {
            $pdo->prepare('UPDATE services SET is_online_enabled = ? WHERE id = ?')->execute([$body['isOnlineEnabled'] ? 1 : 0, $id]);
        }
        if (isset($body['requirements'])) {
            $pdo->prepare('UPDATE services SET requirements_json = ? WHERE id = ?')->execute([json_encode($body['requirements']), $id]);
        }

        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'SERVICE_CONFIG', $id, 'Updated service configuration.');
        sendJson(200, ['success' => true, 'message' => 'Service updated successfully.']);
    }

    // -------------------------------------------------------------------------
    // 3. CERTIFICATE REQUESTS & HISTORY
    // -------------------------------------------------------------------------
    if ($route === '/requests' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        $user = $auth['user'];

        if ($user['role'] === 'resident') {
            $stmt = $pdo->prepare('SELECT * FROM requests WHERE resident_id = ? OR LOWER(resident_email) = ? ORDER BY created_at DESC');
            $stmt->execute([$user['id'], strtolower($user['email'])]);
            $rows = $stmt->fetchAll();
        } else {
            $rows = $pdo->query('SELECT * FROM requests ORDER BY created_at DESC')->fetchAll();
        }

        $result = array_map(fn($r) => mapRequestRow($pdo, $r), $rows);
        sendJson(200, $result);
    }

    if (preg_match('#^/requests/([^/]+)/history$#', $route, $m) && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        $id = $m[1];
        $user = $auth['user'];

        $stmt = $pdo->prepare('SELECT id, reference_number, resident_id, resident_email, status FROM requests WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $reqRow = $stmt->fetch();
        if (!$reqRow) {
            sendJson(404, ['error' => 'Request not found.']);
        }

        if ($user['role'] === 'resident') {
            $isOwner = $reqRow['resident_id'] === $user['id']
                || ($reqRow['resident_email'] && strtolower((string)$reqRow['resident_email']) === strtolower($user['email']));
            if (!$isOwner) {
                sendJson(403, ['error' => 'Access denied. You may only view history for your own requests.']);
            }
        }

        sendJson(200, [
            'requestId' => $reqRow['id'],
            'referenceNumber' => $reqRow['reference_number'],
            'status' => $reqRow['status'],
            'history' => getRequestHistoryRows($pdo, $id)
        ]);
    }

    if ($route === '/requests' && $method === 'POST') {
        $auth = requireAuth($pdo, $method);
        $user = $auth['user'];
        $body = getRequestBody();

        $serviceId = trim((string)($body['serviceId'] ?? ''));
        $serviceName = trim((string)($body['serviceName'] ?? ''));
        $purpose = trim((string)($body['purpose'] ?? ''));

        if ($serviceId === '' || $serviceName === '' || $purpose === '') {
            sendJson(400, ['error' => 'Service and purpose are required.']);
        }

        $svcStmt = $pdo->prepare('SELECT id, name, fee FROM services WHERE id = ? LIMIT 1');
        $svcStmt->execute([$serviceId]);
        $svc = $svcStmt->fetch();
        if (!$svc) {
            sendJson(400, ['error' => 'Selected barangay service does not exist.']);
        }

        $refNumber = 'LB-2026-' . random_int(1000, 9999);
        $requestId = 'req-' . (int)(microtime(true) * 1000) . '-' . random_int(10, 99);
        $now = nowIso();
        $displayTs = formatDisplayTimestamp($now);

        $resolvedName = !empty($body['residentName']) ? trim((string)$body['residentName']) : $user['fullName'];
        $resolvedPhone = !empty($body['residentPhone']) ? trim((string)$body['residentPhone']) : $user['phone'];
        $resolvedAddress = !empty($body['residentAddress']) ? trim((string)$body['residentAddress']) : $user['address'];
        $resolvedPurok = !empty($body['residentPurok']) ? trim((string)$body['residentPurok']) : $user['purok'];
        $parsedAge = isset($body['residentAge']) && $body['residentAge'] !== '' && is_numeric($body['residentAge'])
            ? (int)$body['residentAge']
            : null;
        $fee = isset($body['fee']) && is_numeric($body['fee']) && (float)$body['fee'] >= 0
            ? (float)$body['fee']
            : (float)$svc['fee'];
        $initialNote = "Submitted for {$serviceName} ({$purpose}). Awaiting initial review by the Barangay Administrator.";

        $timeline = [[
            'title' => 'Application Submitted Online',
            'description' => $initialNote,
            'timestamp' => $displayTs,
            'actor' => $resolvedName
        ]];

        $pdo->beginTransaction();
        try {
            $pdo->prepare("
                INSERT INTO requests (
                    id, reference_number, resident_id, resident_name, resident_email, resident_phone,
                    resident_address, resident_purok, resident_dob, resident_age, resident_gender,
                    resident_civil_status, resident_years_residency, resident_voter_status, resident_household_role,
                    service_id, service_name, purpose, custom_details,
                    status, fee, submitted_documents_json, last_action_by, last_action_by_user_id, created_at, updated_at, timeline_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?, ?)
            ")->execute([
                $requestId,
                $refNumber,
                $user['id'],
                $resolvedName,
                $user['email'],
                $resolvedPhone,
                $resolvedAddress,
                $resolvedPurok,
                $body['residentDob'] ?? null,
                $parsedAge,
                $body['residentGender'] ?? null,
                $body['residentCivilStatus'] ?? null,
                isset($body['residentYearsResidency']) ? (string)$body['residentYearsResidency'] : (string)$user['yearsOfResidency'],
                $body['residentVoterStatus'] ?? $user['voterStatus'],
                $body['residentHouseholdRole'] ?? null,
                $svc['id'],
                $serviceName,
                $purpose,
                (string)($body['customDetails'] ?? ''),
                $fee,
                json_encode($body['submittedDocuments'] ?? []),
                $resolvedName,
                $user['id'],
                $now,
                $now,
                json_encode($timeline)
            ]);

            $histId = 'hist-' . (int)(microtime(true) * 1000) . '-' . random_int(100, 999);
            $pdo->prepare("
                INSERT INTO request_history (
                    id, request_id, previous_status, new_status, reason, notes,
                    changed_by_user_id, changed_by_name, changed_by_role, changed_at
                ) VALUES (?, ?, NULL, 'Pending', NULL, ?, ?, ?, ?, ?)
            ")->execute([$histId, $requestId, $initialNote, $user['id'], $resolvedName, $user['role'], $now]);

            createNotification(
                $pdo,
                $user['id'],
                $requestId,
                $refNumber,
                "Request {$refNumber} Submitted",
                "Your {$serviceName} application has been recorded with Pending status.",
                'pending'
            );

            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        logAudit($pdo, $user['fullName'], $user['role'], 'NEW_REQUEST', $refNumber, "Submitted {$serviceName} request.");
        $stmt = $pdo->prepare('SELECT * FROM requests WHERE id = ?');
        $stmt->execute([$requestId]);
        sendJson(201, mapRequestRow($pdo, $stmt->fetch()));
    }

    if (preg_match('#^/requests/([^/]+)/cancel$#', $route, $m) && $method === 'POST') {
        $auth = requireAuth($pdo, $method);
        $id = $m[1];
        $body = getRequestBody();
        $reason = trim((string)($body['reason'] ?? ''));

        $stmt = $pdo->prepare('SELECT * FROM requests WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $reqRow = $stmt->fetch();
        if (!$reqRow) {
            sendJson(404, ['error' => 'Request not found.']);
        }

        $isOwner = $reqRow['resident_id'] === $auth['user']['id']
            || ($reqRow['resident_email'] && strtolower((string)$reqRow['resident_email']) === strtolower($auth['user']['email']));
        if (!$isOwner) {
            sendJson(403, ['error' => 'Access denied. You may only cancel your own requests.']);
        }

        if (!in_array($reqRow['status'], ['Pending', 'Processing'], true)) {
            sendJson(400, ['error' => 'Only Pending or Processing requests can be cancelled.']);
        }

        $now = nowIso();
        $displayTs = formatDisplayTimestamp($now);
        $historyNote = $reason !== ''
            ? "Request voluntarily cancelled by resident. Reason: {$reason}"
            : 'Request voluntarily cancelled by resident.';

        $timeline = json_decode((string)($reqRow['timeline_json'] ?? '[]'), true) ?: [];
        $timeline[] = [
            'title' => 'Status: Cancelled',
            'description' => $historyNote,
            'timestamp' => $displayTs,
            'actor' => $auth['user']['fullName']
        ];

        $pdo->beginTransaction();
        try {
            $pdo->prepare("
                UPDATE requests
                SET status = 'Cancelled',
                    cancelled_at = ?,
                    cancellation_reason = ?,
                    last_action_by = ?,
                    last_action_by_user_id = ?,
                    updated_at = ?,
                    timeline_json = ?
                WHERE id = ?
            ")->execute([
                $now,
                $reason !== '' ? $reason : null,
                $auth['user']['fullName'],
                $auth['user']['id'],
                $now,
                json_encode($timeline),
                $id
            ]);

            $histId = 'hist-' . (int)(microtime(true) * 1000) . '-' . random_int(100, 999);
            $pdo->prepare("
                INSERT INTO request_history (
                    id, request_id, previous_status, new_status, reason, notes,
                    changed_by_user_id, changed_by_name, changed_by_role, changed_at
                ) VALUES (?, ?, ?, 'Cancelled', ?, ?, ?, ?, ?, ?)
            ")->execute([
                $histId,
                $id,
                $reqRow['status'],
                $reason !== '' ? $reason : null,
                $historyNote,
                $auth['user']['id'],
                $auth['user']['fullName'],
                $auth['user']['role'],
                $now
            ]);

            createNotification(
                $pdo,
                $reqRow['resident_id'],
                $reqRow['id'],
                $reqRow['reference_number'],
                "Request {$reqRow['reference_number']} Cancelled",
                $reason !== ''
                    ? "Your {$reqRow['service_name']} request was cancelled. Reason: {$reason}"
                    : "Your {$reqRow['service_name']} request was cancelled and preserved in your history.",
                'cancelled'
            );

            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'CANCEL_REQUEST', $reqRow['reference_number'], $historyNote);
        $updStmt = $pdo->prepare('SELECT * FROM requests WHERE id = ?');
        $updStmt->execute([$id]);
        sendJson(200, [
            'success' => true,
            'message' => 'Your request has been cancelled and preserved in your request history.',
            'request' => mapRequestRow($pdo, $updStmt->fetch())
        ]);
    }

    if (preg_match('#^/requests/([^/]+)/status$#', $route, $m) && $method === 'PATCH') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $id = $m[1];
        $body = getRequestBody();

        $allowedStatuses = [
            'Pending',
            'Processing',
            "Waiting for Captain's Signature",
            'Approved',
            'Declined',
            'Completed'
        ];
        $finalStatus = normalizeStatusInput((string)($body['status'] ?? ''));
        if (!in_array($finalStatus, $allowedStatuses, true)) {
            sendJson(400, ['error' => 'Invalid application status: ' . ($finalStatus !== '' ? $finalStatus : '(empty)')]);
        }

        $stmt = $pdo->prepare('SELECT * FROM requests WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $reqRow = $stmt->fetch();
        if (!$reqRow) {
            sendJson(404, ['error' => 'Request not found.']);
        }
        if ($reqRow['status'] === 'Cancelled') {
            sendJson(400, ['error' => 'Cancelled requests cannot be modified.']);
        }

        $trimmedDeclineReason = '';
        $adminNote = isset($body['adminNote']) ? trim((string)$body['adminNote']) : null;
        $captainRemarks = isset($body['captainRemarks']) ? trim((string)$body['captainRemarks']) : null;
        if ($finalStatus === 'Declined') {
            if (!in_array($reqRow['status'], ['Pending', 'Processing'], true)) {
                sendJson(400, ['error' => 'Only Pending or Processing applications can be declined.']);
            }
            $trimmedDeclineReason = trim((string)($body['declineReason'] ?? $adminNote ?? ''));
            if ($trimmedDeclineReason === '') {
                sendJson(400, ['error' => 'A decline reason is required when declining an application.']);
            }
        }

        $now = nowIso();
        $displayTs = formatDisplayTimestamp($now);
        $actorName = $auth['user']['fullName'];
        $actorRole = strtoupper($auth['user']['role']);
        $timelineDesc = $finalStatus === 'Declined'
            ? "Application declined by {$actorName}. Reason: {$trimmedDeclineReason}"
            : (($adminNote ?: $captainRemarks) ?: "Updated to {$finalStatus} by {$actorName} ({$actorRole})");

        $timeline = json_decode((string)($reqRow['timeline_json'] ?? '[]'), true) ?: [];
        $timeline[] = [
            'title' => "Status: {$finalStatus}",
            'description' => $timelineDesc,
            'timestamp' => $displayTs,
            'actor' => $actorName
        ];

        $isApproved = $finalStatus === 'Approved';
        $isCompleted = $finalStatus === 'Completed';
        $isDeclined = $finalStatus === 'Declined';
        $certNum = !empty($body['certificateNumber'])
            ? (string)$body['certificateNumber']
            : (($isApproved || $isCompleted)
                ? ($reqRow['certificate_number'] ?: 'BC-2026-' . random_int(1000, 9999))
                : $reqRow['certificate_number']);

        $notifTitle = "Request {$reqRow['reference_number']}: {$finalStatus}";
        $notifMsg = "Your {$reqRow['service_name']} request status has been updated to \"{$finalStatus}\".";
        if ($finalStatus === 'Declined') {
            $notifTitle = "Request {$reqRow['reference_number']} Declined";
            $notifMsg = "Your {$reqRow['service_name']} application was declined. Reason: {$trimmedDeclineReason}";
        } elseif ($finalStatus === 'Approved') {
            $notifTitle = "Request {$reqRow['reference_number']} Approved";
            $notifMsg = "Your {$reqRow['service_name']} application has been approved. You can now view your certificate preview.";
        } elseif ($finalStatus === 'Completed') {
            $notifTitle = "Document Ready for Claiming ({$reqRow['reference_number']})";
            $notifMsg = "Your {$reqRow['service_name']} document has been prepared and is ready for claiming at Barangay Hall.";
        } elseif ($finalStatus === "Waiting for Captain's Signature") {
            $notifMsg = "Your {$reqRow['service_name']} request is waiting for the Barangay Captain's signature.";
        } elseif ($finalStatus === 'Processing') {
            $notifMsg = "Your {$reqRow['service_name']} request is currently being reviewed by the Barangay Administrator.";
        }

        $pdo->beginTransaction();
        try {
            $pdo->prepare('
                UPDATE requests
                SET status = ?,
                    admin_note = COALESCE(?, admin_note),
                    captain_remarks = COALESCE(?, captain_remarks),
                    or_number = COALESCE(?, or_number),
                    pickup_date = COALESCE(?, pickup_date),
                    certificate_number = ?,
                    decline_reason = CASE WHEN ? = 1 THEN ? ELSE decline_reason END,
                    declined_at = CASE WHEN ? = 1 THEN ? ELSE declined_at END,
                    last_action_by = ?,
                    last_action_by_user_id = ?,
                    updated_at = ?,
                    approved_at = CASE WHEN ? = 1 THEN ? ELSE approved_at END,
                    completed_at = CASE WHEN ? = 1 THEN ? ELSE completed_at END,
                    timeline_json = ?
                WHERE id = ?
            ')->execute([
                $finalStatus,
                $isDeclined ? $trimmedDeclineReason : $adminNote,
                $captainRemarks,
                $body['orNumber'] ?? null,
                $body['pickupDate'] ?? null,
                $certNum,
                $isDeclined ? 1 : 0,
                $trimmedDeclineReason !== '' ? $trimmedDeclineReason : null,
                $isDeclined ? 1 : 0,
                $now,
                $actorName,
                $auth['user']['id'],
                $now,
                $isApproved ? 1 : 0,
                $now,
                $isCompleted ? 1 : 0,
                $now,
                json_encode($timeline),
                $id
            ]);

            $histId = 'hist-' . (int)(microtime(true) * 1000) . '-' . random_int(100, 999);
            $pdo->prepare('
                INSERT INTO request_history (
                    id, request_id, previous_status, new_status, reason, notes,
                    changed_by_user_id, changed_by_name, changed_by_role, changed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ')->execute([
                $histId,
                $id,
                $reqRow['status'],
                $finalStatus,
                $isDeclined ? $trimmedDeclineReason : null,
                $timelineDesc,
                $auth['user']['id'],
                $actorName,
                $auth['user']['role'],
                $now
            ]);

            $notifType = trim((string)preg_replace('/[^a-z0-9]+/', '-', strtolower($finalStatus)), '-');
            createNotification($pdo, $reqRow['resident_id'], $reqRow['id'], $reqRow['reference_number'], $notifTitle, $notifMsg, $notifType);

            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        logAudit($pdo, $actorName, $auth['user']['role'], 'STATUS_UPDATE', $reqRow['reference_number'], "Moved status to {$finalStatus}.");
        $updStmt = $pdo->prepare('SELECT * FROM requests WHERE id = ?');
        $updStmt->execute([$id]);
        sendJson(200, [
            'success' => true,
            'message' => "Request status updated to {$finalStatus}.",
            'certificateNumber' => $certNum,
            'request' => mapRequestRow($pdo, $updStmt->fetch())
        ]);
    }

    // -------------------------------------------------------------------------
    // 4. NOTIFICATIONS
    // -------------------------------------------------------------------------
    if ($route === '/notifications' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        $stmt = $pdo->prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50');
        $stmt->execute([$auth['user']['id']]);
        $rows = $stmt->fetchAll();

        $out = array_map(function ($n) {
            return [
                'id' => $n['id'],
                'userId' => $n['user_id'],
                'requestId' => $n['request_id'],
                'referenceNumber' => $n['reference_number'],
                'title' => $n['title'],
                'message' => $n['message'],
                'type' => $n['type'],
                'isRead' => (int)$n['is_read'] === 1,
                'createdAt' => $n['created_at']
            ];
        }, $rows);
        sendJson(200, $out);
    }

    if ($route === '/notifications/read-all' && $method === 'PATCH') {
        $auth = requireAuth($pdo, $method);
        $pdo->prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?')->execute([$auth['user']['id']]);
        sendJson(200, ['success' => true]);
    }

    if (preg_match('#^/notifications/([^/]+)/read$#', $route, $m) && $method === 'PATCH') {
        $auth = requireAuth($pdo, $method);
        $pdo->prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')->execute([$m[1], $auth['user']['id']]);
        sendJson(200, ['success' => true]);
    }

    // -------------------------------------------------------------------------
    // 5. ANNOUNCEMENTS
    // -------------------------------------------------------------------------
    if ($route === '/announcements' && $method === 'GET') {
        $rows = $pdo->query('SELECT * FROM announcements ORDER BY is_pinned DESC, created_at DESC')->fetchAll();
        $out = array_map(function ($r) {
            return [
                'id' => $r['id'],
                'title' => $r['title'],
                'body' => $r['body'],
                'category' => $r['category'],
                'isPinned' => (int)$r['is_pinned'] === 1,
                'author' => $r['author'],
                'authorRole' => $r['author_role'],
                'createdAt' => $r['created_at']
            ];
        }, $rows);
        sendJson(200, $out);
    }

    if ($route === '/announcements' && $method === 'POST') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $body = getRequestBody();
        $title = trim((string)($body['title'] ?? ''));
        $content = trim((string)($body['body'] ?? ''));
        $category = trim((string)($body['category'] ?? 'advisory')) ?: 'advisory';

        if ($title === '' || $content === '') {
            sendJson(400, ['error' => 'Title and body are required.']);
        }

        $annId = 'ann-' . (int)(microtime(true) * 1000);
        $now = nowIso();
        $authorRole = $auth['user']['role'] === 'admin' ? 'Portal Administrator' : 'Barangay Official';

        $pdo->prepare('
            INSERT INTO announcements (id, title, body, category, is_pinned, author, author_role, author_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
        ')->execute([$annId, $title, $content, $category, $auth['user']['fullName'], $authorRole, $auth['user']['id'], $now, $now]);

        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'PUBLISH_ANNOUNCEMENT', $annId, "Published: {$title}");
        sendJson(201, [
            'id' => $annId,
            'title' => $title,
            'body' => $content,
            'category' => $category,
            'isPinned' => false,
            'author' => $auth['user']['fullName'],
            'authorRole' => $authorRole,
            'authorId' => $auth['user']['id'],
            'createdAt' => $now
        ]);
    }

    if (preg_match('#^/announcements/([^/]+)$#', $route, $m) && $method === 'DELETE') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $pdo->prepare('DELETE FROM announcements WHERE id = ?')->execute([$m[1]]);
        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'DELETE_ANNOUNCEMENT', $m[1], 'Deleted announcement.');
        sendJson(200, ['success' => true]);
    }

    if (preg_match('#^/announcements/([^/]+)/pin$#', $route, $m) && $method === 'PATCH') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $pdo->prepare('UPDATE announcements SET is_pinned = CASE WHEN is_pinned = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?')
            ->execute([nowIso(), $m[1]]);
        sendJson(200, ['success' => true]);
    }

    // -------------------------------------------------------------------------
    // 6. CONCERNS
    // -------------------------------------------------------------------------
    if ($route === '/concerns' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        if ($auth['user']['role'] === 'resident') {
            $stmt = $pdo->prepare('SELECT * FROM concerns WHERE resident_id = ? ORDER BY created_at DESC');
            $stmt->execute([$auth['user']['id']]);
            $rows = $stmt->fetchAll();
        } else {
            $rows = $pdo->query('SELECT * FROM concerns ORDER BY created_at DESC')->fetchAll();
        }
        sendJson(200, array_map(fn($r) => [
            'id' => $r['id'],
            'referenceNumber' => $r['reference_number'],
            'residentId' => $r['resident_id'],
            'residentName' => $r['resident_name'],
            'residentPhone' => $r['resident_phone'],
            'purok' => $r['purok'],
            'category' => $r['category'],
            'subject' => $r['subject'],
            'description' => $r['description'],
            'isUrgent' => (int)$r['is_urgent'] === 1,
            'status' => $r['status'],
            'adminResponse' => $r['admin_response'],
            'createdAt' => $r['created_at']
        ], $rows));
    }

    if ($route === '/concerns' && $method === 'POST') {
        $auth = requireAuth($pdo, $method);
        $body = getRequestBody();
        $subject = trim((string)($body['subject'] ?? ''));
        $description = trim((string)($body['description'] ?? ''));
        if ($subject === '' || $description === '') {
            sendJson(400, ['error' => 'Subject and description are required.']);
        }
        $conId = 'con-' . (int)(microtime(true) * 1000);
        $refNum = 'CON-2026-' . random_int(1000, 9999);
        $pdo->prepare("
            INSERT INTO concerns (id, reference_number, resident_id, resident_name, resident_phone, purok, category, subject, description, is_urgent, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Under Review', ?)
        ")->execute([
            $conId,
            $refNum,
            $auth['user']['id'],
            $auth['user']['fullName'],
            $auth['user']['phone'],
            $auth['user']['purok'],
            trim((string)($body['category'] ?? 'inquiry')) ?: 'inquiry',
            $subject,
            $description,
            !empty($body['isUrgent']) ? 1 : 0,
            nowIso()
        ]);
        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'SUBMIT_CONCERN', $refNum, $subject);
        sendJson(201, ['id' => $conId, 'referenceNumber' => $refNum, 'success' => true]);
    }

    // -------------------------------------------------------------------------
    // 7. ADMIN RESIDENTS, AUDIT LOGS & DATABASE STATS
    // -------------------------------------------------------------------------
    if ($route === '/admin/residents' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $rows = $pdo->query("SELECT id, email, username, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at FROM users WHERE role = 'resident' ORDER BY created_at DESC")->fetchAll();
        sendJson(200, array_map(function ($r) {
            return [
                'id' => $r['id'],
                'email' => $r['email'],
                'username' => $r['username'],
                'fullName' => $r['full_name'],
                'role' => $r['role'],
                'phone' => $r['phone'],
                'address' => $r['address'],
                'purok' => $r['purok'],
                'voterStatus' => $r['voter_status'],
                'yearsOfResidency' => (int)$r['years_of_residency'],
                'createdAt' => $r['created_at']
            ];
        }, $rows));
    }

    if ($route === '/admin/residents' && $method === 'POST') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $body = getRequestBody();
        $fullName = trim((string)($body['fullName'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));

        if ($fullName === '' || $email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            sendJson(400, ['error' => 'Valid full name and email are required.']);
        }

        $dup = $pdo->prepare('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1');
        $dup->execute([$email]);
        if ($dup->fetch()) {
            sendJson(400, ['error' => 'A resident account with this email already exists.']);
        }

        $userId = 'usr-res-' . (int)(microtime(true) * 1000);
        $now = nowIso();
        $rawPwd = isset($body['password']) && strlen((string)$body['password']) >= 6
            ? (string)$body['password']
            : bin2hex(random_bytes(8));
        $phone = trim((string)($body['phone'] ?? '0900-000-0000')) ?: '0900-000-0000';
        $address = trim((string)($body['address'] ?? OFFICIAL_ADDRESS_DEFAULT)) ?: OFFICIAL_ADDRESS_DEFAULT;
        $purok = trim((string)($body['purok'] ?? 'Sitio Matabang')) ?: 'Sitio Matabang';
        $voterStatus = trim((string)($body['voterStatus'] ?? 'Registered Voter')) ?: 'Registered Voter';
        $years = isset($body['yearsOfResidency']) ? (int)$body['yearsOfResidency'] : 3;

        $pdo->prepare("
            INSERT INTO users (id, email, username, password_hash, full_name, role, phone, address, purok, voter_status, years_of_residency, created_at)
            VALUES (?, ?, ?, ?, ?, 'resident', ?, ?, ?, ?, ?, ?)
        ")->execute([
            $userId,
            $email,
            explode('@', $email)[0],
            password_hash($rawPwd, PASSWORD_DEFAULT),
            $fullName,
            $phone,
            $address,
            $purok,
            $voterStatus,
            $years,
            $now
        ]);

        logAudit($pdo, $auth['user']['fullName'], $auth['user']['role'], 'ADD_RESIDENT', $email, "Registered resident {$fullName}.");
        sendJson(201, [
            'id' => $userId,
            'email' => $email,
            'username' => explode('@', $email)[0],
            'fullName' => $fullName,
            'role' => 'resident',
            'phone' => $phone,
            'address' => $address,
            'purok' => $purok,
            'voterStatus' => $voterStatus,
            'yearsOfResidency' => $years,
            'createdAt' => $now
        ]);
    }

    if ($route === '/admin/audit-logs' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $rows = $pdo->query('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 100')->fetchAll();
        sendJson(200, array_map(fn($r) => [
            'id' => $r['id'],
            'timestamp' => $r['timestamp'],
            'actorName' => $r['actor_name'],
            'actorRole' => $r['actor_role'],
            'action' => $r['action'],
            'target' => $r['target'],
            'details' => $r['details']
        ], $rows));
    }

    if ($route === '/admin/database-stats' && $method === 'GET') {
        $auth = requireAuth($pdo, $method);
        requireAdminOrStaff($auth['user']);
        $countOf = fn(string $t): int => (int)$pdo->query("SELECT COUNT(*) FROM `{$t}`")->fetchColumn();
        sendJson(200, [
            'engine' => 'MySQL / MariaDB (PDO)',
            'foreignKeysEnabled' => true,
            'tables' => [
                'users' => $countOf('users'),
                'requests' => $countOf('requests'),
                'request_history' => $countOf('request_history'),
                'announcements' => $countOf('announcements'),
                'notifications' => $countOf('notifications'),
                'services' => $countOf('services')
            ]
        ]);
    }

    // -------------------------------------------------------------------------
    // 8. PUBLIC REFERENCE LOOKUP (ZERO PII)
    // -------------------------------------------------------------------------
    if (preg_match('#^/track/([^/]+)$#', $route, $m) && $method === 'GET') {
        $ref = strtolower(trim(urldecode($m[1])));
        $stmt = $pdo->prepare('
            SELECT id, reference_number, service_name, status, created_at, updated_at, timeline_json, pickup_date, admin_note,
                   decline_reason, declined_at, cancelled_at, cancellation_reason, approved_at, completed_at, last_action_by, certificate_number
            FROM requests
            WHERE LOWER(reference_number) = ?
            LIMIT 1
        ');
        $stmt->execute([$ref]);
        $r = $stmt->fetch();
        if (!$r) {
            sendJson(404, ['error' => 'No application found matching the provided Reference Number.']);
        }

        $hist = getRequestHistoryRows($pdo, $r['id']);
        $timeline = count($hist) > 0
            ? array_map(fn($h) => [
                'title' => $h['previousStatus'] ? 'Status: ' . $h['newStatus'] : 'Application Submitted Online',
                'description' => $h['notes'] ?: ($h['reason'] ? 'Reason: ' . $h['reason'] : 'Status updated to ' . $h['newStatus'] . '.'),
                'timestamp' => formatDisplayTimestamp((string)$h['changedAt']),
                'actor' => $h['changedByName']
            ], $hist)
            : (json_decode((string)($r['timeline_json'] ?? '[]'), true) ?: []);

        sendJson(200, [
            'referenceNumber' => $r['reference_number'],
            'serviceName' => $r['service_name'],
            'status' => $r['status'],
            'createdAt' => $r['created_at'],
            'updatedAt' => $r['updated_at'],
            'pickupDate' => $r['pickup_date'],
            'adminNote' => $r['admin_note'],
            'declineReason' => $r['decline_reason'],
            'declinedAt' => $r['declined_at'],
            'cancelledAt' => $r['cancelled_at'],
            'cancellationReason' => $r['cancellation_reason'],
            'approvedAt' => $r['approved_at'],
            'completedAt' => $r['completed_at'],
            'lastActionBy' => $r['last_action_by'],
            'certificateNumber' => $r['certificate_number'],
            'timeline' => $timeline
        ]);
    }

    sendJson(404, ['error' => 'API endpoint not found.']);
} catch (Throwable $e) {
    sendJson(500, ['error' => 'Server encountered an error while processing your request.']);
}
