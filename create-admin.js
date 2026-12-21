const readline = require('node:readline');
const { stdin, stdout } = require('node:process');
const server = require('./server');

function question(rl, text) {
  return new Promise(resolve => rl.question(text, resolve));
}
function readPassword(prompt) {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    let value = '';
    function finish(error) {
      stdin.removeListener('keypress', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    }
    function onKey(text, key) {
      if (key.ctrl && key.name === 'c') return finish(new Error('Operação cancelada.'));
      if (key.name === 'return' || key.name === 'enter') return finish();
      if (key.name === 'backspace') value = value.slice(0, -1);
      else if (text && !key.ctrl && !key.meta && text >= ' ') value += text;
    }
    stdin.on('keypress', onKey);
  });
}
async function main() {
  if (!stdin.isTTY || !stdout.isTTY) throw new Error('Execute o comando em um terminal interativo.');
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const name = await question(rl, 'Nome da pessoa administradora: ');
  const email = await question(rl, 'E-mail: ');
  rl.close();
  const password = await readPassword('Senha (mínimo de 8 caracteres, entrada oculta): ');
  const confirmation = await readPassword('Confirme a senha: ');
  if (password !== confirmation) throw new Error('As senhas não coincidem.');
  try {
    const user = await server.createInitialAdmin(name, email, password);
    stdout.write(`Conta administradora criada para ${user.email}.\n`);
  } finally {
    await server.closeStorage();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
