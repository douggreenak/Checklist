<?php
// API tests against a throwaway database: php boxes/server/tests/api_test.php
// SQLite by default; TEST_DSN, TEST_DB_USER, TEST_DB_PASS point it at an EMPTY MariaDB instead.
$dir = sys_get_temp_dir() . '/boxes-test-' . bin2hex(random_bytes(6));
mkdir("$dir/checklist", 0700, true); mkdir("$dir/boxes");
copy(__DIR__ . '/../api.php', "$dir/boxes/api.php");
file_put_contents("$dir/checklist/config.php", '<?php return ' . var_export([
    'dsn' => getenv('TEST_DSN') ?: "sqlite:$dir/db.sqlite", 'db_user' => getenv('TEST_DB_USER') ?: '', 'db_pass' => getenv('TEST_DB_PASS') ?: '',
    'password_hash' => password_hash('owner-pw', PASSWORD_DEFAULT), 'token_secret' => 'test-secret'], true) . ';');
$port = random_int(8100, 8900);
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', $dir], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
usleep(600000);

function call(string $action, ?array $body = null, string $token = ''): array {
    global $port;
    $ctx = stream_context_create(['http' => ['method' => $body === null ? 'GET' : 'POST', 'ignore_errors' => true,
        'header' => "Content-Type: application/json\r\n" . ($token ? "Authorization: Bearer $token\r\n" : ''), 'content' => $body === null ? '' : json_encode($body)]]);
    $out = json_decode(file_get_contents("http://127.0.0.1:$port/boxes/api.php?action=$action", false, $ctx), true) ?? [];
    $out['http'] = (int)explode(' ', $http_response_header[0])[1];
    return $out;
}
$ok = 0; $bad = 0;
function t(string $name, bool $v): void { global $ok, $bad; if ($v) $ok++; else { $bad++; echo "FAIL $name\n"; } }

t('no token', call('state')['http'] === 401);
t('wrong password', call('login', ['password' => 'no', 'name' => 'Sam'])['http'] === 401);
$owner = call('login', ['password' => 'owner-pw', 'name' => 'Sam'])['token'] ?? '';
t('owner signs in', $owner !== '');

$ops = [
    ['op' => 'box.add', 'id' => 'b1', 'v' => ['name' => 'Red case', 'color' => -65536, 'created' => 1]],
    ['op' => 'code.add', 'code' => 'https://x/boxes/?b=AbC', 'box' => 'b1'],
    ['op' => 'code.add', 'code' => 'https://x/boxes/?b=abc', 'box' => 'b1'],
    ['op' => 'part.add', 'id' => 'p1', 'v' => ['name' => 'LiPo', 'qty' => 4]],
    ['op' => 'item.set', 'box' => 'b1', 'part' => 'p1', 'v' => ['qty' => 2]],
    ['op' => 'scan.add', 'id' => 's1', 'box' => 'b1', 'v' => ['at' => 1000, 'lat' => 61.2, 'lng' => -149.9, 'place' => 'Garage', 'person' => 'forged']],
    ['op' => 'scan.add', 'id' => 's2', 'box' => 'b1', 'v' => ['at' => 99999999999999]],
];
call('ops', ['ops' => $ops], $owner);
$s = call('ops', ['ops' => $ops], $owner);
t('resending adds nothing', count($s['boxes']) === 1 && count($s['scans']) === 2 && count($s['items']) === 1 && count($s['parts']) === 1);
t('codes are case sensitive', count($s['codes']) === 2);
$z = call('ops', ['ops' => [['op' => 'code.add', 'code' => '0012345678905', 'box' => 'b1']]], $owner);
t('a barcode keeps its leading zeros', in_array('0012345678905', array_column($z['codes'], 'code'), true));
$s1 = array_values(array_filter($s['scans'], fn($x) => $x['id'] === 's1'))[0];
t('scan keeps place and position', $s1['at'] === 1000 && $s1['place'] === 'Garage' && abs($s1['lat'] - 61.2) < 1e-6);
t('server decides who scanned', $s1['person'] === $s['me']['id']);
t('no future scans', max(array_column($s['scans'], 'at')) < (time() + 600) * 1000);
t('missing position is null', array_values(array_filter($s['scans'], fn($x) => $x['id'] === 's2'))[0]['lat'] === null);

$code = call('invite', ['name' => 'Alex'], $owner)['code'] ?? '';
t('invite code', (bool)preg_match('/^\w{4}-\w{4}-\w{4}$/', $code));
$member = call('login', ['code' => strtolower(str_replace('-', ' ', $code))])['token'] ?? '';
t('member signs in, however the code is typed', $member !== '');
$s = call('state', null, $member);
t('member sees data', $s['me']['name'] === 'Alex' && $s['me']['role'] === 'member' && count($s['boxes']) === 1);
t('member cannot invite', call('invite', ['name' => 'X'], $member)['http'] === 403);
$s = call('ops', ['ops' => [['op' => 'scan.del', 'id' => 's1'], ['op' => 'scan.add', 'id' => 's3', 'box' => 'b1', 'v' => []]]], $member);
t("member cannot delete another's scan", count($s['scans']) === 3);
$s = call('ops', ['ops' => [['op' => 'scan.del', 'id' => 's3'], ['op' => 'item.set', 'box' => 'b1', 'part' => 'p1', 'v' => ['qty' => 0]]]], $member);
t('member deletes own scan; qty 0 removes item', count($s['scans']) === 2 && count($s['items']) === 0);
$rev = $s['rev'];
$r = call('ops', ['ops' => [['op' => 'box.set', 'id' => 'b1', 'v' => ['name' => 'changed']], ['op' => 'box.drop', 'id' => 'b1']]], $member);
$s = call('state', null, $member);
t('bad batch saves nothing', $r['http'] === 400 && $s['boxes'][0]['name'] === 'Red case' && $s['rev'] === $rev);
$alex = array_values(array_filter($s['people'], fn($p) => $p['name'] === 'Alex'))[0]['id'];
call('revoke', ['id' => $alex], $owner);
t('revoked person is signed out', call('state', null, $member)['http'] === 401);
t('revoked code stops working', call('login', ['code' => $code])['http'] === 401);
t('owner still signed in', call('state', null, $owner)['http'] === 200);
for ($i = 0; $i < 5; $i++) call('login', ['code' => 'AAAA-AAAA-AAAA']);
t('lockout after repeated failures', call('login', ['password' => 'owner-pw'])['http'] === 429);

proc_terminate($server);
exec('rm -rf ' . escapeshellarg($dir));
echo "$ok passed, $bad failed\n";
exit($bad ? 1 : 0);
