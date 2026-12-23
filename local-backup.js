const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { Pool } = require('pg');

const format = 'music-beat-academy-jsonb';
const initialArrays = ['students', 'lessons', 'materials', 'studies', 'bands', 'users', 'invitations'];
const optionalArrays = ['modalities', 'branches', 'spaces', 'bookings', 'teacherFees', 'tuitionCharges', 'teacherEarnings', 'auditLog', 'passwordRecoveries', 'waitlist', 'notices', 'evaluations', 'privacyRequests'];

function localConnection(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Configure uma DATABASE_URL PostgreSQL local válida.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.search || url.hash || !url.username || url.pathname.length < 2) {
    throw new Error('Use DATABASE_URL sem parâmetros, com usuário, banco e host 127.0.0.1 ou [::1].');
  }
  try {
    return {
      host: url.hostname === '[::1]' ? '::1' : url.hostname,
      port: url.port ? Number(url.port) : 5432,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)),
      ssl: false
    };
  } catch {
    throw new Error('DATABASE_URL contém dados de conexão inválidos.');
  }
}

function validData(data) {
  return data && typeof data === 'object' && !Array.isArray(data) &&
    ['students', 'lessons'].every(key => Array.isArray(data[key])) &&
    [...initialArrays, ...optionalArrays].every(key => data[key] === undefined || Array.isArray(data[key]));
}

async function backupPath(file) {
  if (!file || !path.isAbsolute(file)) throw new Error('Informe o caminho absoluto do arquivo de backup.');
  const parent = await fs.realpath(path.dirname(file));
  const project = await fs.realpath(__dirname);
  const relative = path.relative(project, parent);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Escolha uma pasta fora do projeto para guardar o backup.');
  }
  return path.join(parent, path.basename(file));
}

async function createBackup(pool, file) {
  const destination = await backupPath(file);
  const result = await pool.query('SELECT data FROM music_beat_academy.app_data WHERE id = 1');
  if (result.rowCount !== 1 || !validData(result.rows[0].data)) throw new Error('Dados da academia ausentes ou inválidos; backup não criado.');
  const { sessions, ...data } = result.rows[0].data;
  const content = JSON.stringify({ format, version: 1, createdAt: new Date().toISOString(), data }, null, 2);
  const handle = await fs.open(destination, 'wx', 0o600);
  try {
    await handle.writeFile(content, 'utf8');
  } catch (error) {
    throw new Error(`Falha ao gravar o backup; o arquivo pode estar incompleto em ${destination}: ${error.message}`);
  } finally {
    await handle.close();
  }
}

async function restoreBackup(pool, file) {
  const source = await backupPath(file);
  let backup;
  try { backup = JSON.parse(await fs.readFile(source, 'utf8')); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error('O arquivo não é um backup JSON válido da academia.');
    throw error;
  }
  if (!backup || backup.format !== format || backup.version !== 1 || !validData(backup.data)) {
    throw new Error('Formato ou conteúdo do backup incompatível.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const schemas = await client.query(`SELECT nspname FROM pg_catalog.pg_namespace
      WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public', 'music_beat_academy')
      AND nspname NOT LIKE 'pg\\_%' ESCAPE '\\' LIMIT 1`);
    const objects = await client.query(`SELECT n.nspname, c.relname FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'music_beat_academy') AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND NOT (n.nspname = 'music_beat_academy' AND c.relname = 'app_data' AND c.relkind IN ('r', 'p')) LIMIT 1`);
    if (schemas.rowCount || objects.rowCount) throw new Error('O banco de destino não está vazio ou contém outro schema.');
    const result = await client.query('SELECT data FROM music_beat_academy.app_data WHERE id = 1 FOR UPDATE');
    const current = result.rows[0]?.data;
    if (result.rowCount !== 1 || !current || Object.keys(current).length !== initialArrays.length ||
        !initialArrays.every(key => Array.isArray(current[key]) && current[key].length === 0)) {
      throw new Error('O destino deve ser uma tabela recém-inicializada e vazia, sem conta administradora.');
    }
    const { sessions, ...data } = backup.data;
    await client.query('UPDATE music_beat_academy.app_data SET data = $1 WHERE id = 1', [JSON.stringify(data)]);
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Falha ao reverter restauração:', rollbackError.message); }
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const [, , action, file, ...extra] = process.argv;
  if (!['create', 'restore'].includes(action) || !file || extra.length) {
    throw new Error('Uso: npm run backup-local -- create|restore CAMINHO_ABSOLUTO');
  }
  const config = localConnection(process.env.DATABASE_URL);
  if (action === 'restore') {
    if (!stdin.isTTY || !stdout.isTTY) throw new Error('A restauração exige confirmação em terminal interativo.');
    const rl = readline.createInterface({ input: stdin, output: stdout });
    let answer;
    try {
      answer = await rl.question(`Com a aplicação parada, digite RESTAURAR ${config.database} para restaurar no banco local vazio: `);
    } finally { rl.close(); }
    if (answer !== `RESTAURAR ${config.database}`) throw new Error('Restauração cancelada.');
  }
  const pool = new Pool(config);
  try {
    if (action === 'create') {
      await createBackup(pool, file);
      console.log('Backup criado. Proteja o arquivo: ele contém todos os dados e credenciais armazenadas.');
    } else {
      await restoreBackup(pool, file);
      console.log('Backup restaurado no banco local vazio. Valide os dados antes de utilizá-lo.');
    }
  } finally { await pool.end(); }
}

if (require.main === module) main().catch(error => { console.error('Falha no backup ou na restauração:', error.message); process.exitCode = 1; });

module.exports = { localConnection, createBackup, restoreBackup };
