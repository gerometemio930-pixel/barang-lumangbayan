<?php
/**
 * Copy this file to `config.local.php` and fill in your InfinityFree or XAMPP
 * MySQL database credentials. `config.local.php` is gitignored so your live
 * hosting credentials are never committed to GitHub.
 */

return [
    // On XAMPP local PC: '127.0.0.1'
    // On InfinityFree: look up your MySQL Hostname in Control Panel -> MySQL Databases (e.g., 'sql305.infinityfree.com')
    'db_host' => '127.0.0.1',
    'db_port' => '3306',

    // On XAMPP local PC: 'lumang_bayan_db'
    // On InfinityFree: e.g., 'if0_12345678_lumangbayan'
    'db_name' => 'lumang_bayan_db',

    // On XAMPP local PC: 'root'
    // On InfinityFree: e.g., 'if0_12345678'
    'db_user' => 'root',

    // On XAMPP local PC: '' (empty)
    // On InfinityFree: your vPanel / MySQL database password
    'db_pass' => ''
];
