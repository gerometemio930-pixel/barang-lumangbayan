<?php
/**
 * Barangay Lumang Bayan Online Services Portal
 * PDO MySQL Connection Configuration (XAMPP & InfinityFree Compatible)
 */

declare(strict_types=1);

if (basename((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === basename(__FILE__)) {
    http_response_code(403);
    exit('Forbidden');
}

function getDbConnection(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $localConfig = [];
    $localFile = __DIR__ . DIRECTORY_SEPARATOR . 'config.local.php';
    if (file_exists($localFile)) {
        $loaded = require $localFile;
        if (is_array($loaded)) {
            $localConfig = $loaded;
        }
    }

    $host = (string)($localConfig['db_host'] ?? getenv('DB_HOST') ?: '127.0.0.1');
    $port = (string)($localConfig['db_port'] ?? getenv('DB_PORT') ?: '3306');
    $name = (string)($localConfig['db_name'] ?? getenv('DB_NAME') ?: 'lumang_bayan_db');
    $user = (string)($localConfig['db_user'] ?? getenv('DB_USER') ?: 'root');
    $pass = (string)($localConfig['db_pass'] ?? getenv('DB_PASS') ?: '');

    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";

    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false
    ];

    $pdo = new PDO($dsn, $user, $pass, $options);
    $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
    return $pdo;
}
