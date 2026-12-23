const { Pool } = require('pg');

function createPostgresStorage(connectionString) {
  const pool = new Pool({ connectionString });
  pool.on('error', error => console.error('Erro na conexão PostgreSQL:', error.message));

  return {
    async checkReadiness() {
      const result = await pool.query('SELECT 1 FROM music_beat_academy.app_data WHERE id = 1');
      if (result.rowCount !== 1) throw new Error('Dados da academia não inicializados.');
    },
    async read() {
      const result = await pool.query('SELECT data FROM music_beat_academy.app_data WHERE id = 1');
      if (result.rowCount !== 1) throw new Error('Dados da academia não inicializados. Execute npm run init-db.');
      return result.rows[0].data;
    },
    async update(update) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query('SELECT data FROM music_beat_academy.app_data WHERE id = 1 FOR UPDATE');
        if (result.rowCount !== 1) throw new Error('Dados da academia não inicializados. Execute npm run init-db.');
        const data = result.rows[0].data;
        const value = update(data);
        await client.query('UPDATE music_beat_academy.app_data SET data = $1 WHERE id = 1', [JSON.stringify(data)]);
        await client.query('COMMIT');
        return value;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Falha ao reverter transação:', rollbackError.message); }
        throw error;
      } finally {
        client.release();
      }
    },
    async initialize() {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('CREATE TABLE music_beat_academy.app_data (id smallint PRIMARY KEY CHECK (id = 1), data jsonb NOT NULL)');
        const initial = { students: [], lessons: [], materials: [], studies: [], bands: [], users: [], invitations: [] };
        await client.query('INSERT INTO music_beat_academy.app_data (id, data) VALUES (1, $1)', [JSON.stringify(initial)]);
        await client.query('COMMIT');
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Falha ao reverter inicialização:', rollbackError.message); }
        throw error;
      } finally {
        client.release();
      }
    },
    close() { return pool.end(); }
  };
}

module.exports = { createPostgresStorage };
