<?php
// Gear & kits API. Separate from the checklist API, but it signs in with the same password.
// It only creates and writes gear_* tables (plus the shared login-failure table).
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function respond(int $code, array $body): void {
    http_response_code($code);
    echo json_encode($body);
    exit;
}

/* ---------- sign in (same token scheme as the checklist) ---------- */
function makeToken(string $secret): string {
    $exp = time() + 90 * 86400;
    return $exp . '.' . hash_hmac('sha256', (string)$exp, $secret);
}
function validToken(string $token, string $secret): bool {
    $p = explode('.', $token, 2);
    if (count($p) !== 2 || !ctype_digit($p[0]) || (int)$p[0] < time()) return false;
    return hash_equals(hash_hmac('sha256', $p[0], $secret), $p[1]);
}
function bearer(): string {
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($h === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
    }
    return stripos($h, 'Bearer ') === 0 ? trim(substr($h, 7)) : '';
}

/* ---------- value cleaning ---------- */
function str($v, int $max): string {
    if (!is_string($v)) return '';
    return function_exists('mb_substr') ? mb_substr($v, 0, $max, 'UTF-8') : substr($v, 0, $max);
}
function id_($v): ?string { return is_string($v) && preg_match('/^[A-Za-z0-9-]{1,40}$/', $v) ? $v : null; }
function count_($v): int { return max(0, min(9999, (int)$v)); }

/** The columns a client may write, with how each is cleaned. */
function fields(string $type): array {
    if ($type === 'part') return [
        'name' => fn($v) => str($v, 200), 'category' => fn($v) => str($v, 80), 'qty' => 'count_', 'notes' => fn($v) => str($v, 4000),
        'created' => fn($v) => (int)$v,
    ];
    if ($type === 'kit') return [
        'name' => fn($v) => str($v, 120), 'color' => fn($v) => (int)$v, 'notes' => fn($v) => str($v, 4000), 'pos' => fn($v) => (float)$v,
    ];
    return ['qty' => fn($v) => max(1, count_($v)), 'packed' => fn($v) => $v ? 1 : 0, 'pos' => fn($v) => (float)$v];
}

const TABLES = ['part' => 'gear_parts', 'kit' => 'gear_kits', 'link' => 'gear_links'];

/**
 * Applies one change. Every op is safe to send twice: "add" does nothing if the row exists,
 * "set" writes absolute values and does nothing if the row is gone, "del" ignores missing rows.
 */
function applyOp(PDO $pdo, array $op): void {
    [$type, $verb] = array_pad(explode('.', is_string($op['op'] ?? null) ? $op['op'] : '', 2), 2, '');
    if (!isset(TABLES[$type]) || !in_array($verb, ['add', 'set', 'del'], true)) throw new InvalidArgumentException('Unknown op');
    $table = TABLES[$type];
    $keys = $type === 'link' ? ['kit_id' => id_($op['kit'] ?? null), 'part_id' => id_($op['part'] ?? null)] : ['id' => id_($op['id'] ?? null)];
    if (in_array(null, $keys, true)) throw new InvalidArgumentException('Bad id');
    $where = implode(' AND ', array_map(fn($k) => "$k = ?", array_keys($keys)));
    $run = function (string $sql, array $args) use ($pdo) { $q = $pdo->prepare($sql); $q->execute($args); return $q; };

    if ($verb === 'del') {
        $run("DELETE FROM $table WHERE $where", array_values($keys));
        if ($type === 'part') $run('DELETE FROM gear_links WHERE part_id = ?', array_values($keys));
        if ($type === 'kit') $run('DELETE FROM gear_links WHERE kit_id = ?', array_values($keys));
        return;
    }

    $given = is_array($op['v'] ?? null) ? $op['v'] : [];
    $clean = [];
    foreach (fields($type) as $col => $fn) if (array_key_exists($col, $given)) $clean[$col] = $fn($given[$col]);

    if ($verb === 'set') {
        if (!$clean) return;
        $set = implode(', ', array_map(fn($c) => "$c = ?", array_keys($clean)));
        $run("UPDATE $table SET $set WHERE $where", [...array_values($clean), ...array_values($keys)]);
        return;
    }

    if ($run("SELECT COUNT(*) FROM $table WHERE $where", array_values($keys))->fetchColumn() > 0) return;
    if ($type === 'link') { // never link to something another device has already deleted
        if (!$run('SELECT COUNT(*) FROM gear_kits WHERE id = ?', [$keys['kit_id']])->fetchColumn()) return;
        if (!$run('SELECT COUNT(*) FROM gear_parts WHERE id = ?', [$keys['part_id']])->fetchColumn()) return;
    }
    foreach (fields($type) as $col => $fn) {
        if (!array_key_exists($col, $clean)) $clean[$col] = $fn($col === 'qty' ? 1 : (in_array($col, ['name', 'category', 'notes'], true) ? '' : 0));
    }
    $row = $keys + $clean;
    $run("INSERT INTO $table (" . implode(', ', array_keys($row)) . ') VALUES (' . implode(', ', array_fill(0, count($row), '?')) . ')', array_values($row));
}

function revision(PDO $pdo): int {
    return (int)$pdo->query("SELECT v FROM gear_meta WHERE k = 'rev'")->fetchColumn();
}

function snapshot(PDO $pdo): array {
    $all = fn(string $sql) => $pdo->query($sql)->fetchAll(PDO::FETCH_ASSOC);
    $int = function (array $rows, array $ints, array $floats = []) {
        foreach ($rows as &$r) {
            foreach ($ints as $c) $r[$c] = (int)$r[$c];
            foreach ($floats as $c) $r[$c] = (float)$r[$c];
        }
        return $rows;
    };
    return [
        'rev' => revision($pdo),
        'parts' => $int($all('SELECT id, name, category, qty, notes, created FROM gear_parts ORDER BY created, id'), ['qty', 'created']),
        'kits' => $int($all('SELECT id, name, color, notes, pos FROM gear_kits ORDER BY pos, id'), ['color'], ['pos']),
        'links' => $int($all('SELECT kit_id AS kit, part_id AS part, qty, packed, pos FROM gear_links ORDER BY pos, part_id'), ['qty', 'packed'], ['pos']),
    ];
}

$raw = file_get_contents('php://input');
if (strlen($raw) > 2000000) respond(413, ['error' => 'Too large']);
$in = json_decode($raw ?: '{}', true);
if (!is_array($in)) $in = [];
$action = $_GET['action'] ?? '';
$post = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST';

try {
    // The database settings and password live in the checklist's config.php; GEAR_CONFIG overrides it for tests.
    $cfg = require getenv('GEAR_CONFIG') ?: __DIR__ . '/../checklist/config.php';
    $pdo = new PDO($cfg['dsn'], $cfg['db_user'], $cfg['db_pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $mysql = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    $opts = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
    foreach ([
        'gear_parts (id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(200) NOT NULL, category VARCHAR(80) NOT NULL, qty INT NOT NULL, notes TEXT NOT NULL, created BIGINT NOT NULL)',
        'gear_kits (id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(120) NOT NULL, color INT NOT NULL, notes TEXT NOT NULL, pos DOUBLE NOT NULL)',
        'gear_links (kit_id VARCHAR(40) NOT NULL, part_id VARCHAR(40) NOT NULL, qty INT NOT NULL, packed INT NOT NULL, pos DOUBLE NOT NULL, PRIMARY KEY (kit_id, part_id))',
        'gear_meta (k VARCHAR(20) NOT NULL PRIMARY KEY, v BIGINT NOT NULL)',
        'checklist_login_failures (ip VARCHAR(45) NOT NULL, at_time BIGINT NOT NULL)',
        'checklist_settings (k VARCHAR(50) NOT NULL PRIMARY KEY, v TEXT NOT NULL)',
    ] as $def) $pdo->exec("CREATE TABLE IF NOT EXISTS $def$opts");
    $pdo->exec(($mysql ? 'INSERT IGNORE' : 'INSERT OR IGNORE') . " INTO gear_meta (k, v) VALUES ('rev', 0)");

    // A password changed in the checklist app is stored in the database and overrides config.php.
    $hash = (string)($pdo->query("SELECT v FROM checklist_settings WHERE k = 'password_hash'")->fetchColumn() ?: $cfg['password_hash']);
    $secret = $cfg['token_secret'] . $hash;

    if ($action === 'login' && $post) {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '';
        $pdo->prepare('DELETE FROM checklist_login_failures WHERE at_time < ?')->execute([time() - 900]);
        $n = $pdo->prepare('SELECT COUNT(*) FROM checklist_login_failures WHERE ip = ?');
        $n->execute([$ip]);
        if ((int)$n->fetchColumn() >= 5) respond(429, ['error' => 'Too many attempts. Try again in 15 minutes.']);
        $pw = $in['password'] ?? '';
        if (!is_string($pw) || !password_verify($pw, $hash)) {
            $pdo->prepare('INSERT INTO checklist_login_failures (ip, at_time) VALUES (?, ?)')->execute([$ip, time()]);
            usleep(400000);
            respond(401, ['error' => 'Wrong password']);
        }
        $pdo->prepare('DELETE FROM checklist_login_failures WHERE ip = ?')->execute([$ip]);
        respond(200, ['token' => makeToken($secret)]);
    }

    if (!validToken(bearer(), $secret)) respond(401, ['error' => 'Not signed in']);

    if ($action === 'rev') respond(200, ['rev' => revision($pdo)]);
    if ($action === 'state') respond(200, snapshot($pdo));

    if ($action === 'ops' && $post) {
        $ops = $in['ops'] ?? null;
        if (!is_array($ops) || count($ops) > 2000) respond(400, ['error' => 'Bad data']);
        $pdo->beginTransaction();
        try {
            // Bumping the revision first locks its row, so two writers apply one after the other.
            $pdo->exec("UPDATE gear_meta SET v = v + 1 WHERE k = 'rev'");
            foreach ($ops as $op) {
                if (!is_array($op)) throw new InvalidArgumentException('Unknown op');
                applyOp($pdo, $op);
            }
            $state = snapshot($pdo);
            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            if ($e instanceof InvalidArgumentException) respond(400, ['error' => $e->getMessage()]);
            throw $e;
        }
        respond(200, $state);
    }

    respond(404, ['error' => 'Unknown action']);
} catch (Throwable $e) {
    error_log('gear api: ' . $e->getMessage());
    respond(500, ['error' => 'Server error']);
}
