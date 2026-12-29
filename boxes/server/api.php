<?php
// BoxTrack API: boxes, scannable codes, contents and a log of where each box was scanned.
// Writes box_* tables, and can add parts to the Gear list. Reads database settings from ../checklist/config.php.
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function respond(int $code, array $body): void {
    http_response_code($code);
    echo json_encode($body);
    exit;
}
function bearer(): string {
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($h === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
    }
    return stripos($h, 'Bearer ') === 0 ? trim(substr($h, 7)) : '';
}
function q(PDO $pdo, string $sql, array $args = []): PDOStatement { $s = $pdo->prepare($sql); $s->execute($args); return $s; }

/* ---------- value cleaning ---------- */
function str($v, int $max): string {
    if (!is_string($v)) return '';
    return function_exists('mb_substr') ? mb_substr($v, 0, $max, 'UTF-8') : substr($v, 0, $max);
}
function id_($v): string {
    if (!is_string($v) || !preg_match('/^[A-Za-z0-9-]{1,40}$/', $v)) throw new InvalidArgumentException('Bad id');
    return $v;
}
function code_($v): string {
    if (!is_string($v) || trim($v) === '' || strlen($v) > 190) throw new InvalidArgumentException('Bad code');
    return trim($v);
}
function coord($v, float $limit): ?float { return is_int($v) || is_float($v) ? max(-$limit, min($limit, (float)$v)) : null; }
function cleanAccess(string $s): string { return preg_replace('/[^A-Z0-9]/', '', strtoupper($s)); }

/** $me is the signed-in person. Every op is safe to send twice (phones resend after losing signal). */
function applyOp(PDO $pdo, array $op, array $me): bool {
    $v = is_array($op['v'] ?? null) ? $op['v'] : [];
    $exists = fn(string $table, string $id) => q($pdo, "SELECT COUNT(*) FROM $table WHERE id = ?", [$id])->fetchColumn() > 0;
    $set = function (string $table, string $id, array $clean) use ($pdo) {
        if (!$clean) return;
        q($pdo, "UPDATE $table SET " . implode(', ', array_map(fn($c) => "$c = ?", array_keys($clean))) . ' WHERE id = ?', [...array_values($clean), $id]);
    };
    switch ($op['op'] ?? '') {
        case 'box.add':
            $id = id_($op['id'] ?? null);
            if (!$exists('box_boxes', $id)) q($pdo, 'INSERT INTO box_boxes (id, name, color, notes, archived, created) VALUES (?, ?, ?, ?, 0, ?)',
                [$id, str($v['name'] ?? '', 120), (int)($v['color'] ?? 0), str($v['notes'] ?? '', 4000), (int)($v['created'] ?? 0)]);
            return false;
        case 'box.set':
            $clean = [];
            if (array_key_exists('name', $v)) $clean['name'] = str($v['name'], 120);
            if (array_key_exists('color', $v)) $clean['color'] = (int)$v['color'];
            if (array_key_exists('notes', $v)) $clean['notes'] = str($v['notes'], 4000);
            if (array_key_exists('archived', $v)) $clean['archived'] = $v['archived'] ? 1 : 0;
            $set('box_boxes', id_($op['id'] ?? null), $clean);
            return false;
        case 'code.add': // moves the code if it was on another box
            $code = code_($op['code'] ?? null); $box = id_($op['box'] ?? null);
            if (!$exists('box_boxes', $box)) return false;
            q($pdo, 'DELETE FROM box_codes WHERE code = ?', [$code]);
            q($pdo, 'INSERT INTO box_codes (code, box_id) VALUES (?, ?)', [$code, $box]);
            return false;
        case 'code.del':
            q($pdo, 'DELETE FROM box_codes WHERE code = ?', [code_($op['code'] ?? null)]);
            return false;
        case 'item.set': // quantity 0 takes the part out of the box
            $box = id_($op['box'] ?? null); $part = id_($op['part'] ?? null);
            $qty = max(0, min(9999, (int)($v['qty'] ?? 0)));
            q($pdo, 'DELETE FROM box_items WHERE box_id = ? AND part_id = ?', [$box, $part]);
            if ($qty > 0 && $exists('box_boxes', $box) && $exists('gear_parts', $part))
                q($pdo, 'INSERT INTO box_items (box_id, part_id, qty) VALUES (?, ?, ?)', [$box, $part, $qty]);
            return false;
        case 'part.add': // a new entry in the Gear list
            $id = id_($op['id'] ?? null);
            if ($exists('gear_parts', $id)) return false;
            q($pdo, 'INSERT INTO gear_parts (id, name, category, qty, notes, created) VALUES (?, ?, ?, ?, ?, ?)',
                [$id, str($v['name'] ?? '', 200), str($v['category'] ?? '', 80), max(0, min(9999, (int)($v['qty'] ?? 1))), '', (int)($v['created'] ?? 0)]);
            return true; // the Gear list changed
        case 'scan.add':
            $id = id_($op['id'] ?? null); $box = id_($op['box'] ?? null);
            if ($exists('box_scans', $id) || !$exists('box_boxes', $box)) return false;
            $now = (int)(microtime(true) * 1000);
            $at = (int)($v['at'] ?? $now);
            if ($at <= 0 || $at > $now + 300000) $at = $now; // a phone with a wrong clock can't log the future
            $lat = coord($v['lat'] ?? null, 90); $lng = coord($v['lng'] ?? null, 180);
            if ($lat === null || $lng === null) $lat = $lng = null;
            $by = $me['id']; // the owner may name who scanned, so that undoing a delete keeps it
            if ($me['role'] === 'owner' && is_string($v['person'] ?? null) && $exists('box_people', str($v['person'], 40))) $by = str($v['person'], 40);
            q($pdo, 'INSERT INTO box_scans (id, box_id, at_ms, lat, lng, acc, place, note, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$id, $box, $at, $lat, $lng, coord($v['acc'] ?? null, 1e7), str($v['place'] ?? '', 200), str($v['note'] ?? '', 1000), $by]);
            return false;
        case 'scan.set':
            $clean = [];
            if (array_key_exists('place', $v)) $clean['place'] = str($v['place'], 200);
            if (array_key_exists('note', $v)) $clean['note'] = str($v['note'], 1000);
            $set('box_scans', id_($op['id'] ?? null), $clean);
            return false;
        case 'scan.del': // only your own scans, unless you are the owner
            $id = id_($op['id'] ?? null);
            if ($me['role'] === 'owner') q($pdo, 'DELETE FROM box_scans WHERE id = ?', [$id]);
            else q($pdo, 'DELETE FROM box_scans WHERE id = ? AND person_id = ?', [$id, $me['id']]);
            return false;
        default:
            throw new InvalidArgumentException('Unknown op');
    }
}

function revision(PDO $pdo): string {
    $box = (int)$pdo->query("SELECT v FROM box_meta WHERE k = 'rev'")->fetchColumn();
    $gear = (int)$pdo->query("SELECT v FROM gear_meta WHERE k = 'rev'")->fetchColumn();
    return "$box.$gear";
}

function snapshot(PDO $pdo, array $me): array {
    $all = fn(string $sql) => $pdo->query($sql)->fetchAll(PDO::FETCH_ASSOC);
    $cast = function (array $rows, array $ints, array $floats = []) {
        foreach ($rows as &$r) {
            foreach ($ints as $c) $r[$c] = (int)$r[$c];
            foreach ($floats as $c) $r[$c] = $r[$c] === null ? null : (float)$r[$c];
        }
        return $rows;
    };
    return [
        'rev' => revision($pdo),
        'me' => ['id' => $me['id'], 'name' => $me['name'], 'role' => $me['role']],
        'boxes' => $cast($all('SELECT id, name, color, notes, archived, created FROM box_boxes ORDER BY created, id'), ['color', 'archived', 'created']),
        'codes' => $all('SELECT code, box_id AS box FROM box_codes'),
        'items' => $cast($all('SELECT box_id AS box, part_id AS part, qty FROM box_items'), ['qty']),
        'scans' => $cast($all('SELECT id, box_id AS box, at_ms AS at, lat, lng, acc, place, note, person_id AS person FROM box_scans ORDER BY at_ms DESC, id LIMIT 5000'), ['at'], ['lat', 'lng', 'acc']),
        'people' => $cast($all('SELECT id, name, role, revoked FROM box_people ORDER BY name'), ['revoked']),
        'parts' => $cast($all('SELECT id, name, category, qty FROM gear_parts ORDER BY name, id'), ['qty']),
        'kits' => $cast($all('SELECT id, name, color FROM gear_kits ORDER BY pos, id'), ['color']),
        'links' => $cast($all('SELECT kit_id AS kit, part_id AS part, qty FROM gear_links'), ['qty']),
    ];
}

$raw = file_get_contents('php://input');
if (strlen($raw) > 2000000) respond(413, ['error' => 'Too large']);
$in = json_decode($raw ?: '{}', true);
if (!is_array($in)) $in = [];
$action = $_GET['action'] ?? '';
$post = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST';

try {
    $cfg = require getenv('BOXES_CONFIG') ?: __DIR__ . '/../checklist/config.php';
    $pdo = new PDO($cfg['dsn'], $cfg['db_user'], $cfg['db_pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $mysql = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    $opts = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
    foreach ([
        'box_boxes (id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(120) NOT NULL, color INT NOT NULL, notes TEXT NOT NULL, archived INT NOT NULL, created BIGINT NOT NULL)',
        // Binary on MariaDB so codes differing only in upper/lower case stay different. (On SQLite, TEXT already does,
        // and keeps a barcode's leading zeros.)
        'box_codes (code ' . ($mysql ? 'VARBINARY(190)' : 'TEXT') . ' NOT NULL PRIMARY KEY, box_id VARCHAR(40) NOT NULL)',
        'box_items (box_id VARCHAR(40) NOT NULL, part_id VARCHAR(40) NOT NULL, qty INT NOT NULL, PRIMARY KEY (box_id, part_id))',
        'box_scans (id VARCHAR(40) NOT NULL PRIMARY KEY, box_id VARCHAR(40) NOT NULL, at_ms BIGINT NOT NULL, lat DOUBLE NULL, lng DOUBLE NULL, acc DOUBLE NULL, place VARCHAR(200) NOT NULL, note TEXT NOT NULL, person_id VARCHAR(40) NOT NULL)',
        'box_people (id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(60) NOT NULL, role VARCHAR(10) NOT NULL, code_hash VARCHAR(64) NOT NULL, revoked INT NOT NULL)',
        'box_meta (k VARCHAR(20) NOT NULL PRIMARY KEY, v BIGINT NOT NULL)',
        // Same definitions as the Gear and Checklist APIs, in case this one is used first.
        'gear_parts (id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(200) NOT NULL, category VARCHAR(80) NOT NULL, qty INT NOT NULL, notes TEXT NOT NULL, created BIGINT NOT NULL)',
        'gear_kits (id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(120) NOT NULL, color INT NOT NULL, notes TEXT NOT NULL, pos DOUBLE NOT NULL)',
        'gear_links (kit_id VARCHAR(40) NOT NULL, part_id VARCHAR(40) NOT NULL, qty INT NOT NULL, packed INT NOT NULL, pos DOUBLE NOT NULL, PRIMARY KEY (kit_id, part_id))',
        'gear_meta (k VARCHAR(20) NOT NULL PRIMARY KEY, v BIGINT NOT NULL)',
        'checklist_login_failures (ip VARCHAR(45) NOT NULL, at_time BIGINT NOT NULL)',
        'checklist_settings (k VARCHAR(50) NOT NULL PRIMARY KEY, v TEXT NOT NULL)',
    ] as $def) $pdo->exec("CREATE TABLE IF NOT EXISTS $def$opts");
    $ignore = $mysql ? 'INSERT IGNORE' : 'INSERT OR IGNORE';
    $pdo->exec("$ignore INTO box_meta (k, v) VALUES ('rev', 0)");
    $pdo->exec("$ignore INTO gear_meta (k, v) VALUES ('rev', 0)");
    $bump = fn() => $pdo->exec("UPDATE box_meta SET v = v + 1 WHERE k = 'rev'");

    $ownerHash = (string)($pdo->query("SELECT v FROM checklist_settings WHERE k = 'password_hash'")->fetchColumn() ?: $cfg['password_hash']);
    // Changing the Checklist password signs owners out; revoking a person ends only their sessions.
    $secretFor = fn(array $p) => $cfg['token_secret'] . '|boxes|' . ($p['role'] === 'owner' ? $ownerHash : $p['code_hash']);
    $token = function (array $p) use ($secretFor): string {
        $head = (time() + 180 * 86400) . '.' . $p['id'];
        return $head . '.' . hash_hmac('sha256', $head, $secretFor($p));
    };
    $newId = fn() => bin2hex(random_bytes(16));

    if ($action === 'login' && $post) {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '';
        q($pdo, 'DELETE FROM checklist_login_failures WHERE at_time < ?', [time() - 900]);
        if ((int)q($pdo, 'SELECT COUNT(*) FROM checklist_login_failures WHERE ip = ?', [$ip])->fetchColumn() >= 5)
            respond(429, ['error' => 'Too many attempts. Try again in 15 minutes.']);
        $person = null;
        $access = cleanAccess(str($in['code'] ?? '', 40));
        if ($access !== '') {
            $person = q($pdo, "SELECT * FROM box_people WHERE code_hash = ? AND role = 'member' AND revoked = 0",
                [hash_hmac('sha256', $access, $cfg['token_secret'])])->fetch(PDO::FETCH_ASSOC) ?: null;
        } elseif (is_string($in['password'] ?? null) && password_verify($in['password'], $ownerHash)) {
            $name = trim(str($in['name'] ?? '', 60)) ?: 'Owner';
            $person = q($pdo, "SELECT * FROM box_people WHERE role = 'owner' AND name = ?", [$name])->fetch(PDO::FETCH_ASSOC) ?: null;
            if (!$person) {
                $person = ['id' => $newId(), 'name' => $name, 'role' => 'owner', 'code_hash' => '', 'revoked' => 0];
                q($pdo, 'INSERT INTO box_people (id, name, role, code_hash, revoked) VALUES (?, ?, ?, ?, 0)', [$person['id'], $name, 'owner', '']);
                $bump();
            }
        }
        if (!$person) {
            q($pdo, 'INSERT INTO checklist_login_failures (ip, at_time) VALUES (?, ?)', [$ip, time()]);
            usleep(400000);
            respond(401, ['error' => $access !== '' ? 'That access code is not valid' : 'Wrong password']);
        }
        q($pdo, 'DELETE FROM checklist_login_failures WHERE ip = ?', [$ip]);
        respond(200, ['token' => $token($person)]);
    }

    $me = null;
    $p = explode('.', bearer(), 3);
    // A sign-in from the Gear web app (same password, same server) counts as the owner.
    if (count($p) === 2 && ctype_digit($p[0]) && (int)$p[0] >= time() && hash_equals(hash_hmac('sha256', $p[0], $cfg['token_secret'] . $ownerHash), $p[1]))
        $me = ['id' => 'web', 'name' => 'Web', 'role' => 'owner'];
    if (count($p) === 3 && ctype_digit($p[0]) && (int)$p[0] >= time()) {
        $row = q($pdo, 'SELECT * FROM box_people WHERE id = ? AND revoked = 0', [$p[1]])->fetch(PDO::FETCH_ASSOC);
        if ($row && hash_equals(hash_hmac('sha256', $p[0] . '.' . $p[1], $secretFor($row)), $p[2])) $me = $row;
    }
    if (!$me) respond(401, ['error' => 'Not signed in']);

    if ($action === 'rev') respond(200, ['rev' => revision($pdo)]);
    if ($action === 'state') respond(200, snapshot($pdo, $me));

    if ($action === 'ops' && $post) {
        $ops = $in['ops'] ?? null;
        if (!is_array($ops) || count($ops) > 1000) respond(400, ['error' => 'Bad data']);
        $pdo->beginTransaction();
        try {
            $bump(); // locks the row, so writers take turns
            $gear = false;
            foreach ($ops as $op) {
                if (!is_array($op)) throw new InvalidArgumentException('Unknown op');
                $gear = applyOp($pdo, $op, $me) || $gear;
            }
            if ($gear) $pdo->exec("UPDATE gear_meta SET v = v + 1 WHERE k = 'rev'"); // tells open Gear pages to refresh
            $state = snapshot($pdo, $me);
            $pdo->commit();
        } catch (Throwable $e) {
            $pdo->rollBack();
            if ($e instanceof InvalidArgumentException) respond(400, ['error' => $e->getMessage()]);
            throw $e;
        }
        respond(200, $state);
    }

    if (($action === 'invite' || $action === 'revoke') && $post) {
        if ($me['role'] !== 'owner') respond(403, ['error' => 'Only the owner can manage people']);
        if ($action === 'invite') {
            $name = trim(str($in['name'] ?? '', 60));
            if ($name === '') respond(400, ['error' => 'Enter a name']);
            $letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
            $code = '';
            for ($i = 0; $i < 12; $i++) $code .= $letters[random_int(0, strlen($letters) - 1)];
            q($pdo, "INSERT INTO box_people (id, name, role, code_hash, revoked) VALUES (?, ?, 'member', ?, 0)",
                [$newId(), $name, hash_hmac('sha256', $code, $cfg['token_secret'])]);
            $bump();
            respond(200, ['code' => implode('-', str_split($code, 4))]); // shown once; only its hash is kept
        }
        q($pdo, "UPDATE box_people SET revoked = 1 WHERE id = ? AND role = 'member'", [str($in['id'] ?? '', 40)]);
        $bump();
        respond(200, ['ok' => true]);
    }

    respond(404, ['error' => 'Unknown action']);
} catch (Throwable $e) {
    error_log('boxes api: ' . $e->getMessage());
    respond(500, ['error' => 'Server error']);
}
