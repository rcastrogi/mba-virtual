const { createPostgresStorage } = require('./postgres-storage');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL para o PostgreSQL da academia.');
  const storage = createPostgresStorage(process.env.DATABASE_URL);
  try {
    await storage.initialize();
    console.log('Tabela da academia criada. Crie agora a conta administradora.');
  } finally {
    await storage.close();
  }
}
main().catch(error => { console.error('Falha ao inicializar o banco:', error.message); process.exitCode = 1; });
